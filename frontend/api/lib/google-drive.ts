import type { DecodedIdToken } from 'firebase-admin/auth';
import { FIREBASE_PROJECT_ID, FIRESTORE_DATABASE_ID } from './firebase-admin.js';

type Role =
  | 'MERCHANDISER'
  | 'STORE'
  | 'TRIM_ACCES'
  | 'FABRIC_ISSUE'
  | 'PLANNER'
  | 'CUTTER'
  | 'SEWING'
  | 'WASH'
  | 'FINISHING'
  | 'ADMIN'
  | 'PENDING';

interface User {
  uid: string;
  email: string;
  displayName: string;
  roles: Role[];
  viewOnlyRoles?: Role[];
  loginSlug?: string;
}

interface Order {
  id: string;
  poNumber?: string;
  styleCode?: string;
  referenceNumber?: string;
  allocatedMaster?: string;
  allocatedMasterUid?: string | null;
  authorizedMerchandiserIds?: string[];
  createdBy?: string;
}

const MAX_ATTACHMENT_SIZE_BYTES = 25 * 1024 * 1024;
const ALLOWED_ATTACHMENT_EXTENSIONS = new Set([
  'pdf', 'xlsx', 'xls', 'doc', 'docx', 'jpg', 'jpeg', 'png', 'webp', 'csv', 'txt', 'dxf'
]);
const ALLOWED_MIME_BY_EXTENSION: Record<string, string[]> = {
  pdf: ['application/pdf'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel', 'application/octet-stream'],
  xls: ['application/vnd.ms-excel', 'application/octet-stream'],
  doc: ['application/msword', 'application/octet-stream'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/octet-stream'],
  jpg: ['image/jpeg', 'image/jpg'],
  jpeg: ['image/jpeg', 'image/jpg'],
  png: ['image/png'],
  webp: ['image/webp'],
  csv: ['text/csv', 'application/vnd.ms-excel', 'text/plain'],
  txt: ['text/plain'],
  dxf: ['image/vnd.dxf', 'application/dxf', 'application/octet-stream', 'text/plain']
};
const BLOCKED_MIME_SUBSTRINGS = [
  'javascript', 'ecmascript', 'x-msdownload', 'x-executable', 'x-sh', 'x-bat', 'html', 'svg+xml'
];

const MASTER_CREDENTIALS = [
  { name: 'SM TANVIR', loginId: 'smtanvir', aliases: ['tanvir', 'smtanvir', 'sm tanvir'] },
  { name: 'ABDUL MANNAN', loginId: 'abdulmannan', aliases: ['mannan', 'abdulmannan', 'abdul mannan'] },
  { name: 'MD.MIZAN', loginId: 'mdmizan', aliases: ['mizan', 'mdmizan', 'md.mizan', 'md mizan'] },
  { name: 'ABU RAIHAN', loginId: 'aburaihan', aliases: ['raihan', 'aburaihan', 'abu raihan'] },
  { name: 'REDAWAN', loginId: 'redawan', aliases: ['redawan'] },
  { name: 'MD.TARIQUL', loginId: 'mdtariqul', aliases: ['tariqul', 'mdtariqul', 'md.tariqul', 'md tariqul'] },
  { name: 'NURUL ISLAM', loginId: 'nurulislam', aliases: ['nurul', 'nurulislam', 'nurul islam'] },
  { name: 'MD.HABIBUR RAHMAN', loginId: 'habiburrahman', aliases: ['habibur', 'habiburrahman', 'md.habibur rahman', 'md habibur rahman'] },
  { name: 'MD.HARUN', loginId: 'mdharun', aliases: ['harun', 'mdharun', 'md.harun', 'md harun'] },
  { name: 'ASAD MIAH', loginId: 'asadmiah', aliases: ['asad', 'asadmiah', 'asad miah'] },
  { name: 'ALOM HOSSAIN', loginId: 'alomhossain', aliases: ['alom', 'alomhossain', 'alom hossain'] },
  { name: 'MD.SOLAIMAN', loginId: 'mdsolaiman', aliases: ['solaiman', 'mdsolaiman', 'md.solaiman', 'md solaiman'] },
  { name: 'NUR ALAM KHAN', loginId: 'nuralamkhan', aliases: ['nuralam', 'nuralamkhan', 'nur alam khan'] },
  { name: 'ABDUS SAMAD', loginId: 'abdussamad', aliases: ['samad', 'abdussamad', 'abdus samad'] },
  { name: 'SHAHIN REZA', loginId: 'shahinreza', aliases: ['shahin', 'shahinreza', 'shahin reza'] },
  { name: 'MD.ARIFUL', loginId: 'mdariful', aliases: ['ariful', 'mdariful', 'md.ariful', 'md ariful'] },
  { name: 'LIKHON MIAH', loginId: 'likhonmiah', aliases: ['likhon', 'likhonmiah', 'likhon miah'] },
  { name: 'MD.SHAMSURZZAMAN', loginId: 'mdshamsurzzaman', aliases: ['shamsur', 'mdshamsurzzaman', 'md.shamsurzzaman', 'md shamsurzzaman'] },
  { name: 'IMDADUL', loginId: 'imdadul', aliases: ['imdadul'] }
];

const MASTER_ACCOUNTS_MAP: Record<string, string> = {};
MASTER_CREDENTIALS.forEach(m => {
  m.aliases.forEach(a => {
    MASTER_ACCOUNTS_MAP[a.toLowerCase()] = m.name;
  });
  MASTER_ACCOUNTS_MAP[m.loginId.toLowerCase()] = m.name;
  MASTER_ACCOUNTS_MAP[`${m.loginId.toLowerCase()}@local.app`] = m.name;
});

export function sanitizeFileName(fileName: string): string {
  const base = (fileName || 'document')
    .replace(/[/\\]+/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+|[._]+$/g, '');
  return base || 'document';
}

export function validateAttachmentFile(file: {
  name: string;
  size: number;
  type?: string;
}): { valid: boolean; extension: string; normalizedType: string; error?: string } {
  const clean = (file.name || '').trim().split('?')[0].split('#')[0];
  const lastDot = clean.lastIndexOf('.');
  const ext = lastDot > 0 && lastDot < clean.length - 1 ? clean.slice(lastDot + 1).toLowerCase() : '';

  if (!ext || !ALLOWED_ATTACHMENT_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      extension: ext,
      normalizedType: file.type || 'application/octet-stream',
      error: `Unsupported file type ".${ext || 'unknown'}". Allowed: PDF, Excel (.xlsx/.xls), Word (.doc/.docx), Images (.jpg/.jpeg/.png/.webp), CSV, TXT, DXF.`
    };
  }

  const rawType = (file.type || '').trim().toLowerCase();
  if (rawType && BLOCKED_MIME_SUBSTRINGS.some(bad => rawType.includes(bad))) {
    return {
      valid: false,
      extension: ext,
      normalizedType: rawType,
      error: `Blocked MIME type "${rawType}" for security reasons.`
    };
  }

  if (typeof file.size !== 'number' || file.size <= 0) {
    return {
      valid: false,
      extension: ext,
      normalizedType: rawType || 'application/octet-stream',
      error: `File "${file.name}" is empty.`
    };
  }

  if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
    return {
      valid: false,
      extension: ext,
      normalizedType: rawType || 'application/octet-stream',
      error: `File "${file.name}" exceeds the 25 MB limit.`
    };
  }

  const fallbackMime = ALLOWED_MIME_BY_EXTENSION[ext]?.[0] || 'application/octet-stream';
  return {
    valid: true,
    extension: ext,
    normalizedType: rawType || fallbackMime
  };
}

