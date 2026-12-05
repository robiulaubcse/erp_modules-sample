import type { VercelRequest, VercelResponse } from '@vercel/node';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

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

const DRIVE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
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

interface DecodedFirebaseToken {
  uid: string;
  email?: string;
  name?: string;
  admin?: boolean;
  role?: string;
  roles?: string[];
}

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';

let cachedAccessToken: { token: string; expiresAt: number } | null = null;
let cachedRootFolderId: string | null = null;
const styleFolderCache = new Map<string, string>();
let cachedFirebaseCerts: { certs: Record<string, string>; expiresAt: number } | null = null;
let cachedServiceAccountToken: { token: string; expiresAt: number } | null = null;

function getFirebaseConfig() {
  let defaultProjectId = 'gen-lang-client-0341117622';
  let defaultDatabaseId = 'ai-studio-5e3e61f7-3e60-4682-b3ae-b89b237e93e6';
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      if (raw.projectId) defaultProjectId = raw.projectId;
      if (raw.firestoreDatabaseId) defaultDatabaseId = raw.firestoreDatabaseId;
    }
  } catch {
    // Fallback to constants
  }
  const projectId =
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    process.env.VITE_FIREBASE_PROJECT_ID?.trim() ||
    defaultProjectId;
  const databaseId =
    process.env.FIRESTORE_DATABASE_ID?.trim() ||
    process.env.VITE_FIRESTORE_DATABASE_ID?.trim() ||
    defaultDatabaseId;
  return { projectId, databaseId };
}

function decodeBase64UrlJson(segment: string): any {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(segment.length / 4) * 4, '=');
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf-8'));
}

async function getFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedFirebaseCerts && cachedFirebaseCerts.expiresAt > now) {
    return cachedFirebaseCerts.certs;
  }
  const resp = await fetch(FIREBASE_CERTS_URL);
  if (!resp.ok) {
    throw new Error(`Failed to fetch Firebase public certificates (${resp.status}).`);
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cc = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedFirebaseCerts = {
    certs,
    expiresAt: now + Math.max(60, maxAgeSec) * 1000
  };
  return certs;
}

