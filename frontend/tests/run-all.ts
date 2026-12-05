import { spawnSync } from 'child_process';

const testFiles = [
  'tests/db-selection.test.ts',
  'tests/admin-security.test.ts',
  'tests/api-endpoints.test.ts',
  'tests/planner-logic.test.ts',
  'tests/techpack-workflow.test.ts',
  'tests/sewing-time.test.ts',
  'tests/production-report.test.ts',
  'tests/store-requisition-lookup.test.ts',
  'tests/kpi-analytics.test.ts',
  'tests/inventory-cleanup.test.ts',
  'tests/shared-roll.test.ts',
  'tests/offline-persistence.test.ts'
];

console.log('====================================================');
console.log('🚀 Running CUTMAN Production-Readiness Test Suite');
console.log('====================================================\n');

let totalPassed = 0;
let totalFailed = 0;

for (const testFile of testFiles) {
  console.log(`Running ${testFile}...`);
  const result = spawnSync('npx', ['tsx', testFile], {
    stdio: 'inherit',
    env: process.env
  });

  if (result.status === 0) {
    totalPassed++;
  } else {
    totalFailed++;
    console.error(`❌ ${testFile} failed with exit code ${result.status}`);
  }
}

console.log('====================================================');
console.log(`🏁 Test Summary: ${totalPassed} Passed, ${totalFailed} Failed`);
console.log('====================================================');

if (totalFailed > 0) {
  process.exit(1);
} else {
  process.exit(0);
}
