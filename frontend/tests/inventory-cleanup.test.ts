import assert from 'assert';
import { CutPlan, Order, Roll } from '../src/types';
import {
  findLegacyTargetRollsToDelete,
  findOrphanedRolls,
  findRollsToDeleteForOrder,
  isLegacyPurgeRoll,
  LEGACY_STYLE_PURGE_PREFIXES
} from '../src/lib/inventoryCleanupHelpers';

console.log('Running Store/Inventory Cleanup & Cascading Style Deletion unit tests...');

// 1. Every legacy prefix in the screenshot list matches correctly (including cropped prefixes)
const legacySampleRolls: Roll[] = [
  { id: 'r1', factoryRollNo: '34566-56-1-02', styleCode: '34566-56-1', supplierRollNo: 'S1', currentYards: 10, originalYards: 10, width: 58, status: 'AVAILABLE', receivedAt: '2026-01-01' },
  { id: 'r2', factoryRollNo: '34566-56-1-01', styleCode: '34566-56-1', supplierRollNo: 'S2', currentYards: 10, originalYards: 10, width: 58, status: 'AVAILABLE', receivedAt: '2026-01-01' },
  { id: 'r3', factoryRollNo: '34566-COUNTERSAMPLE-58-01', styleCode: '34566-COUNTERSAMPLE', supplierRollNo: 'S3', currentYards: 10, originalYards: 10, width: 58, status: 'AVAILABLE', receivedAt: '2026-01-01' },
  { id: 'r4', factoryRollNo: 'EC26SS101010-1-A-1-58-01', styleCode: 'EC26SS101010-1-A-1', supplierRollNo: 'S4', currentYards: 10, originalYards: 10, width: 58, status: 'AVAILABLE', receivedAt: '2026-01-01' },
  { id: 'r5', factoryRollNo: '9999-IKKI-A-2-58', styleCode: '9999-IKKI-A-2', supplierRollNo: 'S5', currentYards: 10, originalYards: 10, width: 58, status: 'AVAILABLE', receivedAt: '2026-01-01' },
  { id: 'r6', factoryRollNo: '8987-123-A-NONDENIM-58', styleCode: '8987-123-A-NONDENIM', supplierRollNo: 'S6', currentYards: 10, originalYards: 10, width: 58, status: 'AVAILABLE', receivedAt: '2026-01-01' },
  { id: 'r7', factoryRollNo: '444-099-098-A-INDIGO-59', styleCode: '444-099-098-A-INDIGO', supplierRollNo: 'S7', currentYards: 10, originalYards: 10, width: 59, status: 'AVAILABLE', receivedAt: '2026-01-01' },
  { id: 'r8', factoryRollNo: '4441/858-SHAFI-C-A-58-01', styleCode: '4441/858-SHAFI-C-A', supplierRollNo: 'S8', currentYards: 10, originalYards: 10, width: 58, status: 'AVAILABLE', receivedAt: '2026-01-01' },
  { id: 'r9', factoryRollNo: '4441/858-980S-B-B-2-01', styleCode: '4441/858-980S-B-B', supplierRollNo: 'S9', currentYards: 10, originalYards: 10, width: 58, status: 'AVAILABLE', receivedAt: '2026-01-01' },
  { id: 'r10', factoryRollNo: 'LIVE-STYLE-9001-58-01', styleCode: 'LIVE-STYLE-9001', supplierRollNo: 'S10', currentYards: 25, originalYards: 25, width: 58, status: 'AVAILABLE', receivedAt: '2026-05-01' }
];

for (const prefix of LEGACY_STYLE_PURGE_PREFIXES) {
  assert.strictEqual(
    isLegacyPurgeRoll({ factoryRollNo: `${prefix}01`, styleCode: '' }),
    true,
    `Expected prefix ${prefix} to match`
  );
}

const legacyMatches = findLegacyTargetRollsToDelete(legacySampleRolls);
assert.strictEqual(legacyMatches.length, 9, 'All 9 legacy rolls should be matched while sparing live roll');
assert.strictEqual(legacyMatches.some((r) => r.id === 'r10'), false, 'Live roll r10 must not be flagged for legacy purge');

