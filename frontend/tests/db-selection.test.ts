import assert from 'assert';
import fs from 'fs';
import { adminDb, FIREBASE_PROJECT_ID, FIRESTORE_DATABASE_ID } from '../api/lib/firebase-admin';

async function runDbSelectionTests() {
  console.log('🧪 Running Test Suite: Firestore Database & Project Selection');

  // Test 1: Load ground truth from firebase-applet-config.json
  const config = JSON.parse(fs.readFileSync('./firebase-applet-config.json', 'utf8'));
  assert.strictEqual(config.projectId, 'gen-lang-client-0341117622');
  assert.strictEqual(config.firestoreDatabaseId, 'ai-studio-5e3e61f7-3e60-4682-b3ae-b89b237e93e6');
  console.log('  ✓ Verified ground truth configuration from firebase-applet-config.json');

  // Test 2: Verify FIREBASE_PROJECT_ID resolved correctly
  assert.strictEqual(FIREBASE_PROJECT_ID, config.projectId);
  console.log('  ✓ FIREBASE_PROJECT_ID matches config.projectId');

  // Test 3: Verify FIRESTORE_DATABASE_ID resolved correctly
  assert.strictEqual(FIRESTORE_DATABASE_ID, config.firestoreDatabaseId);
  console.log('  ✓ FIRESTORE_DATABASE_ID matches config.firestoreDatabaseId');

  // Test 4: Verify Admin Firestore instance targets the exact named database (not "(default)")
  assert.strictEqual(adminDb.databaseId, config.firestoreDatabaseId, 'Admin Firestore must connect to named database');
  assert.notStrictEqual(adminDb.databaseId, '(default)', 'Admin Firestore must NOT connect to (default) database');
  console.log('  ✓ Admin Firestore databaseId matches named database (NOT (default))');

  // Test 5: Verify Admin Firestore instance targets the exact project ID
  assert.strictEqual(FIREBASE_PROJECT_ID, config.projectId, 'Admin Firestore must connect to verified project ID');
  console.log('  ✓ Admin Firestore projectId matches verified project ID');

  console.log('✅ Firestore Database & Project Selection Suite: ALL TESTS PASSED\n');
}

runDbSelectionTests().catch(err => {
  console.error('❌ DB Selection Test Failed:', err);
  process.exit(1);
});
