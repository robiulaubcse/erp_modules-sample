import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  commitQueuedWrite,
  executeTransactionWithOfflineFallback,
  extractPendingDocIds,
  getActiveQueuedWriteCount,
  isFirestoreOfflineError
} from '../src/lib/offlineSync';

async function runTests() {
  console.log('Running Offline Persistence & Sync Tests...');

  // 1. Offline error classification
  assert.equal(isFirestoreOfflineError(new Error('Failed to get document because the client is offline.')), true);
  assert.equal(isFirestoreOfflineError({ code: 'unavailable', message: 'Service unavailable' }), true);
  assert.equal(isFirestoreOfflineError({ code: 'deadline-exceeded', message: 'Timed out' }), true);
  assert.equal(isFirestoreOfflineError({ code: 'permission-denied', message: 'Missing or insufficient permissions' }), false);
  assert.equal(isFirestoreOfflineError({ code: 'invalid-argument', message: 'Invalid field' }), false);
  assert.equal(isFirestoreOfflineError(new Error('Cut plan must be IN_PROGRESS before completion')), false);

  // 2. commitQueuedWrite online resolution
  const onlineRes = await commitQueuedWrite(Promise.resolve('ok'), {
    onlineCheck: () => true,
    onlineTimeoutMs: 500
  });
  assert.deepEqual(onlineRes, { queuedOffline: false, result: 'ok' });
  assert.equal(getActiveQueuedWriteCount(), 0);

  // 3. commitQueuedWrite fast offline enqueue (returns queuedOffline: true while promise stays pending until reconnect)
  let releaseOfflineWrite!: (value: string) => void;
  const pendingOfflinePromise = new Promise<string>((resolve) => {
    releaseOfflineWrite = resolve;
  });

  const offlineRes = await commitQueuedWrite(pendingOfflinePromise, {
    onlineCheck: () => false,
    offlineResolveMs: 25
  });
  assert.equal(offlineRes.queuedOffline, true);
  assert.equal(getActiveQueuedWriteCount(), 1, 'Pending write counter should reflect queued local mutation');

  // Simulate reconnect ack
  releaseOfflineWrite('synced');
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(getActiveQueuedWriteCount(), 0, 'Pending write counter should clear after server ack');

  // 4. commitQueuedWrite rethrows fast permission/validation errors immediately
  await assert.rejects(
    () =>
      commitQueuedWrite(Promise.reject(Object.assign(new Error('permission-denied'), { code: 'permission-denied' })), {
        onlineCheck: () => false,
        offlineResolveMs: 50
      }),
    /permission-denied/
  );
  assert.equal(getActiveQueuedWriteCount(), 0);

  // 5. executeTransactionWithOfflineFallback -> online path
  let onlineTxCalled = false;
  let offlineFallbackCalled = false;
  const fakeDb = {} as any;
  const txOutcome = await executeTransactionWithOfflineFallback({
    database: fakeDb,
    onlineCheck: () => true,
    runTransactionImpl: (async (_db: any, fn: any) => fn({})) as any,
    txFn: async () => {
      onlineTxCalled = true;
      return 'tx-ok';
    },
    offlineFallbackFn: async () => {
      offlineFallbackCalled = true;
      return 'offline-ok';
    }
  });
  assert.equal(onlineTxCalled, true);
  assert.equal(offlineFallbackCalled, false);
  assert.deepEqual(txOutcome, { result: 'tx-ok', queuedOffline: false });

  // 6. executeTransactionWithOfflineFallback -> offline path when navigator is offline
  let offlineRan = false;
  const offlineOutcome = await executeTransactionWithOfflineFallback({
    database: fakeDb,
    onlineCheck: () => false,
    runTransactionImpl: (async () => {
      throw new Error('Should not attempt server transaction while offline');
    }) as any,
    txFn: async () => 'tx-ok',
    offlineFallbackFn: async () => {
      offlineRan = true;
      return 'batch-queued';
    }
  });
  assert.equal(offlineRan, true);
  assert.deepEqual(offlineOutcome, { result: 'batch-queued', queuedOffline: true });

  // 7. executeTransactionWithOfflineFallback -> falls back when transaction fails with offline error
  const lieFiOutcome = await executeTransactionWithOfflineFallback({
    database: fakeDb,
    onlineCheck: () => true,
    runTransactionImpl: (async () => {
      throw new Error('Failed to get document because the client is offline.');
    }) as any,
    txFn: async () => 'tx-ok',
    offlineFallbackFn: async () => 'liefi-queued'
  });
  assert.deepEqual(lieFiOutcome, { result: 'liefi-queued', queuedOffline: true });

  // 8. executeTransactionWithOfflineFallback -> rethrows real business validation errors
  await assert.rejects(
    () =>
      executeTransactionWithOfflineFallback({
        database: fakeDb,
        onlineCheck: () => true,
        runTransactionImpl: (async (_db: any, fn: any) => fn({})) as any,
        txFn: async () => {
          throw new Error('Roll already reserved by another plan');
        },
        offlineFallbackFn: async () => 'should-not-run'
      }),
    /Roll already reserved/
  );

  // 9. extractPendingDocIds extracts only docs with metadata.hasPendingWrites
  const pendingIds = extractPendingDocIds({
    docs: [
      { id: 'ord-1', metadata: { hasPendingWrites: true } },
      { id: 'ord-2', metadata: { hasPendingWrites: false } },
      { id: 'ord-3' }
    ]
  });
  assert.equal(pendingIds.has('ord-1'), true);
  assert.equal(pendingIds.has('ord-2'), false);
  assert.equal(pendingIds.has('ord-3'), false);

  // 10. Static check on firebase.ts persistentLocalCache configuration
  const firebaseSource = fs.readFileSync(path.join(process.cwd(), 'src/lib/firebase.ts'), 'utf8');
  assert.match(firebaseSource, /persistentLocalCache/);
  assert.match(firebaseSource, /persistentMultipleTabManager/);
  assert.match(firebaseSource, /CACHE_SIZE_UNLIMITED/);
  assert.match(firebaseSource, /initializeFirestore/);

  console.log('✅ All Offline Persistence & Sync Tests Passed!');
}

runTests().catch((err) => {
  console.error('❌ Offline persistence tests failed:', err);
  process.exit(1);
});