async function verifyFirebaseIdToken(authHeader: string | undefined, projectId: string): Promise<DecodedFirebaseToken> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new Error("Missing or invalid Authorization header. Expected 'Bearer <token>'.");
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) throw new Error('Authorization Bearer token is empty.');

  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Firebase ID token.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  let header: any;
  let payload: any;
  try {
    header = decodeBase64UrlJson(headerB64);
    payload = decodeBase64UrlJson(payloadB64);
  } catch {
    throw new Error('Unable to decode Firebase ID token payload.');
  }

  if (header?.alg !== 'RS256' || typeof header?.kid !== 'string' || !header.kid) {
    throw new Error('Invalid Firebase ID token algorithm or key ID.');
  }

  let certs = await getFirebasePublicCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await getFirebasePublicCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new Error('Firebase ID token signed by unknown key ID.');
  }

  const sigPadded = sigB64.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(sigB64.length / 4) * 4, '=');
  const signature = Buffer.from(sigPadded, 'base64');
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  if (!verifier.verify(certPem, signature)) {
    throw new Error('Firebase ID token signature verification failed.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  if (payload?.aud !== projectId) {
    throw new Error(`Firebase ID token audience mismatch (expected "${projectId}").`);
  }
  if (payload?.iss !== expectedIssuer) {
    throw new Error('Firebase ID token issuer mismatch.');
  }
  if (typeof payload?.sub !== 'string' || !payload.sub || payload.sub.length > 128) {
    throw new Error('Firebase ID token subject (uid) is invalid.');
  }
  if (typeof payload?.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Firebase ID token has expired.');
  }
  if (typeof payload?.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Firebase ID token issued-at timestamp is invalid.');
  }
  if (typeof payload?.auth_time !== 'number' || payload.auth_time > nowSec + 300) {
    throw new Error('Firebase ID token auth_time is invalid.');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    name: typeof payload.name === 'string' ? payload.name : undefined,
    admin: payload.admin === true,
    role: typeof payload.role === 'string' ? payload.role : undefined,
    roles: Array.isArray(payload.roles) ? payload.roles.map(String) : undefined
  };
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getOptionalServiceAccountToken(): Promise<string | null> {
  const rawEnv = process.env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim();
  if (!rawEnv) return null;
  const now = Date.now();
  if (cachedServiceAccountToken && cachedServiceAccountToken.expiresAt - now > 60_000) {
    return cachedServiceAccountToken.token;
  }
  try {
    let rawSa = rawEnv;
    if ((rawSa.startsWith("'") && rawSa.endsWith("'")) || (rawSa.startsWith('"') && rawSa.endsWith('"'))) {
      rawSa = rawSa.slice(1, -1).trim();
    }
    const sa = JSON.parse(rawSa);
    if (!sa?.client_email || !sa?.private_key) return null;
    const privateKey = String(sa.private_key).replace(/\\n/g, '\n');
    const iat = Math.floor(now / 1000);
    const exp = iat + 3600;
    const jwtHeader = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const jwtClaim = base64UrlEncode(
      JSON.stringify({
        iss: sa.client_email,
        scope: 'https://www.googleapis.com/auth/datastore',
        aud: OAUTH_TOKEN_URL,
        exp,
        iat
      })
    );
    const unsigned = `${jwtHeader}.${jwtClaim}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(unsigned);
    signer.end();
    const sig = base64UrlEncode(signer.sign(privateKey));
    const assertion = `${unsigned}.${sig}`;

    const resp = await fetch(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion
      }).toString()
    });
    const data: any = await resp.json().catch(() => ({}));
    if (!resp.ok || !data?.access_token) return null;
    cachedServiceAccountToken = {
      token: String(data.access_token),
      expiresAt: now + Number(data.expires_in || 3500) * 1000
    };
    return cachedServiceAccountToken.token;
  } catch {
    return null;
  }
}

function extractBearerToken(authHeader?: string): string | undefined {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return undefined;
  const token = authHeader.slice('Bearer '.length).trim();
  return token || undefined;
}

function extractDriveFolderId(raw?: string): string | undefined {
  const val = raw?.trim();
  if (!val) return undefined;
  const folderMatch = val.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch?.[1]) return folderMatch[1];
  const queryMatch = val.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (queryMatch?.[1]) return queryMatch[1];
  const cleaned = val.split('?')[0].replace(/\/+$/, '').trim();
  return cleaned || undefined;
}

function getDriveConfigStatus() {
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

function sanitizeFileName(fileName: string): string {
  const base = (fileName || 'document')
    .replace(/[/\\]+/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+|[._]+$/g, '');
  return base || 'document';
}

function validateAttachmentFile(file: { name: string; size: number; type?: string }) {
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

function decodeFirestoreValue(val: any): any {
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
  if ('mapValue' in val) return decodeFirestoreFields(val.mapValue?.fields);
  return val;
}

function decodeFirestoreFields(fields?: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = {};
  if (!fields || typeof fields !== 'object') return result;
  for (const [key, rawVal] of Object.entries(fields)) {
    result[key] = decodeFirestoreValue(rawVal);
  }
  return result;
}

async function fetchFirestoreDocWithToken(
  projectId: string,
  databaseId: string,
  docPath: string,
  bearerToken: string
): Promise<{ status: number; exists: boolean; id: string; data: Record<string, any> | null }> {
  const docId = docPath.split('/').filter(Boolean).pop() || '';
  const segments = docPath.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  const dbId = databaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(dbId)}/documents/${segments}`;
  const resp = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${bearerToken}` }
  });
  if (resp.status === 404) {
    return { status: 404, exists: false, id: docId, data: null };
  }
  if (resp.status === 401 || resp.status === 403) {
    return { status: resp.status, exists: false, id: docId, data: null };
  }
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Firestore REST read failed (${resp.status}): ${errText}`);
  }
  const json: any = await resp.json().catch(() => ({}));
  return { status: 200, exists: true, id: docId, data: decodeFirestoreFields(json?.fields) };
}

