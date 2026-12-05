import { collection, doc, getDocs, writeBatch } from 'firebase/firestore';
import { db } from './firebase';
import { isPatternMasterUserProfile, syncPatternMasterToFirestore } from './masterSync';
import { resolveLoggedInMasterName } from './techPackHelpers';
import { MasterNotification, Order, OrderAttachment, User } from '../types';

export interface IdentityMigrationContext {
  oldUids: string[];
  newUid: string;
  canonicalMasterName?: string | null;
}

export interface MigrationSummary {
  ordersUpdated: number;
  attachmentsUpdated: number;
  notificationsUpdated: number;
}

function replaceUidInList(list: unknown, oldSet: Set<string>, newUid: string): string[] | null {
  if (!Array.isArray(list)) return null;
  let changed = false;
  const next: string[] = [];
  const seen = new Set<string>();

  for (const item of list) {
    if (typeof item !== 'string' || !item.trim()) continue;
    const mapped = oldSet.has(item) ? newUid : item;
    if (mapped !== item) changed = true;
    if (!seen.has(mapped)) {
      seen.add(mapped);
      next.push(mapped);
    } else if (mapped === newUid && oldSet.has(item)) {
      changed = true;
    }
  }

  return changed ? next : null;
}

export function computeOrderIdentityPatch(
  order: Partial<Order>,
  ctx: IdentityMigrationContext
): Record<string, any> | null {
  const oldSet = new Set(ctx.oldUids.filter(u => Boolean(u) && u !== ctx.newUid));
  const newUid = ctx.newUid;
  const canonMasterLower = (ctx.canonicalMasterName || '').trim().toLowerCase();
  const orderMasterLower = (order.allocatedMaster || '').trim().toLowerCase();

  const patch: Record<string, any> = {};

  if (order.createdBy && oldSet.has(order.createdBy)) {
    patch.createdBy = newUid;
  }

  const matchesMasterName = Boolean(
    canonMasterLower &&
    orderMasterLower &&
    (orderMasterLower === canonMasterLower ||
      orderMasterLower.replace(/[\s.]+/g, '') === canonMasterLower.replace(/[\s.]+/g, ''))
  );

  if (
    (order.allocatedMasterUid && oldSet.has(order.allocatedMasterUid)) ||
    (matchesMasterName && order.allocatedMasterUid !== newUid)
  ) {
    patch.allocatedMasterUid = newUid;
  }

  if (order.masterWorkStartedByUid && oldSet.has(order.masterWorkStartedByUid)) {
    patch.masterWorkStartedByUid = newUid;
  }

  const nextAuthMerchs = replaceUidInList(order.authorizedMerchandiserIds, oldSet, newUid);
  if (nextAuthMerchs) {
    patch.authorizedMerchandiserIds = nextAuthMerchs;
  }

  return Object.keys(patch).length > 0 ? patch : null;
}

export function computeAttachmentIdentityPatch(
  att: Partial<OrderAttachment> & {
    associatedOrderCreatedBy?: string | null;
    associatedMasterUid?: string | null;
    authorizedMerchandiserIds?: string[];
  },
  ctx: IdentityMigrationContext
): Record<string, any> | null {
  const oldSet = new Set(ctx.oldUids.filter(u => Boolean(u) && u !== ctx.newUid));
  const newUid = ctx.newUid;
  const patch: Record<string, any> = {};

  if (att.uploadedByUid && oldSet.has(att.uploadedByUid)) {
    patch.uploadedByUid = newUid;
  }
  if (att.associatedOrderCreatedBy && oldSet.has(att.associatedOrderCreatedBy)) {
    patch.associatedOrderCreatedBy = newUid;
  }
  if (att.associatedMasterUid && oldSet.has(att.associatedMasterUid)) {
    patch.associatedMasterUid = newUid;
  }

  const nextAuthMerchs = replaceUidInList(att.authorizedMerchandiserIds, oldSet, newUid);
  if (nextAuthMerchs) {
    patch.authorizedMerchandiserIds = nextAuthMerchs;
  }

  return Object.keys(patch).length > 0 ? patch : null;
}

export function computeNotificationIdentityPatch(
  notif: Partial<MasterNotification>,
  ctx: IdentityMigrationContext
): Record<string, any> | null {
  const oldSet = new Set(ctx.oldUids.filter(u => Boolean(u) && u !== ctx.newUid));
  const newUid = ctx.newUid;
  const canonMasterLower = (ctx.canonicalMasterName || '').trim().toLowerCase();
  const notifMasterLower = (notif.recipientMaster || '').trim().toLowerCase();
  const patch: Record<string, any> = {};

  const matchesMasterName = Boolean(
    canonMasterLower &&
    notifMasterLower &&
    (notifMasterLower === canonMasterLower ||
      notifMasterLower.replace(/[\s.]+/g, '') === canonMasterLower.replace(/[\s.]+/g, ''))
  );

  if (
    (notif.recipientUid && oldSet.has(notif.recipientUid)) ||
    (matchesMasterName && notif.recipientUid !== newUid)
  ) {
    patch.recipientUid = newUid;
  }

  if (notif.createdBy && oldSet.has(notif.createdBy)) {
    patch.createdBy = newUid;
  }

  return Object.keys(patch).length > 0 ? patch : null;
}

