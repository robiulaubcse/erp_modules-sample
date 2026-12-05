export type Role = 'MERCHANDISER' | 'STORE' | 'TRIM_ACCES' | 'FABRIC_ISSUE' | 'PLANNER' | 'CUTTER' | 'SEWING' | 'WASH' | 'FINISHING' | 'ADMIN' | 'PENDING';

export type RolePresetId = 'MERCHANDISER' | 'QC' | 'STORE' | 'GUEST' | 'P_MASTER' | 'IE';

export interface RolePresetDefinition {
  id: RolePresetId;
  label: string;
  summary: string;
  roles: Role[];
  viewOnlyRoles: Role[];
}

export const ALL_DEPARTMENT_ROLES: Role[] = [
  'MERCHANDISER',
  'STORE',
  'TRIM_ACCES',
  'FABRIC_ISSUE',
  'PLANNER',
  'CUTTER',
  'SEWING',
  'WASH',
  'FINISHING',
];

export const ROLE_PRESETS: RolePresetDefinition[] = [
  {
    id: 'MERCHANDISER',
    label: 'Merchandiser',
    summary: 'Merchandiser & Feedback (Edit) + All other modules (View)',
    roles: ['MERCHANDISER'],
    viewOnlyRoles: ['STORE', 'TRIM_ACCES', 'FABRIC_ISSUE', 'PLANNER', 'CUTTER', 'SEWING', 'WASH', 'FINISHING'],
  },
  {
    id: 'QC',
    label: 'QC',
    summary: 'Planner, Cutting Floor, Sewing, Wash Status & Finishing Status (Edit)',
    roles: ['PLANNER', 'CUTTER', 'SEWING', 'WASH', 'FINISHING'],
    viewOnlyRoles: [],
  },
  {
    id: 'STORE',
    label: 'Store',
    summary: 'Store / Inventory, Trim & Acces. & Fabric Issue (Edit)',
    roles: ['STORE', 'TRIM_ACCES', 'FABRIC_ISSUE'],
    viewOnlyRoles: [],
  },
  {
    id: 'GUEST',
    label: 'Guest',
    summary: '"View" access everywhere',
    roles: [],
    viewOnlyRoles: ['MERCHANDISER', 'STORE', 'TRIM_ACCES', 'FABRIC_ISSUE', 'PLANNER', 'CUTTER', 'SEWING', 'WASH', 'FINISHING'],
  },
  {
    id: 'P_MASTER',
    label: 'P. Master',
    summary: 'Merchandiser & Master Allocation (Edit) + All other modules (View)',
    roles: ['MERCHANDISER'],
    viewOnlyRoles: ['STORE', 'TRIM_ACCES', 'FABRIC_ISSUE', 'PLANNER', 'CUTTER', 'SEWING', 'WASH', 'FINISHING'],
  },
  {
    id: 'IE',
    label: 'IE',
    summary: 'Full Operational Access across all departments (except Admin Panel)',
    roles: ['MERCHANDISER', 'STORE', 'TRIM_ACCES', 'FABRIC_ISSUE', 'PLANNER', 'CUTTER', 'SEWING', 'WASH', 'FINISHING'],
    viewOnlyRoles: [],
  },
];

function sameRoleSet(a: Role[] = [], b: Role[] = []): boolean {
  const setA = new Set(a.filter(Boolean));
  const setB = new Set(b.filter(Boolean));
  if (setA.size !== setB.size) return false;
  for (const item of setA) {
    if (!setB.has(item)) return false;
  }
  return true;
}

export function detectUserRolePreset(user: Partial<User> | null | undefined): RolePresetId | 'ADMIN' | 'PENDING' | 'CUSTOM' {
  if (!user) return 'PENDING';
  const roles = user.roles || [];
  const viewOnlyRoles = user.viewOnlyRoles || [];
  if (roles.includes('ADMIN')) return 'ADMIN';
  if (roles.includes('PENDING')) return 'PENDING';

  if (user.rolePreset) {
    const preferred = ROLE_PRESETS.find(p => p.id === user.rolePreset);
    if (preferred && sameRoleSet(roles, preferred.roles) && sameRoleSet(viewOnlyRoles, preferred.viewOnlyRoles)) {
      return preferred.id;
    }
  }

  for (const preset of ROLE_PRESETS) {
    if (sameRoleSet(roles, preset.roles) && sameRoleSet(viewOnlyRoles, preset.viewOnlyRoles)) {
      return preset.id;
    }
  }

  return roles.length === 0 && viewOnlyRoles.length === 0 ? 'PENDING' : 'CUSTOM';
}

