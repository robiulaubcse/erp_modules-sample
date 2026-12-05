import assert from 'assert';
import {
  buildProductionReportCsv,
  buildProductionReportRows,
  computeDeliveryHealth,
  summarizeOrderTrims,
  summarizeRolls
} from '../src/lib/productionReportHelpers';
import { CutPlan, Order, OrderTrims, Roll, StyleFeedback } from '../src/types';

console.log('Running Production Report Aggregation & CSV Export Unit Tests...');

const order1: Order = {
  id: 'ord-1',
  poNumber: 'PO-901',
  buyer: 'ZARA',
  kam: 'Sohely Suraiya',
  styleCode: 'STY-100',
  referenceNumber: 'REQ-100',
  fabricType: '100% Cotton Fleece',
  sizeCategory: 'Mens',
  targetQty: 120,
  sizeBreakdown: { S: 40, M: 40, L: 40 },
  deliveryDate: '2026-11-25',
  washType: 'WASH',
  sampleType: 'PP Sample',
  allocatedMaster: 'SM TANVIR',
  masterWorkStatus: 'COMPLETED',
  smv: 15,
  manpower: 10,
  consumptionYdsPerDzn: 18,
  consumptionTotalYards: 180,
  consumptionSubmitted: true,
  consumptionRemarks: 'Standard shrinkage included',
  createdAt: '2026-11-10T09:00:00.000Z',
  createdBy: 'uid-1'
};

const order2: Order = {
  id: 'ord-2',
  poNumber: 'PO-902',
  buyer: 'H&M',
  kam: 'Al Amin Hossain',
  styleCode: 'STY-200',
  fabricType: 'Single Jersey',
  targetQty: 60,
  sizeBreakdown: { M: 60 },
  deliveryDate: '2026-11-15', // Past due relative to ref date 2026-11-18
  washType: 'NON-WASH',
  sampleType: 'Fit Sample',
  createdAt: '2026-11-12T09:00:00.000Z',
  createdBy: 'uid-1'
};

const plan1: CutPlan = {
  id: 'plan-1',
  orderId: 'ord-1',
  rollIds: ['roll-1', 'roll-2'],
  markerRatio: { S: 1, M: 1, L: 1 },
  layCount: 2,
  totalPlies: 40,
  totalPlannedPcs: 120,
  mrnNo: 'MRN-2026-01',
  consumption: 175,
  markerLength: 4.38,
  status: 'COMPLETED',
  plannedBy: 'planner@test.com',
  createdAt: '2026-11-14T10:00:00.000Z',
  completedAt: '2026-11-14T11:30:00.000Z',
  sewingStatus: 'COMPLETED',
  // 12:00 PM to 4:00 PM local -> 4h raw, 1h break (1-2 PM) excluded -> 3h net sewing time!
  sewingStartedAt: new Date(2026, 10, 15, 12, 0, 0).toISOString(),
  sewingCompletedAt: new Date(2026, 10, 15, 16, 0, 0).toISOString(),
  sewingStartedBy: 'Line A Supervisor',
  sewingCompletedBy: 'Line A Supervisor',
  washStatus: 'COMPLETED',
  washStartedAt: new Date(2026, 10, 16, 9, 0, 0).toISOString(),
  washCompletedAt: new Date(2026, 10, 16, 11, 0, 0).toISOString(),
  washCompletedBy: 'Wash Lead',
  finishingStatus: 'IN_PROGRESS',
  finishingStartedAt: new Date(2026, 10, 17, 10, 0, 0).toISOString(),
  finishingStartedBy: 'Finish Lead'
};

const rolls: Roll[] = [
  {
    id: 'roll-1',
    orderId: 'ord-1',
    styleCode: 'STY-100',
    supplierRollNo: 'SUP-01',
    factoryRollNo: 'FAC-01',
    originalYards: 100,
    currentYards: 10,
    width: 60,
    status: 'CUT',
    receivedAt: '2026-11-11T08:00:00.000Z'
  },
  {
    id: 'roll-2',
    orderId: 'ord-1',
    styleCode: 'STY-100',
    supplierRollNo: 'SUP-02',
    factoryRollNo: 'FAC-02',
    originalYards: 95,
    currentYards: 15,
    width: 60,
    status: 'CUT',
    receivedAt: '2026-11-11T08:00:00.000Z'
  }
];