async function commitBatchedUpdates(
  updates: Array<{ ref: ReturnType<typeof doc>; patch: Record<string, any> }>
): Promise<void> {
  if (!db || updates.length === 0) return;
  for (let i = 0; i < updates.length; i += 400) {
    const chunk = updates.slice(i, i + 400);
    const batch = writeBatch(db);
    chunk.forEach(({ ref, patch }) => batch.update(ref, patch));
    await batch.commit();
  }
}

export async function migrateUserIdentityAcrossFirestore(params: {
  oldUids: string[];
  newUid: string;
  targetUser: Partial<User>;
}): Promise<MigrationSummary> {
  const summary: MigrationSummary = {
    ordersUpdated: 0,
    attachmentsUpdated: 0,
    notificationsUpdated: 0
  };

  if (!db || !params.newUid) return summary;

  const cleanOldUids = Array.from(
    new Set(params.oldUids.filter(uid => Boolean(uid) && uid !== params.newUid))
  );
  const oldSet = new Set(cleanOldUids);
  const canonicalMasterName = isPatternMasterUserProfile(params.targetUser)
    ? resolveLoggedInMasterName({ ...params.targetUser, uid: params.newUid }) ||
      (params.targetUser.displayName || '').trim().toUpperCase() ||
      null
    : null;

  if (cleanOldUids.length === 0 && !canonicalMasterName) {
    return summary;
  }

  const ctx: IdentityMigrationContext = {
    oldUids: cleanOldUids,
    newUid: params.newUid,
    canonicalMasterName
  };

  const orderUpdates: Array<{ ref: ReturnType<typeof doc>; patch: Record<string, any> }> = [];
  const attachmentUpdates: Array<{ ref: ReturnType<typeof doc>; patch: Record<string, any> }> = [];
  const notificationUpdates: Array<{ ref: ReturnType<typeof doc>; patch: Record<string, any> }> = [];

  const ordersSnap = await getDocs(collection(db, 'orders'));
  const candidateOrdersForAttachments: string[] = [];

  ordersSnap.docs.forEach((orderDoc) => {
    const data = orderDoc.data() as Partial<Order>;
    const patch = computeOrderIdentityPatch(data, ctx);
    if (patch) {
      orderUpdates.push({ ref: doc(db, 'orders', orderDoc.id), patch });
    }

    const canonLower = (canonicalMasterName || '').trim().toLowerCase();
    const orderMasterLower = (data.allocatedMaster || '').trim().toLowerCase();
    const isRelatedOrder =
      Boolean(patch) ||
      (data.createdBy && (oldSet.has(data.createdBy) || data.createdBy === params.newUid)) ||
      (data.allocatedMasterUid && (oldSet.has(data.allocatedMasterUid) || data.allocatedMasterUid === params.newUid)) ||
      (Array.isArray(data.authorizedMerchandiserIds) &&
        data.authorizedMerchandiserIds.some(id => oldSet.has(id) || id === params.newUid)) ||
      (canonLower && orderMasterLower === canonLower);

    if (isRelatedOrder && (data.attachmentCount || (Array.isArray(data.attachments) && data.attachments.length > 0))) {
      candidateOrdersForAttachments.push(orderDoc.id);
    }
  });

  await commitBatchedUpdates(orderUpdates);
  summary.ordersUpdated = orderUpdates.length;

  for (const orderId of candidateOrdersForAttachments) {
    try {
      const attSnap = await getDocs(collection(db, 'orders', orderId, 'attachments'));
      attSnap.docs.forEach((attDoc) => {
        const attPatch = computeAttachmentIdentityPatch(attDoc.data() as any, ctx);
        if (attPatch) {
          attachmentUpdates.push({
            ref: doc(db, 'orders', orderId, 'attachments', attDoc.id),
            patch: attPatch
          });
        }
      });
    } catch (err) {
      console.warn(`Attachment migration skipped for order ${orderId}:`, err);
    }
  }

  await commitBatchedUpdates(attachmentUpdates);
  summary.attachmentsUpdated = attachmentUpdates.length;

  const notifsSnap = await getDocs(collection(db, 'notifications'));
  notifsSnap.docs.forEach((notifDoc) => {
    const patch = computeNotificationIdentityPatch(notifDoc.data() as Partial<MasterNotification>, ctx);
    if (patch) {
      notificationUpdates.push({ ref: doc(db, 'notifications', notifDoc.id), patch });
    }
  });

  await commitBatchedUpdates(notificationUpdates);
  summary.notificationsUpdated = notificationUpdates.length;

  if (isPatternMasterUserProfile(params.targetUser)) {
    await syncPatternMasterToFirestore({
      ...params.targetUser,
      uid: params.newUid
    }).catch(console.warn);
  }

  return summary;
}