function isAdminUserServer(user: Partial<User> | null | undefined): boolean {
  if (!user) return false;
  const email = (user.email || '').trim().toLowerCase();
  return Boolean(user.roles?.includes('ADMIN') || email === 'frshafi.tex@gmail.com');
}

function resolveLoggedInMasterNameServer(user: Partial<User> | null | undefined): string | null {
  if (!user) return null;
  const disp = (user.displayName || '').trim().toLowerCase();
  const slug = (user.loginSlug || (user.email || '').split('@')[0] || '').trim().toLowerCase();
  const email = (user.email || '').trim().toLowerCase();

  return (
    MASTER_ACCOUNTS_MAP[disp] ||
    MASTER_ACCOUNTS_MAP[slug] ||
    MASTER_ACCOUNTS_MAP[email] ||
    MASTER_CREDENTIALS.find(
      m => m.name.toLowerCase() === disp || m.aliases.includes(disp) || m.loginId.toLowerCase() === slug
    )?.name ||
    null
  );
}

function isOrderAssignedToMasterServer(
  order: Partial<Order> | null | undefined,
  user: Partial<User> | null | undefined
): boolean {
  if (!order || !user) return false;
  if (order.allocatedMasterUid && user.uid && order.allocatedMasterUid === user.uid) {
    return true;
  }
  const orderMaster = (order.allocatedMaster || '').trim().toLowerCase();
  if (!orderMaster) return false;

  const canonicalMaster = resolveLoggedInMasterNameServer(user);
  if (canonicalMaster && orderMaster === canonicalMaster.trim().toLowerCase()) {
    return true;
  }

  const disp = (user.displayName || '').trim().toLowerCase();
  const slug = (user.loginSlug || (user.email || '').split('@')[0] || '').trim().toLowerCase();
  if (disp && orderMaster === disp) return true;
  if (slug && orderMaster.replace(/[\s.]+/g, '') === slug.replace(/[\s.]+/g, '')) return true;

  return false;
}

