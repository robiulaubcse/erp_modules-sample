import assert from 'assert';
import fs from 'fs';
import { verifyAdminAuthorization } from '../api/lib/firebase-admin';
import { ROLE_PRESETS, detectUserRolePreset, canUserEditSmvAndManpower } from '../src/types';

async function runAdminSecurityTests() {
  console.log('🧪 Running Test Suite: Admin Security & Authorization');

  // Test 1: User with custom claim 'admin: true' is authorized
  const tokenWithAdminClaim: any = {
    uid: 'user-custom-claim-123',
    email: 'normal@company.com',
    admin: true
  };
  const result1 = await verifyAdminAuthorization(tokenWithAdminClaim);
  assert.strictEqual(result1.isAuthorized, true, 'User with admin: true custom claim should be authorized');
  console.log('  ✓ Custom claim (admin: true) authorization passed');

  // Test 2: User with custom claim 'role: ADMIN' is authorized
  const tokenWithRoleClaim: any = {
    uid: 'user-role-claim-456',
    email: 'manager@company.com',
    role: 'ADMIN'
  };
  const result2 = await verifyAdminAuthorization(tokenWithRoleClaim);
  assert.strictEqual(result2.isAuthorized, true, 'User with role: ADMIN custom claim should be authorized');
  console.log('  ✓ Custom claim (role: ADMIN) authorization passed');

  // Test 3: User UID matching ADMIN_UIDS environment variable
  const originalAdminUids = process.env.ADMIN_UIDS;
  process.env.ADMIN_UIDS = 'uid-boss-001, uid-boss-002';
  const tokenWithConfiguredUid: any = {
    uid: 'uid-boss-001',
    email: 'boss@company.com'
  };
  const result3 = await verifyAdminAuthorization(tokenWithConfiguredUid);
  assert.strictEqual(result3.isAuthorized, true, 'User with UID in ADMIN_UIDS should be authorized');
  console.log('  ✓ Environment variable ADMIN_UIDS match passed');
  process.env.ADMIN_UIDS = originalAdminUids;

  // Test 4: Ordinary user with no claims and non-admin UID is denied
  const ordinaryUserToken: any = {
    uid: 'regular-worker-999',
    email: 'worker@company.com'
  };
  const result4 = await verifyAdminAuthorization(ordinaryUserToken);
  assert.strictEqual(result4.isAuthorized, false, 'Ordinary user without ADMIN roles should be denied');
  assert.ok(result4.reason, 'Denial reason should be present');
  console.log('  ✓ Unauthorized ordinary user correctly denied (403 condition)');

  // Test 5: Verified transition owner email
  const ownerToken: any = {
    uid: 'owner-uid-001',
    email: 'frshafi.tex@gmail.com'
  };
  const result5 = await verifyAdminAuthorization(ownerToken);
  assert.strictEqual(result5.isAuthorized, true, 'Owner transition account should remain authorized');
  console.log('  ✓ Owner transition authorization passed');

  // Test 6: Verify 5 standard Role Presets & preset detection
  const merchPreset = ROLE_PRESETS.find(p => p.id === 'MERCHANDISER');
  const qcPreset = ROLE_PRESETS.find(p => p.id === 'QC');
  const storePreset = ROLE_PRESETS.find(p => p.id === 'STORE');
  const guestPreset = ROLE_PRESETS.find(p => p.id === 'GUEST');
  const pMasterPreset = ROLE_PRESETS.find(p => p.id === 'P_MASTER');
  const iePreset = ROLE_PRESETS.find(p => p.id === 'IE');

  assert.ok(merchPreset && qcPreset && storePreset && guestPreset && pMasterPreset && iePreset, 'All 6 role presets must exist');
  assert.deepStrictEqual(merchPreset.roles, ['MERCHANDISER']);
  assert.strictEqual(merchPreset.viewOnlyRoles.length, 8);
  assert.deepStrictEqual(qcPreset.roles, ['PLANNER', 'CUTTER', 'SEWING', 'WASH', 'FINISHING']);
  assert.deepStrictEqual(storePreset.roles, ['STORE', 'TRIM_ACCES', 'FABRIC_ISSUE']);
  assert.deepStrictEqual(guestPreset.roles, []);
  assert.strictEqual(guestPreset.viewOnlyRoles.length, 9);
  assert.deepStrictEqual(pMasterPreset.roles, ['MERCHANDISER']);
  assert.strictEqual(pMasterPreset.viewOnlyRoles.length, 8);
  assert.deepStrictEqual(iePreset.roles, ['MERCHANDISER', 'STORE', 'TRIM_ACCES', 'FABRIC_ISSUE', 'PLANNER', 'CUTTER', 'SEWING', 'WASH', 'FINISHING']);
  assert.strictEqual(iePreset.viewOnlyRoles.length, 0);

  assert.strictEqual(
    detectUserRolePreset({ roles: [...pMasterPreset.roles], viewOnlyRoles: [...pMasterPreset.viewOnlyRoles], rolePreset: 'P_MASTER' }),
    'P_MASTER',
    'detectUserRolePreset must distinguish P_MASTER from MERCHANDISER'
  );
  assert.strictEqual(
    detectUserRolePreset({ roles: [...iePreset.roles], viewOnlyRoles: [...iePreset.viewOnlyRoles] }),
    'IE',
    'detectUserRolePreset must detect IE'
  );
  assert.strictEqual(
    detectUserRolePreset({ roles: [...guestPreset.roles], viewOnlyRoles: [...guestPreset.viewOnlyRoles] }),
    'GUEST',
    'detectUserRolePreset must detect GUEST from viewOnlyRoles'
  );
  console.log('  ✓ All 6 role presets (Merchandiser, QC, Store, Guest, P. Master, IE) verified');

  // Test 7: Verify firestore.rules supports viewOnlyRoles (Guest), guards rolePreset, & locks smv/manpower to IE + Admin
  const rulesText = fs.readFileSync('./firestore.rules', 'utf8');
  assert.ok(rulesText.includes('viewOnlyRoles') && rulesText.includes("'rolePreset'"), 'firestore.rules must support viewOnlyRoles read & guard rolePreset');
  assert.ok(rulesText.includes("rolePreset != 'P_MASTER'"), 'firestore.rules must keep styleFeedbacks read-only for P_MASTER');
  assert.ok(rulesText.includes('function isIEUser()'), 'firestore.rules must define isIEUser() helper');
  assert.ok(
    rulesText.includes("!request.resource.data.diff(resource.data).affectedKeys().hasAny(['smv', 'manpower'])"),
    'firestore.rules must prevent non-IE/non-Admin merchandisers from modifying smv or manpower'
  );
  console.log('  ✓ firestore.rules Guest read, P. Master Feedback, & IE/Admin SMV/Manpower rules verified');

  // Test 8: Verify SMV & Manpower editing access is strictly IE + Admin only
  assert.strictEqual(canUserEditSmvAndManpower({ roles: ['ADMIN'] }), true, 'Admin must be allowed to set SMV & Manpower');
  assert.strictEqual(
    canUserEditSmvAndManpower({ roles: [...iePreset.roles], viewOnlyRoles: [...iePreset.viewOnlyRoles], rolePreset: 'IE' }),
    true,
    'IE must be allowed to set SMV & Manpower'
  );
  assert.strictEqual(
    canUserEditSmvAndManpower({ roles: [...qcPreset.roles], viewOnlyRoles: [...qcPreset.viewOnlyRoles], rolePreset: 'QC' }),
    false,
    'QC must NOT be allowed to set SMV & Manpower'
  );
  assert.strictEqual(
    canUserEditSmvAndManpower({ roles: [...pMasterPreset.roles], viewOnlyRoles: [...pMasterPreset.viewOnlyRoles], rolePreset: 'P_MASTER' }),
    false,
    'P. Master must NOT be allowed to set SMV & Manpower'
  );
  assert.strictEqual(
    canUserEditSmvAndManpower({ roles: [...merchPreset.roles], viewOnlyRoles: [...merchPreset.viewOnlyRoles], rolePreset: 'MERCHANDISER' }),
    false,
    'Merchandiser must NOT be allowed to set SMV & Manpower'
  );
  assert.strictEqual(
    canUserEditSmvAndManpower({ roles: [...storePreset.roles], viewOnlyRoles: [...storePreset.viewOnlyRoles], rolePreset: 'STORE' }),
    false,
    'Store must NOT be allowed to set SMV & Manpower'
  );
  assert.strictEqual(
    canUserEditSmvAndManpower({ roles: [...guestPreset.roles], viewOnlyRoles: [...guestPreset.viewOnlyRoles], rolePreset: 'GUEST' }),
    false,
    'Guest must NOT be allowed to set SMV & Manpower'
  );
  assert.strictEqual(canUserEditSmvAndManpower({ roles: ['PENDING'] }), false, 'Pending user must NOT set SMV & Manpower');
  assert.strictEqual(canUserEditSmvAndManpower(null), false, 'Null user must NOT set SMV & Manpower');
  console.log('  ✓ SMV & Manpower access strictly restricted to IE and Admin');

  console.log('✅ Admin Security & Authorization Suite: ALL TESTS PASSED\n');
}

runAdminSecurityTests().catch(err => {
  console.error('❌ Admin Security Test Failed:', err);
  process.exit(1);
});
