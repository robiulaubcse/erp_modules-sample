import { detectUserRolePreset, MASTER_ACCOUNTS_MAP, MASTER_CREDENTIALS, MasterAccount, Order, User } from '../types';

export const MAX_ATTACHMENT_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB per file

export const ALLOWED_ATTACHMENT_EXTENSIONS = [
  'pdf',
  'xlsx',
  'xls',
  'doc',
  'docx',
  'jpg',
  'jpeg',
  'png',
  'webp',
  'csv',
  'txt',
  'dxf'
] as const;

export const ALLOWED_MIME_BY_EXTENSION: Record<string, string[]> = {
  pdf: ['application/pdf'],
  xlsx: [
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'application/octet-stream'
  ],
  xls: ['application/vnd.ms-excel', 'application/octet-stream'],
  doc: ['application/msword', 'application/octet-stream'],
  docx: [
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/octet-stream'
  ],
  jpg: ['image/jpeg', 'image/jpg'],
  jpeg: ['image/jpeg', 'image/jpg'],
  png: ['image/png'],
  webp: ['image/webp'],
  csv: ['text/csv', 'application/vnd.ms-excel', 'text/plain'],
  txt: ['text/plain'],
  dxf: ['image/vnd.dxf', 'application/dxf', 'application/octet-stream', 'text/plain']
};

export const BLOCKED_MIME_SUBSTRINGS = [
  'javascript',
  'ecmascript',
  'x-msdownload',
  'x-executable',
  'x-sh',
  'x-bat',
  'html',
  'svg+xml'
];

export interface FileValidationResult {
  valid: boolean;
  extension: string;
  normalizedType: string;
  error?: string;
}

export function extractFileExtension(fileName: string): string {
  const clean = (fileName || '').trim().split('?')[0].split('#')[0];
  const lastDot = clean.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === clean.length - 1) return '';
  return clean.slice(lastDot + 1).toLowerCase();
}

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
}): FileValidationResult {
  const ext = extractFileExtension(file.name);
  if (!ext || !(ALLOWED_ATTACHMENT_EXTENSIONS as readonly string[]).includes(ext)) {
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
      error: `File "${file.name}" exceeds the 25 MB limit (${formatFileSize(file.size)}).`
    };
  }

  const fallbackMime = ALLOWED_MIME_BY_EXTENSION[ext]?.[0] || 'application/octet-stream';
  return {
    valid: true,
    extension: ext,
    normalizedType: rawType || fallbackMime
  };
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export type AttachmentCategory = 'PDF' | 'EXCEL' | 'WORD' | 'IMAGE' | 'CAD' | 'TEXT' | 'DOC';

export function getFileCategory(fileName: string, mimeType?: string): AttachmentCategory {
  const ext = extractFileExtension(fileName);
  const mime = (mimeType || '').toLowerCase();
  if (ext === 'pdf' || mime === 'application/pdf') return 'PDF';
  if (['xlsx', 'xls', 'csv'].includes(ext) || mime.includes('spreadsheet') || mime.includes('excel')) return 'EXCEL';
  if (['doc', 'docx'].includes(ext) || mime.includes('wordprocessing') || mime.includes('msword')) return 'WORD';
  if (['jpg', 'jpeg', 'png', 'webp'].includes(ext) || mime.startsWith('image/')) return 'IMAGE';
  if (ext === 'dxf') return 'CAD';
  if (ext === 'txt' || mime === 'text/plain') return 'TEXT';
  return 'DOC';
}

export function isPreviewableAttachment(fileName: string, mimeType?: string): boolean {
  const cat = getFileCategory(fileName, mimeType);
  return cat === 'PDF' || cat === 'IMAGE';
}

export function isAdminUser(user: Partial<User> | null | undefined): boolean {
  if (!user) return false;
  const email = (user.email || '').trim().toLowerCase();
  return Boolean(
    user.roles?.includes('ADMIN') ||
    email === 'frshafi.tex@gmail.com'
  );
}