function canUserAccessOrderAttachments(
  user: Partial<User> | null | undefined,
  order: Partial<Order> | null | undefined
): boolean {
  if (!user || !order) return false;
  const roles = user.roles || [];
  const viewOnly = user.viewOnlyRoles || [];
  if (roles.includes('PENDING')) return false;
  if (isAdminUserServer(user)) return true;
  if (isOrderAssignedToMasterServer(order, user)) return true;

  if (roles.includes('MERCHANDISER') || viewOnly.includes('MERCHANDISER')) {
    if (order.createdBy && user.uid && order.createdBy === user.uid) return true;
    if (Array.isArray(order.authorizedMerchandiserIds) && user.uid && order.authorizedMerchandiserIds.includes(user.uid)) {
      return true;
    }
    return false;
  }

  return false;
}

function canUserModifyOrderAttachments(
  user: Partial<User> | null | undefined,
  order: Partial<Order> | null | undefined
): boolean {
  if (!user || !order) return false;
  if (isAdminUserServer(user)) return true;
  const roles = user.roles || [];
  if (!roles.includes('MERCHANDISER')) return false;
  if (order.createdBy && user.uid && order.createdBy === user.uid) return true;
  if (Array.isArray(order.authorizedMerchandiserIds) && user.uid && order.authorizedMerchandiserIds.includes(user.uid)) {
    return true;
  }
  return false;
}

const DRIVE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';

interface CachedAccessToken {
  token: string;
  expiresAt: number;
}

let cachedAccessToken: CachedAccessToken | null = null;
let cachedRootFolderId: string | null = null;
const styleFolderCache = new Map<string, string>();

export interface DriveConfigStatus {
  configured: boolean;
  missingVars: string[];
  rootFolderId?: string;
}

export function extractDriveFolderId(raw?: string): string | undefined {
  const val = raw?.trim();
  if (!val) return undefined;

  const folderMatch = val.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch?.[1]) {
    return folderMatch[1];
  }

  const queryMatch = val.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (queryMatch?.[1]) {
    return queryMatch[1];
  }

  // Strip stray query params or trailing slashes if partial path was pasted
  const cleaned = val.split('?')[0].replace(/\/+$/, '').trim();
  return cleaned || undefined;
}

export function getDriveConfigStatus(): DriveConfigStatus {
  const missingVars: string[] = [];
  if (!process.env.GOOGLE_DRIVE_CLIENT_ID?.trim()) missingVars.push('GOOGLE_DRIVE_CLIENT_ID');
  if (!process.env.GOOGLE_DRIVE_CLIENT_SECRET?.trim()) missingVars.push('GOOGLE_DRIVE_CLIENT_SECRET');
  if (!process.env.GOOGLE_DRIVE_REFRESH_TOKEN?.trim()) missingVars.push('GOOGLE_DRIVE_REFRESH_TOKEN');

  return {
    configured: missingVars.length === 0,
    missingVars,
    rootFolderId: extractDriveFolderId(process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID)
  };
}

export async function getGoogleDriveAccessToken(): Promise<string> {
  const status = getDriveConfigStatus();
  if (!status.configured) {
    throw new Error(
      `Google Drive storage is not configured. Missing environment variables: ${status.missingVars.join(', ')}.`
    );
  }

  const now = Date.now();
  if (cachedAccessToken && cachedAccessToken.expiresAt - now > 60_000) {
    return cachedAccessToken.token;
  }

  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_DRIVE_CLIENT_ID!.trim(),
    client_secret: process.env.GOOGLE_DRIVE_CLIENT_SECRET!.trim(),
    refresh_token: process.env.GOOGLE_DRIVE_REFRESH_TOKEN!.trim(),
    grant_type: 'refresh_token'
  });

  const resp = await fetch(DRIVE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString()
  });

  const data: any = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.access_token) {
    cachedAccessToken = null;
    const errDetail = data.error_description || data.error || `HTTP ${resp.status}`;
    throw new Error(`Google Drive OAuth token refresh failed: ${errDetail}`);
  }

  const expiresInSec = Number(data.expires_in || 3500);
  cachedAccessToken = {
    token: data.access_token,
    expiresAt: now + expiresInSec * 1000
  };
  return data.access_token;
}

