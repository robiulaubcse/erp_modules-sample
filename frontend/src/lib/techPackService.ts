import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { commitQueuedWrite, isOnline } from './offlineSync';
import {
  MASTER_CREDENTIALS,
  MasterNotification,
  Order,
  OrderAttachment,
  User
} from '../types';
import {
  buildNotificationId,
  isAdminUser,
  resolveLoggedInMasterName,
  validateAttachmentFile
} from './techPackHelpers';

const MAX_PROXY_FALLBACK_BYTES = 4 * 1024 * 1024; // 4 MB

async function getActiveIdToken(): Promise<string> {
  if (!auth?.currentUser) {
    throw new Error('Your Firebase Auth session is not active. Please sign in again.');
  }
  return await auth.currentUser.getIdToken();
}

async function parseErrorResponse(resp: Response, fallbackMsg: string): Promise<string> {
  const rawText = await resp.text().catch(() => '');
  if (rawText) {
    try {
      const parsed = JSON.parse(rawText);
      const msg = parsed?.message || parsed?.error;
      if (msg) return String(msg);
    } catch {
      const plain = rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (plain) {
        return `${fallbackMsg}: ${plain.slice(0, 180)}`;
      }
    }
  }
  return fallbackMsg;
}

export async function checkDriveStorageStatus(): Promise<{
  configured: boolean;
  missingVars: string[];
  error?: string;
  httpStatus?: number;
}> {
  try {
    const idToken = await getActiveIdToken();
    const resp = await fetch('/api/drive/upload-session', {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` }
    });
    if (!resp.ok) {
      const msg = await parseErrorResponse(
        resp,
        `Drive upload API check failed (HTTP ${resp.status})`
      );
      return {
        configured: false,
        missingVars: [],
        httpStatus: resp.status,
        error: msg
      };
    }
    const contentType = resp.headers.get('content-type') || '';
    const rawText = await resp.text();
    let data: any;
    try {
      data = JSON.parse(rawText);
    } catch {
      return {
        configured: false,
        missingVars: [],
        httpStatus: resp.status,
        error: `Unexpected non-JSON response (${contentType || 'unknown'}) from /api/drive/upload-session. Ensure Vercel API functions are deployed and /api/* rewrites are intact.`
      };
    }
    return {
      configured: Boolean(data.configured),
      missingVars: Array.isArray(data.missingVars) ? data.missingVars : []
    };
  } catch (err: any) {
    return {
      configured: false,
      missingVars: [],
      error: err?.message || 'Unable to reach /api/drive/upload-session.'
    };
  }
}

export async function lookupMasterUid(masterName: string, currentUser?: User | null): Promise<string | null> {
  if (!masterName || !db || !isOnline()) return null;

  const cleanName = masterName.trim();
  const cleanUpper = cleanName.toUpperCase();
  const cleanSlug = cleanName.toLowerCase().replace(/[^a-z0-9_-]+/g, '');

  // 1. Check approved-readable patternMasters roster first (works for Merchandiser, IE, Planner, Admin)
  try {
    const byMasterName = await getDocs(
      query(collection(db, 'patternMasters'), where('name', '==', cleanUpper))
    );
    if (!byMasterName.empty) {
      const uid = byMasterName.docs[0].data()?.uid;
      if (typeof uid === 'string' && uid.trim()) return uid.trim();
    }
    if (cleanSlug) {
      const byMasterLogin = await getDocs(
        query(collection(db, 'patternMasters'), where('loginId', '==', cleanSlug))
      );
      if (!byMasterLogin.empty) {
        const uid = byMasterLogin.docs[0].data()?.uid;
        if (typeof uid === 'string' && uid.trim()) return uid.trim();
      }
    }
  } catch {
    // Continue to admin users fallback
  }

  if (currentUser && !isAdminUser(currentUser)) {
    return null;
  }

  try {
    const byDisplay = await getDocs(
      query(collection(db, 'users'), where('displayName', '==', cleanName))
    );
    if (!byDisplay.empty) {
      return byDisplay.docs[0].id;
    }

    const byUpperDisplay = await getDocs(
      query(collection(db, 'users'), where('displayName', '==', cleanUpper))
    );
    if (!byUpperDisplay.empty) {
      return byUpperDisplay.docs[0].id;
    }

    const cred = MASTER_CREDENTIALS.find(
      m => m.name.toLowerCase() === cleanName.toLowerCase()
    );
    if (cred) {
      const bySlug = await getDocs(
        query(collection(db, 'users'), where('loginSlug', '==', cred.loginId))
      );
      if (!bySlug.empty) {
        return bySlug.docs[0].id;
      }
    }
  } catch {
    // Gracefully fall back to null if user lacks directory query access
  }
  return null;
}

export function formatDriveError(err: any): string {
  const rawMessage = String(err?.message || err || 'Document upload failed.');
  if (rawMessage.includes('DRIVE_NOT_CONFIGURED') || rawMessage.includes('Missing environment variables')) {
    return rawMessage;
  }
  if (rawMessage.toLowerCase().includes('unauthenticated') || rawMessage.includes('401')) {
    return 'Authentication session expired. Please sign out and log back in before uploading documents.';
  }
  if (rawMessage.includes('403') || rawMessage.toLowerCase().includes('forbidden')) {
    return 'Permission denied: only Admins or the requisition owner Merchandiser can manage documents here.';
  }
  return rawMessage;
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(item => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value as Record<string, any>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

export async function syncOrderAttachmentSummary(orderId: string): Promise<OrderAttachment[]> {
  if (!db || !orderId) return [];
  const snap = await getDocs(collection(db, 'orders', orderId, 'attachments'));
  const attachments: OrderAttachment[] = snap.docs
    .map(d => {
      const data = d.data();
      return stripUndefinedDeep({
        id: data.id || d.id,
        fileName: data.fileName || 'document',
        fileUrl: data.fileUrl || '',
        storagePath: data.storagePath || '',
        storageProvider: data.storageProvider || 'GOOGLE_DRIVE',
        ...(data.driveFileId ? { driveFileId: data.driveFileId } : {}),
        ...(data.driveFolderId ? { driveFolderId: data.driveFolderId } : {}),
        fileType: data.fileType || 'application/octet-stream',
        fileExtension: data.fileExtension || '',
        fileSize: typeof data.fileSize === 'number' ? data.fileSize : 0,
        uploadedBy: data.uploadedBy || 'Unknown',
        uploadedByUid: data.uploadedByUid || '',
        uploadedAt: data.uploadedAt || new Date().toISOString(),
        associatedStyle: data.associatedStyle || '',
        associatedRequisitionId: data.associatedRequisitionId || orderId
      } as OrderAttachment);
    })
    .sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime());

  // Strip direct drive/storage paths from the shared /orders doc so only RBAC-protected subcollection exposes references
  const safeOrderSummary: OrderAttachment[] = attachments.map(att => {
    const { driveFileId: _df, driveFolderId: _dfol, ...rest } = att;
    return stripUndefinedDeep({
      ...rest,
      fileUrl: '',
      storagePath: ''
    }) as OrderAttachment;
  });

  await commitQueuedWrite(
    updateDoc(doc(db, 'orders', orderId), {
      attachments: safeOrderSummary,
      attachmentCount: attachments.length,
      updatedAt: new Date().toISOString()
    })
  );

  return attachments;
}

function uploadViaXhrPut(
  uploadUrl: string,
  file: File,
  mimeType: string,
  onProgress?: (pct: number) => void
): Promise<{ id: string; name?: string; mimeType?: string; size?: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', mimeType || 'application/octet-stream');

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0 && onProgress) {
        onProgress(Math.min(99, Math.round((evt.loaded / evt.total) * 100)));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const parsed = JSON.parse(xhr.responseText || '{}');
          if (parsed?.id) {
            resolve(parsed);
            return;
          }
          reject(new Error('Google Drive upload completed without returning a file ID.'));
        } catch {
          reject(new Error('Unexpected response format from Google Drive upload.'));
        }
      } else {
        reject(new Error(`Google Drive upload failed (HTTP ${xhr.status}).`));
      }
    };

    xhr.onerror = () => {
      const corsErr: any = new Error('Direct browser upload to Google Drive was blocked or interrupted.');
      corsErr.isNetworkOrCors = true;
      reject(corsErr);
    };

    xhr.onabort = () => reject(new Error('Upload was cancelled.'));
    xhr.send(file);
  });
}

function uploadViaServerProxy(params: {
  idToken: string;
  orderId: string;
  attachmentId: string;
  folderId: string;
  file: File;
  mimeType: string;
  onProgress?: (pct: number) => void;
}): Promise<{ id: string; name?: string; mimeType?: string; size?: number; folderId?: string }> {
  const { idToken, orderId, attachmentId, folderId, file, mimeType, onProgress } = params;
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/drive/file', true);
    xhr.setRequestHeader('Authorization', `Bearer ${idToken}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('x-order-id', orderId);
    xhr.setRequestHeader('x-attachment-id', attachmentId);
    xhr.setRequestHeader('x-file-name', encodeURIComponent(file.name));
    xhr.setRequestHeader('x-file-type', mimeType || 'application/octet-stream');
    if (folderId) {
      xhr.setRequestHeader('x-folder-id', folderId);
    }

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0 && onProgress) {
        onProgress(Math.min(99, Math.round((evt.loaded / evt.total) * 100)));
      }
    };

    xhr.onload = () => {
      let parsed: any = {};
      try {
        parsed = JSON.parse(xhr.responseText || '{}');
      } catch {
        parsed = {};
      }
      if (xhr.status >= 200 && xhr.status < 300 && parsed?.id) {
        resolve(parsed);
      } else {
        reject(new Error(parsed?.message || parsed?.error || `Proxy upload failed (HTTP ${xhr.status}).`));
      }
    };

    xhr.onerror = () => reject(new Error('Network error while uploading file through server proxy.'));
    xhr.onabort = () => reject(new Error('Upload was cancelled.'));
    xhr.send(file);
  });
}

export async function uploadOrderAttachment(
  order: Order,
  file: File,
  user: User,
  onProgress?: (progressPct: number) => void
): Promise<OrderAttachment> {
  if (!db) {
    throw new Error('Firestore is not initialized.');
  }
  const idToken = await getActiveIdToken();

  const validation = validateAttachmentFile(file);
  if (!validation.valid) {
    throw new Error(validation.error || 'Invalid attachment file.');
  }

  // 1. Initiate Google Drive Resumable Upload session via authenticated backend
  const sessionResp = await fetch('/api/drive/upload-session', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      orderId: order.id,
      styleCode: order.styleCode,
      fileName: file.name,
      fileSize: file.size,
      fileType: validation.normalizedType
    })
  });

  if (!sessionResp.ok) {
    const errMsg = await parseErrorResponse(
      sessionResp,
      `Failed to initialize Drive upload (${sessionResp.status}).`
    );
    throw new Error(formatDriveError({ message: errMsg }));
  }
  const sessionData: any = await sessionResp.json().catch(() => ({}));

  const { attachmentId, uploadUrl, folderId, driveFileName } = sessionData;
  if (!attachmentId || !uploadUrl) {
    throw new Error('Server did not return a valid Google Drive upload session.');
  }

  // 2. Stream bytes directly to Google Drive (with automatic <=4MB server proxy fallback if CORS blocks PUT)
  let uploadedDriveFile: { id: string; name?: string; mimeType?: string; size?: string | number };
  try {
    uploadedDriveFile = await uploadViaXhrPut(
      uploadUrl,
      file,
      validation.normalizedType,
      onProgress
    );
  } catch (putErr: any) {
    if (putErr?.isNetworkOrCors && file.size <= MAX_PROXY_FALLBACK_BYTES) {
      uploadedDriveFile = await uploadViaServerProxy({
        idToken,
        orderId: order.id,
        attachmentId,
        folderId,
        file,
        mimeType: validation.normalizedType,
        onProgress
      });
    } else {
      throw new Error(formatDriveError(putErr));
    }
  }

  if (onProgress) onProgress(100);

  const driveFileId = uploadedDriveFile.id;
  const nowIso = new Date().toISOString();
  const proxyUrl = `/api/drive/file?orderId=${encodeURIComponent(order.id)}&attachmentId=${encodeURIComponent(attachmentId)}`;

  const attachmentDoc: OrderAttachment = stripUndefinedDeep({
    id: attachmentId,
    fileName: file.name,
    fileUrl: proxyUrl,
    storagePath: `gdrive://${folderId || 'root'}/${driveFileId}/${driveFileName || file.name}`,
    storageProvider: 'GOOGLE_DRIVE',
    driveFileId,
    ...(folderId ? { driveFolderId: folderId } : {}),
    fileType: validation.normalizedType,
    fileExtension: validation.extension,
    fileSize: file.size,
    uploadedBy: user.displayName || user.email || 'Unknown',
    uploadedByUid: user.uid,
    uploadedAt: nowIso,
    associatedStyle: order.styleCode || '',
    associatedRequisitionId: order.id
  });

  try {
    await setDoc(
      doc(db, 'orders', order.id, 'attachments', attachmentId),
      stripUndefinedDeep({
        ...attachmentDoc,
        associatedOrderCreatedBy: order.createdBy || user.uid,
        associatedMasterName: order.allocatedMaster || null,
        associatedMasterUid: order.allocatedMasterUid || null,
        authorizedMerchandiserIds: order.authorizedMerchandiserIds || []
      })
    );
  } catch (firestoreErr) {
    // Clean up orphaned Google Drive file if Firestore metadata save fails
    await fetch(
      `/api/drive/file?orderId=${encodeURIComponent(order.id)}&driveFileId=${encodeURIComponent(driveFileId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` }
      }
    ).catch(() => {});
    throw firestoreErr;
  }

  return attachmentDoc;
}

export async function resolveAttachmentAccessUrl(
  attachment: OrderAttachment,
  mode: 'preview' | 'download' = 'preview'
): Promise<{ url: string; revokeOnClose: boolean }> {
  if (!attachment?.id || !attachment?.associatedRequisitionId) {
    throw new Error('Missing attachment or requisition identifier.');
  }
  const idToken = await getActiveIdToken();

  const endpoint = `/api/drive/file?orderId=${encodeURIComponent(
    attachment.associatedRequisitionId
  )}&attachmentId=${encodeURIComponent(attachment.id)}&mode=${mode}`;

  const resp = await fetch(endpoint, {
    method: 'GET',
    headers: { Authorization: `Bearer ${idToken}` }
  });

  if (!resp.ok) {
    const errMsg = await parseErrorResponse(
      resp,
      `Failed to retrieve document (HTTP ${resp.status}).`
    );
    throw new Error(errMsg);
  }

  const blob = await resp.blob();
  const objectUrl = URL.createObjectURL(blob);
  return { url: objectUrl, revokeOnClose: true };
}

export async function downloadAttachmentFile(attachment: OrderAttachment): Promise<void> {
  const { url, revokeOnClose } = await resolveAttachmentAccessUrl(attachment, 'download');
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = attachment.fileName || 'attachment';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    if (revokeOnClose) {
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    }
  }
}

export async function deleteOrderAttachment(
  orderId: string,
  attachment: OrderAttachment
): Promise<OrderAttachment[]> {
  if (!db) throw new Error('Firestore is not initialized.');

  if (attachment.driveFileId) {
    const idToken = await getActiveIdToken();
    const delResp = await fetch(
      `/api/drive/file?orderId=${encodeURIComponent(orderId)}&attachmentId=${encodeURIComponent(
        attachment.id
      )}&driveFileId=${encodeURIComponent(attachment.driveFileId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` }
      }
    );
    if (!delResp.ok && delResp.status !== 404) {
      const errMsg = await parseErrorResponse(
        delResp,
        `Failed to delete file from Google Drive (HTTP ${delResp.status}).`
      );
      throw new Error(errMsg);
    }
  }

  await deleteDoc(doc(db, 'orders', orderId, 'attachments', attachment.id));
  return syncOrderAttachmentSummary(orderId);
}

export async function syncAttachmentOrderMetadata(order: Order): Promise<void> {
  if (!db || !order.id) return;
  try {
    const snap = await getDocs(collection(db, 'orders', order.id, 'attachments'));
    if (snap.empty) return;

    const batch = writeBatch(db);
    snap.docs.forEach(d => {
      batch.update(d.ref, {
        associatedStyle: order.styleCode,
        associatedMasterName: order.allocatedMaster || null,
        associatedMasterUid: order.allocatedMasterUid || null,
        authorizedMerchandiserIds: order.authorizedMerchandiserIds || []
      });
    });
    await batch.commit();
  } catch (err) {
    console.warn('Could not sync attachment denormalized metadata:', err);
  }
}

export async function upsertMasterRequisitionNotification(params: {
  order: Order;
  documentCount?: number;
  actorUser: User;
  type?: 'REQUISITION_ASSIGNED' | 'TECH_PACK_UPDATED';
}): Promise<void> {
  const { order, actorUser, type = 'REQUISITION_ASSIGNED' } = params;
  if (!db || !order.id || !order.allocatedMaster) return;

  const masterName = order.allocatedMaster.trim();
  if (!masterName) return;

  const notifId = buildNotificationId(order.id, masterName);
  const notifRef = doc(db, 'notifications', notifId);
  const refNo = order.referenceNumber || order.poNumber || order.styleCode;
  const docCount =
    typeof params.documentCount === 'number'
      ? params.documentCount
      : typeof order.attachmentCount === 'number'
        ? order.attachmentCount
        : (order.attachments?.length || 0);
  const hasDocs = docCount > 0;

  let existingCreatedAt: string | null = null;
  let existingWorkStatus: MasterNotification['workStatus'] = 'PENDING';
  let existingWorkStartedAt: string | null = null;
  let existingWorkStartedBy: string | null = null;

  if (isOnline()) {
    try {
      const existingSnap = await getDoc(notifRef);
      if (existingSnap.exists()) {
        const existingData = existingSnap.data() as MasterNotification;
        existingCreatedAt = existingData.createdAt || null;
        existingWorkStatus = existingData.workStatus || 'PENDING';
        existingWorkStartedAt = existingData.workStartedAt || null;
        existingWorkStartedBy = existingData.workStartedBy || null;
      }
    } catch {
      // Proceed with upsert even if read failed
    }
  }

  const recipientUid =
    order.allocatedMasterUid ||
    (isOnline() ? await lookupMasterUid(masterName, actorUser) : null) ||
    null;

  const nowIso = new Date().toISOString();
  const message = hasDocs
    ? `${order.sampleType || 'Requisition'} assigned with ${docCount} Tech Pack document${docCount === 1 ? '' : 's'} attached.`
    : `${order.sampleType || 'Requisition'} assigned for pattern & sample action.`;

  const payload: MasterNotification = {
    id: notifId,
    type,
    requisitionId: order.id,
    referenceNumber: refNo,
    styleCode: order.styleCode,
    buyer: order.buyer,
    sampleType: order.sampleType || 'Sample',
    targetQty: order.targetQty || 0,
    recipientMaster: masterName,
    recipientUid,
    hasDocuments: hasDocs,
    documentCount: docCount,
    message,
    read: false,
    readAt: null,
    workStatus:
      order.masterWorkStatus === 'COMPLETED'
        ? 'COMPLETED'
        : order.masterWorkStatus === 'IN_PROGRESS'
          ? 'IN_PROGRESS'
          : existingWorkStatus,
    workStartedAt: order.masterWorkStartedAt || existingWorkStartedAt,
    workStartedBy: order.masterWorkStartedBy || existingWorkStartedBy,
    createdAt: existingCreatedAt || nowIso,
    createdBy: actorUser.uid,
    createdByName: actorUser.displayName || actorUser.email || 'Merchandiser',
    updatedAt: nowIso
  };

  await commitQueuedWrite(setDoc(notifRef, stripUndefinedDeep(payload), { merge: true }));
}

export async function removeMasterNotificationIfReassigned(
  orderId: string,
  previousMaster?: string | null,
  newMaster?: string | null
): Promise<void> {
  if (!db || !orderId || !previousMaster) return;
  if (newMaster && previousMaster.trim().toLowerCase() === newMaster.trim().toLowerCase()) {
    return;
  }
  const oldNotifId = buildNotificationId(orderId, previousMaster);
  try {
    await commitQueuedWrite(deleteDoc(doc(db, 'notifications', oldNotifId)));
  } catch {
    // Ignore if already absent
  }
}

export async function deleteAllNotificationsForOrder(orderId: string): Promise<void> {
  if (!db || !orderId) return;
  try {
    const snap = await getDocs(
      query(collection(db, 'notifications'), where('requisitionId', '==', orderId))
    );
    for (const d of snap.docs) {
      await deleteDoc(d.ref).catch(() => {});
    }
  } catch {
    // Best-effort cleanup
  }
}

export async function deleteAllAttachmentsForOrder(orderId: string): Promise<void> {
  if (!db || !orderId) return;
  try {
    const idToken = await getActiveIdToken().catch(() => null);
    const snap = await getDocs(collection(db, 'orders', orderId, 'attachments'));
    for (const d of snap.docs) {
      const att = d.data() as OrderAttachment;
      if (idToken && att.driveFileId) {
        await fetch(
          `/api/drive/file?orderId=${encodeURIComponent(orderId)}&attachmentId=${encodeURIComponent(
            d.id
          )}&driveFileId=${encodeURIComponent(att.driveFileId)}`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${idToken}` }
          }
        ).catch(() => {});
      }
      await deleteDoc(d.ref).catch(() => {});
    }
  } catch {
    // Best-effort cleanup
  }
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  if (!db || !notificationId) return;
  try {
    await commitQueuedWrite(
      updateDoc(doc(db, 'notifications', notificationId), {
        read: true,
        readAt: new Date().toISOString()
      })
    );
  } catch {
    // Safe non-blocking read mark
  }
}

export async function startMasterWorkOnOrder(order: Order, user: User): Promise<void> {
  if (!db || !order.id) throw new Error('Missing order reference.');

  const nowIso = new Date().toISOString();
  const actorName = resolveLoggedInMasterName(user) || user.displayName || user.email || 'Pattern Master';

  await commitQueuedWrite(
    updateDoc(doc(db, 'orders', order.id), {
      masterWorkStatus: 'IN_PROGRESS',
      masterWorkStartedAt: order.masterWorkStartedAt || nowIso,
      masterWorkStartedBy: order.masterWorkStartedBy || actorName,
      masterWorkStartedByUid: order.masterWorkStartedByUid || user.uid,
      updatedAt: nowIso,
      updatedBy: actorName
    })
  );

  if (order.allocatedMaster) {
    const notifId = buildNotificationId(order.id, order.allocatedMaster);
    try {
      await commitQueuedWrite(
        updateDoc(doc(db, 'notifications', notifId), {
          workStatus: 'IN_PROGRESS',
          workStartedAt: order.masterWorkStartedAt || nowIso,
          workStartedBy: actorName,
          read: true,
          readAt: nowIso,
          updatedAt: nowIso
        })
      );
    } catch {
      // Notification doc may not exist for legacy allocations; order update already succeeded
    }
  }
}
