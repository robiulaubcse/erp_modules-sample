import assert from 'assert';
import {
  computeStoreRequisitionSnapshot,
  findRequisitionByScanCode,
  getSuggestedFabricYardsForOrder
} from '../src/lib/storeRequisitionLookup';
import { CutPlan, Order, OrderTrims, Roll } from '../src/types';

console.log('Running Store Requisition Scan & Snapshot Unit Tests...');

const orders: Order[] = [
  {
    id: 'ord-fit',
    poNumber: 'PO-101',
    referenceNumber: 'REQ-2026-101',
    buyer: 'ZARA',
    kam: 'Sohely Suraiya',
    styleCode: 'STY-500',
    fabricType: 'French Terry 320GSM',
    targetQty: 60,
    sizeBreakdown: { S: 20, M: 20, L: 20 },
    deliveryDate: '2026-12-01',
    washType: 'WASH',
    sampleType: 'Fit Sample',
    allocatedMaster: 'SM TANVIR',
    consumptionYdsPerDzn: 18,
    consumptionTotalYards: 90,
    consumptionSubmitted: true,
    createdAt: '2026-11-01T10:00:00.000Z',
    createdBy: 'uid-1'
  },
  {
    id: 'ord-pp',
    poNumber: 'PO-102',
    referenceNumber: 'REQ-2026-102',
    buyer: 'ZARA',
    kam: 'Sohely Suraiya',
    styleCode: 'STY-500',
    fabricType: 'French Terry 320GSM',
    targetQty: 120,
    sizeBreakdown: { S: 40, M: 40, L: 40 },
    deliveryDate: '2026-12-10',
    washType: 'WASH',
    sampleType: 'Pre-Production (PP) Sample',
    allocatedMaster: 'MD.MIZAN',
    consumptionYdsPerDzn: 18,
    consumptionTotalYards: 180,
    consumptionSubmitted: true,
    createdAt: '2026-11-10T10:00:00.000Z',
    createdBy: 'uid-1'
  }
];

const rolls: Roll[] = [
  {
    id: 'r-1',
    orderId: 'ord-pp',
    styleCode: 'STY-500',
    sampleType: 'Pre-Production (PP) Sample',
    supplierRollNo: 'SUP-77',
    factoryRollNo: 'STY-500-58-01',
    originalYards: 120,
    currentYards: 120,
    width: 58,
    rackLocation: 'Rack B-2',
    status: 'AVAILABLE',
    receivedAt: '2026-11-12T08:00:00.000Z'
  },
  {
    id: 'r-2',
    styleCode: 'STY-500',
    sampleType: 'Fit Sample',
    supplierRollNo: 'SUP-12',
    factoryRollNo: 'STY-500-58-02',
    originalYards: 50,
    currentYards: 15,
    width: 58,
    status: 'ISSUED',
    receivedAt: '2026-11-02T08:00:00.000Z'
  }
];

const plans: CutPlan[] = [
  {
    id: 'p-1',
    orderId: 'ord-pp',
    rollIds: ['r-1'],
    markerRatio: { S: 1, M: 1, L: 1 },
    layCount: 2,
    totalPlannedPcs: 60,
    mrnNo: 'MRN-500-01',
    status: 'PLANNED',
    plannedBy: 'planner@test.com',
    createdAt: '2026-11-14T10:00:00.000Z'
  }
];

const trims: OrderTrims[] = [
  {
    id: 'ord-pp',
    orderId: 'ord-pp',
    styleCode: 'STY-500',
    poNumber: 'PO-102',
    thread: { received: true },
    zipper: { received: false },
    poly: { received: true },
    button: { received: true },
    updatedAt: '2026-11-13T10:00:00.000Z',
    updatedBy: 'trims@test.com'
  }
];

// 1. Scan by printed requisition QR reference number
const byRef = findRequisitionByScanCode('req-2026-101', orders, rolls, plans);
assert.ok(byRef, 'Should match REQ-2026-101');
assert.strictEqual(byRef.order.id, 'ord-fit');
assert.strictEqual(byRef.matchedBy, 'REFERENCE');
assert.strictEqual(byRef.relatedOrdersForStyle.length, 2);

// 2. Scan by PO Number
const byPo = findRequisitionByScanCode('PO-102', orders, rolls, plans);
assert.ok(byPo);
assert.strictEqual(byPo.order.id, 'ord-pp');
assert.strictEqual(byPo.matchedBy, 'PO');

// 3. Scan by Batch MRN
const byMrn = findRequisitionByScanCode('MRN-500-01', orders, rolls, plans);
assert.ok(byMrn);
assert.strictEqual(byMrn.order.id, 'ord-pp');
assert.strictEqual(byMrn.matchedBy, 'MRN');

// 4. Scan by Roll ID
const byRoll = findRequisitionByScanCode('STY-500-58-01', orders, rolls, plans);
assert.ok(byRoll);
assert.strictEqual(byRoll.order.id, 'ord-pp');
assert.strictEqual(byRoll.matchedBy, 'ROLL');

// 5. Store requisition snapshot calculation (shortfall, rolls, trims)
const ppSnap = computeStoreRequisitionSnapshot(orders[1], rolls, plans, trims);
assert.strictEqual(ppSnap.matchedRolls.length, 1);
assert.strictEqual(ppSnap.otherSampleRolls.length, 1);
assert.strictEqual(ppSnap.totalReceivedYards, 120);
assert.strictEqual(ppSnap.totalAvailableYards, 120);
assert.strictEqual(ppSnap.cadTotalYards, 180);
assert.strictEqual(ppSnap.shortfallYards, 60); // 180 CAD - 120 Store = 60 Yds still needed
assert.strictEqual(ppSnap.trimsReadyCount, 3);
assert.deepStrictEqual(ppSnap.missingTrims, ['Zipper']);
assert.strictEqual(ppSnap.activeBatchesCount, 1);
assert.strictEqual(ppSnap.totalPlannedPcs, 60);

// 6. Suggested fabric yards pre-fill helper
assert.strictEqual(getSuggestedFabricYardsForOrder(ppSnap), '60');
const noCadSnap = computeStoreRequisitionSnapshot(
  { ...orders[1], consumptionTotalYards: undefined },
  [],
  [],
  []
);
assert.strictEqual(getSuggestedFabricYardsForOrder(noCadSnap), '');

console.log('✅ All Store Requisition Scan & Snapshot tests passed!');