export function isIEUser(user: Partial<User> | null | undefined): boolean {
  if (!user) return false;
  return user.rolePreset === 'IE' || detectUserRolePreset(user) === 'IE';
}

export function isIEOrAdminUser(user: Partial<User> | null | undefined): boolean {
  if (!user) return false;
  return Boolean(user.roles?.includes('ADMIN') || isIEUser(user));
}

export function canUserEditSmvAndManpower(user: Partial<User> | null | undefined): boolean {
  if (!user) return false;
  const roles = user.roles || [];
  if (roles.includes('ADMIN')) return true;
  if (roles.includes('PENDING')) return false;
  return isIEUser(user);
}

export interface User {
  uid: string;
  email: string;
  displayName: string;
  roles: Role[];
  viewOnlyRoles?: Role[];
  rolePreset?: RolePresetId;
  mustChangePassword?: boolean;
  loginSlug?: string;
}

export interface OrderAttachment {
  id: string;
  fileName: string;
  fileUrl: string;
  storagePath: string;
  storageProvider?: 'GOOGLE_DRIVE' | 'FIREBASE_STORAGE';
  driveFileId?: string;
  driveFolderId?: string;
  fileType: string;
  fileExtension?: string;
  fileSize: number;
  uploadedBy: string;
  uploadedByUid: string;
  uploadedAt: string;
  associatedStyle: string;
  associatedRequisitionId: string;
}

export interface MasterNotification {
  id: string;
  type: 'REQUISITION_ASSIGNED' | 'TECH_PACK_UPDATED';
  requisitionId: string;
  referenceNumber: string;
  styleCode: string;
  buyer: string;
  sampleType: string;
  targetQty: number;
  recipientMaster: string;
  recipientUid?: string | null;
  hasDocuments: boolean;
  documentCount: number;
  message: string;
  read: boolean;
  readAt?: string | null;
  workStatus?: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED';
  workStartedAt?: string | null;
  workStartedBy?: string | null;
  createdAt: string;
  createdBy: string;
  createdByName: string;
  updatedAt?: string;
}

export interface Order {
  id: string;
  poNumber: string;
  buyer: string;
  kam?: string;
  styleCode: string;
  fabricType: string;
  sizeCategory?: string;
  targetQty: number;
  sizeBreakdown: Record<string, number>;
  sizeConsumption?: Record<string, number>;
  deliveryDate: string;
  washType?: 'WASH' | 'NON-WASH';
  sampleType?: string;
  referenceNumber?: string;
  requestType?: string;
  requestSequence?: number;
  requestLabel?: string;
  linkedReferenceNumbers?: string[];
  previousReferenceNumber?: string;
  notes?: string;
  allocatedMaster?: string;
  allocatedMasterUid?: string | null;
  attachments?: OrderAttachment[];
  attachmentCount?: number;
  masterWorkStatus?: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
  masterWorkStartedAt?: string;
  masterWorkStartedBy?: string;
  masterWorkStartedByUid?: string;
  masterWorkCompletedAt?: string;
  authorizedMerchandiserIds?: string[];
  smv?: number;
  manpower?: number;
  sewingStartDate?: string;
  sewingEndDate?: string;
  consumptionYdsPerDzn?: number;
  consumptionTotalYards?: number;
  consumptionSubmitted?: boolean;
  consumptionSubmittedAt?: string;
  consumptionRemarks?: string;
  status?: 'ACTIVE' | 'CANCELLED';
  updatedAt?: string;
  updatedBy?: string;
  createdAt: string;
  createdBy: string;
}

