/**
 * SAIMETRIC Automated Regression Test Suite (Phase 5)
 *
 * Verifies all enterprise reliability & scalability invariants across Phases 3A, 3B, 4A, and 4B:
 *  1. `.saimpack` Archive Pack PBKDF2-SHA256 + AES-256-GCM decrypt/verify & T1-only rules
 *  2. Browser Storage Quota Guard cold T1 pruning (never drops unsynced T1 or live T2 tables)
 *  3. Modular DAOs (Audit Log DAO & Expense DAO isolation, deduplication, and cash reversals)
 *  4. Checkout-Safe PWA Update Controller (never interrupts active POS checkout)
 *  5. Sync Engine Resilience (jittered backoff, DLQ permanent-error classifier, circuit breaker, cross-tab lock)
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

import {
  SAIMPACK_FORMAT,
  ALLOWED_T1_ENTITY_TYPES,
  decryptAndVerifyArchiveEnvelope,
} from '../src/server/archivePackIngestRouter';
import { memoryCache } from '../src/db/roomStorageEngine';
import { STORAGE_KEYS } from '../src/db/storageKeys';
import { pruneSyncedColdT1FromHotCache } from '../src/db/storageQuotaGuard';
import { createAuditLogDao } from '../src/db/daos/auditLogDao';
import { createExpenseDao } from '../src/db/daos/expenseDao';
import {
  createPWAUpdateController,
  isChunkLoadErrorMessage,
} from '../src/services/pwaUpdateController';
import {
  computeJitteredBackoffMs,
  classifySyncError,
  SyncCircuitBreaker,
  withCrossTabSyncLock,
} from '../src/services/sync/syncResilience';
import {
  roundUnitCost,
  formatUnitCost,
  computeGrvLineCosting,
  applyReceiptToValuePool,
  applyOutflowToValuePool,
  applyReturnToValuePool,
  computeItemValuationCents,
  computePortfolioValuation,
  computeReorderPointTotalUnits,
  isItemBelowReorderPoint,
  decomposeStockUnits,
  normalizeStockFields,
} from '../src/utils/inventoryMath';
import { resolveItemCost } from '../src/utils/costResolver';
import { filterCashierVisibleInvoices } from '../src/utils/cashierInvoiceFilter';
import {
  buildPurchaseOrderA4Html,
  buildPurchaseOrderThermal58mmHtml,
} from '../src/services/purchaseOrderPrintService';

type TestCase = { name: string; run: () => Promise<void> | void };

const suites: TestCase[] = [
  {
    name: 'Phase 3A — .saimpack PBKDF2-SHA256 + AES-256-GCM verification & T1-only allowlist',
    run: () => {
      const passphrase = 'BranchArchiveSecret!2026';
      const inner = {
        format: SAIMPACK_FORMAT,
        packId: 'PACK-20261125-001',
        tenantId: 'COMP-001',
        branchId: 'BR-MAIN',
        branchName: 'Harare Main',
        hubId: 'HUB-01',
        t1Only: true,
        bypassClockDriftOnCloudIngest: true,
        createdAt: Date.now(),
        fromTs: Date.now() - 120 * 86400_000,
        toTs: Date.now() - 30 * 86400_000,
        cutoffTs: Date.now() - 7 * 86400_000,
        preserveRecentDays: 7,
        recordCount: 1,
        entityCounts: { sales: 1 },
        stores: {
          sales: [{ id: 'INV-HIST-1', date: '2026-06-01', total: 88.5 }],
        },
        genericEntities: {},
      };
      const jsonBytes = Buffer.from(JSON.stringify(inner), 'utf8');
      const gzipBytes = zlib.gzipSync(jsonBytes);
      const gzipSha256 = crypto.createHash('sha256').update(gzipBytes).digest('hex');
      const payloadSha256 = crypto.createHash('sha256').update(jsonBytes).digest('hex');

      const salt = crypto.randomBytes(16);
      const iv = crypto.randomBytes(12);
      const key = crypto.pbkdf2Sync(passphrase, salt, 120000, 32, 'sha256');
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const encrypted = Buffer.concat([cipher.update(gzipBytes), cipher.final()]);
      const tag = cipher.getAuthTag();

      const envelope = {
        format: SAIMPACK_FORMAT,
        packId: inner.packId,
        tenantId: inner.tenantId,
        branchId: inner.branchId,
        branchName: inner.branchName,
        hubId: inner.hubId,
        t1Only: true,
        createdAt: inner.createdAt,
        fromTs: inner.fromTs,
        toTs: inner.toTs,
        cutoffTs: inner.cutoffTs,
        preserveRecentDays: 7,
        recordCount: 1,
        entityCounts: { sales: 1 },
        uncompressedBytes: jsonBytes.length,
        compressedBytes: gzipBytes.length,
        gzipSha256,
        payloadSha256,
        encrypted: true,
        encAlg: 'aes-256-gcm',
        kdf: 'pbkdf2-sha256',
        kdfIterations: 120000,
        salt: salt.toString('hex'),
        iv: iv.toString('hex'),
        tag: tag.toString('hex'),
        payloadBase64: encrypted.toString('base64'),
      };

      const okRes = decryptAndVerifyArchiveEnvelope(envelope, passphrase);
      assert.equal(okRes.ok, true, 'Valid encrypted .saimpack envelope must decrypt and verify');
      if (okRes.ok) {
        assert.equal(okRes.innerPayload.packId, inner.packId);
        assert.equal(okRes.innerPayload.bypassClockDriftOnCloudIngest, true);
      }

      const badPassRes = decryptAndVerifyArchiveEnvelope(envelope, 'WrongPassphrase');
      assert.equal(badPassRes.ok, false, 'Wrong passphrase must fail AES-GCM authentication');

      // Ensure live T2 master tables are strictly excluded from ALLOWED_T1_ENTITY_TYPES
      assert.equal(ALLOWED_T1_ENTITY_TYPES.has('sale'), true);
      assert.equal(ALLOWED_T1_ENTITY_TYPES.has('audit_log'), true);
      assert.equal(ALLOWED_T1_ENTITY_TYPES.has('inventory_item'), false);
      assert.equal(ALLOWED_T1_ENTITY_TYPES.has('customer'), false);
      assert.equal(ALLOWED_T1_ENTITY_TYPES.has('staff'), false);
      assert.equal(ALLOWED_T1_ENTITY_TYPES.has('branch'), false);
    },
  },
  {
    name: 'Phase 3B — Storage Quota Guard prunes only cloud-synced cold T1 & protects unsynced T1 / T2',
    run: () => {
      const oldIso = new Date(Date.now() - 180 * 86400_000).toISOString();
      const recentIso = new Date(Date.now() - 5 * 86400_000).toISOString();
      const sales: any[] = [];
      for (let i = 0; i < 520; i++) {
        sales.push({ id: `S-OLD-SYNC-${i}`, timestamp: oldIso, synced: true, total: 10 });
      }
      for (let i = 0; i < 20; i++) {
        sales.push({ id: `S-OLD-UNSYNC-${i}`, timestamp: oldIso, synced: false, total: 25 });
      }
      for (let i = 0; i < 30; i++) {
        sales.push({ id: `S-RECENT-${i}`, timestamp: recentIso, synced: true, total: 15 });
      }
      const inventory = Array.from({ length: 600 }, (_, i) => ({
        id: `INV-${i}`,
        timestamp: oldIso,
        synced: true,
        name: `Product ${i}`,
      }));

      memoryCache.set(STORAGE_KEYS.SALES, sales);
      memoryCache.set(STORAGE_KEYS.INVENTORY_ITEMS, inventory);

      const res = pruneSyncedColdT1FromHotCache(90);
      assert.equal(res.prunedCount, 520);
      const remainingSales = (memoryCache.get(STORAGE_KEYS.SALES) as any[]) || [];
      assert.equal(remainingSales.length, 50);
      assert.equal(
        remainingSales.filter((s) => s.id.startsWith('S-OLD-UNSYNC-')).length,
        20,
        'Unsynced T1 must never be pruned'
      );
      assert.equal(
        ((memoryCache.get(STORAGE_KEYS.INVENTORY_ITEMS) as any[]) || []).length,
        600,
        'Live T2 master inventory must never be pruned'
      );
    },
  },
  {
    name: 'Phase 3B — Modular Audit Log DAO & Expense DAO invariants',
    run: () => {
      const auditStore: Record<string, any> = {
        [STORAGE_KEYS.AUDIT_LOGS]: [
          { id: 'AUD-DUP', action: 'LOGIN', severity: 'INFO' },
          { id: 'AUD-DUP', action: 'LOGIN', severity: 'INFO' },
        ],
      };
      const auditSyncs: any[] = [];
      const auditDao = createAuditLogDao({
        getStored: (k, d) => (k in auditStore ? auditStore[k] : d),
        setStored: (k, v) => {
          auditStore[k] = v;
        },
        initialAuditLogs: [],
        getCurrentBranchId: () => 'BR-1',
        getCurrentCompanyId: () => 'COMP-1',
        getBranches: () => [],
        isCompanyInTenantScope: () => true,
        isRecordInBranchScope: () => true,
        enqueueSync: (sheet, action, data) => auditSyncs.push({ sheet, action, data }),
        getCurrentUser: () => ({ id: 'CASH-1', name: 'Alice', role: 'Cashier' } as any),
      });

      assert.equal(new Set(auditDao.getRawStoredAuditLogs().map((a) => a.id)).size, 2);
      auditDao.logLogin({ id: 'CASH-1', name: 'Alice', role: 'Cashier' } as any);
      assert.equal(auditSyncs.length, 0, 'Routine INFO logins must not bloat sync queue');
      auditDao.logManagerOverride({
        action: 'REFUND_INVOICE',
        manager: { id: 'MGR-1', name: 'Bob', role: 'Manager' } as any,
        details: 'Refund verified',
        amount: 35,
      });
      assert.equal(auditSyncs.length, 1, 'Critical override must enqueue to Audit_Log');

      const expStore: Record<string, any> = { [STORAGE_KEYS.EXPENSES]: [] };
      const cashLogs: any[] = [];
      const movements: any[] = [];
      const expenseDao = createExpenseDao({
        getStored: (k, d) => (k in expStore ? expStore[k] : d),
        setStored: (k, v) => {
          expStore[k] = v;
        },
        initialExpenses: [],
        getCurrentBranchId: () => 'BR-1',
        getCurrentCompanyId: () => 'COMP-1',
        getBranches: () => [],
        isCompanyInTenantScope: () => true,
        isRecordInBranchScope: () => true,
        getSessionUser: () => ({ id: 'CASH-1', name: 'Alice', role: 'Cashier' } as any),
        isSupervisorOrAbove: (r) => r === 'Manager' || r === 'Supervisor',
        generateUUID: () => 'EXP-REG-1',
        getCashLogs: () => cashLogs,
        addCashLog: (entry) => {
          cashLogs.push(entry);
          return entry;
        },
        getMovements: () => movements,
        addMovement: (entry) => {
          movements.push(entry);
          return entry;
        },
        getShiftId: (s, d, b) => `${s}_${d}_${b}`,
        enqueueSync: () => {},
        notifyExpenseChanged: () => {},
        notifyListeners: () => {},
      });

      const exp = expenseDao.addExpense({
        date: '2026-11-25',
        timestamp: new Date().toISOString(),
        category: 'Supplies',
        amount: 18,
        paymentMethod: 'Cash',
        staffId: 'CASH-1',
        staffName: 'Alice',
        description: 'Thermal rolls',
      } as any);
      assert.equal(exp.status, 'pending_supervisor');
      assert.equal(cashLogs.length, 1);

      const rejected = expenseDao.rejectExpense(
        exp.id,
        { id: 'MGR-1', name: 'Bob', role: 'Manager' } as any,
        'Duplicate'
      );
      assert.equal(rejected, true);
      assert.equal(cashLogs.length, 2, 'Rejecting cash expense must log reversal');
      assert.equal(movements.length, 1, 'Rejecting cash expense must record reversal movement');

      const staleMesh = expenseDao.addExpense(
        { ...exp, status: 'pending_supervisor', fromMesh: true } as any,
        { fromSync: true }
      );
      assert.equal(staleMesh.status, 'rejected', 'Finalized status must resist stale pending packets');
    },
  },
  {
    name: 'Phase 4A — Checkout-Safe PWA Update Controller never interrupts active POS cart',
    run: async () => {
      let checkoutBusy = true;
      let appliedCount = 0;
      let pendingTimer: (() => void) | null = null;

      const ctrl = createPWAUpdateController({
        isCheckoutActive: () => checkoutBusy,
        triggerUpdateSW: async () => {
          appliedCount += 1;
        },
        checkRegistrationUpdate: async () => {},
        onReloadFallback: () => {},
        setTimer: (fn) => {
          pendingTimer = fn;
          return 1 as any;
        },
        clearTimer: () => {
          pendingTimer = null;
        },
      });

      ctrl.notifyNeedRefresh();
      assert.equal(ctrl.getState().updateAvailable, true);
      assert.equal(appliedCount, 0);

      const req = await ctrl.requestApplyUpdate();
      assert.equal(req, 'queued', 'Update during active cart must queue instead of reloading');
      assert.equal(appliedCount, 0);

      checkoutBusy = false;
      ctrl.refreshCheckoutStatus();
      assert.ok(pendingTimer !== null);

      // New customer starts scanning before timer fires -> cancel auto-apply
      checkoutBusy = true;
      ctrl.refreshCheckoutStatus();
      assert.equal(pendingTimer, null);

      // Cart clears and remains idle -> applies cleanly
      checkoutBusy = false;
      ctrl.refreshCheckoutStatus();
      assert.ok(pendingTimer !== null);
      pendingTimer!();
      await Promise.resolve();
      assert.equal(appliedCount, 1);

      assert.equal(isChunkLoadErrorMessage('Failed to fetch dynamically imported module'), true);
      assert.equal(isChunkLoadErrorMessage('Generic network error'), false);
    },
  },
  {
    name: 'Phase 4B — Sync Resilience (Jitter, Permanent DLQ Classifier, Circuit Breaker, Cross-Tab Lock)',
    run: async () => {
      assert.equal(computeJitteredBackoffMs(3, { baseMs: 1000, jitterRatio: 0.25, rng: () => 0 }), 3000);
      assert.equal(computeJitteredBackoffMs(3, { baseMs: 1000, jitterRatio: 0.25, rng: () => 1 }), 5000);
      assert.equal(
        computeJitteredBackoffMs(20, { baseMs: 1000, maxMs: 300000, jitterRatio: 0, rng: () => 0.5 }),
        300000
      );

      assert.equal(classifySyncError('MASTER_SHEET_WRITE_BLOCKED: tenant leak'), 'PERMANENT');
      assert.equal(classifySyncError('Cloud proxy returned HTTP 403'), 'PERMANENT');
      assert.equal(classifySyncError('Cloud sync timed out (55s)'), 'TRANSIENT');
      assert.equal(classifySyncError('HTTP 503 Service Unavailable'), 'TRANSIENT');

      const cb = new SyncCircuitBreaker({
        failureThreshold: 3,
        baseCooldownMs: 30_000,
        maxCooldownMs: 120_000,
        rng: () => 0.5,
      });
      const t0 = 1_000_000;
      assert.equal(cb.recordTransientFailure('err1', t0), 'CLOSED');
      assert.equal(cb.recordTransientFailure('err2', t0 + 1000), 'CLOSED');
      assert.equal(cb.recordTransientFailure('err3', t0 + 2000), 'OPEN');
      assert.equal(cb.canAttempt(t0 + 5000), false);
      assert.equal(cb.canAttempt(t0 + 35_000), true);
      assert.equal(cb.canAttempt(t0 + 35_001), false);
      cb.recordTransientFailure('probe fail', t0 + 36_000);
      assert.equal(cb.getSnapshot(t0 + 36_000).cooldownMs, 60_000);
      cb.recordSuccess();
      assert.equal(cb.getSnapshot(t0 + 40_000).state, 'CLOSED');

      const memLS: Record<string, string> = {};
      (globalThis as any).localStorage = {
        getItem: (k: string) => (k in memLS ? memLS[k] : null),
        setItem: (k: string, v: string) => {
          memLS[k] = v;
        },
        removeItem: (k: string) => {
          delete memLS[k];
        },
      };
      memLS['saimetric_lock_reg_comp'] = JSON.stringify({
        owner: 'peer_tab',
        expiresAt: Date.now() + 60_000,
      });
      const blocked = await withCrossTabSyncLock('reg_comp', async () => 'RAN', 'SKIPPED');
      assert.equal(blocked.acquired, false);

      memLS['saimetric_lock_reg_comp'] = JSON.stringify({
        owner: 'peer_tab',
        expiresAt: Date.now() - 1000,
      });
      const acquired = await withCrossTabSyncLock('reg_comp', async () => 'RAN', 'SKIPPED');
      assert.equal(acquired.acquired, true);
      assert.equal(acquired.result, 'RAN');
      assert.equal(memLS['saimetric_lock_reg_comp'], undefined);
    },
  },
  {
    name: 'Inventory Phase 1/2 — 4-decimal unit cost precision & bidirectional GRV Line-Total-First / Unit-Cost-First math',
    run: () => {
      assert.equal(roundUnitCost(1 / 24), 0.0417);
      assert.equal(formatUnitCost(0.0417), '0.0417');
      assert.equal(formatUnitCost(1.5), '1.50');
      assert.equal(formatUnitCost(0.3333), '0.3333');
      assert.equal(formatUnitCost(0), '0.00');

      // Line-Total-First: 3 cases x 24 units = 72 units, exact supplier line total $10.00
      const ltMode = computeGrvLineCosting({
        receiveAs: 'Cases',
        qty: 3,
        unitsPerCase: 24,
        costEntryMode: 'LINE_TOTAL',
        enteredLineTotal: 10.0,
      });
      assert.equal(ltMode.totalUnits, 72);
      assert.equal(ltMode.lineTotalCents, 1000);
      assert.equal(ltMode.lineTotal, 10);
      assert.equal(ltMode.costPerCase, 3.3333);
      assert.equal(ltMode.costPerUnit, 0.1389);

      // Unit-Cost-First: 120 loose units @ $0.0417/unit => $5.004 -> 500 cents
      const ucMode = computeGrvLineCosting({
        receiveAs: 'Singles',
        qty: 120,
        unitsPerCase: 24,
        costEntryMode: 'UNIT_COST',
        enteredUnitOrCaseCost: 0.0417,
      });
      assert.equal(ucMode.totalUnits, 120);
      assert.equal(ucMode.costPerUnit, 0.0417);
      assert.equal(ucMode.lineTotalCents, 500);
      assert.equal(ucMode.lineTotal, 5);

      // Variant prepacks in Line-Total-First mode: 5 packs of 6 = 30 units for $11.00
      const varMode = computeGrvLineCosting({
        receiveAs: 'Variant',
        qty: 5,
        unitsPerCase: 24,
        variantUnitsPerPack: 6,
        costEntryMode: 'LINE_TOTAL',
        enteredLineTotal: 11.0,
      });
      assert.equal(varMode.totalUnits, 30);
      assert.equal(varMode.lineTotalCents, 1100);
      assert.equal(varMode.costPerUnit, 0.3667);
    },
  },
  {
    name: 'Inventory Phase 1/2 — stockValueCents zero-penny GL reconciliation across receipts, sales, returns, and negative stock',
    run: () => {
      // Receive 3 cases x 24 = 72 units for $10.00 + $1.00 allocated landed cost = 1100 cents exact
      const receipt = applyReceiptToValuePool({
        prevTotalUnits: 0,
        prevStockValueCents: 0,
        prevAvgUnitCost: 0,
        unitsPerCase: 24,
        receivedUnits: 72,
        receivedTotalCents: 1100,
      });
      assert.equal(receipt.newTotalUnits, 72);
      assert.equal(receipt.stockValueCents, 1100);
      assert.equal(receipt.averageCostPerUnit, 0.1528);

      // Sell in arbitrary uneven chunks (7, 13, 19, 11, 22) summing to 72 units -> COGS must sum to EXACTLY 1100 cents and pool -> 0
      let units = receipt.newTotalUnits;
      let poolCents = receipt.stockValueCents;
      let totalCogsCents = 0;
      for (const sold of [7, 13, 19, 11, 22]) {
        const out = applyOutflowToValuePool({
          prevTotalUnits: units,
          prevStockValueCents: poolCents,
          prevAvgUnitCost: receipt.averageCostPerUnit,
          deductedUnits: sold,
        });
        totalCogsCents += out.cogsCents;
        units = out.newTotalUnits;
        poolCents = out.stockValueCents;
      }
      assert.equal(units, 0);
      assert.equal(poolCents, 0);
      assert.equal(totalCogsCents, 1100, 'Sum of COGS cents across full depletion must match received GL cents to the exact penny');

      // Return 5 units at MWAC, then sell them back -> pool returns cleanly to 0
      const ret = applyReturnToValuePool({
        prevTotalUnits: units,
        prevStockValueCents: poolCents,
        prevAvgUnitCost: receipt.averageCostPerUnit,
        returnedUnits: 5,
      });
      assert.equal(ret.newTotalUnits, 5);
      assert.equal(ret.stockValueCents, Math.round(5 * receipt.averageCostPerUnit * 100));
      const outAfterReturn = applyOutflowToValuePool({
        prevTotalUnits: ret.newTotalUnits,
        prevStockValueCents: ret.stockValueCents,
        prevAvgUnitCost: receipt.averageCostPerUnit,
        deductedUnits: 5,
      });
      assert.equal(outAfterReturn.newTotalUnits, 0);
      assert.equal(outAfterReturn.stockValueCents, 0);
      assert.equal(outAfterReturn.cogsCents, ret.stockValueCents);

      // Negative stock clearance: -10 units on hand, receive 24 units for $10.00 (1000 cents)
      // 14 positive units remain with proportional pool value = round(1000 * 14 / 24) = 583 cents, MWAC = $0.4164
      const negRec = applyReceiptToValuePool({
        prevTotalUnits: -10,
        prevStockValueCents: 0,
        prevAvgUnitCost: 0,
        unitsPerCase: 24,
        receivedUnits: 24,
        receivedTotalCents: 1000,
      });
      assert.equal(negRec.newTotalUnits, 14);
      assert.equal(negRec.stockValueCents, 583);
      assert.equal(negRec.latestCostPerUnit, 0.4167);
      assert.equal(negRec.averageCostPerUnit, 0.4164);

      // Canonical decomposition invariant: negative stock always keeps stockCases === 0
      const negDecomp = decomposeStockUnits(-10, 24);
      assert.equal(negDecomp.stockCases, 0);
      assert.equal(negDecomp.stockSingles, -10);
      assert.equal(negDecomp.totalUnits, -10);

      // Portfolio valuation honors exact stockValueCents and isolates negative SKUs
      const portfolio = computePortfolioValuation([
        {
          itemId: 'SKU-A',
          unitsPerCase: 24,
          totalUnits: 72,
          stockCases: 3,
          stockSingles: 0,
          averageCostPerUnit: 0.1389,
          stockValueCents: 1000, // exact $10.00 (whereas 72 * 0.1389 = $10.0008)
          sellPriceUnit: 0.25,
        },
        {
          itemId: 'SKU-NEG',
          unitsPerCase: 12,
          totalUnits: -5,
          stockCases: 0,
          stockSingles: -5,
          averageCostPerUnit: 1.0,
          stockValueCents: 0,
          sellPriceUnit: 1.5,
        },
      ]);
      assert.equal(computeItemValuationCents({ totalUnits: 72, unitsPerCase: 24, stockValueCents: 1000, averageCostPerUnit: 0.1389 }), 1000);
      assert.equal(portfolio.totalValuationCents, 1000);
      assert.equal(portfolio.totalValuationDollars, 10);
      assert.equal(portfolio.negativeSkuCount, 1);
      assert.equal(portfolio.negativeTotalUnits, -5);
      assert.equal(normalizeStockFields({ stockCases: 2, stockSingles: 5, unitsPerCase: 12 }).totalUnits, 29);
    },
  },
  {
    name: 'Inventory Phase 3–6 — Unified reorder-point parity, POS Product normalization, costResolver negative safety & multi-receipt MWAC',
    run: () => {
      // 1. Bulk case item: 5 cases x 24 = 120 units (0 loose singles), reorderLevelCases=2 (48u), reorderLevelUnits=10
      const bulkHealthy = {
        unitsPerCase: 24,
        stockCases: 5,
        stockSingles: 0,
        totalUnits: 120,
        reorderLevelCases: 2,
        reorderLevelUnits: 10,
      };
      assert.equal(computeReorderPointTotalUnits(bulkHealthy), 48);
      assert.equal(isItemBelowReorderPoint(bulkHealthy), false, '5 full cases (0 singles) must NOT be flagged low stock');

      // Boundary checks: <= 48 is low, 49 is optimal
      assert.equal(isItemBelowReorderPoint({ ...bulkHealthy, stockCases: 2, stockSingles: 0, totalUnits: 48 }), true);
      assert.equal(isItemBelowReorderPoint({ ...bulkHealthy, stockCases: 2, stockSingles: 1, totalUnits: 49 }), false);

      // Single-unit item: unitsPerCase=1, reorderLevelUnits=10
      const singleItem = { unitsPerCase: 1, stockCases: 0, stockSingles: 10, totalUnits: 10, reorderLevelCases: 2, reorderLevelUnits: 10 };
      assert.equal(computeReorderPointTotalUnits(singleItem), 10);
      assert.equal(isItemBelowReorderPoint(singleItem), true);
      assert.equal(isItemBelowReorderPoint({ ...singleItem, stockSingles: 11, totalUnits: 11 }), false);

      // Negative stock is ALWAYS below reorder point even if reorder thresholds are 0
      assert.equal(
        isItemBelowReorderPoint({ unitsPerCase: 24, stockCases: 0, stockSingles: -3, totalUnits: -3, reorderLevelCases: 0, reorderLevelUnits: 0 }),
        true
      );

      // POS Product case-variant shape (stockQuantity === stockCases) must NOT double-count via normalizeStockFields
      const posCaseProduct = {
        id: 'SKU-CASE-CASE',
        unitsPerCase: 24,
        stockQuantity: 2, // cases
        stockCases: 2,
        stockSingles: 0,
        totalUnits: 48,
        reorderLevelCases: 2,
        reorderLevelUnits: 10,
      };
      assert.equal(normalizeStockFields(posCaseProduct).totalUnits, 48);
      assert.equal(isItemBelowReorderPoint(posCaseProduct), true);

      // 2. costResolver negative stock safety & 4-decimal MWAC preservation
      const invItem: any = {
        itemId: 'ITM-NEG-1',
        itemName: 'Sugar 2kg',
        sku: 'SUG-2KG',
        category: 'Groceries',
        unitsPerCase: 24,
        stockCases: 0,
        stockSingles: -5,
        totalUnits: -5,
        costPerUnit: 0.1389,
        averageCostPerUnit: 0.1389,
        latestCostPerUnit: 0.1458,
        costPerCase: 3.3336,
        averageCostPerCase: 3.3336,
        latestCostPerCase: 3.4992,
        sellPriceUnit: 0.25,
        sellPriceCase: 6.0,
        reorderLevelCases: 2,
        reorderLevelUnits: 10,
      };

      const resolvedUnit = resolveItemCost({ id: 'ITM-NEG-1-UNIT', name: 'Sugar 2kg Each', quantity: 1, unitPrice: 0.25 }, [invItem], []);
      assert.equal(resolvedUnit.currentStock, -5);
      assert.equal(resolvedUnit.stockStatus, 'Out of Stock');
      assert.equal(resolvedUnit.avgCost, 0.1389, 'costResolver must preserve 4-decimal MWAC without 2-decimal truncation');

      const resolvedCase = resolveItemCost({ id: 'ITM-NEG-1-CASE', name: 'Sugar 2kg Case', quantity: 1, unitPrice: 6.0 }, [invItem], []);
      assert.equal(resolvedCase.itemType, 'case');
      assert.equal(resolvedCase.currentStock, 0, 'Negative totalUnits must yield 0 full cases, never -1');
      assert.equal(resolvedCase.stockStatus, 'Out of Stock');
      assert.equal(resolvedCase.avgCost, 3.3336);

      // 3. Multi-receipt MWAC + partial sale + second receipt + stocktake GL reconciliation
      // Receipt 1: 36 units for $10.00 (1000 cents)
      const r1 = applyReceiptToValuePool({
        prevTotalUnits: 0,
        prevStockValueCents: 0,
        prevAvgUnitCost: 0,
        unitsPerCase: 12,
        receivedUnits: 36,
        receivedTotalCents: 1000,
      });
      // Sell 10 units -> COGS = round(1000 * 10 / 36) = 278 cents, remaining pool = 722 cents for 26 units
      const s1 = applyOutflowToValuePool({
        prevTotalUnits: r1.newTotalUnits,
        prevStockValueCents: r1.stockValueCents,
        prevAvgUnitCost: r1.averageCostPerUnit,
        deductedUnits: 10,
      });
      assert.equal(s1.cogsCents, 278);
      assert.equal(s1.stockValueCents, 722);

      // Receipt 2: 24 units for $9.00 (900 cents) -> 50 units, pool = 1622 cents exact, MWAC = $0.3244
      const r2 = applyReceiptToValuePool({
        prevTotalUnits: s1.newTotalUnits,
        prevStockValueCents: s1.stockValueCents,
        prevAvgUnitCost: r1.averageCostPerUnit,
        unitsPerCase: 12,
        receivedUnits: 24,
        receivedTotalCents: 900,
      });
      assert.equal(r2.newTotalUnits, 50);
      assert.equal(r2.stockValueCents, 1622);
      assert.equal(r2.averageCostPerUnit, 0.3244);

      // Stocktake system cost matches exact pool cents ($16.22), and full depletion reconciles total GL (1000 + 900 = 1900 cents)
      const systemValCents = computeItemValuationCents({
        totalUnits: r2.newTotalUnits,
        unitsPerCase: 12,
        stockValueCents: r2.stockValueCents,
        averageCostPerUnit: r2.averageCostPerUnit,
      });
      assert.equal(systemValCents, 1622);
      const s2 = applyOutflowToValuePool({
        prevTotalUnits: r2.newTotalUnits,
        prevStockValueCents: r2.stockValueCents,
        prevAvgUnitCost: r2.averageCostPerUnit,
        deductedUnits: 50,
      });
      assert.equal(s1.cogsCents + s2.cogsCents, 1900, 'Multi-receipt cumulative COGS must equal cumulative GRV GL cents to the exact penny');
    },
  },
  {
    name: 'Blind Till Security — Cashiers only see their last 5 invoices and targeted older-invoice lookups return only referenced receipts',
    run: () => {
      const cashier: any = { id: 'CASH-1', name: 'Tendai Moyo', role: 'Cashier' };
      const baseTime = new Date('2026-11-27T08:00:00Z').getTime();
      const sales: any[] = [];
      // 12 invoices by Tendai Moyo (oldest #1 .. newest #12)
      for (let i = 1; i <= 12; i++) {
        sales.push({
          id: `INV-HQ-00${String(i).padStart(2, '0')}`,
          date: '2026-11-27',
          timestamp: new Date(baseTime + i * 60_000).toISOString(),
          staffId: 'CASH-1',
          staffName: 'Tendai Moyo',
          customerName: i === 2 ? 'Grace Chikwanda' : 'Walk-in Customer',
          customerPhone: i === 2 ? '0772998877' : '',
          paymentMethod: 'Cash',
          paymentReference: i === 3 ? 'ECOCASH-REF-7788' : undefined,
          total: 10 + i,
          status: 'Paid',
        });
      }
      // 3 invoices by another cashier (should never appear in Tendai's default last 5)
      for (let j = 13; j <= 15; j++) {
        sales.push({
          id: `INV-HQ-00${j}`,
          date: '2026-11-27',
          timestamp: new Date(baseTime + j * 60_000).toISOString(),
          staffId: 'CASH-2',
          staffName: 'Nyasha Dube',
          customerName: 'Walk-in Customer',
          paymentMethod: 'Cash',
          total: 25,
          status: 'Paid',
        });
      }

      // 1. Default view (empty query) -> ONLY Tendai's 5 newest invoices (#12..#8)
      const recent = filterCashierVisibleInvoices(sales, cashier, '');
      assert.equal(recent.mode, 'recent_5');
      assert.deepEqual(
        recent.invoices.map((s) => s.id),
        ['INV-HQ-0012', 'INV-HQ-0011', 'INV-HQ-0010', 'INV-HQ-0009', 'INV-HQ-0008']
      );

      // 2. Exact older invoice number lookup -> ONLY that single referenced invoice (#0004)
      const byExactId = filterCashierVisibleInvoices(sales, cashier, 'INV-HQ-0004');
      assert.equal(byExactId.mode, 'exact_match');
      assert.deepEqual(byExactId.invoices.map((s) => s.id), ['INV-HQ-0004']);

      // 3. Suffix lookup (#0004) -> ONLY that single referenced invoice
      const bySuffix = filterCashierVisibleInvoices(sales, cashier, '#0004');
      assert.equal(bySuffix.mode, 'exact_match');
      assert.deepEqual(bySuffix.invoices.map((s) => s.id), ['INV-HQ-0004']);

      // 4. Payment reference lookup -> ONLY that referenced invoice (#0003)
      const byRef = filterCashierVisibleInvoices(sales, cashier, 'ECOCASH-REF-7788');
      assert.equal(byRef.mode, 'exact_match');
      assert.deepEqual(byRef.invoices.map((s) => s.id), ['INV-HQ-0003']);

      // 5. Named customer & phone lookup -> ONLY Grace Chikwanda's older invoice (#0002)
      const byCustomer = filterCashierVisibleInvoices(sales, cashier, 'Grace Chikwanda');
      assert.equal(byCustomer.mode, 'exact_match');
      assert.deepEqual(byCustomer.invoices.map((s) => s.id), ['INV-HQ-0002']);

      const byPhone = filterCashierVisibleInvoices(sales, cashier, '0772998877');
      assert.equal(byPhone.mode, 'exact_match');
      assert.deepEqual(byPhone.invoices.map((s) => s.id), ['INV-HQ-0002']);

      // 6. Anti-loophole guards: short queries, generic Walk-in/Cash/year queries, or cashier's own name must NOT dump shift invoices
      assert.equal(filterCashierVisibleInvoices(sales, cashier, '00').mode, 'query_too_short');
      assert.equal(filterCashierVisibleInvoices(sales, cashier, '00').invoices.length, 0);
      assert.equal(filterCashierVisibleInvoices(sales, cashier, 'Walk-in').mode, 'query_too_broad');
      assert.equal(filterCashierVisibleInvoices(sales, cashier, 'Walk-in').invoices.length, 0);
      assert.equal(filterCashierVisibleInvoices(sales, cashier, 'Cash').mode, 'query_too_broad');
      assert.equal(filterCashierVisibleInvoices(sales, cashier, 'Tendai').mode, 'query_too_broad');
      assert.equal(filterCashierVisibleInvoices(sales, cashier, 'Tendai Moyo').mode, 'query_too_broad');
    },
  },
  {
    name: 'Purchase Order Printing — 58mm thermal & A4 outputs render edited descriptions cleanly without Master Ref clutter',
    run: async () => {
      const samplePo: any = {
        id: 'PO-HQ-2026-0007',
        poNumber: 'PO-HQ-2026-0007',
        company_id: 'COMP-001',
        branch_id: 'BR-MAIN',
        branchName: 'Main Store',
        supplierName: 'Delta Beverages',
        orderDate: '2026-11-27',
        expectedDeliveryDate: '2026-11-30',
        paymentTerms: 'COD',
        status: 'APPROVED',
        subtotal: 120,
        taxPercent: 0,
        taxAmount: 0,
        grandTotal: 120,
        totalCases: 10,
        totalUnits: 60,
        createdByName: 'Procurement Clerk',
        approvedByName: 'Store Manager',
        createdAt: '2026-11-27T08:00:00Z',
        lines: [
          {
            lineId: 'POL-1',
            itemId: 'ITM-BH-2L',
            code: 'BH-2L',
            masterDescription: 'Bally House 2L Assorted Original Master Name',
            poDescription: 'Bally House 2L Orange Flavour',
            orderCases: 10,
            orderSingles: 0,
            unitsPerCase: 6,
            totalUnits: 60,
            unitCost: 2.0,
            caseCost: 12.0,
            lineTotal: 120.0,
          },
        ],
      };

      const a4Html = buildPurchaseOrderA4Html(samplePo);
      assert.ok(a4Html.includes('Bally House 2L Orange Flavour'), 'A4 PO must include edited PO description');
      assert.ok(!a4Html.includes('Master Ref'), 'A4 PO must not display Master Ref label');
      assert.ok(
        !a4Html.includes('Bally House 2L Assorted Original Master Name'),
        'A4 PO must not display original masterDescription when edited'
      );

      const thermalHtml = buildPurchaseOrderThermal58mmHtml(samplePo, '58mm');
      assert.ok(thermalHtml.includes('58mm'), '58mm thermal PO must configure 58mm page width');
      assert.ok(thermalHtml.includes('PO-HQ-2026-0007'), '58mm thermal PO must include PO number');
      assert.ok(thermalHtml.includes('Bally House 2L Orange Flavour'), '58mm thermal PO must include edited description');
      assert.ok(thermalHtml.includes('[Cases]'), '58mm thermal PO must show pack type (Cases)');
      assert.ok(!thermalHtml.includes('BH-2L'), '58mm thermal PO must replace SKU code with pack type');
      assert.ok(!thermalHtml.includes('Items / Qty'), '58mm thermal PO must not show Total Quantity at bottom');
      assert.ok(!thermalHtml.includes('Total Qty'), '58mm thermal PO must not show Total Qty at bottom');
      assert.ok(thermalHtml.includes('$120.00'), '58mm thermal PO must include grand total');
      assert.ok(!thermalHtml.includes('Master Ref'), '58mm thermal PO must not display Master Ref');
      assert.ok(
        !thermalHtml.includes('Bally House 2L Assorted Original Master Name'),
        '58mm thermal PO must not display original masterDescription when edited'
      );

      // Verify Opal Washing Powder 2kg singles calculation fix (5 singles @ $3.45 with 8 u/cs === $17.25, NOT $2.16)
      const { computePurchaseOrderLine, resolveCatalogPoCosts } = await import(
        '../src/utils/purchaseOrderMath'
      );
      const opalSingles = computePurchaseOrderLine({
        orderAs: 'Singles',
        qty: 5,
        unitsPerCase: 8,
        costEntryMode: 'UNIT_COST',
        enteredPackCost: 3.45,
        enteredLineTotal: 0,
      });
      assert.equal(opalSingles.orderCases, 0);
      assert.equal(opalSingles.orderSingles, 5);
      assert.equal(opalSingles.totalUnits, 5);
      assert.equal(opalSingles.unitCost, 3.45);
      assert.equal(opalSingles.caseCost, 27.6);
      assert.equal(opalSingles.lineTotal, 17.25);

      // Verify Line-Total-First on Singles
      const opalLineTotal = computePurchaseOrderLine({
        orderAs: 'Singles',
        qty: 5,
        unitsPerCase: 8,
        costEntryMode: 'LINE_TOTAL',
        enteredPackCost: 0,
        enteredLineTotal: 17.25,
      });
      assert.equal(opalLineTotal.unitCost, 3.45);
      assert.equal(opalLineTotal.caseCost, 27.6);
      assert.equal(opalLineTotal.lineTotal, 17.25);

      // Verify legacy corrupted catalog item (costPerCase === costPerUnit on 8 u/cs item) self-heals
      const healedCatalog = resolveCatalogPoCosts({
        unitsPerCase: 8,
        costPerUnit: 3.45,
        costPerCase: 3.45,
      });
      assert.equal(healedCatalog.unitCost, 3.45);
      assert.equal(healedCatalog.caseCost, 27.6);

      // Verify 58mm thermal singles line shows [Singles] and omits SKU code & Total Quantity
      const singlesPo: any = {
        ...samplePo,
        poNumber: 'PO-SAIH-20261127-477',
        subtotal: 17.25,
        grandTotal: 17.25,
        totalCases: 0,
        totalUnits: 5,
        lines: [
          {
            lineId: 'POL-OPAL',
            itemId: 'SIMA-0341',
            code: 'SIMA-0341',
            masterDescription: 'Washing Powder Opal 2kg',
            poDescription: 'Washing Powder Opal 2kg',
            orderAs: 'Singles',
            orderCases: 0,
            orderSingles: 5,
            unitsPerCase: 8,
            totalUnits: 5,
            unitCost: 3.45,
            caseCost: 27.6,
            lineTotal: 17.25,
          },
        ],
      };
      const singles58 = buildPurchaseOrderThermal58mmHtml(singlesPo, '58mm');
      assert.ok(singles58.includes('[Singles]'), '58mm singles PO must display [Singles] pack type');
      assert.ok(!singles58.includes('SIMA-0341'), '58mm singles PO must not show SKU code');
      assert.ok(singles58.includes('$17.25'), '58mm singles PO must display $17.25 line total');
      const singlesA4 = buildPurchaseOrderA4Html(singlesPo);
      assert.ok(singlesA4.includes('$3.45/u'), 'A4 singles PO must display unit rate ($3.45/u)');
      assert.ok(singlesA4.includes('$17.25'), 'A4 singles PO must display $17.25 line total');
    },
  },
  {
    name: '11. Local Hub Identity Reconciliation & Synthetic HUB_INFO Guard',
    run: async () => {
      const {
        isSyntheticBranchHubId,
        resolveAuthoritativeHubId,
        reconcileHubIdentityDecision,
      } = await import('../src/services/sync/hubIdentityReconciler');

      // 11a: Synthetic HUB-<branchId> vs cryptographic hardware Hub ID
      assert.equal(isSyntheticBranchHubId('HUB-SAI-HQ-01', 'SAI-HQ-01'), true);
      assert.equal(isSyntheticBranchHubId('HUB-BR-MAIN', 'BR-MAIN'), true);
      assert.equal(isSyntheticBranchHubId('HUB-92B1A869BBC5', 'SAI-HQ-01'), false);

      // 11b: Verified AUTH_OK.hubId must never be overwritten by legacy HUB_INFO.hub_id
      const resolved = resolveAuthoritativeHubId({
        authenticatedHubId: 'HUB-92B1A869BBC5',
        activeHubId: 'HUB-92B1A869BBC5',
        incomingHubInfoId: 'HUB-SAI-HQ-01',
        incomingBranchId: 'SAI-HQ-01',
        activeBranchId: 'BR-MAIN',
        activeBranchCode: 'SAI-HQ-01',
        hasPairedProfileForAuthenticated: true,
      });
      assert.equal(resolved, 'HUB-92B1A869BBC5');

      // 11c: Mutually authenticated Hub matching active tenant or branch alias reconciles without isolation
      const authReconcileAlias = reconcileHubIdentityDecision({
        hubBranchId: 'SAI-HQ-01',
        hubBranchName: 'Headquarters',
        hubTenantId: 'COMP-001',
        activeBranchId: 'BR-MAIN',
        activeTenantId: 'COMP-001',
        isMutuallyAuthenticated: true,
      });
      assert.equal(authReconcileAlias.shouldIsolate, false);
      assert.equal(authReconcileAlias.reconciledBranchId, 'SAI-HQ-01');

      const authReconcileSameTenant = reconcileHubIdentityDecision({
        hubBranchId: 'BR-EAST-02',
        hubBranchName: 'East Branch',
        hubTenantId: 'COMP-001',
        activeBranchId: 'BR-MAIN',
        activeTenantId: 'COMP-001',
        isMutuallyAuthenticated: true,
      });
      assert.equal(authReconcileSameTenant.shouldIsolate, false);
      assert.equal(authReconcileSameTenant.reconciledBranchId, 'BR-EAST-02');

      // 11d: Unauthenticated wrong-branch Hub MUST isolate into Cloud-Only Mode
      const unauthWrongBranch = reconcileHubIdentityDecision({
        hubBranchId: 'BR-OTHER-99',
        hubTenantId: 'COMP-001',
        activeBranchId: 'BR-MAIN',
        activeTenantId: 'COMP-001',
        isMutuallyAuthenticated: false,
      });
      assert.equal(unauthWrongBranch.shouldIsolate, true);

      // 11e: Wrong-branch AND wrong-tenant Hub MUST isolate even if authenticated
      const wrongTenantAndBranch = reconcileHubIdentityDecision({
        hubBranchId: 'BR-FOREIGN-01',
        hubTenantId: 'COMP-999',
        activeBranchId: 'BR-MAIN',
        activeTenantId: 'COMP-001',
        isMutuallyAuthenticated: true,
      });
      assert.equal(wrongTenantAndBranch.shouldIsolate, true);
    },
  },
  {
    name: '12. Inventory Valuation Self-Healing Guards (Case-in-Unit Cost, Stale Value Pools & Audit Delta)',
    run: async () => {
      const {
        resolveItemValuationUnitCost,
        resolveItemStockValueCents,
        computePortfolioValuation,
        analyzeItemValuation,
      } = await import('../src/utils/inventoryMath');

      // 12a: Stale averageCostPerUnit holding full caseCost ($12) on 24 u/cs item with valid costPerUnit ($0.50)
      const staleAvgItem = {
        itemId: 'FIZZ-001',
        itemName: 'Fizzer Sweets',
        unitsPerCase: 24,
        stockCases: 10,
        stockSingles: 0,
        totalUnits: 240,
        costPerCase: 12.0,
        costPerUnit: 0.5,
        averageCostPerUnit: 12.0, // Corrupted legacy MWAC!
        sellPriceUnit: 0.75,
      };
      assert.equal(resolveItemValuationUnitCost(staleAvgItem), 0.5);
      assert.equal(resolveItemStockValueCents(staleAvgItem), 12000); // $120.00, NOT $2,880.00!
      const auditA = analyzeItemValuation(staleAvgItem);
      assert.equal(auditA.healed, true);
      assert.equal(auditA.mwacValuationDollars, 120);
      assert.equal(auditA.legacyCaseSingleDollars, 120);
      assert.equal(auditA.deltaFromLegacyDollars, 0);

      // 12b: Both costPerUnit AND averageCostPerUnit accidentally equal costPerCase ($12) above sellPriceUnit ($0.75)
      const bothCaseInUnit = {
        itemId: 'FIZZ-002',
        itemName: 'Bubble Gum Jar',
        unitsPerCase: 24,
        stockCases: 5,
        stockSingles: 0,
        totalUnits: 120,
        costPerCase: 12.0,
        costPerUnit: 12.0,
        averageCostPerUnit: 12.0,
        sellPriceUnit: 0.75,
      };
      assert.equal(resolveItemValuationUnitCost(bothCaseInUnit), 0.5);
      assert.equal(resolveItemStockValueCents(bothCaseInUnit), 6000); // $60.00, NOT $1,440.00!

      // 12c: Opal Washing Powder 2kg (single price $3.45 in both costPerCase & costPerUnit, sellPrice $4.50) stays $3.45/u
      const opalItem = {
        itemId: 'SIMA-0341',
        itemName: 'Washing Powder Opal 2kg',
        unitsPerCase: 8,
        stockCases: 0,
        stockSingles: 5,
        totalUnits: 5,
        costPerCase: 3.45,
        costPerUnit: 3.45,
        averageCostPerUnit: 3.45,
        sellPriceUnit: 4.5,
      };
      assert.equal(resolveItemValuationUnitCost(opalItem), 3.45);
      assert.equal(resolveItemStockValueCents(opalItem), 1725); // $17.25
      const auditOpal = analyzeItemValuation(opalItem);
      assert.ok(
        auditOpal.anomalies.some((m) => m.includes('Case Cost')),
        'Opal with costPerCase === costPerUnit on 8 u/cs must be flagged for operator review'
      );

      // 12d: Stale/desynced stockValueCents ($500 pool on 5 units @ $1.00) is rejected and healed to $5.00
      const stalePoolItem = {
        itemId: 'STALE-POOL',
        itemName: 'Bread',
        unitsPerCase: 1,
        stockCases: 0,
        stockSingles: 5,
        totalUnits: 5,
        costPerCase: 1.0,
        costPerUnit: 1.0,
        averageCostPerUnit: 1.0,
        stockValueCents: 50000, // Stale $500!
      };
      assert.equal(resolveItemStockValueCents(stalePoolItem), 500);
      assert.equal(analyzeItemValuation(stalePoolItem).healed, true);

      // 12e: Legitimate 4-decimal penny-dust value pool (3 units @ $3.3333 -> 1000 cents exact) is preserved
      const exactPoolItem = {
        itemId: 'EXACT-POOL',
        itemName: 'Cooking Oil 2L',
        unitsPerCase: 1,
        stockCases: 0,
        stockSingles: 3,
        totalUnits: 3,
        costPerUnit: 3.3333,
        averageCostPerUnit: 3.3333,
        stockValueCents: 1000,
      };
      assert.equal(resolveItemStockValueCents(exactPoolItem), 1000);

      // 12f: Portfolio aggregation combines all healed items accurately
      const portfolio = computePortfolioValuation([staleAvgItem, bothCaseInUnit, opalItem, stalePoolItem, exactPoolItem]);
      assert.equal(portfolio.totalValuationDollars, 212.25); // 120 + 60 + 17.25 + 5 + 10
    },
  },
  {
    name: '13. Stock Adjustment Maker-Checker RBAC, Owner PIN Authorization, Idempotent Sync Delta & Immutable Reversal',
    run: async () => {
      const {
        isStockAdjustmentOwner,
        canPrepareStockAdjustment,
        createStockAdjustmentRequest,
        approveStockAdjustment,
        reverseApprovedStockAdjustment,
        ingestMeshStockAdjustment,
        getRawStoredStockAdjustments,
      } = await import('../src/db/daos/stockAdjustmentDao');
      const { setStored, getRawStoredInventoryItems, getRawStoredStockMovements } = await import(
        '../src/db/roomDatabase'
      );

      // Clean test stores
      setStored(STORAGE_KEYS.STOCK_ADJUSTMENTS, []);
      setStored(STORAGE_KEYS.STOCK_MOVEMENTS, []);
      setStored(STORAGE_KEYS.EXPENSES, []);

      const cashier: any = { id: 'STF-CASH', name: 'Cashier Kim', role: 'Cashier', pin: '1111', active: true };
      const manager: any = { id: 'STF-MGR', name: 'Manager Sam', role: 'Manager', pin: '2222', active: true };
      const owner: any = { id: 'STF-OWN', name: 'Owner Alex', role: 'Owner', pin: '9999', active: true };
      setStored(STORAGE_KEYS.SALESPEOPLE, [cashier, manager, owner]);

      const seedItem: any = {
        itemId: 'SKU-ADJ-01',
        itemName: 'Cooking Oil 2L',
        sku: 'OIL-2L',
        category: 'Groceries',
        unitsPerCase: 12,
        stockCases: 2,
        stockSingles: 0,
        totalUnits: 24,
        costPerUnit: 2.5,
        averageCostPerUnit: 2.5,
        costPerCase: 30.0,
        sellPriceUnit: 3.5,
        sellPriceCase: 42.0,
        stockValueCents: 6000,
      };
      setStored(STORAGE_KEYS.INVENTORY_ITEMS, [seedItem]);

      // 13a: Strict role gates
      assert.equal(isStockAdjustmentOwner('Owner'), true);
      assert.equal(isStockAdjustmentOwner('Admin'), true);
      assert.equal(isStockAdjustmentOwner('Manager'), false);
      assert.equal(isStockAdjustmentOwner('Cashier'), false);
      assert.equal(canPrepareStockAdjustment('Manager'), true);
      assert.equal(canPrepareStockAdjustment('Supervisor'), true);
      assert.equal(canPrepareStockAdjustment('Cashier'), false);

      // 13b: Cashier blocked from creating adjustment
      const cashierAttempt = createStockAdjustmentRequest(
        {
          itemId: 'SKU-ADJ-01',
          entryMode: 'DELTA',
          direction: 'SUBTRACT',
          deltaCases: 0,
          deltaSingles: 2,
          reasonCode: 'DAMAGED_SPOILAGE',
          auditNote: 'Two broken bottles in backroom aisle',
        },
        cashier
      );
      assert.equal(cashierAttempt.success, false);

      // 13c: Manager prepares PENDING request — ZERO inventory mutation before Owner approval
      const mgrReq = createStockAdjustmentRequest(
        {
          itemId: 'SKU-ADJ-01',
          entryMode: 'DELTA',
          direction: 'SUBTRACT',
          deltaCases: 0,
          deltaSingles: 4,
          reasonCode: 'DAMAGED_SPOILAGE',
          auditNote: 'Four bottles leaked during unloading inspected by manager',
        },
        manager
      );
      assert.equal(mgrReq.success, true);
      assert.equal(mgrReq.record?.status, 'PENDING_OWNER_APPROVAL');
      assert.equal(
        getRawStoredInventoryItems().find((i) => i.itemId === 'SKU-ADJ-01')?.totalUnits,
        24,
        'Pending adjustment MUST NOT mutate inventory before Owner approval'
      );

      // 13d: Manager PIN rejected when trying to approve
      const mgrSelfApprove = approveStockAdjustment(mgrReq.record!.id, manager, '2222');
      assert.equal(mgrSelfApprove.success, false);
      assert.equal(getRawStoredInventoryItems().find((i) => i.itemId === 'SKU-ADJ-01')?.totalUnits, 24);

      // 13e: Owner PIN approves -> atomic -4u applied once (24u -> 20u = 1cs 8ea = 5000 cents)
      const ownerApprove = approveStockAdjustment(mgrReq.record!.id, owner, '9999');
      assert.equal(ownerApprove.success, true);
      assert.equal(ownerApprove.record?.status, 'APPROVED');
      const afterApprove = getRawStoredInventoryItems().find((i) => i.itemId === 'SKU-ADJ-01')!;
      assert.equal(afterApprove.totalUnits, 20);
      assert.equal(afterApprove.stockCases, 1);
      assert.equal(afterApprove.stockSingles, 8);
      assert.equal(afterApprove.stockValueCents, 5000);

      // 13f: Re-ingesting the same APPROVED adjustment (or stale PENDING) is strictly idempotent
      ingestMeshStockAdjustment({ ...ownerApprove.record!, status: 'PENDING_OWNER_APPROVAL' });
      assert.equal(
        getRawStoredStockAdjustments().find((r) => r.id === ownerApprove.record!.id)?.status,
        'APPROVED',
        'Finalized APPROVED status must never downgrade to PENDING'
      );
      ingestMeshStockAdjustment({ ...ownerApprove.record! });
      assert.equal(
        getRawStoredInventoryItems().find((i) => i.itemId === 'SKU-ADJ-01')?.totalUnits,
        20,
        'Re-ingesting same APPROVED adjustment must NOT double-deduct stock'
      );

      // 13g: Forged remote APPROVED packet from Cashier role is rejected
      const forgedIngested = ingestMeshStockAdjustment({
        id: 'ADJ-FORGED-REMOTE',
        itemId: 'SKU-ADJ-01',
        itemName: 'Cooking Oil 2L',
        deltaUnits: -10,
        status: 'APPROVED',
        approvedByRole: 'Cashier',
        createdByRole: 'Cashier',
      });
      assert.equal(forgedIngested, false);
      assert.equal(getRawStoredInventoryItems().find((i) => i.itemId === 'SKU-ADJ-01')?.totalUnits, 20);

      // 13h: Remote legitimate Owner APPROVED packet applies atomic delta (+2u -> 22u) once
      const remoteLegit = ingestMeshStockAdjustment({
        id: 'ADJ-REMOTE-OK-1',
        itemId: 'SKU-ADJ-01',
        itemName: 'Cooking Oil 2L',
        unitsPerCase: 12,
        entryMode: 'DELTA',
        direction: 'ADD',
        reasonCode: 'FOUND_STOCK',
        auditNote: 'Found two intact bottles in storeroom overflow bin',
        deltaCases: 0,
        deltaSingles: 2,
        deltaUnits: 2,
        submittedStockCases: 1,
        submittedStockSingles: 8,
        submittedTotalUnits: 20,
        mwacUnitCost: 2.5,
        valuationImpactUsd: 5.0,
        status: 'APPROVED',
        createdBy: 'STF-MGR',
        createdByName: 'Manager Sam',
        createdByRole: 'Manager',
        createdAt: new Date().toISOString(),
        approvedBy: 'STF-OWN',
        approvedByName: 'Owner Alex',
        approvedByRole: 'Owner',
        approvedAt: new Date().toISOString(),
        updatedAt: Date.now(),
      });
      assert.equal(remoteLegit, true);
      assert.equal(getRawStoredInventoryItems().find((i) => i.itemId === 'SKU-ADJ-01')?.totalUnits, 22);
      // Second arrival of identical remote packet must be a no-op
      ingestMeshStockAdjustment({
        id: 'ADJ-REMOTE-OK-1',
        itemId: 'SKU-ADJ-01',
        deltaUnits: 2,
        status: 'APPROVED',
        approvedByRole: 'Owner',
      });
      assert.equal(getRawStoredInventoryItems().find((i) => i.itemId === 'SKU-ADJ-01')?.totalUnits, 22);

      // 13i: Immutable Reversal posts offsetting entry (+4u -> 26u) without deleting original record
      const rev = reverseApprovedStockAdjustment(
        ownerApprove.record!.id,
        owner,
        '9999',
        'Original damaged bottles were actually supplier credit replacement'
      );
      assert.equal(rev.success, true);
      assert.equal(rev.record?.status, 'APPROVED');
      assert.equal(rev.record?.deltaUnits, 4);
      assert.equal(getRawStoredInventoryItems().find((i) => i.itemId === 'SKU-ADJ-01')?.totalUnits, 26);
      assert.ok(
        getRawStoredStockMovements().some((m) => m.referenceId === ownerApprove.record!.id),
        'Original approved StockMovement entry must remain in immutable ledger'
      );
    },
  },
  {
    name: '14. Hub OTA v4.2.7 Bundle — Isolated CommonJS Contract, Zero Sibling Requires & Manifest Integrity',
    run: async () => {
      const fs = await import('node:fs');
      const os = await import('node:os');
      const path = await import('node:path');
      const { createRequire } = await import('node:module');
      const cjsRequire = createRequire(import.meta.url);

      const manifestPath = path.join(process.cwd(), 'public', 'hub-ota', 'manifest.json');
      const pubKeyPath = path.join(process.cwd(), 'public', 'hub-ota', 'public-key.pem');
      assert.ok(fs.existsSync(manifestPath), 'public/hub-ota/manifest.json must exist');
      assert.ok(fs.existsSync(pubKeyPath), 'public/hub-ota/public-key.pem must exist');

      const pubKeyPem = fs.readFileSync(pubKeyPath, 'utf8');
      assert.ok(
        pubKeyPem.includes('MCowBQYDK2VwAyEA9i689lrmyLHU8FfsOK3hy4oO07oXRAEprSO97PJXc90='),
        'Pinned Ed25519 SPKI public key must never be overwritten'
      );

      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      assert.equal(manifest.version, '4.2.7');
      assert.equal(manifest.minShellVersion, '1.0.0');
      assert.equal(manifest.bundlePath, '/hub-ota/hub-core-4.2.7.bundle.js');
      assert.equal(manifest.signatureAlgorithm, 'Ed25519');

      const bundlePath = path.join(process.cwd(), 'public', 'hub-ota', 'hub-core-4.2.7.bundle.js');
      assert.ok(fs.existsSync(bundlePath), 'Compiled OTA bundle hub-core-4.2.7.bundle.js must exist');
      const bundleBuf = fs.readFileSync(bundlePath);
      const actualSha = crypto.createHash('sha256').update(bundleBuf).digest('hex');
      assert.equal(manifest.sha256, actualSha, 'manifest.sha256 must match bundle file SHA-256');
      assert.equal(manifest.sizeBytes, bundleBuf.length, 'manifest.sizeBytes must match bundle byte length');

      // Copy ONLY the single bundle file into an isolated temp slot directory (no package.json, no node_modules)
      const isolatedSlot = fs.mkdtempSync(path.join(os.tmpdir(), 'saimetric-ota-regtest-'));
      try {
        const isolatedBundle = path.join(isolatedSlot, 'hub-core-4.2.7.bundle.js');
        fs.copyFileSync(bundlePath, isolatedBundle);
        const mod = cjsRequire(isolatedBundle);
        assert.equal(mod.engineVersion, '4.2.7');
        for (const fn of [
          'startHubEngine',
          'stopHubEngine',
          'getHubStats',
          'promoteHub',
          'setHubRole',
          'setHubMode',
          'ingestPeerHubBeacon',
          'recomputeHubElectionState',
          'triggerReconSweep',
        ]) {
          assert.equal(typeof mod[fn], 'function', `Missing required OTA export: ${fn}`);
        }
        assert.equal(mod.getHubStats().running, false, 'Bundle must never auto-start server on require()');
      } finally {
        fs.rmSync(isolatedSlot, { recursive: true, force: true });
      }
    },
  },
  {
    name: '15. EOD Option A Auto-Rollover, Day-Lock Loop Fix, Retained Float Carryover & Owner-Only Reopen',
    run: async () => {
      const {
        addDaysToDateString,
        getTodayDateString,
        getActiveBusinessDate,
        saveBusinessDayClosure,
        isBusinessDayClosed,
        checkPreviousBusinessDayStatus,
        reopenBusinessDayClosure,
        calculateSalespersonCashBalancing,
        getCashLogs,
        getAuditLogs,
        setCurrentBranchId,
        setCurrentCompanyId,
      } = await import('../src/db/roomDatabase');
      const { setStored } = await import('../src/db/roomStorageEngine');
      const { getAllMovements } = await import('../src/db/cashLedger');
      const { handoverTillToSafe, getCashierRetainedFloat } = await import(
        '../src/services/cashCustodyService'
      );

      // Provide a clean Node-compatible localStorage shim if needed
      const lsMap = new Map<string, string>();
      if (typeof (globalThis as any).localStorage === 'undefined' || typeof (globalThis as any).localStorage.setItem !== 'function') {
        (globalThis as any).localStorage = {
          getItem: (k: string) => (lsMap.has(k) ? lsMap.get(k)! : null),
          setItem: (k: string, v: string) => { lsMap.set(k, String(v)); },
          removeItem: (k: string) => { lsMap.delete(k); },
          clear: () => { lsMap.clear(); },
        };
      } else {
        (globalThis as any).localStorage.removeItem('saimetric_cashier_retained_floats');
      }

      // Clean isolated Room DB stores for branch BR-EOD-1
      setCurrentCompanyId('COMP-EOD');
      setCurrentBranchId('BR-EOD-1');
      setStored(STORAGE_KEYS.BUSINESS_DAY_CLOSURES, []);
      setStored(STORAGE_KEYS.SALES, []);
      setStored(STORAGE_KEYS.CASH_LOGS, []);
      setStored(STORAGE_KEYS.CASH_MOVEMENTS, []);
      setStored(STORAGE_KEYS.CASH_ACCOUNTS, []);
      setStored(STORAGE_KEYS.CASH_TRANSFERS, []);
      setStored(STORAGE_KEYS.AUDIT_LOGS, []);

      const today = getTodayDateString();
      const yesterday = addDaysToDateString(today, -1);
      const twoDaysAgo = addDaysToDateString(today, -2);
      const tomorrow = addDaysToDateString(today, 1);

      const owner: any = {
        id: 'USR-OWN-EOD',
        name: 'Store Owner',
        role: 'OWNER',
        pin: '7744',
        branchId: 'BR-EOD-1',
        companyId: 'COMP-EOD',
        active: true,
        createdAt: new Date().toISOString(),
      };
      const cashier: any = {
        id: 'USR-CASH-EOD',
        name: 'Kudzai Moyo',
        role: 'Cashier',
        pin: '1234',
        branchId: 'BR-EOD-1',
        companyId: 'COMP-EOD',
        active: true,
        createdAt: new Date().toISOString(),
      };
      setStored(STORAGE_KEYS.SALESPEOPLE, [owner, cashier]);

      // 15a. Seed a voided sale on D-2 (must be ignored) and a paid sale with ISO timestamp date on D-1 (must trigger Day-Lock)
      const seededSales = [
        {
          id: 'INV-VOID-D2',
          date: twoDaysAgo,
          timestamp: `${twoDaysAgo}T10:00:00.000Z`,
          total: 50,
          subtotal: 50,
          discount: 0,
          tax: 0,
          paymentMethod: 'Cash',
          status: 'Voided',
          branchId: 'BR-EOD-1',
          companyId: 'COMP-EOD',
          staffId: cashier.id,
          staffName: cashier.name,
          customerName: 'Walk-in',
          items: [],
          itemsSummary: '',
        },
        {
          id: 'INV-PAID-D1',
          date: `${yesterday}T15:30:00.000Z`,
          timestamp: `${yesterday}T15:30:00.000Z`,
          total: 120,
          subtotal: 120,
          discount: 0,
          tax: 0,
          paymentMethod: 'Cash',
          status: 'Paid',
          branchId: 'BR-EOD-1',
          companyId: 'COMP-EOD',
          staffId: cashier.id,
          staffName: cashier.name,
          customerName: 'Walk-in',
          items: [],
          itemsSummary: '',
        },
      ];
      setStored(STORAGE_KEYS.SALES, seededSales);

      const lockCheckBefore = checkPreviousBusinessDayStatus('BR-EOD-1');
      assert.equal(lockCheckBefore.requiresEod, true, 'Unclosed paid sale on D-1 must trigger Day-Lock');
      assert.equal(lockCheckBefore.unclosedDate, yesterday, 'Day-Lock must ignore voided D-2 sale and point to D-1');

      // 15b. Closing D-1 immediately clears Day-Lock on the SAME device
      const closeYest = saveBusinessDayClosure({
        id: `EOD-${yesterday.replace(/-/g, '')}-BR-EOD-1`,
        date: yesterday,
        branchId: 'BR-EOD-1',
        branchName: 'EOD Test Branch',
        companyId: 'COMP-EOD',
        closedAt: new Date().toISOString(),
        closedBySupervisorId: owner.id,
        closedBySupervisorName: owner.name,
        closedByManagerId: owner.id,
        closedByManagerName: owner.name,
        status: 'CLOSED',
        zReport: {
          grossSales: 120,
          cashSales: 120,
          ecocashSales: 0,
          zigSales: 0,
          creditExtended: 0,
          cashInTotal: 120,
          cashOutTotal: 0,
          expectedCash: 120,
          actualCashCounted: 120,
          variance: 0,
          totalDirectProcurements: 0,
          totalExpenses: 0,
          totalShopUse: 0,
          totalSurplusSweptToSafe: 100,
          totalElectronicTransferredToBank: 0,
          totalCashLifts: 0,
        },
        synced: false,
      });
      assert.equal(closeYest.success, true);
      assert.equal(closeYest.closure?.zReportNumber, 'Z-0001');
      assert.equal(isBusinessDayClosed(yesterday, 'BR-EOD-1'), true);

      const lockCheckAfter = checkPreviousBusinessDayStatus('BR-EOD-1');
      assert.equal(lockCheckAfter.requiresEod, false, 'Closing D-1 must immediately clear Day-Lock');
      assert.equal(getActiveBusinessDate('BR-EOD-1'), today);

      // 15c. Retained Float Carryover on today -> synced CashLog + CashMovement + Form 4 tomorrow
      const handoverRes = handoverTillToSafe({
        cashierId: cashier.id,
        cashierName: cashier.name,
        totalCountedCash: 150,
        retainedFloat: 25,
        businessDate: today,
        supervisor: owner,
        destinationTarget: 'SAFE',
        notes: 'EOD cash-up handover',
      });
      assert.equal(handoverRes.success, true, `Handover failed: ${handoverRes.message}`);
      assert.equal(getCashierRetainedFloat(cashier.id, tomorrow, 'BR-EOD-1'), 25);

      const carryLogId = `FLOAT-CARRY-BR-EOD-1-${cashier.id}-${tomorrow}`;
      const carryMovId = `MOV-CARRY-BR-EOD-1-${cashier.id}-${tomorrow}`;
      assert.ok(
        getCashLogs().some((l) => l.id === carryLogId && l.date === tomorrow && l.in === 25),
        'Retained float must write synced FLOAT-CARRY CashLog for D+1'
      );
      assert.ok(
        getAllMovements().some((m) => m.id === carryMovId && m.type === 'opening_float' && m.amount === 25),
        'Retained float must write synced MOV-CARRY opening_float CashMovement for D+1'
      );

      const tomorrowBalancing = calculateSalespersonCashBalancing(
        cashier.id,
        cashier.name,
        tomorrow,
        undefined,
        'BR-EOD-1'
      );
      assert.equal(tomorrowBalancing.float, 25, 'Form 4 on D+1 must automatically reflect $25 retained float');
      assert.equal(tomorrowBalancing.expectedCash, 25, 'Expected cash on D+1 must start at $25 retained float');

      // Re-running handover with $0 retained float must clear the D+1 carryover so stale $25 never resurrects
      const zeroFloatRes = handoverTillToSafe({
        cashierId: cashier.id,
        cashierName: cashier.name,
        totalCountedCash: 25,
        retainedFloat: 0,
        businessDate: today,
        supervisor: owner,
        destinationTarget: 'SAFE',
        notes: 'Full cash sweep — $0 retained float',
      });
      assert.equal(zeroFloatRes.success, true);
      assert.equal(getCashierRetainedFloat(cashier.id, tomorrow, 'BR-EOD-1'), 0);
      assert.ok(
        !getCashLogs().some((l) => l.id === carryLogId),
        '$0 retained float handover must remove stale FLOAT-CARRY CashLog'
      );
      assert.ok(
        !getAllMovements().some((m) => m.id === carryMovId),
        '$0 retained float handover must remove stale MOV-CARRY CashMovement'
      );

      // 15d. Closing today (Option A) immediately rolls Active Business Date to tomorrow (D+1)
      const closeToday = saveBusinessDayClosure({
        id: `EOD-${today.replace(/-/g, '')}-BR-EOD-1`,
        date: today,
        branchId: 'BR-EOD-1',
        branchName: 'EOD Test Branch',
        companyId: 'COMP-EOD',
        closedAt: new Date().toISOString(),
        closedBySupervisorId: owner.id,
        closedBySupervisorName: owner.name,
        closedByManagerId: owner.id,
        closedByManagerName: owner.name,
        status: 'CLOSED',
        zReport: {
          grossSales: 200,
          cashSales: 200,
          ecocashSales: 0,
          zigSales: 0,
          creditExtended: 0,
          cashInTotal: 200,
          cashOutTotal: 0,
          expectedCash: 200,
          actualCashCounted: 200,
          variance: 0,
          totalDirectProcurements: 0,
          totalExpenses: 0,
          totalShopUse: 15,
          totalSurplusSweptToSafe: 175,
          totalElectronicTransferredToBank: 0,
          totalCashLifts: 0,
        },
        synced: false,
      });
      assert.equal(closeToday.success, true);
      assert.equal(closeToday.closure?.zReportNumber, 'Z-0002', 'Z-Report sequence must increment to Z-0002');
      assert.equal(closeToday.closure?.nextBusinessDate, tomorrow);
      assert.equal(
        getActiveBusinessDate('BR-EOD-1'),
        tomorrow,
        'Option A: closing today must immediately roll activeBusinessDate to tomorrow without waiting for midnight'
      );

      // 15e. Owner-Only Reopen Closed Day security checks + Audit Log
      const cashierReopen = reopenBusinessDayClosure(today, cashier, '1234', 'Trying to reopen', 'BR-EOD-1');
      assert.equal(cashierReopen.success, false, 'Cashier must not be allowed to reopen sealed EOD day');

      const badPinReopen = reopenBusinessDayClosure(today, owner, '0000', 'Testing 0000 bypass', 'BR-EOD-1');
      assert.equal(badPinReopen.success, false, 'Hardcoded 0000 PIN must be rejected on reopen');

      const shortReasonReopen = reopenBusinessDayClosure(today, owner, '7744', 'fix', 'BR-EOD-1');
      assert.equal(shortReasonReopen.success, false, 'Short audit reason must be rejected on reopen');

      const ownerReopen = reopenBusinessDayClosure(
        today,
        owner,
        '7744',
        'Correcting missed EcoCash batch reference',
        'BR-EOD-1'
      );
      assert.equal(ownerReopen.success, true, `Owner reopen failed: ${ownerReopen.message}`);
      assert.equal(isBusinessDayClosed(today, 'BR-EOD-1'), false, 'Reopened day must no longer be sealed');
      assert.equal(getActiveBusinessDate('BR-EOD-1'), today, 'Reopening today must revert activeBusinessDate back to today');
      assert.ok(
        getAuditLogs().some((a) => a.action === 'EOD_DAY_REOPENED' && a.details.includes('Correcting missed EcoCash batch reference')),
        'Reopening a sealed day must record EOD_DAY_REOPENED in Audit_Log'
      );
    },
  },
  {
    name: '16. Navigation Exit Standard — Route Registry, History Stack, ShopUseModal & Anti-Stranding Guardrails',
    run: async () => {
      const fs = await import('node:fs');
      const path = await import('node:path');
      const { ROUTE_REGISTRY } = await import('../src/navigation/routeRegistry');
      const { LEGACY_RAW_OVERLAY_ALLOWLIST } = await import('../src/navigation/legacyModalAllowlist');
      const { historyNavigationService } = await import('../src/services/historyNavigationService');

      const rootDir = process.cwd();
      const appSrc = fs.readFileSync(path.join(rootDir, 'src', 'App.tsx'), 'utf8');

      // 16a. Every activeTab rendered in App.tsx MUST be registered in ROUTE_REGISTRY with valid parentTab
      const tabMatches = Array.from(appSrc.matchAll(/activeTab\s*===\s*'([a-z0-9_]+)'/g)).map((m) => m[1]);
      const uniqueTabs = Array.from(new Set(tabMatches));
      assert.ok(uniqueTabs.length >= 30, 'Expected at least 30 activeTab routes in App.tsx');
      for (const tab of uniqueTabs) {
        const meta = (ROUTE_REGISTRY as Record<string, any>)[tab];
        assert.ok(meta, `Route '${tab}' in App.tsx is missing from ROUTE_REGISTRY`);
        assert.ok(typeof meta.title === 'string' && meta.title.trim().length > 0, `Route '${tab}' missing title`);
        if (meta.parentTab !== null) {
          assert.ok(
            meta.parentTab in ROUTE_REGISTRY,
            `Route '${tab}' declares invalid parentTab '${meta.parentTab}'`
          );
        }
      }

      // 16b. Zero direct setActiveTab() leaks in App.tsx JSX (only allowed inside centralized navigation/auth lifecycle)
      const returnIdx = appSrc.indexOf('  return (\n    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-[#6A4DFF]');
      assert.ok(returnIdx > 0, 'Could not locate main JSX return block in App.tsx');
      const mainJsx = appSrc.slice(returnIdx);
      const leakedSetActiveTabs = mainJsx.match(/setActiveTab\s*\(/g) || [];
      assert.equal(
        leakedSetActiveTabs.length,
        0,
        `Found ${leakedSetActiveTabs.length} direct setActiveTab() call(s) in App.tsx JSX; route via handleNavigateTab/handleGoBack/handleReturnToPrimary`
      );

      // 16c. All Phase 1–5 migrated modals & inline dialogs must use AppModal and have zero raw fixed inset-0 overlays
      const migratedModals = [
        // Phase 1
        'src/components/pos/ShopUseModal.tsx',
        // Phase 2
        'src/components/pos/POSExpenseModal.tsx',
        'src/components/pos/QuickAddProductModal.tsx',
        'src/components/pos/EditReceiptModal.tsx',
        'src/components/forms/Form2ExpenseModal.tsx',
        'src/components/forms/OwnerDrawingModal.tsx',
        'src/components/forms/WalletTransferModal.tsx',
        'src/components/forms/CashLiftModal.tsx',
        'src/components/common/ExchangeRatesModal.tsx',
        'src/components/common/ReceiptModal.tsx',
        'src/components/cashCustody/POSCashierFloatModal.tsx',
        // Phase 3 — Inventory & Procurement
        'src/components/inventory/PackagingRatioModal.tsx',
        'src/components/inventory/ProductAddEditModal.tsx',
        'src/components/inventory/ProductAuditTrailModal.tsx',
        'src/components/inventory/PurchaseOrderEditorModal.tsx',
        'src/components/inventory/PurchaseOrderPickerModal.tsx',
        'src/components/inventory/ValuationAuditModal.tsx',
        // Phase 3 — Stocktake
        'src/components/stocktake/BlindRecountSheetModal.tsx',
        'src/components/stocktake/BranchSegmentsModal.tsx',
        'src/components/stocktake/JointRecountModal.tsx',
        'src/components/stocktake/SegmentRecountModal.tsx',
        'src/components/stocktake/StocktakeApprovalModal.tsx',
        // Phase 3 — Shared Core Modals
        'src/components/common/BluetoothPrinterModal.tsx',
        'src/components/common/CustomerSearchModal.tsx',
        'src/components/common/ManagerPinModal.tsx',
        // Phase 4 — Remaining Standalone Modals
        'src/components/pos/FractionalWeightModal.tsx',
        'src/components/pos/ItemExchangeModal.tsx',
        'src/components/common/DatabaseBackupModal.tsx',
        'src/components/common/DatabaseRestoreModal.tsx',
        'src/components/common/PackageLimitModal.tsx',
        'src/components/common/ShareDeviceModal.tsx',
        'src/components/customers/CustomerCreditModal.tsx',
        'src/components/customers/CustomerRegistrationModal.tsx',
        'src/components/suppliers/SupplierDetailsModal.tsx',
        'src/components/suppliers/SupplierRegistrationModal.tsx',
        'src/components/cashCustody/AccountStatementModal.tsx',
        'src/components/cashCustody/CommercialBanksModal.tsx',
        'src/components/forms/CashierShiftReportModal.tsx',
        'src/components/forms/Form2ExpensesAuditModal.tsx',
        'src/components/reports/ReportPermissionsModal.tsx',
        'src/components/sheets/GoogleSheetsSyncModal.tsx',
        'src/components/admin/MigrationWizardModal.tsx',
        'src/components/admin/PermissionsMatrixModal.tsx',
        'src/components/admin/SalespersonManagementModal.tsx',
        'src/components/admin/TenantDiagnosticsModal.tsx',
        'src/components/sync/LocalHubSettingsModal.tsx',
        'src/components/sync/OfflineAirgapSyncModal.tsx',
        'src/components/sync/P2PMeshSyncHub.tsx',
        'src/components/sync/SyncDiagnosticsModal.tsx',
        // Phase 5 — Inline Popups & Dialogs Across Full-Page Screens
        'src/components/pwa/PWAInstallButton.tsx',
        'src/components/auth/LoginScreen.tsx',
        'src/components/auth/RegistrationScreen.tsx',
        'src/pages/Settings/FixedCosts.tsx',
        'src/components/forms/WhereIsMyMoneyView.tsx',
        'src/components/forms/Form3CustomerChange.tsx',
        'src/components/cashCustody/OwnerHqCommandCenter.tsx',
        'src/components/cashCustody/AccountsClerkVoucherView.tsx',
        'src/components/forms/Form2CashLog.tsx',
        'src/components/forms/Form4Reconciliation.tsx',
        'src/components/pos/POSItemsView.tsx',
        'src/components/pos/POSOrdersHistory.tsx',
        'src/components/pos/POSCounterView.tsx',
        'src/components/pos/POSRegister.tsx',
        'src/components/reports/CustomerChangeReport.tsx',
        'src/components/reports/CustomerCreditReport.tsx',
        'src/components/reports/UniversalReportBuilder.tsx',
        'src/components/admin/BackendAdapterHub.tsx',
        'src/components/admin/BranchSetupScreen.tsx',
        'src/components/admin/PackageSetupView.tsx',
        'src/components/admin/RoleConfigurationManager.tsx',
        'src/components/admin/StaffAccessManagementScreen.tsx',
        'src/components/migration/UniversalMigrationWizard.tsx',
        'src/components/admin/SuperAdminDashboard.tsx',
        'src/components/inventory/DirectGoodsReceivedView.tsx',
        'src/components/inventory/GoodsReceivedView.tsx',
        'src/components/inventory/InventoryMasterView.tsx',
        'src/components/inventory/ProcurementReorderHub.tsx',
        'src/components/inventory/ProcurementTripManifestView.tsx',
        'src/components/inventory/PurchaseOrderRegistryView.tsx',
        'src/components/inventory/StockMovementView.tsx',
        'src/components/stocktake/CasualWorkersTab.tsx',
        'src/components/stocktake/ConsolidatedVarianceView.tsx',
        'src/components/stocktake/CustomerGoodsLeftBehindTab.tsx',
        'src/components/stocktake/DoubleCountTerminal.tsx',
        'src/components/stocktake/FastMovingChecklistTab.tsx',
        'src/components/stocktake/LockdownEmergencySalesTab.tsx',
        'src/components/stocktake/StocktakeHubScreen.tsx',
        'src/components/stocktake/StocktakeSessionDetailScreen.tsx',
        'src/components/layout/TopHeader.tsx',
      ];
      for (const relModalPath of migratedModals) {
        const modalSrc = fs.readFileSync(path.join(rootDir, relModalPath), 'utf8');
        assert.ok(modalSrc.includes('<AppModal'), `${relModalPath} must use standardized <AppModal>`);
        assert.ok(!modalSrc.includes('fixed inset-0'), `${relModalPath} must not render raw fixed inset-0 overlays`);
        assert.ok(
          !LEGACY_RAW_OVERLAY_ALLOWLIST.includes(relModalPath),
          `${relModalPath} is already migrated and must not remain in LEGACY_RAW_OVERLAY_ALLOWLIST`
        );
      }

      // 16c-ii. POSRegister, CashBalancingModule & FunctionalHamburgerMenu must wire useModalBackHandler
      const posRegSrc = fs.readFileSync(path.join(rootDir, 'src', 'components', 'pos', 'POSRegister.tsx'), 'utf8');
      assert.ok(posRegSrc.includes('useModalBackHandler'), 'POSRegister must wire useModalBackHandler for internal views & modals');
      const cashBalSrc = fs.readFileSync(path.join(rootDir, 'src', 'components', 'forms', 'CashBalancingModule.tsx'), 'utf8');
      assert.ok(cashBalSrc.includes('useModalBackHandler'), 'CashBalancingModule must wire useModalBackHandler for internal sub-tabs');
      const hamburgerSrc = fs.readFileSync(path.join(rootDir, 'src', 'components', 'layout', 'FunctionalHamburgerMenu.tsx'), 'utf8');
      assert.ok(hamburgerSrc.includes('useModalBackHandler'), 'FunctionalHamburgerMenu must wire useModalBackHandler for Back/Escape close');

      // 16d. Anti-regression modal guardrail: no NEW file outside AppModal.tsx + tracked legacy allowlist may use raw `fixed inset-0`
      const allowedRawSet = new Set<string>([
        'src/components/ui/AppModal.tsx',
        ...LEGACY_RAW_OVERLAY_ALLOWLIST,
      ]);
      const scanDirs = ['src/components', 'src/pages', 'src/reports'];
      const violations: string[] = [];
      const walk = (dirRel: string) => {
        const fullDir = path.join(rootDir, dirRel);
        if (!fs.existsSync(fullDir)) return;
        for (const entry of fs.readdirSync(fullDir, { withFileTypes: true })) {
          const entryRel = path.posix.join(dirRel, entry.name);
          if (entry.isDirectory()) {
            walk(entryRel);
          } else if (entry.name.endsWith('.tsx')) {
            const content = fs.readFileSync(path.join(rootDir, entryRel), 'utf8');
            if (content.includes('fixed inset-0') && !allowedRawSet.has(entryRel)) {
              violations.push(entryRel);
            }
          }
        }
      };
      for (const dir of scanDirs) walk(dir);
      assert.deepEqual(
        violations,
        [],
        `New raw 'fixed inset-0' overlay(s) detected outside <AppModal>: ${violations.join(', ')}. Use <AppModal> from src/components/ui/AppModal.tsx.`
      );

      // 16e. historyNavigationService runtime tests: LIFO modal stack, goBack stack + fallback, resetStack
      const visited: string[] = [];
      historyNavigationService.destroy();
      historyNavigationService.init('dashboard', (t) => visited.push(t));
      historyNavigationService.pushTab('reports');
      historyNavigationService.pushTab('income_statement');
      assert.equal(historyNavigationService.getPreviousTab(), 'reports');

      let outerClosed = false;
      let innerClosed = false;
      historyNavigationService.registerModalHandler('outer_modal', () => {
        outerClosed = true;
        return true;
      });
      historyNavigationService.registerModalHandler('inner_modal', () => {
        innerClosed = true;
        return true;
      });
      assert.equal(historyNavigationService.getOpenModalCount(), 2);

      // First goBack closes inner modal (LIFO) without leaving page
      historyNavigationService.goBack('dashboard');
      assert.equal(innerClosed, true);
      assert.equal(outerClosed, false);
      assert.equal(historyNavigationService.getOpenModalCount(), 1);
      assert.equal(visited.length, 0);

      // Second goBack closes outer modal
      historyNavigationService.goBack('dashboard');
      assert.equal(outerClosed, true);
      assert.equal(historyNavigationService.getOpenModalCount(), 0);

      // Third goBack pops income_statement -> reports
      assert.equal(historyNavigationService.goBack('dashboard'), 'reports');
      assert.equal(visited[visited.length - 1], 'reports');

      // Fourth goBack pops reports -> dashboard
      assert.equal(historyNavigationService.goBack('home'), 'dashboard');
      assert.equal(visited[visited.length - 1], 'dashboard');

      // At root (length 1), goBack uses deterministic fallbackTab
      assert.equal(historyNavigationService.goBack('home'), 'home');
      assert.equal(visited[visited.length - 1], 'home');

      // resetStack clears history cleanly across logins
      historyNavigationService.pushTab('inventory');
      historyNavigationService.resetStack('pos');
      assert.deepEqual(historyNavigationService.getTabStackSnapshot(), ['pos']);
      assert.equal(historyNavigationService.getPreviousTab(), null);
      historyNavigationService.destroy();
    },
  },
];

async function main() {
  let passed = 0;
  for (const tc of suites) {
    const start = Date.now();
    await tc.run();
    passed += 1;
    console.log(`[RegressionTest] PASS (${Date.now() - start}ms): ${tc.name}`);
  }
  console.log(`\n[RegressionTest] ALL ${passed}/${suites.length} SUITES PASSED`);
}

main().catch((err) => {
  console.error('[RegressionTest] FAILED:', err);
  process.exit(1);
});
