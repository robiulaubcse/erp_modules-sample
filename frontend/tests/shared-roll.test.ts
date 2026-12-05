import assert from 'assert';
import {
  buildInheritedRemnantFields,
  checkAdditionalStyleFabricWarning,
  computeDerivedRollUsage,
  doesRollHaveFabricForStyle,
  getPlannableYardsForRoll,
  getRawRemainingAvailableYards,
  getRemainingAvailableYards,
  hasIssueLineForStyle,
  isPartlyIssuedSharedRoll,
  isRollEligibleForPlanner,
  isRollShared,
  markRollIssueLinesOnCut,
  resolveCutPlanActualRollUsage
} from '../src/lib/sharedRollHelpers';
import {
  buildFabricUsageByStyleSummary,
  buildProductionReportCsv,
  buildProductionReportRows,
  buildSharedRollRegister
} from '../src/lib/productionReportHelpers';
import {
  findOrphanedRolls,
  findRollsToDeleteForOrder
} from '../src/lib/inventoryCleanupHelpers';
import { CutPlan, Order, Roll } from '../src/types';

console.log('Running Shared Fabric Roll End-to-End Unit Tests...');

const orderA: Order = {
  id: 'ord-a',
  poNumber: 'PO-A1',
  buyer: 'ZARA',
  kam: 'Sohely Suraiya',
  styleCode: 'STY-A',
  referenceNumber: 'REF-A',
  fabricType: 'Cotton Twill',
  targetQty: 100,
  sizeBreakdown: { M: 100 },
  deliveryDate: '2026-12-10',
  washType: 'WASH',
  consumptionTotalYards: 40,
  consumptionSubmitted: true,
  createdAt: '2026-11-20T09:00:00.000Z',
  createdBy: 'uid-merch'
};

const orderB: Order = {
  id: 'ord-b',
  poNumber: 'PO-B1',
  buyer: 'H&M',
  kam: 'Al Amin Hossain',
  styleCode: 'STY-B',
  referenceNumber: 'REF-B',
  fabricType: 'Single Jersey', // Intentional mismatch for soft warning check
  targetQty: 80,
  sizeBreakdown: { L: 80 },
  deliveryDate: '2026-12-12',
  washType: 'NON-WASH',
  consumptionTotalYards: 30,
  consumptionSubmitted: true,
  createdAt: '2026-11-20T10:00:00.000Z',
  createdBy: 'uid-merch'
};

const orderC: Order = {
  id: 'ord-c',
  poNumber: 'PO-C1',
  buyer: 'GAP',
  styleCode: 'STY-C',
  fabricType: 'Poly Fleece',
  targetQty: 50,
  sizeBreakdown: { S: 50 },
  deliveryDate: '2026-12-15',
  washType: 'NON-WASH',
  // No CAD total submitted
  createdAt: '2026-11-20T11:00:00.000Z',
  createdBy: 'uid-merch'
};

// (a) Old roll without new fields defaults to non-shared; shared roll sets isShared: true
const legacyRoll: Roll = {
  id: 'roll-legacy',
  orderId: 'ord-a',
  styleCode: 'STY-A',
  supplierRollNo: 'SUP-OLD-1',
  factoryRollNo: 'BD-STY-A-58-1',
  originalYards: 50,
  currentYards: 50,
  width: 58,
  shade: 'A',
  pattern: 'Twill',
  status: 'AVAILABLE',
  receivedAt: '2026-11-20T09:00:00.000Z'
};
assert.strictEqual(isRollShared(legacyRoll), false, 'Legacy roll without isShared must behave as non-shared');
assert.strictEqual(isPartlyIssuedSharedRoll(legacyRoll), false);

const sharedRoll: Roll = {
  id: 'roll-shared-1',
  orderId: 'ord-a',
  styleCode: 'STY-A',
  supplierRollNo: 'SUP-SH-1',
  factoryRollNo: 'BD-STY-A-60-2',
  originalYards: 100,
  currentYards: 100,
  width: 60,
  shade: 'A',
  pattern: 'Twill',
  status: 'AVAILABLE',
  isShared: true,
  issueLines: [],
  receivedAt: '2026-11-20T09:30:00.000Z'
};
assert.strictEqual(isRollShared(sharedRoll), true);