async function findOrCreateFolder(
  accessToken: string,
  folderName: string,
  parentId?: string
): Promise<string> {
  const escapedName = folderName.replace(/'/g, "\\'");
  const parentFilter = parentId ? ` and '${parentId}' in parents` : ` and 'root' in parents`;
  const q = `mimeType = 'application/vnd.google-apps.folder' and name = '${escapedName}' and trashed = false${parentFilter}`;

  const searchUrl = `${DRIVE_FILES_API}?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true`;
  const searchResp = await fetch(searchUrl, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });

  if (searchResp.ok) {
    const searchData: any = await searchResp.json().catch(() => ({}));
    if (Array.isArray(searchData.files) && searchData.files.length > 0 && searchData.files[0]?.id) {
      return searchData.files[0].id;
    }
  }

  const createResp = await fetch(`${DRIVE_FILES_API}?fields=id&supportsAllDrives=true`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
      ...(parentId ? { parents: [parentId] } : {})
    })
  });

  const createData: any = await createResp.json().catch(() => ({}));
  if (!createResp.ok || !createData.id) {
    const err: any = new Error(
      `Failed to create Google Drive folder "${folderName}": ${createData?.error?.message || createResp.statusText}`
    );
    err.httpStatus = createResp.status;
    throw err;
  }
  return createData.id;
}

export async function ensureOrderDriveFolder(
  accessToken: string,
  orderId: string,
  styleCode: string
): Promise<string> {
  const configuredRoot = extractDriveFolderId(process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID);
  let rootFolderId = configuredRoot || cachedRootFolderId;

  if (!rootFolderId) {
    rootFolderId = await findOrCreateFolder(accessToken, 'CUTMAN_TECH_PACKS');
    cachedRootFolderId = rootFolderId;
  }

  const cleanStyle = sanitizeFileName(styleCode || 'STYLE').slice(0, 40);
  const subFolderName = `${cleanStyle}_${orderId.slice(0, 8)}`;
  const cacheKey = `${rootFolderId}:${subFolderName}`;

  const cached = styleFolderCache.get(cacheKey);
  if (cached) return cached;

  try {
    const folderId = await findOrCreateFolder(accessToken, subFolderName, rootFolderId);
    styleFolderCache.set(cacheKey, folderId);
    return folderId;
  } catch (err: any) {
    const status = err?.httpStatus;
    const isScopeOrNotFound =
      Boolean(configuredRoot) &&
      (status === 404 ||
        status === 403 ||
        String(err?.message || '').includes('File not found'));

    if (!isScopeOrNotFound) {
      throw err;
    }

    // With drive.file scope, folders created manually in Drive UI are invisible (404 File not found).
    // Automatically fall back to an app-managed "CUTMAN_TECH_PACKS" folder so uploads succeed immediately.
    console.warn(
      `[Google Drive] Configured GOOGLE_DRIVE_ROOT_FOLDER_ID ("${configuredRoot}") is inaccessible with current OAuth scope (${err?.message}). Falling back to "CUTMAN_TECH_PACKS" folder.`
    );
    if (!cachedRootFolderId) {
      cachedRootFolderId = await findOrCreateFolder(accessToken, 'CUTMAN_TECH_PACKS');
    }
    const fallbackKey = `${cachedRootFolderId}:${subFolderName}`;
    const cachedFallback = styleFolderCache.get(fallbackKey);
    if (cachedFallback) return cachedFallback;

    const fallbackFolderId = await findOrCreateFolder(accessToken, subFolderName, cachedRootFolderId);
    styleFolderCache.set(fallbackKey, fallbackFolderId);
    return fallbackFolderId;
  }
}

