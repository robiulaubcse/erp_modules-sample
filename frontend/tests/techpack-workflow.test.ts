import assert from 'assert';
import fs from 'fs';
import path from 'path';
import {
  ALLOWED_ATTACHMENT_EXTENSIONS,
  MAX_ATTACHMENT_SIZE_BYTES,
  buildMasterStoragePath,
  buildNotificationId,
  canUserAccessMasterAllocation,
  canUserAccessOrderAttachments,
  canUserModifyOrderAttachments,
  formatFileSize,
  getFileCategory,
  isAdminUser,
  isMasterOnlyUser,
  isMasterUser,
  isOrderAssignedToMaster,
  isPreviewableAttachment,
  resolveLoggedInMasterName,
  sanitizeFileName,
  validateAttachmentFile
} from '../src/lib/techPackHelpers';
import {
  computeAttachmentIdentityPatch,
  computeNotificationIdentityPatch,
  computeOrderIdentityPatch
} from '../src/lib/accountMigration';
import { MasterAccount, Order, User } from '../src/types';
import driveUploadSessionHandler from '../api/drive/upload-session';
import driveFileHandler from '../api/drive/file';
import { decodeFirestoreFields, extractBearerToken, extractDriveFolderId } from '../api/lib/google-drive';

function createMockResponse() {
  const res: any = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: any) {
      this.body = data;
      return this;
    },
    setHeader(name: string, value: string) {
      this.headers[name] = value;
      return this;
    }
  };
  return res;
}

