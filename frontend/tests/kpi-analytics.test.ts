import assert from 'assert';
import { CutPlan, Order, StyleFeedback } from '../src/types';
import {
  computeExecutiveKpiReport,
  filterOrdersForKpi,
  resolveKamName,
  resolveMasterName
} from '../src/lib/kpiAnalyticsHelpers';

console.log('Running Master & KAM KPI Analytics unit tests...');

// 1. Canonical Master & KAM resolution
assert.strictEqual(resolveMasterName('smtanvir'), 'SM TANVIR');
assert.strictEqual(resolveMasterName('Tanvir'), 'SM TANVIR');
assert.strictEqual(resolveMasterName(''), 'Unassigned');
assert.strictEqual(resolveKamName('sohely suraiya'), 'Sohely Suraiya');
assert.strictEqual(resolveKamName(undefined), 'Unassigned');

// 2. Executive KPI + Master & KAM Aggregation + Break Exclusion
const orders: Order[] = [
  {
    id: 'ord-1',
    poNumber: 'PO-101',
    buyer: 'ZARA',
    kam: 'Sohely Suraiya',
    allocatedMaster: 'smtanvir',
    styleCode: 'ST-101',
    fabricType: 'Denim',
    targetQty: 20,
    sizeBreakdown: { M: 20 },
    deliveryDate: '2026-05-15',
    washType: 'WASH',
    smv: 15,
    manpower: 5,
    consumptionTotalYards: 32.5,
    consumptionSubmitted: true,
    status: 'ACTIVE',
    createdAt: '2026-05-10T08:00:00.000Z',
    createdBy: 'u1'
  },
  {
    id: 'ord-2',
    poNumber: 'PO-102',
    buyer: 'H&M',
    kam: 'Sohely Suraiya',
    allocatedMaster: 'SM TANVIR',
    styleCode: 'ST-102',
    fabricType: 'Twill',
    targetQty: 10,
    sizeBreakdown: { L: 10 },
    deliveryDate: '2026-05-12',
    washType: 'NON-WASH',
    consumptionTotalYards: 18,
    consumptionSubmitted: false,
    status: 'ACTIVE',
    createdAt: '2026-05-10T08:00:00.000Z',
    createdBy: 'u1'
  },
  {
    id: 'ord-3',
    poNumber: 'PO-103',
    buyer: 'NEXT',
    kam: 'Al Amin Hossain',
    allocatedMaster: 'ABDUL MANNAN',
    styleCode: 'ST-103',
    fabricType: 'Jersey',
    targetQty: 15,
    sizeBreakdown: { S: 15 },
    deliveryDate: '2026-05-20',
    washType: 'NON-WASH',
    status: 'ACTIVE',
    createdAt: '2026-05-01T08:00:00.000Z',
    createdBy: 'u1'
  }
];

const cutPlans: CutPlan[] = [
  {
    id: 'plan-1',
    orderId: 'ord-1',
    rollIds: ['r1'],
    markerRatio: { M: 1 },
    layCount: 20,
    totalPlannedPcs: 20,
    mrnNo: 'MRN-1',
    status: 'COMPLETED',
    plannedBy: 'planner',
    createdAt: '2026-05-10T10:00:00.000Z',
    completedAt: '2026-05-10T12:00:00.000Z',
    // Sewing spans 12:00 PM to 2:00 PM local -> 1:00-2:00 PM excluded -> 1 hour net sewing
    sewingStatus: 'COMPLETED',
    sewingStartedAt: new Date(2026, 4, 10, 12, 0, 0).toISOString(),
    sewingCompletedAt: new Date(2026, 4, 10, 14, 0, 0).toISOString(),
    finishingStatus: 'COMPLETED',
    finishingCompletedAt: '2026-05-14T16:00:00.000Z' // On-time (<= 2026-05-15 end of day)
  },
  {
    id: 'plan-2',
    orderId: 'ord-2',
    rollIds: ['r2'],
    markerRatio: { L: 1 },
    layCount: 10,
    totalPlannedPcs: 10,
    mrnNo: 'MRN-2',
    status: 'COMPLETED',
    plannedBy: 'planner',
    createdAt: '2026-05-10T10:00:00.000Z',
    completedAt: '2026-05-11T10:00:00.000Z',
    finishingStatus: 'COMPLETED',
    finishingCompletedAt: '2026-05-14T10:00:00.000Z' // Delayed (> 2026-05-12)
  }
];