export async function initiateDriveResumableUpload(params: {
  accessToken: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  folderId: string;
  origin?: string;
}): Promise<string> {
  const { accessToken, fileName, mimeType, fileSize, folderId, origin } = params;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json; charset=UTF-8',
    'X-Upload-Content-Type': mimeType || 'application/octet-stream',
    'X-Upload-Content-Length': String(fileSize)
  };
  if (origin) {
    headers['Origin'] = origin;
  }

  const resp = await fetch(
    `${DRIVE_UPLOAD_API}?uploadType=resumable&supportsAllDrives=true&fields=id,name,mimeType,size`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: fileName,
        mimeType: mimeType || 'application/octet-stream',
        parents: [folderId]
      })
    }
  );

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Google Drive resumable session initiation failed (${resp.status}): ${errText}`);
  }

  const uploadUrl = resp.headers.get('location');
  if (!uploadUrl) {
    throw new Error('Google Drive did not return a resumable upload Location header.');
  }

  return uploadUrl;
}

export async function uploadBufferDirectToDrive(params: {
  accessToken: string;
  fileName: string;
  mimeType: string;
  folderId: string;
  buffer: Buffer;
}): Promise<{ id: string; name: string; size?: string; mimeType?: string }> {
  const { accessToken, fileName, mimeType, folderId, buffer } = params;
  const boundary = `cutman_boundary_${Date.now().toString(36)}`;
  const metadataPart = JSON.stringify({
    name: fileName,
    mimeType: mimeType || 'application/octet-stream',
    parents: [folderId]
  });

  const prefix = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataPart}\r\n` +
      `--${boundary}\r\nContent-Type: ${mimeType || 'application/octet-stream'}\r\n\r\n`,
    'utf-8'
  );
  const suffix = Buffer.from(`\r\n--${boundary}--`, 'utf-8');
  const multipartBody = Buffer.concat([prefix, buffer, suffix]);

  const resp = await fetch(
    `${DRIVE_UPLOAD_API}?uploadType=multipart&supportsAllDrives=true&fields=id,name,mimeType,size`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
        'Content-Length': String(multipartBody.length)
      },
      body: multipartBody
    }
  );

  const data: any = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.id) {
    throw new Error(
      `Google Drive multipart upload failed (${resp.status}): ${data?.error?.message || resp.statusText}`
    );
  }
  return data;
}

export async function deleteDriveFileById(accessToken: string, driveFileId: string): Promise<void> {
  if (!driveFileId) return;
  const resp = await fetch(`${DRIVE_FILES_API}/${encodeURIComponent(driveFileId)}?supportsAllDrives=true`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!resp.ok && resp.status !== 404) {
    const text = await resp.text().catch(() => '');
    throw new Error(`Google Drive delete failed (${resp.status}): ${text}`);
  }
}

export async function fetchDriveFileResponse(accessToken: string, driveFileId: string): Promise<Response> {
  return fetch(`${DRIVE_FILES_API}/${encodeURIComponent(driveFileId)}?alt=media&supportsAllDrives=true`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` }
  });
}

export function extractBearerToken(authHeader?: string): string | undefined {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return undefined;
  const token = authHeader.slice('Bearer '.length).trim();
  return token || undefined;
}

export function decodeFirestoreValue(val: any): any {
  if (!val || typeof val !== 'object') return val;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) {
    const num = Number(val.integerValue);
    return Number.isSafeInteger(num) ? num : val.integerValue;
  }
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return String(val.timestampValue);
  if ('stringValue' in val) return String(val.stringValue);
  if ('referenceValue' in val) return String(val.referenceValue);
  if ('bytesValue' in val) return String(val.bytesValue);
  if ('arrayValue' in val) {
    const values = Array.isArray(val.arrayValue?.values) ? val.arrayValue.values : [];
    return values.map(decodeFirestoreValue);
  }
  if ('mapValue' in val) {
    return decodeFirestoreFields(val.mapValue?.fields);
  }
  return val;
}

export function decodeFirestoreFields(fields?: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = {};
  if (!fields || typeof fields !== 'object') return result;
  for (const [key, rawVal] of Object.entries(fields)) {
    result[key] = decodeFirestoreValue(rawVal);
  }
  return result;
}

async function fetchFirestoreDocViaRest(
  docPath: string,
  idToken: string
): Promise<{ exists: boolean; id: string; data: Record<string, any> | null; permissionDenied?: boolean }> {
  const segments = docPath.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  const dbId = FIRESTORE_DATABASE_ID || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    FIREBASE_PROJECT_ID
  )}/databases/${encodeURIComponent(dbId)}/documents/${segments}`;

  const resp = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`
    }
  });

  const docId = docPath.split('/').filter(Boolean).pop() || '';
  if (resp.status === 404) {
    return { exists: false, id: docId, data: null };
  }
  if (resp.status === 401 || resp.status === 403) {
    return { exists: false, id: docId, data: null, permissionDenied: true };
  }
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Firestore REST read failed (${resp.status}): ${errText}`);
  }

  const json: any = await resp.json().catch(() => ({}));
  return {
    exists: true,
    id: docId,
    data: decodeFirestoreFields(json?.fields)
  };
}