// 2. Cascading deletion when an order/style is deleted from Merchandiser/Admin
const orders: Order[] = [
  {
    id: 'ord-A',
    poNumber: 'PO-A',
    buyer: 'ZARA',
    styleCode: 'STYLE-ALPHA',
    fabricType: 'Denim',
    targetQty: 20,
    sizeBreakdown: { M: 20 },
    deliveryDate: '2026-06-01',
    createdAt: '2026-05-01',
    createdBy: 'u1'
  },
  {
    id: 'ord-B1',
    poNumber: 'PO-B1',
    buyer: 'H&M',
    styleCode: 'STYLE-BETA',
    fabricType: 'Twill',
    targetQty: 15,
    sizeBreakdown: { L: 15 },
    deliveryDate: '2026-06-05',
    createdAt: '2026-05-02',
    createdBy: 'u1'
  },
  {
    id: 'ord-B2',
    poNumber: 'PO-B2',
    buyer: 'H&M',
    styleCode: 'STYLE-BETA',
    fabricType: 'Twill',
    targetQty: 10,
    sizeBreakdown: { M: 10 },
    deliveryDate: '2026-06-10',
    createdAt: '2026-05-03',
    createdBy: 'u1'
  }
];

const plans: CutPlan[] = [
  {
    id: 'plan-A',
    orderId: 'ord-A',
    rollIds: ['roll-A-plan'],
    markerRatio: { M: 1 },
    layCount: 10,
    totalPlannedPcs: 10,
    mrnNo: 'MRN-A',
    status: 'PLANNED',
    plannedBy: 'planner',
    createdAt: '2026-05-02'
  }
];

const allRolls: Roll[] = [
  { id: 'roll-A-direct', orderId: 'ord-A', styleCode: 'STYLE-ALPHA', factoryRollNo: 'STYLE-ALPHA-58-01', supplierRollNo: 'SA1', currentYards: 20, originalYards: 20, width: 58, status: 'AVAILABLE', receivedAt: '2026-05-01' },
  { id: 'roll-A-plan', styleCode: 'STYLE-ALPHA', factoryRollNo: 'STYLE-ALPHA-58-02', supplierRollNo: 'SA2', currentYards: 15, originalYards: 15, width: 58, status: 'ISSUED', receivedAt: '2026-05-01' },
  { id: 'roll-A-remnant', parentRollId: 'roll-A-plan', styleCode: 'STYLE-ALPHA', factoryRollNo: 'STYLE-ALPHA-58-02-R', supplierRollNo: 'SA2', currentYards: 3, originalYards: 3, width: 58, status: 'REMNANT', receivedAt: '2026-05-02' },
  { id: 'roll-B1', orderId: 'ord-B1', styleCode: 'STYLE-BETA', factoryRollNo: 'STYLE-BETA-60-01', supplierRollNo: 'SB1', currentYards: 30, originalYards: 30, width: 60, status: 'AVAILABLE', receivedAt: '2026-05-02' },
  { id: 'roll-B2', orderId: 'ord-B2', styleCode: 'STYLE-BETA', factoryRollNo: 'STYLE-BETA-60-02', supplierRollNo: 'SB2', currentYards: 25, originalYards: 25, width: 60, status: 'AVAILABLE', receivedAt: '2026-05-03' },
  { id: 'roll-orphan', orderId: 'deleted-ord-999', styleCode: 'OLD-DELETED-STYLE', factoryRollNo: 'OLD-DELETED-STYLE-58-01', supplierRollNo: 'SO1', currentYards: 12, originalYards: 12, width: 58, status: 'AVAILABLE', receivedAt: '2026-04-01' }
];

// Deleting single-requisition style STYLE-ALPHA removes direct roll, plan roll, and remnant
const alphaDeletes = findRollsToDeleteForOrder(orders[0], orders, plans, allRolls);
assert.deepStrictEqual(
  alphaDeletes.map((r) => r.id).sort(),
  ['roll-A-direct', 'roll-A-plan', 'roll-A-remnant']
);

// Deleting ord-B1 when ord-B2 shares STYLE-BETA must NOT delete ord-B2's roll
const betaOneDeletes = findRollsToDeleteForOrder(orders[1], orders, plans, allRolls);
assert.deepStrictEqual(betaOneDeletes.map((r) => r.id), ['roll-B1']);

// 3. Orphan roll detection detects previously deleted style rolls while keeping active ones
const orphans = findOrphanedRolls(orders, plans, allRolls);
assert.deepStrictEqual(orphans.map((r) => r.id), ['roll-orphan']);

console.log('✅ Store/Inventory Cleanup & Cascading Style Deletion unit tests passed!');