export type RollStatus = 'AVAILABLE' | 'ISSUED' | 'CUT' | 'REMNANT';

export interface RollIssueLine {
  id: string;
  styleCode: string;
  referenceNo: string;
  plannedYards?: number;
  issuedBy: string;
  issuedAt: string;
  cutPlanId?: string | null;
  isCut?: boolean;
}

export interface Roll {
  id: string;
  styleCode?: string;
  orderId?: string;
  supplierRollNo: string;
  factoryRollNo: string;
  currentYards: number;
  originalYards: number;
  width: number;
  shade?: string;
  pattern?: string;
  status: RollStatus;
  sampleType?: string;
  parentRollId?: string;
  receivedAt: string;
  location?: string;
  storeBarcode?: string;
  rackLocation?: string;
  reservedByPlan?: string | null;
  isShared?: boolean;
  issueLines?: RollIssueLine[];
  sharedStyles?: string[];
}

export type PlanStatus = 'PLANNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';

export interface CutPlanRollEntry {
  rollId: string;
  styleCode: string;
}

export interface CutPlan {
  id: string;
  orderId: string;
  rollIds: string[];
  rollEntries?: CutPlanRollEntry[];
  rollConsumptions?: Record<string, number>;
  markerRatio: Record<string, number>;
  layCount: number;
  totalPlies?: number;
  totalPlannedPcs: number;
  mrnNo: string;
  consumption?: number;
  markerLength?: number;
  status: PlanStatus;
  plannedBy: string;
  createdAt: string;
  completedAt?: string;
  rollAdjustments?: Record<string, number>;
  sewingStatus?: 'NOT_STARTED' | 'IN_PROGRESS' | 'PAUSED' | 'COMPLETED';
  sewingStartedAt?: string;
  sewingCompletedAt?: string;
  sewingStartedBy?: string;
  sewingCompletedBy?: string;
  sewingPausedAt?: string | null;
  sewingPausedBy?: string;
  sewingTotalPausedMs?: number;
  sewingPauseHistory?: {
    pausedAt: string;
    resumedAt?: string;
    pausedBy?: string;
    resumedBy?: string;
  }[];
  washStatus?: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
  washStartedAt?: string;
  washCompletedAt?: string;
  washStartedBy?: string;
  washCompletedBy?: string;
  finishingStatus?: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
  finishingStartedAt?: string;
  finishingCompletedAt?: string;
  finishingStartedBy?: string;
  finishingCompletedBy?: string;
}

export interface TrimItem {
  received: boolean;
  receivedDate?: string;
  receivedBy?: string;
  remarks?: string;
}

export interface OrderTrims {
  id: string; // orderId
  orderId: string;
  styleCode: string;
  poNumber: string;
  thread: TrimItem;
  zipper: TrimItem;
  poly: TrimItem;
  button: TrimItem;
  updatedAt: string;
  updatedBy: string;
}

export const KAM_LIST = [
  'Sohely Suraiya',
  'Al Amin Hossain',
  'Mahbub Shipu',
  'Mohammad Nurul Azim',
  'Shahidul Riyad'
] as const;

export interface MasterAccount {
  name: string;
  loginId: string;
  aliases: string[];
}

export const MASTER_CREDENTIALS: MasterAccount[] = [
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

export const MASTER_ACCOUNTS_MAP: Record<string, string> = {};
MASTER_CREDENTIALS.forEach(m => {
  m.aliases.forEach(a => {
    MASTER_ACCOUNTS_MAP[a.toLowerCase()] = m.name;
  });
  MASTER_ACCOUNTS_MAP[m.loginId.toLowerCase()] = m.name;
  MASTER_ACCOUNTS_MAP[`${m.loginId.toLowerCase()}@local.app`] = m.name;
});

export interface StyleFeedback {
  id: string;
  orderId: string;
  styleCode: string;
  poNumber: string;
  buyer: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'REVISION';
  feedbackNotes?: string;
  buyerComments?: string;
  comments: {
    id: string;
    userEmail: string;
    userName: string;
    text: string;
    createdAt: string;
  }[];
  updatedAt: string;
  updatedBy: string;
}