const feedbacks: Record<string, StyleFeedback> = {
  'ord-1': {
    id: 'ord-1',
    orderId: 'ord-1',
    styleCode: 'ST-101',
    poNumber: 'PO-101',
    buyer: 'ZARA',
    status: 'APPROVED',
    comments: [],
    updatedAt: '2026-05-15T10:00:00.000Z',
    updatedBy: 'merchandiser'
  },
  'ord-2': {
    id: 'ord-2',
    orderId: 'ord-2',
    styleCode: 'ST-102',
    poNumber: 'PO-102',
    buyer: 'H&M',
    status: 'REVISION',
    comments: [],
    updatedAt: '2026-05-15T10:00:00.000Z',
    updatedBy: 'merchandiser'
  },
  'ord-3': {
    id: 'ord-3',
    orderId: 'ord-3',
    styleCode: 'ST-103',
    poNumber: 'PO-103',
    buyer: 'NEXT',
    status: 'REJECTED',
    comments: [],
    updatedAt: '2026-05-15T10:00:00.000Z',
    updatedBy: 'merchandiser'
  }
};

const report = computeExecutiveKpiReport(orders, cutPlans, feedbacks);

// Buyer approval formula: APPROVED / (APPROVED + REJECTED) => 1 / (1 + 1) = 50.0%; REVISION kept separate
assert.strictEqual(report.approvalStats.approved, 1);
assert.strictEqual(report.approvalStats.rejected, 1);
assert.strictEqual(report.approvalStats.revision, 1);
assert.strictEqual(report.approvalStats.approvalRate, '50.0');

// On-time delivery: 1 on-time, 1 delayed out of 2 finished => 50.0%
assert.strictEqual(report.onTimeDeliveryStats.completedCount, 2);
assert.strictEqual(report.onTimeDeliveryStats.onTimeCount, 1);
assert.strictEqual(report.onTimeDeliveryStats.delayedCount, 1);
assert.strictEqual(report.onTimeDeliveryStats.percentage, '50.0');

// Master metrics for SM TANVIR (combined alias 'smtanvir' + 'SM TANVIR')
const tanvir = report.masterMetrics.find((m) => m.name === 'SM TANVIR');
assert.ok(tanvir, 'SM TANVIR should appear in master metrics');
assert.strictEqual(tanvir.activeOrders, 2);
assert.strictEqual(tanvir.totalTargetPcs, 30);
assert.strictEqual(tanvir.finishedOrders, 2);
assert.strictEqual(tanvir.onTimeRate, 50.0);
// Approval for Tanvir: 1 APPROVED, 0 REJECTED, 1 REVISION => 100% decided approval rate
assert.strictEqual(tanvir.approvalRate, 100.0);
assert.strictEqual(tanvir.revisionCount, 1);
// Sewing efficiency for ord-1: SMV 15 * 20 pcs = 300 earned mins; 5 manpower * 1h net sewing (1:00-2:00 PM excluded) * 60 = 300 mins => 100.0%
assert.strictEqual(tanvir.avgEfficiencyPct, 100.0);

// KAM metrics for Sohely Suraiya
const sohely = report.kamMetrics.find((k) => k.name === 'Sohely Suraiya');
assert.ok(sohely, 'Sohely Suraiya should appear in KAM metrics');
assert.strictEqual(sohely.activeOrders, 2);
assert.strictEqual(sohely.totalFabricYards, 50.5);
assert.strictEqual(sohely.consumptionSubmittedCount, 1);
assert.strictEqual(sohely.buyerCounts.length, 2);

// Filter helper checks
const customFiltered = filterOrdersForKpi(orders, {
  datePreset: 'CUSTOM',
  customStartDate: '2026-05-05',
  customEndDate: '2026-05-20',
  kam: 'Sohely Suraiya',
  master: 'SM TANVIR',
  buyer: 'ZARA'
});
assert.strictEqual(customFiltered.length, 1);
assert.strictEqual(customFiltered[0].id, 'ord-1');

console.log('✅ Master & KAM KPI Analytics unit tests passed!');
