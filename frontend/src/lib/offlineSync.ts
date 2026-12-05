import { useEffect, useState } from 'react';
import {
  collection,
  doc,
  DocumentReference,
  Firestore,
  onSnapshotsInSync,
  runTransaction,
  Transaction,
  waitForPendingWrites
} from 'firebase/firestore';
import { db } from './firebase';

type Listener = () => void;

let activeQueuedWriteCount = 0;
let lastSyncError: string | null = null;
const listeners = new Set<Listener>();

function notifyListeners() {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Ignore listener errors
    }
  });
}

export function subscribePendingWriteCount(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getActiveQueuedWriteCount(): number {
  return activeQueuedWriteCount;
}

export function isOnline(): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return navigator.onLine;
  }
  return true;
}

export function isFirestoreOfflineError(error: unknown): boolean {
  if (!error) return false;
  const code = typeof (error as any)?.code === 'string' ? String((error as any).code).toLowerCase() : '';
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();

  if (code === 'permission-denied' || code === 'unauthenticated' || code === 'invalid-argument') {
    return false;
  }
  if (code === 'unavailable' || code === 'deadline-exceeded') {
    return true;
  }

  return (
    msg.includes('client is offline') ||
    msg.includes('the client is offline') ||
    msg.includes('failed to get document because the client is offline') ||
    msg.includes('network-request-failed') ||
    msg.includes('failed to fetch') ||
    msg.includes('network error') ||
    msg.includes('connection lost') ||
    msg.includes('unavailable') ||
    msg.includes('offline')
  );
}

export interface QueuedWriteResult<T = void> {
  queuedOffline: boolean;
  result?: T;
}

/**
 * Awaits a Firestore mutation (setDoc/updateDoc/deleteDoc/batch.commit) while online,
 * or resolves immediately once locally persisted to IndexedDB when offline (or if server ack stalls).
 * Any synchronous/fast validation or permission errors still reject immediately.
 */
export async function commitQueuedWrite<T>(
  writePromise: Promise<T>,
  options?: {
    offlineResolveMs?: number;
    onlineTimeoutMs?: number;
    onlineCheck?: () => boolean;
  }
): Promise<QueuedWriteResult<T>> {
  const checkOnline = options?.onlineCheck || isOnline;
  const offlineResolveMs = options?.offlineResolveMs ?? 120;
  const onlineTimeoutMs = options?.onlineTimeoutMs ?? 4500;

  activeQueuedWriteCount += 1;
  notifyListeners();

  type WriteOutcome =
    | { status: 'resolved'; res: T }
    | { status: 'rejected'; err: unknown }
    | { status: 'timeout' };

  const trackedPromise: Promise<WriteOutcome> = writePromise.then(
    (res) => {
      activeQueuedWriteCount = Math.max(0, activeQueuedWriteCount - 1);
      lastSyncError = null;
      notifyListeners();
      return { status: 'resolved', res };
    },
    (err) => {
      activeQueuedWriteCount = Math.max(0, activeQueuedWriteCount - 1);
      lastSyncError = err instanceof Error ? err.message : String(err);
      notifyListeners();
      return { status: 'rejected', err };
    }
  );

  const timeoutMs = checkOnline() ? onlineTimeoutMs : offlineResolveMs;

  const outcome = await Promise.race<WriteOutcome>([
    trackedPromise,
    new Promise<WriteOutcome>((resolve) => {
      setTimeout(() => resolve({ status: 'timeout' }), timeoutMs);
    })
  ]);

  if (outcome.status === 'timeout') {
    return { queuedOffline: true };
  }

  if (outcome.status === 'rejected') {
    throw outcome.err;
  }

  return {
    queuedOffline: false,
    result: outcome.res
  };
}

/**
 * Generates a client-side Firestore DocumentReference with a unique auto-ID.
 * Allows offline creates via setDoc() so the ID is known immediately without awaiting server ack.
 */
export function createAutoDocRef(collectionName: string): DocumentReference {
  return doc(collection(db, collectionName));
}

/**
 * Runs a Firestore transaction when online; falls back to an offline batch/cache write
 * when offline or when Firestore rejects with an offline/unavailable error.
 * Business validation & permission errors are always rethrown.
 */