async function readFirestoreDocWithFallback(
  docPath: string,
  idToken?: string
): Promise<{ exists: boolean; id: string; data: Record<string, any> | null; permissionDenied?: boolean }> {
  const docId = docPath.split('/').filter(Boolean).pop() || '';
  if (!idToken) {
    return { exists: false, id: docId, data: null, permissionDenied: true };
  }
  return await fetchFirestoreDocViaRest(docPath, idToken);
}

export async function readOrderAttachmentDoc(
  orderId: string,
  attachmentId: string,
  idToken?: string
): Promise<{ exists: boolean; data: Record<string, any> | null; permissionDenied?: boolean }> {
  const res = await readFirestoreDocWithFallback(
    `orders/${orderId}/attachments/${attachmentId}`,
    idToken
  );
  return {
    exists: res.exists,
    data: res.data,
    permissionDenied: res.permissionDenied
  };
}

export async function resolveServerAppUser(
  decodedToken: DecodedIdToken,
  idToken?: string
): Promise<User> {
  const uid = decodedToken.uid;
  const email = (decodedToken.email || '').trim();
  let data: Record<string, any> = {};

  try {
    const userRes = await readFirestoreDocWithFallback(`users/${uid}`, idToken);
    if (userRes.exists && userRes.data) {
      data = userRes.data;
    }
  } catch (userReadErr: any) {
    console.warn('[Drive Auth] Unable to load Firestore user profile, falling back to ID token claims:', userReadErr?.message || userReadErr);
  }

  const rawRoles: Role[] = Array.isArray(data.roles) ? data.roles : [];

  const isOwnerEmail = email.toLowerCase() === 'frshafi.tex@gmail.com';
  const hasAdminClaim =
    decodedToken.admin === true ||
    decodedToken.role === 'ADMIN' ||
    (Array.isArray(decodedToken.roles) && decodedToken.roles.includes('ADMIN'));

  const mergedRoles: Role[] =
    (isOwnerEmail || hasAdminClaim) && !rawRoles.includes('ADMIN')
      ? [...rawRoles, 'ADMIN']
      : rawRoles;

  return {
    uid,
    email: (data.email as string) || email,
    displayName: (data.displayName as string) || decodedToken.name || email.split('@')[0] || 'User',
    roles: mergedRoles,
    viewOnlyRoles: Array.isArray(data.viewOnlyRoles) ? data.viewOnlyRoles : [],
    loginSlug: data.loginSlug as string | undefined
  };
}

export async function authorizeOrderAttachmentAction(params: {
  decodedToken: DecodedIdToken;
  idToken?: string;
  orderId: string;
  mode: 'read' | 'modify';
}): Promise<
  | { allowed: true; user: User; order: Order }
  | { allowed: false; status: number; error: string; message: string }
> {
  const { decodedToken, idToken, orderId, mode } = params;
  const user = await resolveServerAppUser(decodedToken, idToken);

  const orderRes = await readFirestoreDocWithFallback(`orders/${orderId}`, idToken);
  if (orderRes.permissionDenied) {
    return {
      allowed: false,
      status: 403,
      error: 'Forbidden',
      message: 'You do not have Firestore read permission for this requisition.'
    };
  }
  if (!orderRes.exists || !orderRes.data) {
    return {
      allowed: false,
      status: 404,
      error: 'Not Found',
      message: `Requisition "${orderId}" was not found.`
    };
  }

  const order = { id: orderRes.id, ...orderRes.data } as Order;
  const hasPermission =
    mode === 'modify'
      ? canUserModifyOrderAttachments(user, order)
      : canUserAccessOrderAttachments(user, order);

  if (!hasPermission) {
    return {
      allowed: false,
      status: 403,
      error: 'Forbidden',
      message:
        mode === 'modify'
          ? 'Only Admins or the requisition owner Merchandiser can upload or remove documents.'
          : 'You do not have permission to access confidential documents for this requisition.'
    };
  }

  return { allowed: true, user, order };
}