async function readDocWithFallback(
  ctx: { projectId: string; databaseId: string },
  docPath: string,
  idToken?: string
): Promise<{ exists: boolean; id: string; data: Record<string, any> | null; permissionDenied?: boolean }> {
  const docId = docPath.split('/').filter(Boolean).pop() || '';
  if (idToken) {
    const userRes = await fetchFirestoreDocWithToken(ctx.projectId, ctx.databaseId, docPath, idToken);
    if (userRes.status !== 401 && userRes.status !== 403) {
      return { exists: userRes.exists, id: userRes.id, data: userRes.data };
    }
  }
  const saToken = await getOptionalServiceAccountToken();
  if (saToken) {
    const saRes = await fetchFirestoreDocWithToken(ctx.projectId, ctx.databaseId, docPath, saToken);
    if (saRes.status === 401 || saRes.status === 403) {
      return { exists: false, id: docId, data: null, permissionDenied: true };
    }
    return { exists: saRes.exists, id: saRes.id, data: saRes.data };
  }
  return { exists: false, id: docId, data: null, permissionDenied: true };
}

function isAdminUserServer(user: Partial<User> | null | undefined): boolean {
  if (!user) return false;
  const email = (user.email || '').trim().toLowerCase();
  return Boolean(user.roles?.includes('ADMIN') || email === 'frshafi.tex@gmail.com');
}

function canUserModifyOrderAttachments(user: Partial<User>, order: Partial<Order>): boolean {
  if (isAdminUserServer(user)) return true;
  if (!user.roles?.includes('MERCHANDISER')) return false;
  if (order.createdBy && user.uid && order.createdBy === user.uid) return true;
  if (Array.isArray(order.authorizedMerchandiserIds) && user.uid && order.authorizedMerchandiserIds.includes(user.uid)) {
    return true;
  }
  return false;
}

async function getGoogleDriveAccessToken(): Promise<string> {
  const status = getDriveConfigStatus();
  if (!status.configured) {
    throw new Error(`Google Drive storage is not configured. Missing environment variables: ${status.missingVars.join(', ')}.`);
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
    throw new Error(`Google Drive OAuth token refresh failed: ${data.error_description || data.error || `HTTP ${resp.status}`}`);
  }
  cachedAccessToken = {
    token: data.access_token,
    expiresAt: now + Number(data.expires_in || 3500) * 1000
  };
  return data.access_token;
}