export function isIEUser(user: Partial<User> | null | undefined): boolean {
  if (!user) return false;
  return user.rolePreset === 'IE';
}

export function isIEOrAdminUser(user: Partial<User> | null | undefined): boolean {
  if (!user) return false;
  return isAdminUser(user) || isIEUser(user);
}

export function resolveLoggedInMasterName(
  user: Partial<User> | null | undefined,
  dynamicMasters: MasterAccount[] = []
): string | null {
  if (!user) return null;
  const disp = (user.displayName || '').trim().toLowerCase();
  const slug = (user.loginSlug || (user.email || '').split('@')[0] || '').trim().toLowerCase();
  const email = (user.email || '').trim().toLowerCase();

  const staticMatch =
    MASTER_ACCOUNTS_MAP[disp] ||
    MASTER_ACCOUNTS_MAP[slug] ||
    MASTER_ACCOUNTS_MAP[email] ||
    MASTER_CREDENTIALS.find(
      m => m.name.toLowerCase() === disp || m.aliases.includes(disp) || m.loginId.toLowerCase() === slug
    )?.name ||
    null;

  if (staticMatch) return staticMatch;

  if (!isAdminUser(user) && !isIEUser(user) && dynamicMasters.length > 0) {
    const compactDisp = disp.replace(/[\s.]+/g, '');
    const compactSlug = slug.replace(/[\s.]+/g, '');
    const dynamicMatch = dynamicMasters.find(m => {
      const mName = m.name.trim().toLowerCase();
      const mLogin = m.loginId.trim().toLowerCase();
      const aliases = (m.aliases || []).map(a => a.trim().toLowerCase());
      return (
        (disp && (mName === disp || aliases.includes(disp) || mLogin === disp || (compactDisp && mLogin.replace(/[\s.]+/g, '') === compactDisp))) ||
        (slug && (mLogin === slug || mName === slug || aliases.includes(slug) || (compactSlug && mLogin.replace(/[\s.]+/g, '') === compactSlug)))
      );
    });
    if (dynamicMatch) return dynamicMatch.name;
  }

  if (!isAdminUser(user) && !isIEUser(user)) {
    const roles = user.roles || [];
    const isDynamicMaster =
      user.rolePreset === 'P_MASTER' ||
      (roles.includes('SEWING') && !roles.includes('PLANNER') && !roles.includes('PENDING'));
    if (isDynamicMaster) {
      const candidate = (user.displayName || user.loginSlug || (user.email || '').split('@')[0] || '').trim();
      return candidate ? candidate.toUpperCase() : null;
    }
  }

  return null;
}

export function isMasterUser(
  user: Partial<User> | null | undefined,
  dynamicMasters: MasterAccount[] = []
): boolean {
  if (!user || isAdminUser(user) || isIEUser(user)) return false;
  const roles = user.roles || [];
  if (roles.includes('PENDING')) return false;
  return (
    user.rolePreset === 'P_MASTER' ||
    Boolean(resolveLoggedInMasterName(user, dynamicMasters)) ||
    (roles.includes('SEWING') && !roles.includes('PLANNER'))
  );
}

export function isMasterOnlyUser(
  user: Partial<User> | null | undefined,
  dynamicMasters: MasterAccount[] = []
): boolean {
  if (!user || isAdminUser(user) || isIEUser(user)) return false;
  const roles = user.roles || [];
  const viewOnly = user.viewOnlyRoles || [];
  if (roles.includes('PENDING')) return false;
  if (user.rolePreset === 'P_MASTER') return true;
  const resolvedMaster = resolveLoggedInMasterName(user, dynamicMasters);
  if (resolvedMaster && !roles.includes('PLANNER')) return true;
  if (roles.includes('MERCHANDISER') || viewOnly.includes('MERCHANDISER')) return false;
  return (roles.includes('SEWING') && !roles.includes('PLANNER')) || (viewOnly.includes('SEWING') && !viewOnly.includes('PLANNER'));
}