// (b) Issue shared roll to two styles (plus repeated issue to STY-A), remaining yards & soft warning
sharedRoll.issueLines = [
  {
    id: 'il-1',
    styleCode: 'STY-A',
    referenceNo: 'REF-A',
    plannedYards: 35,
    issuedBy: 'issuer@cutman.test',
    issuedAt: '2026-11-20T10:00:00.000Z',
    isCut: false
  },
  {
    id: 'il-2',
    styleCode: 'STY-A',
    referenceNo: 'REF-A',
    plannedYards: 10,
    issuedBy: 'issuer@cutman.test',
    issuedAt: '2026-11-20T10:05:00.000Z',
    isCut: false
  },
  {
    id: 'il-3',
    styleCode: 'STY-B',
    referenceNo: 'REF-B',
    plannedYards: 30,
    issuedBy: 'issuer@cutman.test',
    issuedAt: '2026-11-20T10:10:00.000Z',
    isCut: false
  }
];

assert.strictEqual(
  isPartlyIssuedSharedRoll(sharedRoll),
  true,
  'Shared roll stays AVAILABLE in DB while currentYards > 0 and shows Partly Issued in UI'
);
assert.strictEqual(getRemainingAvailableYards(sharedRoll), 25); // 100 - (35+10+30)
assert.strictEqual(getRawRemainingAvailableYards({ currentYards: 20, issueLines: sharedRoll.issueLines }), -55);

const fabricWarn = checkAdditionalStyleFabricWarning(sharedRoll, orderB, orderA);
assert.ok(fabricWarn && fabricWarn.includes('Single Jersey'), 'Soft warning should alert on fabric/pattern mismatch without blocking');

const compatibleWarn = checkAdditionalStyleFabricWarning(sharedRoll, orderA, orderA);
assert.strictEqual(compatibleWarn, null, 'Matching main style fabric should produce no warning');

// Master Allocation "Ready to sew" sees fabric for both main style STY-A and additional style STY-B
assert.strictEqual(doesRollHaveFabricForStyle(sharedRoll, 'STY-A'), true);
assert.strictEqual(doesRollHaveFabricForStyle(sharedRoll, 'STY-B'), true);
assert.strictEqual(doesRollHaveFabricForStyle(sharedRoll, 'STY-C'), false);

// (c) Cut Planner & Cutting (concurrent plans allowed on shared roll; legacy non-shared still locked)
assert.strictEqual(
  isRollEligibleForPlanner(legacyRoll, orderA, []),
  false,
  'Non-shared AVAILABLE roll cannot enter planner until ISSUED'
);
const issuedLegacyRoll: Roll = { ...legacyRoll, status: 'ISSUED' };
assert.strictEqual(isRollEligibleForPlanner(issuedLegacyRoll, orderA, []), true);
assert.strictEqual(isRollEligibleForPlanner(issuedLegacyRoll, orderB, []), false);

assert.strictEqual(isRollEligibleForPlanner(sharedRoll, orderA, []), true);
assert.strictEqual(isRollEligibleForPlanner(sharedRoll, orderB, []), true);
assert.strictEqual(isRollEligibleForPlanner(sharedRoll, orderC, []), false);

const planA: CutPlan = {
  id: 'plan-a',
  orderId: 'ord-a',
  rollIds: ['roll-shared-1'],
  rollEntries: [{ rollId: 'roll-shared-1', styleCode: 'STY-A' }],
  markerRatio: { M: 10 },
  layCount: 4,
  totalPlannedPcs: 40,
  mrnNo: 'BDL-20261120-1001',
  markerLength: 10, // needs 40 yds
  status: 'PLANNED',
  plannedBy: 'planner',
  createdAt: '2026-11-20T11:00:00.000Z'
};