async function findOrCreateFolder(accessToken: string, folderName: string, parentId?: string): Promise<string> {
  const escapedName = folderName.replace(/'/g, "\\'");
  const parentFilter = parentId ? ` and '${parentId}' in parents` : ` and 'root' in parents`;
  const q = `mimeType = 'application/vnd.google-apps.folder' and name = '${escapedName}' and trashed = false${parentFilter}`;
  const searchResp = await fetch(
    `${DRIVE_FILES_API}?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (searchResp.ok) {
    const searchData: any = await searchResp.json().catch(() => ({}));
    if (Array.isArray(searchData.files) && searchData.files[0]?.id) {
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

async function ensureOrderDriveFolder(accessToken: string, orderId: string, styleCode: string): Promise<string> {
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
    const isScopeOrNotFound =
      Boolean(configuredRoot) &&
      (err?.httpStatus === 404 || err?.httpStatus === 403 || String(err?.message || '').includes('File not found'));
    if (!isScopeOrNotFound) throw err;

    console.warn(
      `[Google Drive] Configured GOOGLE_DRIVE_ROOT_FOLDER_ID ("${configuredRoot}") inaccessible under current OAuth scope (${err?.message}). Falling back to "CUTMAN_TECH_PACKS".`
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

export default async function handler(req: VercelRequest | any, res: VercelResponse | any) {
  try {
    const method = (req.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return res.status(405).json({
        error: 'Method Not Allowed',
        message: 'Only GET and POST requests are supported.'
      });
    }

    const fb = getFirebaseConfig();
    let decodedToken: DecodedFirebaseToken;
    try {
      decodedToken = await verifyFirebaseIdToken(req.headers?.authorization, fb.projectId);
    } catch (authErr: any) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: authErr?.message || 'Invalid or missing Firebase ID token.'
      });
    }

    if (method === 'GET') {
      const status = getDriveConfigStatus();
      return res.status(200).json({
        configured: status.configured,
        missingVars: status.missingVars
      });
    }

    const driveStatus = getDriveConfigStatus();
    if (!driveStatus.configured) {
      return res.status(503).json({
        error: 'Google Drive Storage Not Configured',
        code: 'DRIVE_NOT_CONFIGURED',
        missingVars: driveStatus.missingVars,
        message: `Google Drive credentials are not configured on the server yet (${driveStatus.missingVars.join(', ')}).`
      });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const { orderId, styleCode, fileName, fileSize, fileType } = body;
    if (!orderId || !fileName || typeof fileSize !== 'number') {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'orderId, fileName, and numeric fileSize are required.'
      });
    }

    const validation = validateAttachmentFile({
      name: String(fileName),
      size: Number(fileSize),
      type: fileType ? String(fileType) : undefined
    });
    if (!validation.valid) {
      return res.status(400).json({
        error: 'Invalid File',
        message: validation.error || 'Unsupported or unsafe attachment.'
      });
    }

    const idToken = extractBearerToken(req.headers?.authorization);
    let userData: Record<string, any> = {};
    try {
      const userRes = await readDocWithFallback(fb, `users/${decodedToken.uid}`, idToken);
      if (userRes.exists && userRes.data) userData = userRes.data;
    } catch {
      // Fallback to token claims
    }

    const email = (decodedToken.email || '').trim();
    const rawRoles: Role[] = Array.isArray(userData.roles) ? userData.roles : [];
    const hasAdminClaim =
      decodedToken.admin === true ||
      decodedToken.role === 'ADMIN' ||
      (Array.isArray(decodedToken.roles) && decodedToken.roles.includes('ADMIN'));
    const mergedRoles: Role[] =
      (email.toLowerCase() === 'frshafi.tex@gmail.com' || hasAdminClaim) && !rawRoles.includes('ADMIN')
        ? [...rawRoles, 'ADMIN']
        : rawRoles;

    const appUser: User = {
      uid: decodedToken.uid,
      email: (userData.email as string) || email,
      displayName: (userData.displayName as string) || decodedToken.name || email.split('@')[0] || 'User',
      roles: mergedRoles,
      viewOnlyRoles: Array.isArray(userData.viewOnlyRoles) ? userData.viewOnlyRoles : [],
      loginSlug: userData.loginSlug as string | undefined
    };

    const orderRes = await readDocWithFallback(fb, `orders/${String(orderId)}`, idToken);
    if (orderRes.permissionDenied) {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'You do not have Firestore read permission for this requisition.'
      });
    }
    if (!orderRes.exists || !orderRes.data) {
      return res.status(404).json({
        error: 'Not Found',
        message: `Requisition "${orderId}" was not found.`
      });
    }

    const order = { id: orderRes.id, ...orderRes.data } as Order;
    if (!canUserModifyOrderAttachments(appUser, order)) {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'Only Admins or the requisition owner Merchandiser can upload or remove documents.'
      });
    }

    const attachmentId = crypto.randomBytes(10).toString('hex');
    const accessToken = await getGoogleDriveAccessToken();
    const resolvedStyle = String(styleCode || order.styleCode || 'STYLE');
    const folderId = await ensureOrderDriveFolder(accessToken, String(orderId), resolvedStyle);

    const refPrefix = sanitizeFileName(order.referenceNumber || order.poNumber || resolvedStyle);
    const driveFileName = `${refPrefix}_${attachmentId.slice(0, 6)}_${sanitizeFileName(String(fileName))}`;

    let originHeader: string | undefined;
    if (typeof req.headers?.origin === 'string' && req.headers.origin) {
      originHeader = req.headers.origin;
    } else if (typeof req.headers?.referer === 'string' && req.headers.referer) {
      try {
        originHeader = new URL(req.headers.referer).origin;
      } catch {
        originHeader = undefined;
      }
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': validation.normalizedType,
      'X-Upload-Content-Length': String(Number(fileSize))
    };
    if (originHeader) {
      headers['Origin'] = originHeader;
    }

    const resp = await fetch(
      `${DRIVE_UPLOAD_API}?uploadType=resumable&supportsAllDrives=true&fields=id,name,mimeType,size`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: driveFileName,
          mimeType: validation.normalizedType,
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

    return res.status(200).json({
      attachmentId,
      uploadUrl,
      folderId,
      driveFileName,
      normalizedType: validation.normalizedType,
      extension: validation.extension
    });
  } catch (err: any) {
    console.error('[API /api/drive/upload-session] Error:', err);
    return res.status(500).json({
      error: 'Internal Server Error',
      message: err?.message || String(err)
    });
  }
}