export function canUserAccessMasterAllocation(
  user: Partial<User> | null | undefined,
  dynamicMasters: MasterAccount[] = []
): boolean {
  if (!user) return false;
  const roles = user.roles || [];
  if (roles.includes('PENDING')) return false;
  if (isAdminUser(user) || isIEUser(user)) return true;
  if (user.rolePreset === 'P_MASTER' || isMasterUser(user, dynamicMasters)) return true;
  if (user.rolePreset === 'MERCHANDISER' || detectUserRolePreset(user) === 'MERCHANDISER') return false;
  if (roles.includes('MERCHANDISER') && !roles.includes('PLANNER')) return false;
  return true;
}

export function isOrderAssignedToMaster(
  order: Partial<Order> | null | undefined,
  user: Partial<User> | null | undefined,
  dynamicMasters: MasterAccount[] = []
): boolean {
  if (!order || !user) return false;
  if (order.allocatedMasterUid && user.uid && order.allocatedMasterUid === user.uid) {
    return true;
  }
  const orderMaster = (order.allocatedMaster || '').trim().toLowerCase();
  if (!orderMaster) return false;

  const canonicalMaster = resolveLoggedInMasterName(user, dynamicMasters);
  if (canonicalMaster) {
    const canonLower = canonicalMaster.trim().toLowerCase();
    if (orderMaster === canonLower || orderMaster.replace(/[\s.]+/g, '') === canonLower.replace(/[\s.]+/g, '')) {
      return true;
    }
    const matchedDynamic = dynamicMasters.find(m => m.name.trim().toLowerCase() === canonLower);
    if (matchedDynamic?.aliases?.some(a => a.trim().toLowerCase() === orderMaster)) {
      return true;
    }
  }

  const disp = (user.displayName || '').trim().toLowerCase();
  const slug = (user.loginSlug || (user.email || '').split('@')[0] || '').trim().toLowerCase();
  if (disp && orderMaster === disp) return true;
  if (slug && orderMaster.replace(/[\s.]+/g, '') === slug.replace(/[\s.]+/g, '')) return true;

  return false;
}

export function canUserAccessOrderAttachments(
  user: Partial<User> | null | undefined,
  order: Partial<Order> | null | undefined
): boolean {
  if (!user || !order) return false;
  const roles = user.roles || [];
  const viewOnly = user.viewOnlyRoles || [];
  if (roles.includes('PENDING')) return false;

  if (isAdminUser(user) || isIEUser(user)) return true;

  // Assigned Pattern Master can view documents ONLY for orders assigned to them
  if (isOrderAssignedToMaster(order, user)) {
    return true;
  }

  // Merchandiser can access documents ONLY for their own or explicitly authorized requisitions
  if (roles.includes('MERCHANDISER') || viewOnly.includes('MERCHANDISER')) {
    if (order.createdBy && user.uid && order.createdBy === user.uid) {
      return true;
    }
    if (Array.isArray(order.authorizedMerchandiserIds) && user.uid && order.authorizedMerchandiserIds.includes(user.uid)) {
      return true;
    }
    return false;
  }

  return false;
}

export function canUserModifyOrderAttachments(
  user: Partial<User> | null | undefined,
  order: Partial<Order> | null | undefined
): boolean {
  if (!user || !order) return false;
  if (isAdminUser(user) || isIEUser(user)) return true;
  const roles = user.roles || [];
  if (!roles.includes('MERCHANDISER')) return false;
  if (order.createdBy && user.uid && order.createdBy === user.uid) return true;
  if (Array.isArray(order.authorizedMerchandiserIds) && user.uid && order.authorizedMerchandiserIds.includes(user.uid)) {
    return true;
  }
  return false;
}

export function buildNotificationId(orderId: string, masterName: string): string {
  const cleanMaster = (masterName || 'unassigned')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `req_${orderId}_${cleanMaster || 'master'}`;
}

export function buildMasterStoragePath(orderId: string, attachmentId: string, fileName: string): string {
  const safeName = sanitizeFileName(fileName);
  return `tech-packs/${orderId}/${attachmentId}_${safeName}`;
}