// Shared roll remains eligible for STY-B while planA is PLANNED, with 60 plannable yards left
assert.strictEqual(getPlannableYardsForRoll(sharedRoll, [planA], [sharedRoll]), 60);
assert.strictEqual(isRollEligibleForPlanner(sharedRoll, orderB, [planA], [], [sharedRoll]), true);

// Non-shared roll IS blocked from second active plan once included in an active plan
const legacyPlan: CutPlan = {
  ...planA,
  id: 'plan-legacy',
  rollIds: ['roll-legacy']
};
assert.strictEqual(isRollEligibleForPlanner(issuedLegacyRoll, orderA, [legacyPlan]), false);

// Cut Plan A completes: deduct 42 actual yards (leftover = 58), marks STY-A issue line cut
planA.status = 'COMPLETED';
planA.completedAt = '2026-11-20T13:00:00.000Z';
planA.rollConsumptions = { 'roll-shared-1': 42 };
sharedRoll.currentYards = 58;
sharedRoll.issueLines = markRollIssueLinesOnCut(sharedRoll.issueLines, 'STY-A', planA.id);

assert.strictEqual(sharedRoll.issueLines[0].isCut, true);
assert.strictEqual(sharedRoll.issueLines[0].cutPlanId, 'plan-a');
assert.strictEqual(sharedRoll.issueLines[1].isCut, false, 'Only first matching uncut line should be marked cut');
assert.strictEqual(sharedRoll.issueLines[2].isCut, false);
// Remaining available yards now = 58 - (10 uncut STY-A + 30 uncut STY-B) = 18
assert.strictEqual(getRemainingAvailableYards(sharedRoll, [planA]), 18);

// Plan & Cut Style B for 28 actual yards -> leftover 30
const planB: CutPlan = {
  id: 'plan-b',
  orderId: 'ord-b',
  rollIds: ['roll-shared-1'],
  rollEntries: [{ rollId: 'roll-shared-1', styleCode: 'STY-B' }],
  markerRatio: { L: 8 },
  layCount: 4,
  totalPlannedPcs: 32,
  mrnNo: 'BDL-20261120-1002',
  markerLength: 7,
  status: 'COMPLETED',
  plannedBy: 'planner',
  createdAt: '2026-11-20T14:00:00.000Z',
  completedAt: '2026-11-20T15:00:00.000Z',
  rollConsumptions: { 'roll-shared-1': 28 }
};
sharedRoll.currentYards = 30;
sharedRoll.issueLines = markRollIssueLinesOnCut(sharedRoll.issueLines, 'STY-B', planB.id);

// (d) Derived usage per roll & Remnant inheritance & Cleanup protection
const derived = computeDerivedRollUsage(sharedRoll, [planA, planB], [orderA, orderB], [sharedRoll]);
assert.strictEqual(derived.totalCutYards, 70);
assert.strictEqual(derived.remainingYards, 30);
assert.deepStrictEqual(derived.byStyle, [
  { styleCode: 'STY-A', yardsUsed: 42 },
  { styleCode: 'STY-B', yardsUsed: 28 }
]);

// Remnant created from shared roll inherits isShared + styles
const inheritedFields = buildInheritedRemnantFields(sharedRoll, 'store-user', '2026-11-20T16:00:00.000Z');
const remnantRoll: Roll = {
  id: 'roll-rem-1',
  orderId: 'ord-a',
  styleCode: 'STY-A',
  supplierRollNo: 'SUP-SH-1-REM',
  factoryRollNo: 'BD-STY-A-60-2-R1',
  originalYards: 30,
  currentYards: 30,
  width: 60,
  shade: 'A',
  pattern: 'Twill',
  status: 'REMNANT',
  receivedAt: '2026-11-20T16:00:00.000Z',
  ...inheritedFields
};
assert.strictEqual(remnantRoll.isShared, true);
assert.deepStrictEqual(remnantRoll.sharedStyles, ['STY-A', 'STY-B']);
assert.strictEqual(hasIssueLineForStyle(remnantRoll, 'STY-B', [sharedRoll, remnantRoll]), true);
assert.strictEqual(isRollEligibleForPlanner(remnantRoll, orderB, [], [], [sharedRoll, remnantRoll]), true);