const trims: OrderTrims[] = [
  {
    id: 'ord-1',
    orderId: 'ord-1',
    styleCode: 'STY-100',
    poNumber: 'PO-901',
    thread: { received: true },
    zipper: { received: true },
    poly: { received: false },
    button: { received: true },
    updatedAt: '2026-11-12T08:00:00.000Z',
    updatedBy: 'trims@test.com'
  }
];

const feedbacks: StyleFeedback[] = [
  {
    id: 'ord-1',
    orderId: 'ord-1',
    styleCode: 'STY-100',
    poNumber: 'PO-901',
    buyer: 'ZARA',
    status: 'APPROVED',
    buyerComments: 'Approved with minor stitch note',
    comments: [],
    updatedAt: '2026-11-18T08:00:00.000Z',
    updatedBy: 'merch@test.com'
  }
];

const refDate = new Date(2026, 10, 18, 12, 0, 0);

// 1. Trims summary
const trimSummary = summarizeOrderTrims(trims[0]);
assert.strictEqual(trimSummary.readyCount, 3);
assert.strictEqual(trimSummary.isAllReady, false);
assert.deepStrictEqual(trimSummary.missingItems, ['Poly']);

// 2. Roll aggregation
const rollSummary = summarizeRolls(rolls);
assert.strictEqual(rollSummary.rollCount, 2);
assert.strictEqual(rollSummary.originalYards, 195);
assert.strictEqual(rollSummary.currentYards, 25);
assert.strictEqual(rollSummary.usedYards, 170);

// 3. Delivery health
assert.strictEqual(
  computeDeliveryHealth('2026-11-15', false, false, refDate).deliveryHealth,
  'OVERDUE'
);
assert.strictEqual(
  computeDeliveryHealth('2026-11-20', false, false, refDate).deliveryHealth,
  'DUE_SOON'
);
assert.strictEqual(
  computeDeliveryHealth('2026-11-25', true, false, refDate).deliveryHealth,
  'COMPLETED'
);

// 4. Full report row enrichment
const rows = buildProductionReportRows({
  orders: [order1, order2],
  cutPlans: [plan1],
  rolls,
  trims,
  styleFeedbacks: feedbacks,
  referenceDate: refDate
});

assert.strictEqual(rows.length, 2);

const batchRow = rows.find(r => r.order.id === 'ord-1');
assert.ok(batchRow, 'Batch row for ord-1 should exist');
assert.strictEqual(batchRow.type, 'BATCH');
assert.strictEqual(batchRow.order.kam, 'Sohely Suraiya');
assert.strictEqual(batchRow.masterName, 'SM TANVIR');
assert.strictEqual(batchRow.feedbackStatus, 'APPROVED');
assert.strictEqual(batchRow.fabricVarianceYards, 15); // 195 Store - 180 CAD
// Net sewing duration: 12:00-16:00 minus 13:00-14:00 = 3h
assert.strictEqual(batchRow.sewingDurationLabel, '3h');
// Efficiency: (15 SMV * 120 pcs) / (10 manpower * 3h * 60) = 1800 / 1800 = 100.0%
assert.strictEqual(batchRow.efficiencyPct, 100);
assert.strictEqual(batchRow.washingDurationLabel, '2h');
assert.strictEqual(batchRow.sewingOperator, 'Line A Supervisor');

const unplannedRow = rows.find(r => r.order.id === 'ord-2');
assert.ok(unplannedRow, 'Unplanned row for ord-2 should exist');
assert.strictEqual(unplannedRow.type, 'UNPLANNED');
assert.strictEqual(unplannedRow.hasWash, false);
assert.strictEqual(unplannedRow.deliveryHealth, 'OVERDUE');

// 5. CSV export includes enriched fields
const csv = buildProductionReportCsv(rows);
const lines = csv.split('\n');
assert.strictEqual(lines.length, 3);
assert.ok(lines[0].includes('KAM'), 'CSV header should include KAM');
assert.ok(lines[0].includes('Sewing Efficiency (%)'), 'CSV header should include Efficiency');
assert.ok(lines[1].includes('Sohely Suraiya'), 'CSV row should include KAM');
assert.ok(lines[1].includes('MRN-2026-01'), 'CSV row should include MRN');

console.log('✅ All Production Report aggregation & CSV tests passed!');
