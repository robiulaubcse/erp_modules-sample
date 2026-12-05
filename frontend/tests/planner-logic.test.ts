import assert from 'assert';
import { calculateOptimalLayoutPlan } from '../api/lib/planner-service';

async function runPlannerLogicTests() {
  console.log('🧪 Running Test Suite: Planner Cut Optimization Engine');

  const mockOrder = {
    styleCode: 'STYLE-TEST-001',
    totalPieces: 100,
    sizeBreakdown: { 'S': 20, 'M': 40, 'L': 40 },
    sizeConsumption: { 'S': 0.45, 'M': 0.50, 'L': 0.55 }
  };

  const mockRolls = [
    { id: 'roll-plain-1', rollNumber: 'R01', pattern: 'Plain', currentYards: 120 },
    { id: 'roll-plain-2', rollNumber: 'R02', pattern: 'Plain', currentYards: 80 },
    { id: 'roll-stripe-1', rollNumber: 'R03', pattern: 'Stripe', currentYards: 40 }
  ];

  const plannedPerSize = { 'S': 0, 'M': 0, 'L': 0 };
  const remainingQty = 100;
  const layCount = 20;
  const tableLength = 17.0;

  const result = calculateOptimalLayoutPlan(
    mockOrder,
    mockRolls,
    plannedPerSize,
    remainingQty,
    layCount,
    tableLength
  );

  // Test 1: Result structure
  assert.ok(result.selectedRollIds && Array.isArray(result.selectedRollIds), 'selectedRollIds must be array');
  assert.ok(result.markerRatio && typeof result.markerRatio === 'object', 'markerRatio must be object');
  assert.strictEqual(result.layCount, 20, 'layCount must equal requested lay count');
  assert.ok(result.reasoning && typeof result.reasoning === 'string', 'reasoning must be string');
  console.log('  ✓ Planner output structure is valid');

  // Test 2: Single pattern integrity: only rolls from 'Plain' group are selected
  assert.ok(result.selectedRollIds.includes('roll-plain-1'), 'Large Plain roll should be selected');
  assert.strictEqual(result.selectedRollIds.includes('roll-stripe-1'), false, 'Stripe roll must NOT be mixed with Plain rolls');
  console.log('  ✓ Single pattern group integrity strictly preserved (no mixing)');

  // Test 3: Table length constraint check
  let calculatedMarkerLength = 0;
  for (const [size, ratio] of Object.entries(result.markerRatio)) {
    const cons = mockOrder.sizeConsumption[size as keyof typeof mockOrder.sizeConsumption] || 0.50;
    calculatedMarkerLength += (ratio as number) * cons;
  }
  assert.ok(calculatedMarkerLength <= tableLength, `Marker length (${calculatedMarkerLength}) must be <= table length limit (${tableLength})`);
  console.log(`  ✓ Marker length (${calculatedMarkerLength.toFixed(2)} YDS) adheres to table limit (${tableLength} YDS)`);

  console.log('✅ Planner Cut Optimization Suite: ALL TESTS PASSED\n');
}

runPlannerLogicTests().catch(err => {
  console.error('❌ Planner Logic Test Failed:', err);
  process.exit(1);
});