// Deleting STY-A must NOT auto-delete sharedRoll because STY-B survives in issueLines
const rollsToDeleteForA = findRollsToDeleteForOrder(orderA, [orderA, orderB], [], [sharedRoll, legacyRoll]);
assert.strictEqual(rollsToDeleteForA.some(r => r.id === 'roll-shared-1'), false);
assert.strictEqual(rollsToDeleteForA.some(r => r.id === 'roll-legacy'), true);
const orphansWhenBActive = findOrphanedRolls([orderB], [], [sharedRoll]);
assert.strictEqual(orphansWhenBActive.length, 0);

// (e) Production Report: Fabric Usage by Style, Shared Roll Register, CAD vs Actual diff, CSV columns
const fabricByStyle = buildFabricUsageByStyleSummary({
  orders: [orderA, orderB, orderC],
  cutPlans: [planA, planB],
  rolls: [sharedRoll]
});

const styASummary = fabricByStyle.find(s => s.styleCode === 'STY-A');
assert.ok(styASummary);
assert.strictEqual(styASummary.rollsUsedCount, 1);
assert.strictEqual(styASummary.sharedRollsUsedCount, 1);
assert.strictEqual(styASummary.totalYardsIssued, 45); // 35 + 10
assert.strictEqual(styASummary.totalYardsCut, 42);
assert.strictEqual(styASummary.cadTotalYards, 40);
assert.strictEqual(styASummary.cadActualDifference, 2); // 42 - 40

const styBSummary = fabricByStyle.find(s => s.styleCode === 'STY-B');
assert.ok(styBSummary);
assert.strictEqual(styBSummary.totalYardsIssued, 30);
assert.strictEqual(styBSummary.totalYardsCut, 28);
assert.strictEqual(styBSummary.cadTotalYards, 30);
assert.strictEqual(styBSummary.cadActualDifference, -2); // 28 - 30

const register = buildSharedRollRegister({
  rolls: [sharedRoll, legacyRoll],
  cutPlans: [planA, planB],
  orders: [orderA, orderB]
});
assert.strictEqual(register.sharedRollsCount, 1);
assert.strictEqual(register.totalOriginalYards, 100);
assert.strictEqual(register.totalRemainingYards, 30);
assert.strictEqual(register.rows[0].usedByCompactText, 'STY-A: 42.00 yds · STY-B: 28.00 yds');

const reportRows = buildProductionReportRows({
  orders: [orderA, orderB],
  cutPlans: [planA, planB],
  rolls: [sharedRoll],
  trims: [],
  styleFeedbacks: []
});
const csv = buildProductionReportCsv(reportRows);
const csvLines = csv.split('\n');
assert.strictEqual(csvLines.length, 3);
assert.ok(csvLines[0].includes('Is Shared'));
assert.ok(csvLines[0].includes('Roll No'));
assert.ok(csvLines[0].includes('Style'));
assert.ok(csvLines[0].includes('Yards Issued'));
assert.ok(csvLines[0].includes('Yards Cut'));
assert.ok(csvLines[0].includes('Remaining'));
assert.ok(csvLines[1].includes(',YES,'));
assert.ok(csvLines[1].includes('BD-STY-A-60-2'));

// (f) resolveCutPlanActualRollUsage legacy fallback without rollConsumptions
const legacyPlanCompleted: CutPlan = {
  id: 'plan-old-1',
  orderId: 'ord-a',
  rollIds: ['roll-legacy'],
  markerRatio: { M: 10 },
  layCount: 2,
  totalPlannedPcs: 20,
  mrnNo: 'MRN-OLD',
  markerLength: 5,
  status: 'COMPLETED',
  plannedBy: 'planner',
  createdAt: '2026-11-10T09:00:00.000Z'
};
const legacyResolved = resolveCutPlanActualRollUsage(legacyPlanCompleted, [legacyRoll], [orderA]);
assert.strictEqual(legacyResolved[0].styleCode, 'STY-A');
assert.strictEqual(legacyResolved[0].yardsUsed, 10);

console.log('✅ All Shared Fabric Roll unit tests passed!');