async function runTechPackWorkflowTests() {
  console.log('🧪 Running Test Suite: Tech Pack Attachments, RBAC, Google Drive Proxy & Notifications');

  // 1. Supported & unsafe file validation
  const validFiles = [
    { name: 'tech_pack_v2.pdf', size: 1024 * 500, type: 'application/pdf' },
    { name: 'measurement_sheet.xlsx', size: 84200, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
    { name: 'bom_list.xls', size: 42000, type: 'application/vnd.ms-excel' },
    { name: 'comments.doc', size: 32000, type: 'application/msword' },
    { name: 'construction_spec.docx', size: 95000, type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
    { name: 'front_sketch.jpg', size: 512000, type: 'image/jpeg' },
    { name: 'back_sketch.jpeg', size: 512000, type: 'image/jpeg' },
    { name: 'detail_trim.png', size: 220000, type: 'image/png' },
    { name: 'pattern_marker.dxf', size: 140000, type: 'application/dxf' }
  ];

  for (const f of validFiles) {
    const res = validateAttachmentFile(f);
    assert.strictEqual(res.valid, true, `Expected valid file for ${f.name}, got error: ${res.error}`);
  }
  assert.ok(ALLOWED_ATTACHMENT_EXTENSIONS.includes('pdf'));
  assert.ok(ALLOWED_ATTACHMENT_EXTENSIONS.includes('xlsx'));
  assert.ok(ALLOWED_ATTACHMENT_EXTENSIONS.includes('docx'));
  console.log('  ✓ Supported Tech Pack file extensions & MIME validation passed');

  // Blocked extensions & dangerous MIME types
  assert.strictEqual(validateAttachmentFile({ name: 'malware.exe', size: 1024, type: 'application/x-msdownload' }).valid, false);
  assert.strictEqual(validateAttachmentFile({ name: 'script.js', size: 1024, type: 'application/javascript' }).valid, false);
  assert.strictEqual(validateAttachmentFile({ name: 'fake.pdf', size: 1024, type: 'text/html' }).valid, false);
  assert.strictEqual(validateAttachmentFile({ name: 'vector.pdf', size: 1024, type: 'image/svg+xml' }).valid, false);
  assert.strictEqual(validateAttachmentFile({ name: 'empty.pdf', size: 0, type: 'application/pdf' }).valid, false);
  assert.strictEqual(validateAttachmentFile({ name: 'huge.pdf', size: MAX_ATTACHMENT_SIZE_BYTES + 1, type: 'application/pdf' }).valid, false);
  console.log('  ✓ Unsafe extensions, dangerous MIME types, 0-byte, and >25MB file rejections passed');

  // 2. Formatting, categorization, and preview checks
  assert.strictEqual(formatFileSize(512), '512 B');
  assert.strictEqual(formatFileSize(2048), '2.0 KB');
  assert.strictEqual(formatFileSize(1024 * 1024 * 2), '2.00 MB');
  assert.strictEqual(getFileCategory('spec.pdf'), 'PDF');
  assert.strictEqual(getFileCategory('bom.xlsx'), 'EXCEL');
  assert.strictEqual(getFileCategory('notes.docx'), 'WORD');
  assert.strictEqual(getFileCategory('photo.png'), 'IMAGE');
  assert.strictEqual(isPreviewableAttachment('spec.pdf'), true);
  assert.strictEqual(isPreviewableAttachment('photo.jpg'), true);
  assert.strictEqual(isPreviewableAttachment('bom.xlsx'), false);
  console.log('  ✓ File size formatting, category detection, and previewable flags passed');

  // 3. Storage path sanitization & notification deduplication IDs
  const safePath = buildMasterStoragePath('ord-101', 'att-1', '../../../etc/passwd Tech Pack (Final).pdf');
  assert.ok(safePath.startsWith('tech-packs/ord-101/att-1_'), 'Storage path must stay inside tech-packs/{orderId}/');
  assert.ok(!safePath.includes('..'), 'Storage path must strip path traversal tokens');
  assert.strictEqual(sanitizeFileName('///'), 'document');

  const notifA = buildNotificationId('ord-101', 'SM TANVIR');
  const notifB = buildNotificationId('ord-101', 'sm  tanvir');
  assert.strictEqual(notifA, notifB, 'Notification ID must be deterministic for deduplication');
  assert.strictEqual(notifA, 'req_ord-101_sm_tanvir');
  console.log('  ✓ Storage path sanitization & deterministic notification IDs passed');

  // 4. Role resolution & strict RBAC document access isolation
  const adminUser: Partial<User> = { uid: 'admin-1', roles: ['ADMIN'], displayName: 'System Admin' };
  const merchOwner: Partial<User> = { uid: 'merch-owner', roles: ['MERCHANDISER'], displayName: 'Merch A' };
  const merchOther: Partial<User> = { uid: 'merch-other', roles: ['MERCHANDISER'], displayName: 'Merch B' };
  const merchAuthorized: Partial<User> = { uid: 'merch-collab', roles: ['MERCHANDISER'], displayName: 'Merch C' };
  const masterAssigned: Partial<User> = { uid: 'master-tanvir', roles: ['SEWING'], displayName: 'SM TANVIR', loginSlug: 'tanvir' };
  const masterOther: Partial<User> = { uid: 'master-arif', roles: ['SEWING'], displayName: 'ARIF', loginSlug: 'arif' };
  const cutterUser: Partial<User> = { uid: 'cutter-1', roles: ['CUTTER'], displayName: 'Cutter 1' };
  const pendingUser: Partial<User> = { uid: 'pending-1', roles: ['PENDING'], displayName: 'New User' };
  const ieUser: Partial<User> = { uid: 'ie-1', rolePreset: 'IE', roles: ['MERCHANDISER', 'STORE', 'TRIM_ACCES', 'FABRIC_ISSUE', 'PLANNER', 'CUTTER', 'SEWING', 'WASH', 'FINISHING'], displayName: 'IE Manager' };

  const order: Partial<Order> = {
    id: 'ord-555',
    styleCode: 'ST-2026-99',
    createdBy: 'merch-owner',
    authorizedMerchandiserIds: ['merch-collab'],
    allocatedMaster: 'SM TANVIR',
    allocatedMasterUid: 'master-tanvir'
  };

  assert.strictEqual(isAdminUser(adminUser), true);
  assert.strictEqual(resolveLoggedInMasterName(masterAssigned), 'SM TANVIR');
  assert.strictEqual(isMasterOnlyUser(masterAssigned), true);
  assert.strictEqual(isMasterOnlyUser(merchOwner), false);
  assert.strictEqual(isOrderAssignedToMaster(order, masterAssigned), true);
  assert.strictEqual(isOrderAssignedToMaster(order, masterOther), false);

  // Dynamic Pattern Master (e.g. FrShafi created with P_MASTER preset -> roles: ['MERCHANDISER'])
  const dynamicMasterFrShafi: Partial<User> = {
    uid: 'master-frshafi',
    displayName: 'FRSHAFI',
    loginSlug: 'frshafi',
    email: 'frshafi@local.app',
    roles: ['MERCHANDISER'],
    rolePreset: 'P_MASTER'
  };
  const frShafiOrder: Partial<Order> = {
    id: 'ord-frshafi',
    styleCode: 'ST-FR-01',
    createdBy: 'merch-owner',
    allocatedMaster: 'FRSHAFI',
    allocatedMasterUid: 'master-frshafi'
  };
  assert.strictEqual(resolveLoggedInMasterName(dynamicMasterFrShafi), 'FRSHAFI');
  assert.strictEqual(isMasterOnlyUser(dynamicMasterFrShafi), true);
  assert.strictEqual(isOrderAssignedToMaster(frShafiOrder, dynamicMasterFrShafi), true);
  assert.strictEqual(isOrderAssignedToMaster(order, dynamicMasterFrShafi), false);
  assert.strictEqual(canUserAccessOrderAttachments(dynamicMasterFrShafi, frShafiOrder), true);
  assert.strictEqual(canUserAccessOrderAttachments(dynamicMasterFrShafi, order), false);

  // Dynamic Pattern Master matched via /patternMasters roster even if rolePreset was omitted
  const dynamicRoster: MasterAccount[] = [
    { name: 'FRSHAFI', loginId: 'frshafi', aliases: ['frshafi', 'fr shafi'] }
  ];
  const dynamicMasterNoPreset: Partial<User> = {
    uid: 'master-frshafi-2',
    displayName: 'FrShafi',
    loginSlug: 'frshafi',
    email: 'frshafi@local.app',
    roles: ['MERCHANDISER']
  };
  assert.strictEqual(resolveLoggedInMasterName(dynamicMasterNoPreset, dynamicRoster), 'FRSHAFI');
  assert.strictEqual(isMasterUser(dynamicMasterNoPreset, dynamicRoster), true);
  assert.strictEqual(isMasterOnlyUser(dynamicMasterNoPreset, dynamicRoster), true);
  assert.strictEqual(isOrderAssignedToMaster(frShafiOrder, dynamicMasterNoPreset, dynamicRoster), true);
  assert.strictEqual(isOrderAssignedToMaster(order, dynamicMasterNoPreset, dynamicRoster), false);

  // Read / Access permissions
  assert.strictEqual(canUserAccessOrderAttachments(adminUser, order), true, 'Admin must access attachments');
  assert.strictEqual(canUserAccessOrderAttachments(ieUser, order), true, 'IE must access all attachments like Admin');
  assert.strictEqual(canUserAccessOrderAttachments(merchOwner, order), true, 'Owner merchandiser must access attachments');
  assert.strictEqual(canUserAccessOrderAttachments(merchAuthorized, order), true, 'Explicitly authorized merchandiser must access attachments');
  assert.strictEqual(canUserAccessOrderAttachments(merchOther, order), false, 'Unauthorized merchandiser must NOT access attachments');
  assert.strictEqual(canUserAccessOrderAttachments(masterAssigned, order), true, 'Assigned master must access attachments');
  assert.strictEqual(canUserAccessOrderAttachments(masterOther, order), false, 'Unassigned master must NOT access attachments');
  assert.strictEqual(canUserAccessOrderAttachments(cutterUser, order), false, 'Cutter must NOT access confidential Tech Packs');
  assert.strictEqual(canUserAccessOrderAttachments(pendingUser, order), false, 'Pending user must NOT access attachments');

  // Modify / Upload permissions
  assert.strictEqual(canUserModifyOrderAttachments(adminUser, order), true);
  assert.strictEqual(canUserModifyOrderAttachments(ieUser, order), true, 'IE must be able to modify attachments like Admin');
  assert.strictEqual(canUserModifyOrderAttachments(merchOwner, order), true);
  assert.strictEqual(canUserModifyOrderAttachments(merchOther, order), false);
  assert.strictEqual(canUserModifyOrderAttachments(masterAssigned, order), false, 'Masters cannot upload/delete merchandiser Tech Packs');

  // Master Allocation module visibility & access
  const merchPresetUser: Partial<User> = {
    uid: 'merch-preset',
    rolePreset: 'MERCHANDISER',
    roles: ['MERCHANDISER'],
    viewOnlyRoles: ['STORE', 'TRIM_ACCES', 'FABRIC_ISSUE', 'PLANNER', 'CUTTER', 'SEWING', 'WASH', 'FINISHING'],
    displayName: 'Merch Preset'
  };
  const plannerUser: Partial<User> = {
    uid: 'planner-1',
    rolePreset: 'QC',
    roles: ['PLANNER', 'CUTTER', 'SEWING', 'WASH', 'FINISHING'],
    displayName: 'Planner QC'
  };
  assert.strictEqual(canUserAccessMasterAllocation(merchOwner), false, 'Merchandiser must NOT access Master Allocation');
  assert.strictEqual(canUserAccessMasterAllocation(merchPresetUser), false, 'Merchandiser preset must NOT access Master Allocation');
  assert.strictEqual(canUserAccessMasterAllocation(pendingUser), false, 'Pending user must NOT access Master Allocation');
  assert.strictEqual(canUserAccessMasterAllocation(adminUser), true, 'Admin must keep access to Master Allocation');
  assert.strictEqual(canUserAccessMasterAllocation(ieUser), true, 'IE must keep access to Master Allocation');
  assert.strictEqual(canUserAccessMasterAllocation(dynamicMasterFrShafi), true, 'P. Master must keep access to Master Allocation');
  assert.strictEqual(canUserAccessMasterAllocation(dynamicMasterNoPreset, dynamicRoster), true, 'Dynamic Pattern Master must keep access to Master Allocation');
  assert.strictEqual(canUserAccessMasterAllocation(masterAssigned), true, 'SEWING Pattern Master must keep access to Master Allocation');
  assert.strictEqual(canUserAccessMasterAllocation(plannerUser), true, 'Planner/QC must keep access to Master Allocation');

  console.log('  ✓ Strict RBAC isolation for Admin, IE, Owner/Unauthorized Merchandiser, Master Allocation, and Assigned/Unassigned Master passed');

  // 5. Security Rules, Google Drive Env Config & Firebase Configuration Verification
  const rootDir = process.cwd();
  const firestoreRules = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf8');
  const firebaseJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'firebase.json'), 'utf8'));
  const blueprint = JSON.parse(fs.readFileSync(path.join(rootDir, 'firebase-blueprint.json'), 'utf8'));
  const envExample = fs.readFileSync(path.join(rootDir, '.env.example'), 'utf8');

  assert.ok(firestoreRules.includes('match /attachments/{attachmentId}'), 'firestore.rules must secure /orders/{orderId}/attachments');
  assert.ok(firestoreRules.includes('match /notifications/{notificationId}'), 'firestore.rules must secure /notifications');
  assert.ok(firestoreRules.includes('masterWorkStatus'), 'firestore.rules must allow Master work status updates');

  assert.strictEqual(firebaseJson.storage, undefined, 'firebase.json must not configure obsolete Firebase storage.rules');
  assert.strictEqual(
    firebaseJson.firestore?.[0]?.database,
    'ai-studio-5e3e61f7-3e60-4682-b3ae-b89b237e93e6',
    'firebase.json must preserve the named Firestore database ID'
  );
  assert.ok(blueprint.entities?.OrderAttachment, 'firebase-blueprint.json must include OrderAttachment');
  assert.ok(blueprint.entities?.OrderAttachment?.properties?.driveFileId, 'OrderAttachment schema must include driveFileId');
  assert.ok(blueprint.entities?.OrderAttachment?.properties?.storageProvider, 'OrderAttachment schema must include storageProvider');
  assert.ok(blueprint.entities?.MasterNotification, 'firebase-blueprint.json must include MasterNotification');

  assert.ok(envExample.includes('GOOGLE_DRIVE_CLIENT_ID='), '.env.example must document GOOGLE_DRIVE_CLIENT_ID');
  assert.ok(envExample.includes('GOOGLE_DRIVE_CLIENT_SECRET='), '.env.example must document GOOGLE_DRIVE_CLIENT_SECRET');
  assert.ok(envExample.includes('GOOGLE_DRIVE_REFRESH_TOKEN='), '.env.example must document GOOGLE_DRIVE_REFRESH_TOKEN');
  assert.ok(!envExample.includes('VITE_GOOGLE_DRIVE_'), '.env.example must never expose Drive credentials via VITE_');
  console.log('  ✓ Firestore Rules, Google Drive server-only config, firebase.json, and blueprint assertions passed');

  // 6. Server-side Google Drive API Auth & Method Guards
  {
    const req: any = { method: 'GET', headers: {} };
    const res = createMockResponse();
    await driveUploadSessionHandler(req, res);
    assert.strictEqual(res.statusCode, 401, '/api/drive/upload-session GET without auth must return 401');
  }
  {
    const req: any = { method: 'POST', headers: {}, body: { orderId: 'ord-1', fileName: 'tp.pdf', fileSize: 1024 } };
    const res = createMockResponse();
    await driveUploadSessionHandler(req, res);
    assert.strictEqual(res.statusCode, 401, '/api/drive/upload-session POST without auth must return 401');
  }
  {
    const req: any = { method: 'PUT', headers: {} };
    const res = createMockResponse();
    await driveUploadSessionHandler(req, res);
    assert.strictEqual(res.statusCode, 405, '/api/drive/upload-session PUT must return 405');
  }
  {
    const req: any = { method: 'GET', headers: {}, query: { orderId: 'ord-1', attachmentId: 'att-1' } };
    const res = createMockResponse();
    await driveFileHandler(req, res);
    assert.strictEqual(res.statusCode, 401, '/api/drive/file GET without auth must return 401');
  }
  {
    const req: any = { method: 'DELETE', headers: {}, query: { orderId: 'ord-1', attachmentId: 'att-1' } };
    const res = createMockResponse();
    await driveFileHandler(req, res);
    assert.strictEqual(res.statusCode, 401, '/api/drive/file DELETE without auth must return 401');
  }
  {
    const req: any = { method: 'PUT', headers: {} };
    const res = createMockResponse();
    await driveFileHandler(req, res);
    assert.strictEqual(res.statusCode, 405, '/api/drive/file PUT must return 405');
  }
  console.log('  ✓ Server-side Google Drive API 401 Unauthorized & 405 Method guards passed');

  // 7. Firestore REST API Field Decoder & Bearer Token Extractor
  assert.strictEqual(extractBearerToken('Bearer abc.def.ghi'), 'abc.def.ghi');
  assert.strictEqual(extractBearerToken('Basic xyz'), undefined);
  assert.strictEqual(extractBearerToken(undefined), undefined);

  const decodedOrder = decodeFirestoreFields({
    styleCode: { stringValue: 'ST-999' },
    createdBy: { stringValue: 'merch-uid-1' },
    targetQty: { integerValue: '120' },
    allocatedMaster: { nullValue: null },
    authorizedMerchandiserIds: {
      arrayValue: { values: [{ stringValue: 'merch-uid-2' }] }
    }
  });
  assert.strictEqual(decodedOrder.styleCode, 'ST-999');
  assert.strictEqual(decodedOrder.createdBy, 'merch-uid-1');
  assert.strictEqual(decodedOrder.targetQty, 120);
  assert.strictEqual(decodedOrder.allocatedMaster, null);
  assert.deepStrictEqual(decodedOrder.authorizedMerchandiserIds, ['merch-uid-2']);

  assert.strictEqual(
    extractDriveFolderId('https://drive.google.com/drive/folders/1-YsNkCgdttAQ_wEF-gt-89AONFGH1tpF?usp=drive_link'),
    '1-YsNkCgdttAQ_wEF-gt-89AONFGH1tpF'
  );
  assert.strictEqual(
    extractDriveFolderId('https://drive.google.com/open?id=1-YsNkCgdttAQ_wEF-gt-89AONFGH1tpF'),
    '1-YsNkCgdttAQ_wEF-gt-89AONFGH1tpF'
  );
  assert.strictEqual(
    extractDriveFolderId('1-YsNkCgdttAQ_wEF-gt-89AONFGH1tpF'),
    '1-YsNkCgdttAQ_wEF-gt-89AONFGH1tpF'
  );
  console.log('  ✓ Firestore REST API field decoder, Bearer & Drive Folder ID extractors passed');

  // 8. Zero-Loss Account Recovery & UID Identity Migration
  const migratedOrderPatch = computeOrderIdentityPatch(
    {
      createdBy: 'old-uid-1',
      allocatedMaster: 'REDAWAN',
      allocatedMasterUid: 'old-uid-1',
      masterWorkStartedByUid: 'old-uid-1',
      authorizedMerchandiserIds: ['other-uid', 'old-uid-1']
    },
    { oldUids: ['old-uid-1'], newUid: 'new-uid-2', canonicalMasterName: 'REDAWAN' }
  );
  assert.deepStrictEqual(migratedOrderPatch, {
    createdBy: 'new-uid-2',
    allocatedMasterUid: 'new-uid-2',
    masterWorkStartedByUid: 'new-uid-2',
    authorizedMerchandiserIds: ['other-uid', 'new-uid-2']
  });

  const unaffectedOrderPatch = computeOrderIdentityPatch(
    {
      createdBy: 'someone-else',
      allocatedMaster: 'ARIF',
      allocatedMasterUid: 'arif-uid',
      authorizedMerchandiserIds: ['other-uid']
    },
    { oldUids: ['old-uid-1'], newUid: 'new-uid-2', canonicalMasterName: 'REDAWAN' }
  );
  assert.strictEqual(unaffectedOrderPatch, null);

  const migratedAttPatch = computeAttachmentIdentityPatch(
    {
      uploadedByUid: 'old-uid-1',
      associatedOrderCreatedBy: 'old-uid-1',
      associatedMasterUid: 'old-uid-1',
      authorizedMerchandiserIds: ['old-uid-1', 'new-uid-2']
    },
    { oldUids: ['old-uid-1'], newUid: 'new-uid-2' }
  );
  assert.deepStrictEqual(migratedAttPatch, {
    uploadedByUid: 'new-uid-2',
    associatedOrderCreatedBy: 'new-uid-2',
    associatedMasterUid: 'new-uid-2',
    authorizedMerchandiserIds: ['new-uid-2']
  });

  const migratedNotifPatch = computeNotificationIdentityPatch(
    {
      recipientMaster: 'REDAWAN',
      recipientUid: 'old-uid-1',
      createdBy: 'old-uid-1'
    },
    { oldUids: ['old-uid-1'], newUid: 'new-uid-2', canonicalMasterName: 'REDAWAN' }
  );
  assert.deepStrictEqual(migratedNotifPatch, {
    recipientUid: 'new-uid-2',
    createdBy: 'new-uid-2'
  });
  console.log('  ✓ Zero-loss account recovery & UID migration helpers passed');

  console.log('✅ Tech Pack & Notification Workflow Suite: ALL TESTS PASSED\n');
}

runTechPackWorkflowTests()
  .then(() => {
    process.exit(0);
  })
  .catch(err => {
    console.error('❌ Tech Pack Workflow Test Failed:', err);
    process.exit(1);
  });