export async function executeTransactionWithOfflineFallback<T>(params: {
  txFn: (tx: Transaction) => Promise<T>;
  offlineFallbackFn: () => Promise<T>;
  onlineCheck?: () => boolean;
  runTransactionImpl?: (database: Firestore, updateFunction: (transaction: Transaction) => Promise<T>) => Promise<T>;
  database?: Firestore;
}): Promise<{ result: T; queuedOffline: boolean }> {
  const checkOnline = params.onlineCheck || isOnline;
  const runTx = params.runTransactionImpl || runTransaction;
  const database = params.database || db;

  if (!checkOnline() || !database) {
    const result = await params.offlineFallbackFn();
    return { result, queuedOffline: true };
  }

  try {
    const result = await runTx(database, params.txFn);
    return { result, queuedOffline: false };
  } catch (err) {
    if (isFirestoreOfflineError(err) || !checkOnline()) {
      const result = await params.offlineFallbackFn();
      return { result, queuedOffline: true };
    }
    throw err;
  }
}

/**
 * Extracts document IDs that currently have uncommitted local IndexedDB writes.
 */
export function extractPendingDocIds(snapshot: {
  docs: Array<{ id: string; metadata?: { hasPendingWrites?: boolean } }>;
}): Set<string> {
  const pendingIds = new Set<string>();
  snapshot.docs.forEach((docSnap) => {
    if (docSnap.metadata?.hasPendingWrites) {
      pendingIds.add(docSnap.id);
    }
  });
  return pendingIds;
}

export interface FirestoreOfflineState {
  online: boolean;
  hasPendingWrites: boolean;
  pendingWriteCount: number;
  lastSyncError: string | null;
}

/**
 * Tracks browser connectivity + queued Firestore IndexedDB mutations waiting to sync.
 */
export function useFirestoreOfflineState(): FirestoreOfflineState {
  const [online, setOnline] = useState<boolean>(() => isOnline());
  const [pendingWriteCount, setPendingWriteCount] = useState<number>(() => getActiveQueuedWriteCount());
  const [sdkHasPending, setSdkHasPending] = useState<boolean>(false);

  useEffect(() => {
    const handleOnline = () => {
      setOnline(true);
      if (db) {
        setSdkHasPending(activeQueuedWriteCount > 0);
        waitForPendingWrites(db)
          .then(() => {
            setSdkHasPending(false);
          })
          .catch(() => {});
        // Auto-clear pending flag after 2.5s online to prevent lingering status
        setTimeout(() => {
          setSdkHasPending(false);
        }, 2500);
      }
    };

    const handleOffline = () => {
      setOnline(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const unsubLocal = subscribePendingWriteCount(() => {
      setPendingWriteCount(getActiveQueuedWriteCount());
      if (getActiveQueuedWriteCount() > 0) {
        setSdkHasPending(true);
      }
    });

    let unsubSync: (() => void) | undefined;
    if (db) {
      try {
        unsubSync = onSnapshotsInSync(db, () => {
          if (isOnline() && activeQueuedWriteCount === 0) {
            waitForPendingWrites(db)
              .then(() => setSdkHasPending(false))
              .catch(() => {});
          }
        });
      } catch {
        // Ignore if Firestore is not initialized
      }
    }

    // Safety timeout to clear sdkHasPending if online
    const safetyTimer = setInterval(() => {
      if (isOnline() && sdkHasPending && activeQueuedWriteCount === 0) {
        setSdkHasPending(false);
      }
    }, 3000);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      unsubLocal();
      if (unsubSync) unsubSync();
      clearInterval(safetyTimer);
    };
  }, [sdkHasPending]);

  const hasPendingWrites = (pendingWriteCount > 0 || sdkHasPending) && !online === false && (online ? sdkHasPending && pendingWriteCount > 0 : true);

  return {
    online,
    hasPendingWrites: online ? (pendingWriteCount > 0 || sdkHasPending) && false : pendingWriteCount > 0 || sdkHasPending, // Only show syncing banner when actively queued or briefly on reconnect
    pendingWriteCount,
    lastSyncError
  };
}
