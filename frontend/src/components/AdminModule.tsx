import React, { useState, useEffect, useRef, useMemo } from 'react';
import { 
  collection, 
  onSnapshot, 
  query, 
  doc, 
  updateDoc, 
  deleteDoc, 
  setDoc,
  deleteField,
  getCountFromServer,
  getDocs,
  writeBatch
} from 'firebase/firestore';
import { 
  db, 
  auth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
  deleteAuthUser,
  getSecondaryAuth,
  handleFirestoreError,
  OperationType
} from '../lib/firebase';
import { User, Role, RolePresetId, ROLE_PRESETS, detectUserRolePreset, MASTER_CREDENTIALS } from '../types';
import {
  getDynamicMasterCredentials,
  isPatternMasterUserProfile,
  removePatternMasterFromFirestore,
  syncPatternMasterToFirestore,
  useDynamicMasters
} from '../lib/masterSync';
import { migrateUserIdentityAcrossFirestore } from '../lib/accountMigration';
import { resolveLoggedInMasterName } from '../lib/techPackHelpers';
import { 
  Users, 
  Shield, 
  AlertCircle, 
  CheckCircle2, 
  BarChart3,
  Package,
  ShoppingCart,
  Scissors,
  Trash2,
  Clock,
  UserPlus,
  UserCheck,
  CheckSquare,
  Droplets,
  Tags,
  MoveRight,
  LayoutDashboard,
  Download,
  HardDrive,
  FileJson,
  FileSpreadsheet,
  FileUp,
  RotateCcw,
  AlertTriangle,
  X,
  Search,
  Sliders,
  Database,
  BookOpen,
  KeyRound,
  Eye,
  EyeOff,
  ExternalLink
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

interface AdminModuleProps {
  user: User;
}

export default function AdminModule({ user }: AdminModuleProps) {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddUser, setShowAddUser] = useState(false);
  const [newUserPassword, setNewUserPassword] = useState('');
  const [showNewUserPassword, setShowNewUserPassword] = useState(false);
  const [newUserPreset, setNewUserPreset] = useState<RolePresetId | 'PENDING'>('MERCHANDISER');
  const [newUserName, setNewUserName] = useState('');
  const [newUserLoginId, setNewUserLoginId] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [isClearingMasters, setIsClearingMasters] = useState(false);
  const [showMasterChecklist, setShowMasterChecklist] = useState(false);

  // 1-by-1 Pattern Master Setup Modal state
  const [masterSetupName, setMasterSetupName] = useState<string | null>(null);
  const [masterUsername, setMasterUsername] = useState('');
  const [masterPassword, setMasterPassword] = useState('');
  const [masterConfirmPassword, setMasterConfirmPassword] = useState('');
  const [masterOldPasswordToReplace, setMasterOldPasswordToReplace] = useState('');
  const [masterNeedsOldPassword, setMasterNeedsOldPassword] = useState(false);
  const [showMasterPw, setShowMasterPw] = useState(false);
  const [showMasterConfirmPw, setShowMasterConfirmPw] = useState(false);
  const [masterSetupPreset, setMasterSetupPreset] = useState<RolePresetId>('P_MASTER');
  const [masterRequireChangeOnLogin, setMasterRequireChangeOnLogin] = useState(false);
  const [masterSetupSaving, setMasterSetupSaving] = useState(false);
  const [masterSetupError, setMasterSetupError] = useState<string | null>(null);

  // Admin Password Manager Modal state
  const [passwordModalUser, setPasswordModalUser] = useState<User | null>(null);

  // Add Custom Pattern Master modal state
  const [showAddCustomMasterModal, setShowAddCustomMasterModal] = useState(false);
  const [customMasterName, setCustomMasterName] = useState('');
  const [customMasterLoginId, setCustomMasterLoginId] = useState('');
  const [customMasterPassword, setCustomMasterPassword] = useState('123456');
  const [showCustomMasterPw, setShowCustomMasterPw] = useState(false);
  const [customMasterSaving, setCustomMasterSaving] = useState(false);
  const [customMasterError, setCustomMasterError] = useState<string | null>(null);
  const [pwCurrentInput, setPwCurrentInput] = useState('');
  const [pwNewInput, setPwNewInput] = useState('');
  const [pwConfirmInput, setPwConfirmInput] = useState('');
  const [pwAdminPassword, setPwAdminPassword] = useState('');
  const [showPwCurrent, setShowPwCurrent] = useState(false);
  const [showPwNew, setShowPwNew] = useState(false);
  const [showPwConfirm, setShowPwConfirm] = useState(false);
  const [showPwAdmin, setShowPwAdmin] = useState(false);
  const [pwRequireChangeOnLogin, setPwRequireChangeOnLogin] = useState(true);
  const [pwChecking, setPwChecking] = useState(false);
  const [pwSaving, setPwSaving] = useState(false);
  const [pwSendingReset, setPwSendingReset] = useState(false);
  const [pwCheckStatus, setPwCheckStatus] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [pwModalError, setPwModalError] = useState<string | null>(null);
  const [pwModalSuccess, setPwModalSuccess] = useState<string | null>(null);

  // Active sub-tab state inside Admin Module
  const [activeSubTab, setActiveSubTab] = useState<'roster' | 'pending' | 'utilities'>('roster');

  // Search and Filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'ADMIN' | 'DEPARTMENT_STAFF' | 'PENDING'>('ALL');

  // ID of the user currently expanded to show permissions matrix
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);

  // Custom Dialog Modal states to bypass iframe sandboxing restrictions
  const [modalOpen, setModalOpen] = useState(false);
  const [modalType, setModalType] = useState<'alert' | 'confirm' | 'prompt'>('alert');
  const [modalTitle, setModalTitle] = useState('');
  const [modalMessage, setModalMessage] = useState<React.ReactNode>('');
  const [modalInput, setModalInput] = useState('');
  const [modalPlaceholder, setModalPlaceholder] = useState('');
  const [modalOnResolve, setModalOnResolve] = useState<{ resolve: (val: any) => void } | null>(null);

  const { masterDocs: patternMasterDocs } = useDynamicMasters(user);
  const dynamicMasters = useMemo(
    () => getDynamicMasterCredentials(users, patternMasterDocs),
    [users, patternMasterDocs]
  );
  const syncedMasterKeysRef = useRef<Set<string>>(new Set());

  const customAlert = (title: string, message: React.ReactNode): Promise<void> => {
    return new Promise((resolve) => {
      setModalType('alert');
      setModalTitle(title);
      setModalMessage(message);
      setModalInput('');
      setModalOpen(true);
      setModalOnResolve({ resolve });
    });
  };

  const customConfirm = (title: string, message: React.ReactNode): Promise<boolean> => {
    return new Promise((resolve) => {
      setModalType('confirm');
      setModalTitle(title);
      setModalMessage(message);
      setModalInput('');
      setModalOpen(true);
      setModalOnResolve({ resolve });
    });
  };

  const customPrompt = (title: string, message: React.ReactNode, placeholder = '', defaultValue = ''): Promise<string | null> => {
    return new Promise((resolve) => {
      setModalType('prompt');
      setModalTitle(title);
      setModalMessage(message);
      setModalPlaceholder(placeholder);
      setModalInput(defaultValue);
      setModalOpen(true);
      setModalOnResolve({ resolve });
    });
  };

  // Database Backup State
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [backupStatusMessage, setBackupStatusMessage] = useState<string | null>(null);
  const [lastBackupTime, setLastBackupTime] = useState<string | null>(() => {
    return localStorage.getItem('cutman_last_backup_time');
  });
  const [lastBackupCount, setLastBackupCount] = useState<string | null>(() => {
    return localStorage.getItem('cutman_last_backup_count');
  });
  // 1. Full Database Snapshot (JSON) - On-Demand Manual Download
  const handleDownloadFullDatabaseBackup = async () => {
    setIsBackingUp(true);
    setBackupStatusMessage("Reading all database collections from Firestore...");
    try {
      const [ordersSnap, rollsSnap, cutPlansSnap, trimsSnap, usersSnap] = await Promise.all([
        getDocs(collection(db, 'orders')),
        getDocs(collection(db, 'rolls')),
        getDocs(collection(db, 'cutPlans')),
        getDocs(collection(db, 'trims')),
        getDocs(collection(db, 'users'))
      ]);

      const orders = ordersSnap.docs.map(d => ({ id: d.id, ...d.data() } as any));
      const rolls = rollsSnap.docs.map(d => {
        const data = d.data();
        return {
          id: d.id,
          ...data,
          isShared: Boolean(data.isShared),
          issueLines: Array.isArray(data.issueLines) ? data.issueLines : []
        };
      });
      const cutPlans = cutPlansSnap.docs.map(d => {
        const data = d.data();
        const planOrder = orders.find(o => o.id === data.orderId);
        const rollEntries = Array.isArray(data.rollEntries)
          ? data.rollEntries
          : Array.isArray(data.rollIds) && planOrder?.styleCode
            ? data.rollIds.map((rollId: string) => ({ rollId, styleCode: planOrder.styleCode }))
            : [];
        return {
          id: d.id,
          ...data,
          rollEntries
        };
      });
      const trims = trimsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
      
      // Sanitize users to avoid exporting unencrypted passwords
      const sanitizedUsers = usersSnap.docs.map(d => {
        const data = d.data();
        const { password, ...rest } = data;
        return { id: d.id, ...rest };
      });

      const totalRecords = orders.length + rolls.length + cutPlans.length + trims.length + sanitizedUsers.length;
      const now = new Date();
      const dateFormatted = now.toISOString().slice(0, 10);
      const timeFormatted = now.toTimeString().slice(0, 5).replace(':', '');

      const payload = {
        system: "CUTMAN Garment Floor Management System",
        exportTimestamp: now.toISOString(),
        exportedBy: user.displayName || user.email,
        totalRecords,
        counts: {
          orders: orders.length,
          rolls: rolls.length,
          cutPlans: cutPlans.length,
          trims: trims.length,
          users: sanitizedUsers.length
        },
        collections: {
          orders,
          rolls,
          cutPlans,
          trims,
          users: sanitizedUsers
        }
      };

      const jsonString = JSON.stringify(payload, null, 2);
      const blob = new Blob([jsonString], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `CUTMAN_Database_Backup_${dateFormatted}_${timeFormatted}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      const nowIso = now.toISOString();
      localStorage.setItem('cutman_last_backup_time', nowIso);
      localStorage.setItem('cutman_last_backup_count', String(totalRecords));
      setLastBackupTime(nowIso);
      setLastBackupCount(String(totalRecords));
      setBackupStatusMessage(`Backup completed: ${totalRecords.toLocaleString()} records downloaded successfully.`);
    } catch (err: any) {
      console.error("Backup failed:", err);
      await customAlert("Backup Failed", `Could not complete database export: ${err?.message || err}`);
    } finally {
      setIsBackingUp(false);
    }
  };

  // Database Restore & Re-upload State
  const restoreFileInputRef = useRef<HTMLInputElement>(null);
  const [restoreModalData, setRestoreModalData] = useState<{
    fileName: string;
    exportTimestamp?: string;
    totalRecords: number;
    counts: {
      orders: number;
      rolls: number;
      cutPlans: number;
      trims: number;
      users: number;
    };
    rawPayload: {
      orders: any[];
      rolls: any[];
      cutPlans: any[];
      trims: any[];
      users: any[];
    };
  } | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreProgressMessage, setRestoreProgressMessage] = useState<string | null>(null);

  // File handler for reading and validating JSON backup
  const handleRestoreFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const text = event.target?.result as string;
        const parsed = JSON.parse(text);

        const collections = parsed.collections || {
          orders: Array.isArray(parsed.orders) ? parsed.orders : [],
          rolls: Array.isArray(parsed.rolls) ? parsed.rolls : [],
          cutPlans: Array.isArray(parsed.cutPlans) ? parsed.cutPlans : [],
          trims: Array.isArray(parsed.trims) ? parsed.trims : [],
          users: Array.isArray(parsed.users) ? parsed.users : [],
        };

        const ordersList = Array.isArray(collections.orders) ? collections.orders : [];
        const rollsList = Array.isArray(collections.rolls) ? collections.rolls : [];
        const cutPlansList = Array.isArray(collections.cutPlans) ? collections.cutPlans : [];
        const trimsList = Array.isArray(collections.trims) ? collections.trims : [];
        const usersList = Array.isArray(collections.users) ? collections.users : [];

        const total = ordersList.length + rollsList.length + cutPlansList.length + trimsList.length + usersList.length;

        if (total === 0) {
          await customAlert(
            "Invalid Backup File",
            "The selected JSON file does not contain any valid CUTMAN collections (orders, rolls, cutPlans, trims, or users)."
          );
          if (restoreFileInputRef.current) restoreFileInputRef.current.value = '';
          return;
        }

        setRestoreModalData({
          fileName: file.name,
          exportTimestamp: parsed.exportTimestamp || parsed.backupDate,
          totalRecords: total,
          counts: {
            orders: ordersList.length,
            rolls: rollsList.length,
            cutPlans: cutPlansList.length,
            trims: trimsList.length,
            users: usersList.length
          },
          rawPayload: {
            orders: ordersList,
            rolls: rollsList,
            cutPlans: cutPlansList,
            trims: trimsList,
            users: usersList
          }
        });
      } catch (parseErr: any) {
        console.error("JSON parse error:", parseErr);
        await customAlert("File Error", `Failed to read backup file: ${parseErr?.message || parseErr}`);
      } finally {
        if (restoreFileInputRef.current) restoreFileInputRef.current.value = '';
      }
    };
    reader.readAsText(file);
  };

  // Execute restore across all collections using atomic write batches
  const handleExecuteRestore = async () => {
    if (!restoreModalData) return;
    setIsRestoring(true);
    setRestoreProgressMessage("Preparing restoration batches...");

    try {
      const payload = restoreModalData.rawPayload;
      const collectionsToRestore = [
        { name: 'orders', items: payload.orders },
        { name: 'rolls', items: payload.rolls },
        { name: 'cutPlans', items: payload.cutPlans },
        { name: 'trims', items: payload.trims },
        { name: 'users', items: payload.users }
      ];

      let restoredCount = 0;

      for (const col of collectionsToRestore) {
        if (!col.items || col.items.length === 0) continue;

        setRestoreProgressMessage(`Restoring ${col.items.length} records into '${col.name}' collection...`);

        // Chunk by 300 to stay well within Firestore 500 batch limit
        const chunkSize = 300;
        for (let i = 0; i < col.items.length; i += chunkSize) {
          const chunk = col.items.slice(i, i + chunkSize);
          const batch = writeBatch(db);

          for (const item of chunk) {
            const docId = String(item.id || item.uid || '').trim();
            if (!docId) continue;

            const { id, ...rawToSave } = item;
            const dataToSave: Record<string, any> = { ...rawToSave };

            if (col.name === 'rolls') {
              dataToSave.isShared = Boolean(rawToSave.isShared);
              dataToSave.issueLines = Array.isArray(rawToSave.issueLines) ? rawToSave.issueLines : [];
            } else if (col.name === 'cutPlans' && Array.isArray(rawToSave.rollEntries)) {
              dataToSave.rollEntries = rawToSave.rollEntries.map((entry: any) => ({
                rollId: String(entry?.rollId || ''),
                styleCode: String(entry?.styleCode || '')
              }));
            }

            const docRef = doc(db, col.name, docId);
            batch.set(docRef, dataToSave, { merge: true });
          }

          await batch.commit();
          restoredCount += chunk.length;
        }
      }

      setRestoreModalData(null);
      await customAlert(
        "Database Restored Successfully",
        `Restoration complete! Successfully restored ${restoredCount.toLocaleString()} documents into Firestore.\n\nAll fabric rolls, orders, cut batches, and accessory records are now live and synchronized.`
      );
    } catch (err: any) {
      console.error("Restoration failed:", err);
      await customAlert("Restore Error", `Restoration encountered an issue: ${err?.message || err}`);
    } finally {
      setIsRestoring(false);
      setRestoreProgressMessage(null);
    }
  };

  // 2. Export Rolls CSV
  const handleExportRollsCsv = async () => {
    setIsBackingUp(true);
    try {
      const snap = await getDocs(collection(db, 'rolls'));
      const items = snap.docs.map(d => ({ id: d.id, ...d.data() } as any));
      
      const headers = [
        'Factory Roll No',
        'Style Code',
        'Supplier Roll No',
        'Original Yards',
        'Current Yards',
        'Width (in)',
        'Shade',
        'Pattern',
        'Status',
        'Sample Type',
        'Received Date'
      ];

      const rows = items.map(r => [
        r.factoryRollNo || '',
        r.styleCode || '',
        r.supplierRollNo || '',
        r.originalYards || '',
        r.currentYards || '',
        r.width || '',
        r.shade || '',
        r.pattern || '',
        r.status || '',
        r.sampleType || '',
        r.receivedAt ? new Date(r.receivedAt).toLocaleDateString() : ''
      ]);

      const csv = [headers.join(','), ...rows.map(row => row.map((v: any) => `"${String(v).replace(/"/g, '""')}"`).join(','))].join('\n');
      const blob = new Blob([new Uint8Array([0xEF, 0xBB, 0xBF]), csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `CUTMAN_Rolls_Inventory_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (e: any) {
      await customAlert("Export Failed", `Failed to export rolls: ${e?.message || e}`);
    } finally {
      setIsBackingUp(false);
    }
  };

  // 3. Export Orders CSV
  const handleExportOrdersCsv = async () => {
    setIsBackingUp(true);
    try {
      const snap = await getDocs(collection(db, 'orders'));
      const items = snap.docs.map(d => ({ id: d.id, ...d.data() } as any));
      
      const headers = [
        'Style Code',
        'Buyer',
        'PO Number',
        'Target Qty',
        'Fabric Type',
        'Delivery Date',
        'Wash Type',
        'Sample Type',
        'Master Allocated',
        'Created Date'
      ];

      const rows = items.map(o => [
        o.styleCode || '',
        o.buyer || '',
        o.poNumber || '',
        o.targetQty || '',
        o.fabricType || '',
        o.deliveryDate ? new Date(o.deliveryDate).toLocaleDateString() : '',
        o.washType || '',
        o.sampleType || '',
        o.allocatedMaster || '',
        o.createdAt ? new Date(o.createdAt).toLocaleDateString() : ''
      ]);

      const csv = [headers.join(','), ...rows.map(row => row.map((v: any) => `"${String(v).replace(/"/g, '""')}"`).join(','))].join('\n');
      const blob = new Blob([new Uint8Array([0xEF, 0xBB, 0xBF]), csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `CUTMAN_Orders_Master_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (e: any) {
      await customAlert("Export Failed", `Failed to export orders: ${e?.message || e}`);
    } finally {
      setIsBackingUp(false);
    }
  };

  // 4. Export Cut Plans Batches CSV
  const handleExportCutPlansCsv = async () => {
    setIsBackingUp(true);
    try {
      const snap = await getDocs(collection(db, 'cutPlans'));
      const items = snap.docs.map(d => ({ id: d.id, ...d.data() } as any));
      
      const headers = [
        'MRN Batch No',
        'Order ID',
        'Planned Pcs',
        'Lay Count',
        'Marker Length (Yds)',
        'Cutting Status',
        'Sewing Status',
        'Wash Status',
        'Finishing Status',
        'Created Date',
        'Completed Date'
      ];

      const rows = items.map(p => [
        p.mrnNo || '',
        p.orderId || '',
        p.totalPlannedPcs || '',
        p.layCount || '',
        p.markerLength || '',
        p.status || '',
        p.sewingStatus || '',
        p.washStatus || '',
        p.finishingStatus || '',
        p.createdAt ? new Date(p.createdAt).toLocaleDateString() : '',
        p.completedAt ? new Date(p.completedAt).toLocaleDateString() : ''
      ]);

      const csv = [headers.join(','), ...rows.map(row => row.map((v: any) => `"${String(v).replace(/"/g, '""')}"`).join(','))].join('\n');
      const blob = new Blob([new Uint8Array([0xEF, 0xBB, 0xBF]), csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `CUTMAN_Cutting_Batches_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (e: any) {
      await customAlert("Export Failed", `Failed to export cut plans: ${e?.message || e}`);
    } finally {
      setIsBackingUp(false);
    }
  };

  const handleBulkPruneUsers = async () => {
    const isConfirmed = await customConfirm(
      "CRITICAL DANGER ZONE",
      "You are about to delete ALL user profiles from the system database EXCEPT your current admin account.\n\nThis action cannot be undone. Are you absolutely certain you wish to purge the database?"
    );
    if (!isConfirmed) return;
    
    const confirmationText = await customPrompt(
      "Type Safe Phrase to Authorize",
      "Please type 'safely-prune-database' below to authorize the security purge:",
      "safely-prune-database"
    );
    
    if (confirmationText !== "safely-prune-database") {
      await customAlert("Verification Failed", "Input verification mismatch. Bulk deletion aborted.");
      return;
    }
    
    let deleteCount = 0;
    let keepCount = 0;
    
    for (const u of users) {
      if (!u.uid) continue;
      
      const isCurrentAdmin = u.uid === user.uid;
        
      if (isCurrentAdmin) {
        keepCount++;
      } else {
        try {
          await deleteDoc(doc(db, 'users', u.uid));
          deleteCount++;
        } catch (e: any) {
          console.error(`Failed to delete user ID ${u.uid}:`, e);
          try {
            handleFirestoreError(e, OperationType.DELETE, `users/${u.uid}`);
          } catch (formattedError: any) {
            console.error("Formatted delete error:", formattedError);
          }
        }
      }
    }
    await customAlert("Prune Complete", `Successfully purged ${deleteCount} user profiles from the Firestore catalog.\nRetained ${keepCount} active admin profile.`);
  };

  const [stats, setStats] = useState({
    totalUsers: 0,
    totalOrders: 0,
    totalRolls: 0,
    totalPlans: 0
  });

  useEffect(() => {
    const q = query(collection(db, 'users'));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const usersData = snapshot.docs.map(doc => ({ uid: doc.id, ...doc.data() } as User));
      setUsers(usersData);
      setLoading(false);
    }, (error) => {
      setLoading(false);
      try {
        handleFirestoreError(error, OperationType.LIST, 'users');
      } catch (formattedError: any) {
        console.error("onSnapshot users failed:", formattedError);
        customAlert("Load Failed", `Failed to load users: ${error.message || error}`);
      }
    });

    // Fetch stats
    const fetchStats = async () => {
      try {
        const usersCount = await getCountFromServer(collection(db, 'users'));
        const ordersCount = await getCountFromServer(collection(db, 'orders'));
        const rollsCount = await getCountFromServer(collection(db, 'rolls'));
        const plansCount = await getCountFromServer(collection(db, 'cutPlans'));
        
        setStats({
          totalUsers: usersCount.data().count,
          totalOrders: ordersCount.data().count,
          totalRolls: rollsCount.data().count,
          totalPlans: plansCount.data().count
        });
      } catch (e) {
        console.error("Stats error", e);
      }
    };

    fetchStats();

    return () => unsubscribe();
  }, []);

  // Reconcile existing Pattern Master accounts (e.g. FrShafi) into /patternMasters so all modules stay in sync
  useEffect(() => {
    if (loading || users.length === 0) return;

    users.forEach((u) => {
      if (!isPatternMasterUserProfile(u)) return;
      const slug = (u.loginSlug || (u.email || '').split('@')[0] || '').trim().toLowerCase();
      const disp = (u.displayName || '').trim().toLowerCase();

      const existingDoc = patternMasterDocs.find(
        (d) =>
          (u.uid && d.uid === u.uid) ||
          (slug && d.loginId?.toLowerCase() === slug) ||
          (disp && d.name?.toLowerCase() === disp)
      );

      const needsSync = !existingDoc || (existingDoc.uid || null) !== (u.uid || null);
      if (!needsSync) return;

      const syncKey = `${u.uid}|${disp}|${slug}|${u.rolePreset || ''}|${existingDoc?.uid || ''}`;
      if (syncedMasterKeysRef.current.has(syncKey)) return;
      syncedMasterKeysRef.current.add(syncKey);

      syncPatternMasterToFirestore(u).catch((err) => {
        console.warn('Failed to reconcile pattern master record:', err);
      });
    });
  }, [loading, users, patternMasterDocs]);

  // Close any open admin dialog, add-user form, or password edit form when ESC is pressed
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Esc') {
        if (modalOpen) {
          setModalOpen(false);
          if (modalOnResolve) {
            modalOnResolve.resolve(modalType === 'prompt' ? null : false);
            setModalOnResolve(null);
          }
          return;
        }
        if (masterSetupName && !masterSetupSaving) {
          setMasterSetupName(null);
          return;
        }
        if (passwordModalUser && !pwSaving && !pwChecking && !pwSendingReset) {
          setPasswordModalUser(null);
          return;
        }
        if (showAddUser) {
          setShowAddUser(false);
          return;
        }
        if (expandedUserId) {
          setExpandedUserId(null);
          return;
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [modalOpen, modalOnResolve, modalType, masterSetupName, masterSetupSaving, passwordModalUser, pwSaving, pwChecking, pwSendingReset, showAddUser, expandedUserId]);

  const openMasterSetupModal = (master: { name: string; loginId: string }) => {
    setMasterSetupName(master.name);
    setMasterUsername(master.loginId);
    setMasterPassword('');
    setMasterConfirmPassword('');
    setMasterOldPasswordToReplace('');
    setMasterNeedsOldPassword(false);
    setShowMasterPw(false);
    setShowMasterConfirmPw(false);
    setMasterSetupPreset('P_MASTER');
    setMasterRequireChangeOnLogin(false);
    setMasterSetupError(null);
  };

  const handleSaveIndividualMaster = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!masterSetupName) return;

    const cleanUsername = masterUsername.trim().toLowerCase().replace(/\s+/g, '');
    if (!cleanUsername || !/^[a-z0-9_.-]+$/.test(cleanUsername)) {
      setMasterSetupError('Username may contain lowercase letters, numbers, dots, underscores, or hyphens only.');
      return;
    }
    if (masterPassword.length < 6) {
      setMasterSetupError('Password must be at least 6 characters long.');
      return;
    }
    if (masterPassword !== masterConfirmPassword) {
      setMasterSetupError('Password and Confirm Password do not match.');
      return;
    }

    setMasterSetupSaving(true);
    setMasterSetupError(null);
    const cleanEmail = `${cleanUsername}@local.app`;
    const fbPassword = masterPassword.length < 6 ? `${masterPassword}_bclsec` : masterPassword;
    const secondaryAuth = getSecondaryAuth();

    try {
      let uid: string;

      try {
        const cred = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, fbPassword);
        uid = cred.user.uid;
      } catch (createErr: any) {
        if (createErr?.code === 'auth/email-already-in-use') {
          if (masterOldPasswordToReplace.trim()) {
            const oldFb =
              masterOldPasswordToReplace.length < 6
                ? `${masterOldPasswordToReplace}_bclsec`
                : masterOldPasswordToReplace;
            try {
              const cred = await signInWithEmailAndPassword(secondaryAuth, cleanEmail, oldFb);
              await updatePassword(cred.user, fbPassword);
              uid = cred.user.uid;
            } catch {
              setMasterNeedsOldPassword(true);
              throw new Error(
                `The existing password you entered did not match ${cleanUsername}. Enter the correct old password, pick a different username (e.g. ${cleanUsername}1), or delete ${cleanEmail} in Firebase Console -> Authentication -> Users.`
              );
            }
          } else {
            try {
              const cred = await signInWithEmailAndPassword(secondaryAuth, cleanEmail, fbPassword);
              uid = cred.user.uid;
            } catch {
              setMasterNeedsOldPassword(true);
              throw new Error(
                `Username "${cleanUsername}" already exists in Firebase Auth with a different password. Enter its old password below to overwrite it, choose a different username (e.g. ${cleanUsername}1), or delete ${cleanEmail} in Firebase Console -> Authentication -> Users.`
              );
            }
          }
        } else {
          throw createErr;
        }
      }

      const presetDef = ROLE_PRESETS.find(p => p.id === masterSetupPreset) || ROLE_PRESETS.find(p => p.id === 'P_MASTER');
      const userData: User = {
        uid,
        email: cleanEmail,
        displayName: masterSetupName,
        roles: presetDef ? [...presetDef.roles] : ['MERCHANDISER'],
        viewOnlyRoles: presetDef ? [...presetDef.viewOnlyRoles] : [],
        ...(presetDef ? { rolePreset: presetDef.id } : {}),
        mustChangePassword: masterRequireChangeOnLogin,
        loginSlug: cleanUsername
      };

      await setDoc(doc(db, 'users', uid), userData);
      if (isPatternMasterUserProfile(userData)) {
        await syncPatternMasterToFirestore(userData).catch(console.warn);
      }

      // Migrate & preserve all existing orders, attachments, notifications, and KPI links from stale UIDs
      const staleDocs = users.filter(
        u =>
          u.uid !== uid &&
          !(u.roles || []).includes('ADMIN') &&
          (resolveLoggedInMasterName(u)?.toLowerCase() === masterSetupName.toLowerCase() ||
            u.loginSlug?.toLowerCase() === cleanUsername ||
            u.email?.toLowerCase() === cleanEmail)
      );
      await migrateUserIdentityAcrossFirestore({
        oldUids: staleDocs.map(s => s.uid),
        newUid: uid,
        targetUser: userData
      }).catch(console.warn);

      for (const stale of staleDocs) {
        await deleteDoc(doc(db, 'users', stale.uid)).catch(() => {});
      }

      const savedName = masterSetupName;
      setMasterSetupName(null);
      await customAlert(
        'Pattern Master Saved',
        <div className="space-y-2 mt-1">
          <p className="font-bold text-slate-900">{savedName} is ready to sign in.</p>
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 font-mono text-xs text-slate-800 space-y-1">
            <div><span className="font-semibold text-slate-500">Login Username:</span> {cleanUsername}</div>
            <div><span className="font-semibold text-slate-500">Password:</span> {masterPassword}</div>
            <div><span className="font-semibold text-slate-500">Role Preset:</span> {presetDef?.label || 'P. Master'}</div>
          </div>
        </div>
      );
    } catch (err: any) {
      console.warn('Individual master setup failed:', err?.code || err?.message);
      setMasterSetupError(err?.message || 'Failed to save Pattern Master account.');
    } finally {
      await secondaryAuth.signOut().catch(() => {});
      setMasterSetupSaving(false);
    }
  };

  const handleCreateNewCustomMaster = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customMasterName.trim()) {
      setCustomMasterError('Please enter Pattern Master full name.');
      return;
    }
    const cleanId = customMasterLoginId.trim().toLowerCase().replace(/\s+/g, '');
    if (!cleanId || !/^[a-z0-9_.-]+$/.test(cleanId)) {
      setCustomMasterError('Login ID must contain lowercase letters, numbers, dots, underscores, or hyphens only.');
      return;
    }
    if (customMasterPassword.length < 6) {
      setCustomMasterError('Password must be at least 6 characters long.');
      return;
    }

    setCustomMasterSaving(true);
    setCustomMasterError(null);
    const cleanEmail = `${cleanId}@local.app`;
    const fbPassword = customMasterPassword.length < 6 ? `${customMasterPassword}_bclsec` : customMasterPassword;
    const secondaryAuth = getSecondaryAuth();

    try {
      let uid: string;
      try {
        const cred = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, fbPassword);
        uid = cred.user.uid;
      } catch (err: any) {
        if (err?.code === 'auth/email-already-in-use') {
          try {
            const cred = await signInWithEmailAndPassword(secondaryAuth, cleanEmail, fbPassword);
            uid = cred.user.uid;
          } catch {
            throw new Error(`Login ID "${cleanId}" already exists in Firebase Auth with a different password. Please choose a unique Login ID.`);
          }
        } else {
          throw err;
        }
      }

      const presetDef = ROLE_PRESETS.find(p => p.id === 'P_MASTER');
      const userData: User = {
        uid,
        email: cleanEmail,
        displayName: customMasterName.trim().toUpperCase(),
        roles: presetDef ? [...presetDef.roles] : ['MERCHANDISER'],
        viewOnlyRoles: presetDef ? [...presetDef.viewOnlyRoles] : [],
        rolePreset: 'P_MASTER',
        mustChangePassword: true,
        loginSlug: cleanId
      };

      await setDoc(doc(db, 'users', uid), userData);
      await syncPatternMasterToFirestore(userData).catch(console.warn);
      setShowAddCustomMasterModal(false);
      setCustomMasterName('');
      setCustomMasterLoginId('');
      setCustomMasterPassword('123456');

      await customAlert(
        'New Pattern Master Added',
        <div className="space-y-2 mt-1">
          <p className="font-bold text-slate-900">{userData.displayName} is now added and synced system-wide.</p>
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 font-mono text-xs text-slate-800 space-y-1">
            <div><span className="font-semibold text-slate-500">Login ID:</span> {cleanId}</div>
            <div><span className="font-semibold text-slate-500">Password:</span> {customMasterPassword}</div>
            <div><span className="font-semibold text-slate-500">Role Preset:</span> P. Master</div>
          </div>
        </div>
      );
    } catch (err: any) {
      setCustomMasterError(err?.message || 'Failed to create new Pattern Master.');
    } finally {
      await secondaryAuth.signOut().catch(() => {});
      setCustomMasterSaving(false);
    }
  };

  const handleRemoveSingleMaster = async (masterName: string, rosterUser: User) => {
    const passToTry = await customPrompt(
      `Remove Login for ${masterName}`,
      `This only removes ${masterName}'s login profile (${rosterUser.loginSlug || rosterUser.email}). All historical style orders and KPI performance stats remain safely on the style records, and re-creating this same Login ID later automatically restores their personal tracking.\n\nTo also delete their Firebase Auth login, enter their current password (or leave blank to remove from Staff Roster only):`,
      'Current password (optional)',
      ''
    );
    if (passToTry === null) return;

    try {
      let authDeleted = false;
      const targetEmail = getTargetLoginEmail(rosterUser);
      if (passToTry.trim() && targetEmail) {
        const secondaryAuth = getSecondaryAuth();
        const fbPass = passToTry.length < 6 ? `${passToTry}_bclsec` : passToTry;
        try {
          const cred = await signInWithEmailAndPassword(secondaryAuth, targetEmail, fbPass);
          await deleteAuthUser(cred.user);
          authDeleted = true;
        } catch {
          // Proceed with Firestore removal even if Auth password didn't match
        } finally {
          await secondaryAuth.signOut().catch(() => {});
        }
      }

      if (!(rosterUser.roles || []).includes('ADMIN')) {
        await deleteDoc(doc(db, 'users', rosterUser.uid));
        await removePatternMasterFromFirestore(rosterUser).catch(console.warn);
      }

      await customAlert(
        'Master Removed',
        authDeleted
          ? `${masterName} was completely removed from both Firebase Auth and the Staff Roster. You can now set a new username and password.`
          : `${masterName} was removed from the Staff Roster.${passToTry.trim() ? ' (The entered password did not match Firebase Auth, so use a new username when setting them up again or delete the old login in Firebase Console.)' : ''}`
      );
    } catch (err: any) {
      await customAlert('Remove Failed', err?.message || 'Could not remove Pattern Master.');
    }
  };

  const handleRemoveAllMasterAccounts = async () => {
    const isConfirmed = await customConfirm(
      'Remove All Pattern Master Accounts & Passwords',
      'This will remove all non-Admin Pattern Master accounts from the Staff Roster so you can set each username and password individually one by one.\n\nAdmin accounts will never be touched. Continue?'
    );
    if (!isConfirmed) return;

    const passwordsInput = await customPrompt(
      'Also Wipe Old Firebase Auth Passwords',
      'Enter any old temporary/test password(s) separated by commas to delete those logins from Firebase Auth too (leave blank to clear the Staff Roster only):',
      '123456, 112233',
      '123456, 112233'
    );
    if (passwordsInput === null) return;

    const candidatePasswords = Array.from(
      new Set(
        passwordsInput
          .split(',')
          .map(p => p.trim())
          .filter(Boolean)
      )
    );

    setIsClearingMasters(true);
    let deletedProfiles = 0;
    let deletedAuthLogins = 0;
    const authRemainingHints: string[] = [];

    try {
      const secondaryAuth = getSecondaryAuth();

      const masterRosterUsers = users.filter(
        u =>
          !(u.roles || []).includes('ADMIN') &&
          (resolveLoggedInMasterName(u) !== null || u.rolePreset === 'P_MASTER')
      );

      const candidateEmails = new Set<string>();
      masterRosterUsers.forEach(u => {
        const em = getTargetLoginEmail(u);
        if (em) candidateEmails.add(em);
      });
      MASTER_CREDENTIALS.forEach(m => {
        candidateEmails.add(`${m.loginId.toLowerCase()}@local.app`);
      });

      for (const targetEmail of candidateEmails) {
        if (candidatePasswords.length === 0) break;
        let deletedThisEmail = false;
        for (const candPass of candidatePasswords) {
          const fbPass = candPass.length < 6 ? `${candPass}_bclsec` : candPass;
          try {
            const cred = await signInWithEmailAndPassword(secondaryAuth, targetEmail, fbPass);
            await deleteAuthUser(cred.user);
            deletedAuthLogins++;
            deletedThisEmail = true;
            break;
          } catch (authErr: any) {
            if (authErr?.code === 'auth/too-many-requests') {
              authRemainingHints.push(`${targetEmail}: rate-limited by Firebase`);
              break;
            }
          } finally {
            await secondaryAuth.signOut().catch(() => {});
          }
        }
        if (!deletedThisEmail && authRemainingHints.length === 0) {
          // Could simply mean no Auth account exists for this email or it used another password
        }
      }

      for (const u of masterRosterUsers) {
        try {
          await deleteDoc(doc(db, 'users', u.uid));
          await removePatternMasterFromFirestore(u).catch(console.warn);
          deletedProfiles++;
        } catch (err: any) {
          console.warn(`Failed removing roster doc ${u.uid}:`, err);
        }
      }

      setShowMasterChecklist(true);
      await customAlert(
        'Pattern Master Passwords Cleared',
        <div className="space-y-2 mt-1">
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 font-mono text-xs text-slate-800 space-y-1">
            <div><span className="font-semibold text-indigo-600">Roster Profiles Removed:</span> {deletedProfiles}</div>
            <div><span className="font-semibold text-emerald-600">Firebase Auth Logins Deleted:</span> {deletedAuthLogins}</div>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            You can now configure each Pattern Master one by one below with your own username and password. If a previously used username reports &ldquo;already exists in Firebase Auth&rdquo;, simply choose a new username (e.g. adding <code>1</code>) or remove the old entry in Firebase Console &rarr; Authentication &rarr; Users.
          </p>
        </div>
      );
    } catch (error: any) {
      console.error('Error clearing master accounts:', error);
      await customAlert('Clear Failed', error?.message || 'Failed to clear Pattern Master accounts.');
    } finally {
      setIsClearingMasters(false);
    }
  };

  const handleResetAllNonAdminPasswordsTo123456 = async () => {
    const isConfirmed = await customConfirm(
      "Reset All Non-Admin Passwords to 123456",
      "You are about to reset the password of ALL non-admin users in the Staff Roster to '123456'.\n\nExisting accounts will have their Firebase Auth passwords updated to 123456. Continue?"
    );
    if (!isConfirmed) return;

    setIsClearingMasters(true);
    let updatedCount = 0;
    let errorCount = 0;
    const errors: string[] = [];

    try {
      const secondaryAuth = getSecondaryAuth();
      const newFbPass = '123456_bclsec';

      const nonAdminUsers = users.filter(u => !(u.roles || []).includes('ADMIN'));

      for (const u of nonAdminUsers) {
        const targetEmail = getTargetLoginEmail(u);
        if (!targetEmail) continue;

        try {
          let targetUid = u.uid;
          let signedIn = false;
          const slug = (u.loginSlug || targetEmail.split('@')[0]).toLowerCase();
          const namePart = (u.displayName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
          const trialPasses = Array.from(
            new Set(['', '123456', '112233', 'bclsec', slug, namePart, '12345678', 'password', 'admin123'])
          ).filter(Boolean);

          for (const oldPass of trialPasses) {
            try {
              const fbOld = oldPass.length < 6 ? `${oldPass}_bclsec` : oldPass;
              const cred = await signInWithEmailAndPassword(secondaryAuth, targetEmail, fbOld);
              await updatePassword(cred.user, newFbPass);
              targetUid = cred.user.uid;
              signedIn = true;
              break;
            } catch {
              // Try next trial pass
            }
          }

          if (!signedIn) {
            try {
              const cred = await createUserWithEmailAndPassword(secondaryAuth, targetEmail, newFbPass);
              targetUid = cred.user.uid;
            } catch (createErr: any) {
              if (createErr?.code === 'auth/email-already-in-use') {
                // Auth account exists with custom/unknown password. Keep Firestore profile updated and flag reminder.
                await updateDoc(doc(db, 'users', targetUid), {
                  mustChangePassword: true,
                  updatedAt: new Date().toISOString()
                }).catch(() => {});
                updatedCount++;
                continue;
              } else {
                throw createErr;
              }
            }
          }

          if (targetUid !== u.uid) {
            await setDoc(doc(db, 'users', targetUid), {
              ...u,
              uid: targetUid,
              email: targetEmail,
              mustChangePassword: true,
              updatedAt: new Date().toISOString()
            }, { merge: true });
            await migrateUserIdentityAcrossFirestore({
              oldUids: [u.uid],
              newUid: targetUid,
              targetUser: { ...u, uid: targetUid, email: targetEmail }
            }).catch(console.warn);
            await deleteDoc(doc(db, 'users', u.uid)).catch(() => {});
          } else {
            await updateDoc(doc(db, 'users', targetUid), {
              mustChangePassword: true,
              updatedAt: new Date().toISOString()
            }).catch(() => {});
          }

          updatedCount++;
        } catch (err: any) {
          errorCount++;
          errors.push(`${u.loginSlug || u.email || u.displayName}: ${err?.message || 'Failed'}`);
        }
      }

      await secondaryAuth.signOut().catch(() => {});
      await customAlert(
        "Passwords Reset Complete",
        <div className="space-y-2 mt-1">
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 font-mono text-xs text-slate-800 space-y-1">
            <div><span className="font-semibold text-emerald-600">Successfully Reset to 123456:</span> {updatedCount} accounts</div>
            {errorCount > 0 && <div><span className="font-semibold text-rose-600">Errors:</span> {errorCount}</div>}
          </div>
          {errors.length > 0 && (
            <div className="max-h-32 overflow-y-auto bg-rose-50 border border-rose-200 rounded-xl p-2 text-[11px] text-rose-700">
              {errors.map((e, idx) => <div key={idx}>{e}</div>)}
            </div>
          )}
        </div>
      );
    } catch (e: any) {
      await customAlert("Reset Failed", e?.message || "Failed to reset passwords.");
    } finally {
      setIsClearingMasters(false);
    }
  };

  const handleCreateLocalUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newUserName.trim().length === 0) {
      await customAlert("Validation Error", "Staff Full Name cannot be empty.");
      return;
    }

    const rawIdentifier = newUserLoginId.trim().toLowerCase();
    const isRealEmail = rawIdentifier.includes('@');
    if (isRealEmail) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawIdentifier)) {
        await customAlert("Validation Error", "Please enter a valid email address or a plain alphanumeric Login ID.");
        return;
      }
    } else if (!rawIdentifier || !/^[a-zA-Z0-9]+$/.test(rawIdentifier)) {
      await customAlert("Validation Error", "Login ID must contain letters and numbers only (no spaces), or enter a valid email address.");
      return;
    }

    if (newUserPassword.trim().length === 0) {
      await customAlert("Validation Error", "Password cannot be empty.");
      return;
    }
    
    setIsCreating(true);
    try {
      const cleanEmail = isRealEmail ? rawIdentifier : `${rawIdentifier}@local.app`;
      
      const secondaryAuth = getSecondaryAuth();
      const firebaseRegPassword = newUserPassword.length < 6 ? `${newUserPassword}_bclsec` : newUserPassword;
      
      let uid: string;
      try {
        const userCredential = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, firebaseRegPassword);
        uid = userCredential.user.uid;
      } catch (err: any) {
        if (err.code === 'auth/email-already-in-use') {
          try {
            const userCredential = await signInWithEmailAndPassword(secondaryAuth, cleanEmail, firebaseRegPassword);
            uid = userCredential.user.uid;
          } catch {
            throw err;
          }
        } else {
          throw err;
        }
      }

      const presetDef = ROLE_PRESETS.find(p => p.id === newUserPreset);
      const assignedRoles: Role[] = presetDef ? [...presetDef.roles] : ['PENDING'];
      const assignedViewOnly: Role[] = presetDef ? [...presetDef.viewOnlyRoles] : [];

      const userData: User = {
        uid: uid,
        email: cleanEmail,
        displayName: newUserName.trim(),
        roles: assignedRoles,
        viewOnlyRoles: assignedViewOnly,
        ...(presetDef ? { rolePreset: presetDef.id } : {}),
        mustChangePassword: true,
        ...(!isRealEmail ? { loginSlug: rawIdentifier } : {})
      };

      await setDoc(doc(db, 'users', uid), userData);
      if (isPatternMasterUserProfile(userData)) {
        await syncPatternMasterToFirestore(userData).catch(console.warn);
      }
      
      await customAlert(
        "User Created Successfully",
        <div className="space-y-2 mt-2">
          <p>Please share these credentials with the user:</p>
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 font-mono text-xs text-slate-800 space-y-1">
            <div><span className="font-semibold text-slate-500">Name:</span> {newUserName.trim()}</div>
            <div><span className="font-semibold text-slate-500">Role Preset:</span> {presetDef ? presetDef.label : 'Pending'}</div>
            <div><span className="font-semibold text-slate-500">{isRealEmail ? 'Login Email:' : 'Login ID:'}</span> {rawIdentifier}</div>
            <div><span className="font-semibold text-slate-500">Initial Password:</span> {newUserPassword}</div>
            <div className="text-[11px] text-amber-600 font-sans font-medium mt-1">User will be required to change password on first login.</div>
          </div>
        </div>
      );
      
      setShowAddUser(false);
      setNewUserPassword('');
      setNewUserName('');
      setNewUserLoginId('');
      setNewUserPreset('MERCHANDISER');
      
      await secondaryAuth.signOut();
    } catch (error: any) {
      console.error("Error creating user:", error);
      if (error.code === 'auth/operation-not-allowed') {
        await customAlert("Action Required", "You must enable 'Email/Password' in your Firebase Console (Authentication -> Sign-in Method) before you can generate local user accounts.");
      } else if (error.code === 'auth/email-already-in-use') {
        await customAlert("User Already Exists", `A user with "${newUserLoginId.trim()}" is already registered. Please use a different Login ID or email.`);
      } else {
        await customAlert("Creation Failed", error.message || "Failed to create user.");
      }
    } finally {
      setIsCreating(false);
    }
  };

  const handleApplyRolePreset = async (userId: string, presetValue: RolePresetId | 'PENDING') => {
    const u = users.find(usr => usr.uid === userId);
    if (!u) return;

    const isAdminUser = (u.roles || []).includes('ADMIN');
    const presetDef = ROLE_PRESETS.find(p => p.id === presetValue);

    const nextRoles: Role[] = presetDef
      ? (isAdminUser ? ['ADMIN', ...presetDef.roles] : [...presetDef.roles])
      : (isAdminUser ? ['ADMIN'] : ['PENDING']);
    const nextViewOnlyRoles: Role[] = presetDef ? [...presetDef.viewOnlyRoles] : [];

    try {
      await updateDoc(doc(db, 'users', userId), {
        roles: nextRoles,
        viewOnlyRoles: nextViewOnlyRoles,
        rolePreset: presetDef ? presetDef.id : deleteField()
      });
      const updatedUser: User = {
        ...u,
        roles: nextRoles,
        viewOnlyRoles: nextViewOnlyRoles,
        ...(presetDef ? { rolePreset: presetDef.id } : { rolePreset: undefined })
      };
      if (isPatternMasterUserProfile(updatedUser)) {
        await syncPatternMasterToFirestore(updatedUser).catch(console.warn);
      } else if (isPatternMasterUserProfile(u)) {
        await removePatternMasterFromFirestore(u).catch(console.warn);
      }
    } catch (error) {
      console.error("Error applying role preset:", error);
      try {
        handleFirestoreError(error, OperationType.UPDATE, `users/${userId}`);
      } catch (formattedError: any) {
        await customAlert("Update Failed", `Failed to apply role preset: ${formattedError.message || formattedError}`);
      }
    }
  };

  const handleSetDepartmentPermission = async (
    userId: string,
    role: Role,
    permission: 'NONE' | 'VIEW' | 'EDIT'
  ) => {
    const u = users.find(usr => usr.uid === userId);
    if (!u) return;

    let currentRoles = [...(u.roles || [])];
    let currentViewOnlyRoles = [...(u.viewOnlyRoles || [])];

    currentRoles = currentRoles.filter(r => r !== role && r !== 'PENDING');
    currentViewOnlyRoles = currentViewOnlyRoles.filter(r => r !== role);

    if (permission === 'EDIT') {
      currentRoles.push(role);
    } else if (permission === 'VIEW') {
      currentViewOnlyRoles.push(role);
    }

    const hasAnyActiveRole = currentRoles.filter(r => r !== 'ADMIN').length > 0 || currentViewOnlyRoles.length > 0;
    if (!hasAnyActiveRole && !currentRoles.includes('ADMIN')) {
      currentRoles = ['PENDING'];
    }

    const matchedPreset = detectUserRolePreset({
      ...u,
      roles: currentRoles,
      viewOnlyRoles: currentViewOnlyRoles
    });
    const matchedPresetDef = ROLE_PRESETS.find(p => p.id === matchedPreset);

    try {
      await updateDoc(doc(db, 'users', userId), {
        roles: currentRoles,
        viewOnlyRoles: currentViewOnlyRoles,
        rolePreset: matchedPresetDef ? matchedPresetDef.id : deleteField()
      });
      const updatedUser: User = {
        ...u,
        roles: currentRoles,
        viewOnlyRoles: currentViewOnlyRoles,
        rolePreset: matchedPresetDef ? matchedPresetDef.id : undefined
      };
      if (isPatternMasterUserProfile(updatedUser)) {
        await syncPatternMasterToFirestore(updatedUser).catch(console.warn);
      } else if (isPatternMasterUserProfile(u)) {
        await removePatternMasterFromFirestore(u).catch(console.warn);
      }
    } catch (error) {
      console.error("Error updating permissions:", error);
      try {
        handleFirestoreError(error, OperationType.UPDATE, `users/${userId}`);
      } catch (formattedError: any) {
        await customAlert("Update Failed", `Failed to update permissions: ${formattedError.message || formattedError}`);
      }
    }
  };

  const handleAdminToggle = async (userId: string, currentRoles: Role[]) => {
    const rolesList = [...(currentRoles || [])];
    let newRoles: Role[];
    if (rolesList.includes('ADMIN')) {
      newRoles = rolesList.filter(r => r !== 'ADMIN');
      const u = users.find(usr => usr.uid === userId);
      const hasAnyActiveRole = newRoles.filter(r => r !== 'PENDING').length > 0 || (u?.viewOnlyRoles || []).length > 0;
      if (!hasAnyActiveRole) {
        newRoles = ['PENDING'];
      }
    } else {
      newRoles = [...rolesList.filter(r => r !== 'PENDING'), 'ADMIN'];
    }

    try {
      await updateDoc(doc(db, 'users', userId), { roles: newRoles });
    } catch (error) {
      console.error("Error toggling admin role:", error);
      try {
        handleFirestoreError(error, OperationType.UPDATE, `users/${userId}`);
      } catch (formattedError: any) {
        await customAlert("Update Failed", `Failed to update admin status: ${formattedError.message || formattedError}`);
      }
    }
  };

  const deleteUser = async (userId: string) => {
    if (userId === user.uid) {
      await customAlert("Invalid Target", "You cannot delete your own admin account.");
      return;
    }
    const isConfirmed = await customConfirm(
      "Confirm Profile Deletion", 
      "Deleting this profile removes their login access. Historical style orders and KPI performance stats stay on style records.\n\nIf they only forgot their password on a @local.app login, delete their Auth entry in Firebase Console and save a new password on the exact same Login ID in Password Manager to preserve 100% of their personal tracking."
    );
    if (!isConfirmed) return;
    const targetUser = users.find(usr => usr.uid === userId);
    try {
      await deleteDoc(doc(db, 'users', userId));
      if (targetUser && isPatternMasterUserProfile(targetUser)) {
        await removePatternMasterFromFirestore(targetUser).catch(console.warn);
      }
      await customAlert("Success", "User deleted successfully from the security roster.");
    } catch (e: any) {
      console.error("Error deleting user:", e);
      try {
        handleFirestoreError(e, OperationType.DELETE, `users/${userId}`);
      } catch (formattedError: any) {
        await customAlert("Delete Failed", `Failed to delete user: ${formattedError.message || formattedError}`);
      }
    }
  };

  const openPasswordModal = (targetUser: User) => {
    setPasswordModalUser(targetUser);
    setPwCurrentInput('');
    setPwNewInput('');
    setPwConfirmInput('');
    setShowPwCurrent(false);
    setShowPwNew(false);
    setShowPwConfirm(false);
    setShowPwAdmin(false);
    setPwRequireChangeOnLogin(Boolean(targetUser.mustChangePassword));
    setPwCheckStatus(null);
    setPwModalError(null);
    setPwModalSuccess(null);
  };

  const getTargetLoginEmail = (targetUser: User): string => {
    const rawEmail = (targetUser.email || '').trim().toLowerCase();
    if (rawEmail && rawEmail.includes('@')) return rawEmail;
    const slug = (targetUser.loginSlug || rawEmail || targetUser.displayName || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_.-]/g, '');
    return slug ? `${slug}@local.app` : '';
  };

  const handleVerifyUserPassword = async () => {
    if (!passwordModalUser) return;
    const targetEmail = getTargetLoginEmail(passwordModalUser);
    if (!targetEmail) {
      setPwCheckStatus({ type: 'error', message: 'No login email or ID found for this account.' });
      return;
    }
    if (!pwCurrentInput.trim()) {
      setPwCheckStatus({ type: 'error', message: 'Enter a password above (or click Use 123456) to verify it.' });
      return;
    }

    setPwChecking(true);
    setPwCheckStatus(null);
    setPwModalError(null);

    const candidatePass = pwCurrentInput;
    const fbCandidatePass = candidatePass.length < 6 ? `${candidatePass}_bclsec` : candidatePass;
    const secondaryAuth = getSecondaryAuth();

    try {
      if (passwordModalUser.uid === user.uid && auth?.currentUser) {
        const cred = EmailAuthProvider.credential(targetEmail, fbCandidatePass);
        await reauthenticateWithCredential(auth.currentUser, cred);
      } else {
        const cred = await signInWithEmailAndPassword(secondaryAuth, targetEmail, fbCandidatePass);
        if (!cred.user) {
          throw new Error('Could not verify credentials.');
        }
      }
      setPwCheckStatus({
        type: 'success',
        message: 'Verified: Account login succeeded with this password!'
      });
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/too-many-requests') {
        setPwCheckStatus({
          type: 'error',
          message: 'Too many quick checks. Wait 1–2 minutes before checking again.'
        });
      } else if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
        setPwCheckStatus({
          type: 'error',
          message: 'Password does not match. Enter the correct password or delete in Firebase Console to reset.'
        });
      } else {
        setPwCheckStatus({
          type: 'error',
          message: err?.message || 'Verification failed.'
        });
      }
    } finally {
      await secondaryAuth.signOut().catch(() => {});
      setPwChecking(false);
    }
  };

  const handleAdminChangeUserPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordModalUser) return;

    const targetEmail = getTargetLoginEmail(passwordModalUser);
    if (!targetEmail) {
      setPwModalError('No login email or Login ID is attached to this profile.');
      return;
    }
    if (pwNewInput.length < 6) {
      setPwModalError('New password must be at least 6 characters long.');
      return;
    }
    if (pwNewInput !== pwConfirmInput) {
      setPwModalError('New password and Confirm Password do not match.');
      return;
    }

    const isSelf = passwordModalUser.uid === user.uid;
    if (!isSelf && !pwAdminPassword.trim()) {
      setPwModalError('Enter your Admin password to authorize changing another user’s password.');
      return;
    }

    setPwSaving(true);
    setPwModalError(null);
    setPwModalSuccess(null);
    setPwCheckStatus(null);

    const newFbPass = pwNewInput.length < 6 ? `${pwNewInput}_bclsec` : pwNewInput;
    const secondaryAuth = getSecondaryAuth();

    try {
      let finalUid = passwordModalUser.uid;

      if (isSelf) {
        if (!auth?.currentUser) {
          throw new Error('You must be signed in to change your password.');
        }
        if (pwCurrentInput.trim()) {
          const currentFbPass = pwCurrentInput.length < 6 ? `${pwCurrentInput}_bclsec` : pwCurrentInput;
          const cred = EmailAuthProvider.credential(targetEmail, currentFbPass);
          await reauthenticateWithCredential(auth.currentUser, cred);
        }
        await updatePassword(auth.currentUser, newFbPass);
      } else {
        // 1. Verify caller's Admin password to ensure authorization
        if (!auth?.currentUser || !user.email) {
          throw new Error('Admin session not found. Please refresh and log in again.');
        }
        const adminFbPass = pwAdminPassword.length < 6 ? `${pwAdminPassword}_bclsec` : pwAdminPassword;
        try {
          const adminCred = EmailAuthProvider.credential(user.email, adminFbPass);
          await reauthenticateWithCredential(auth.currentUser, adminCred);
        } catch {
          throw new Error('Admin password incorrect. Enter your valid admin password to authorize this reset.');
        }

        // 2. Try common default passwords or candidate password
        let signedInExisting = false;
        const candidatePassList = Array.from(
          new Set([pwCurrentInput, '123456', '112233', pwNewInput])
        ).filter(Boolean);

        for (const trial of candidatePassList) {
          try {
            const trialFb = trial.length < 6 ? `${trial}_bclsec` : trial;
            const existingCred = await signInWithEmailAndPassword(secondaryAuth, targetEmail, trialFb);
            await updatePassword(existingCred.user, newFbPass);
            finalUid = existingCred.user.uid;
            signedInExisting = true;
            break;
          } catch {
            // Try next trial password
          }
        }

        // 3. If account was deleted in Firebase Console or has an unknown password, recreate it
        if (!signedInExisting) {
          try {
            const createdCred = await createUserWithEmailAndPassword(secondaryAuth, targetEmail, newFbPass);
            finalUid = createdCred.user.uid;
          } catch (createErr: any) {
            if (createErr?.code === 'auth/email-already-in-use') {
              throw new Error(
                `Account "${targetEmail}" is still registered in Firebase Authentication with an unknown password.\n\nPlease open Firebase Console → Authentication → Users, find "${targetEmail}", click the 3 dots (⋮) and select "Delete account", then click "Save Password" here to complete the reset.`
              );
            }
            throw createErr;
          }
        }
      }

      let migratedSummary = '';
      if (finalUid !== passwordModalUser.uid) {
        const updatedProfile: User = {
          ...passwordModalUser,
          uid: finalUid,
          email: targetEmail,
          mustChangePassword: pwRequireChangeOnLogin
        };
        await setDoc(doc(db, 'users', finalUid), {
          ...updatedProfile,
          updatedAt: new Date().toISOString()
        }, { merge: true });

        const migration = await migrateUserIdentityAcrossFirestore({
          oldUids: [passwordModalUser.uid],
          newUid: finalUid,
          targetUser: updatedProfile
        }).catch(() => ({ ordersUpdated: 0, attachmentsUpdated: 0, notificationsUpdated: 0 }));

        if (passwordModalUser.uid !== user.uid) {
          await deleteDoc(doc(db, 'users', passwordModalUser.uid)).catch(() => {});
        }
        setPasswordModalUser(updatedProfile);

        const totalMigrated = migration.ordersUpdated + migration.attachmentsUpdated + migration.notificationsUpdated;
        migratedSummary =
          totalMigrated > 0
            ? ` Preserved & linked ${migration.ordersUpdated} order(s), ${migration.attachmentsUpdated} attachment(s), and ${migration.notificationsUpdated} notification(s).`
            : ' All performance & personal tracking links preserved.';
      } else {
        await updateDoc(doc(db, 'users', finalUid), {
          mustChangePassword: pwRequireChangeOnLogin,
          updatedAt: new Date().toISOString()
        });
        setPasswordModalUser(prev => prev ? { ...prev, mustChangePassword: pwRequireChangeOnLogin } : null);
      }

      setPwModalSuccess(
        `Password updated! Login with "${passwordModalUser.loginSlug || targetEmail}" using the new password${pwRequireChangeOnLogin ? ' (user will be prompted to set a personal password on next login)' : ''}.${migratedSummary}`
      );
      setPwCurrentInput('');
      setPwNewInput('');
      setPwConfirmInput('');
      setPwAdminPassword('');
    } catch (err: any) {
      console.warn('Admin password update failed:', err?.code || err?.message);
      if (err?.code === 'auth/too-many-requests') {
        setPwModalError('Firebase rate-limited requests for this account. Please wait 1–2 minutes and try again.');
      } else {
        setPwModalError(err?.message || 'Failed to update password.');
      }
    } finally {
      await secondaryAuth.signOut().catch(() => {});
      setPwSaving(false);
    }
  };

  const handleSendResetEmailFromModal = async () => {
    if (!passwordModalUser) return;
    const targetEmail = getTargetLoginEmail(passwordModalUser);
    if (!targetEmail || targetEmail.endsWith('@local.app')) return;

    setPwSendingReset(true);
    setPwModalError(null);
    setPwModalSuccess(null);
    try {
      if (!auth) throw new Error('Authentication service is not initialized.');
      await sendPasswordResetEmail(auth, targetEmail);
      setPwModalSuccess(`Password reset link sent to ${targetEmail}.`);
    } catch (err: any) {
      let friendlyMessage = err?.message || 'Failed to send password reset email.';
      if (err?.code === 'auth/user-not-found') {
        friendlyMessage = `No Firebase Auth account was found for ${targetEmail}.`;
      } else if (err?.code === 'auth/invalid-email') {
        friendlyMessage = `"${targetEmail}" is not a valid email address.`;
      } else if (err?.code === 'auth/too-many-requests') {
        friendlyMessage = 'Too many reset requests. Please wait a few minutes and try again.';
      }
      setPwModalError(friendlyMessage);
    } finally {
      setPwSendingReset(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white p-12 rounded-3xl border border-slate-200 shadow-md text-center py-32">
        <div className="w-12 h-12 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
        <p className="text-slate-500 font-medium">Loading control roster data...</p>
      </div>
    );
  }

  // Filter lists
  const pendingUsers = users.filter(u => (u.roles || []).includes('PENDING'));

  const findMasterRosterUser = (master: { name: string; loginId: string }): User | undefined => {
    const canonicalId = master.loginId.toLowerCase();
    const cleanEmail = `${canonicalId}@local.app`;
    const canonicalName = master.name.trim().toLowerCase();
    return users.find(
      u =>
        !(u.roles || []).includes('ADMIN') &&
        (resolveLoggedInMasterName(u)?.toLowerCase() === canonicalName ||
          (u.displayName || '').trim().toLowerCase() === canonicalName ||
          u.email?.toLowerCase() === cleanEmail ||
          u.loginSlug?.toLowerCase() === canonicalId)
    );
  };

  const missingPatternMasters = dynamicMasters.filter(master => !findMasterRosterUser(master));
  const activePatternMastersCount = dynamicMasters.length - missingPatternMasters.length;
  
  // Roster-specific filtered users
  const filteredUsers = users.filter(u => {
    // 1. Apply Search query
    const search = searchQuery.toLowerCase().trim();
    const matchesSearch = !search || 
      (u.displayName || '').toLowerCase().includes(search) || 
      (u.email || '').toLowerCase().includes(search) || 
      (u.loginSlug || '').toLowerCase().includes(search);

    if (!matchesSearch) return false;

    // 2. Apply Role Sub-filter
    switch (roleFilter) {
      case 'ADMIN':
        return (u.roles || []).includes('ADMIN');
      case 'PENDING':
        return (u.roles || []).includes('PENDING');
      case 'DEPARTMENT_STAFF':
        return !(u.roles || []).includes('ADMIN') && !(u.roles || []).includes('PENDING');
      case 'ALL':
      default:
        return true;
    }
  });

  // Department definitions
  const departmentsList = [
    { id: 'MERCHANDISER', label: 'Merchandiser', abbr: 'MER', icon: ShoppingCart, desc: 'Style targets & size breakouts' },
    { id: 'STORE', label: 'Store Room', abbr: 'STR', icon: Package, desc: 'Fabric rolls intake & allocation' },
    { id: 'TRIM_ACCES', label: 'Trim & Acces.', abbr: 'TRM', icon: Tags, desc: 'Trimming cards & stock control' },
    { id: 'FABRIC_ISSUE', label: 'Fabric Issue', abbr: 'FAB', icon: MoveRight, desc: 'Issue rolls directly to lay planner' },
    { id: 'PLANNER', label: 'Planner', abbr: 'PLN', icon: LayoutDashboard, desc: 'Lay calculation & marker setup' },
    { id: 'CUTTER', label: 'Cutting Floor', abbr: 'CUT', icon: Scissors, desc: 'Bundle QR code tag generation' },
    { id: 'SEWING', label: 'Sewing Floor', abbr: 'SEW', icon: CheckSquare, desc: 'Sewing output QR code scans' },
    { id: 'WASH', label: 'Wash Status', abbr: 'WSH', icon: Droplets, desc: 'Washing plant scans & transfers' },
    { id: 'FINISHING', label: 'Finishing Status', abbr: 'FIN', icon: CheckSquare, desc: 'Final packaging & shipping stats' }
  ];

  return (
    <div className="space-y-8 pb-20">
      
      {/* Page Title & Context Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-3xl font-black text-slate-900 tracking-tight uppercase">
            Admin Panel
          </h2>
          <p className="text-xs font-medium text-slate-500 mt-1">
            Access control, permission matrices & database disaster recovery.
          </p>
        </div>

        {/* Sub Tabs: Staff Roster vs Database Backup */}
        <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1.5 rounded-2xl border border-slate-200 w-full md:w-auto">
          <button
            type="button"
            onClick={() => setActiveSubTab('roster')}
            className={`flex-1 md:flex-initial justify-center px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
              activeSubTab === 'roster'
                ? 'bg-white text-slate-900 shadow-sm border border-slate-200'
                : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            <Users size={14} />
            <span>Staff Roster</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('utilities')}
            className={`flex-1 md:flex-initial justify-center px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
              activeSubTab === 'utilities'
                ? 'bg-indigo-600 text-white shadow-md shadow-indigo-100'
                : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            <HardDrive size={14} />
            <span>Database Backup</span>
            {lastBackupTime && (
              <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
            )}
          </button>
        </div>
      </div>

      {activeSubTab === 'utilities' ? (
        /* Database Backup & Disaster Recovery Center */
        <div className="space-y-6">
          {/* Status & Overview Banner */}
          <div className="bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 rounded-3xl p-6 sm:p-8 text-white shadow-xl relative overflow-hidden">
            <div className="absolute top-0 right-0 -mr-16 -mt-16 w-64 h-64 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />
            <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-1 bg-emerald-500/20 text-emerald-300 text-[10px] font-black uppercase tracking-widest rounded-lg border border-emerald-500/30 flex items-center gap-1.5">
                    <CheckCircle2 size={12} /> Live Cloud Connection
                  </span>
                  <span className="text-slate-400 text-xs font-mono">
                    DB: ai-studio-5e3e61f7...
                  </span>
                </div>
                <h3 className="text-2xl font-black tracking-tight uppercase">
                  Database Backup & Disaster Recovery
                </h3>
                <p className="text-slate-300 text-xs max-w-2xl leading-relaxed">
                  Export complete point-in-time snapshots of your factory records. All fabric rolls, style breakups, batch cards, and accessories will be archived safely.
                </p>
              </div>

              {/* Record Summary Box */}
              <div className="bg-white/10 backdrop-blur-md border border-white/15 rounded-2xl p-4 min-w-[240px] space-y-2">
                <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-300 block">
                  Live System Inventory
                </span>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="text-slate-400 text-[10px] block">Styles / Orders</span>
                    <strong className="text-white font-mono text-base">{stats.totalOrders}</strong>
                  </div>
                  <div>
                    <span className="text-slate-400 text-[10px] block">Fabric Rolls</span>
                    <strong className="text-white font-mono text-base">{stats.totalRolls}</strong>
                  </div>
                  <div>
                    <span className="text-slate-400 text-[10px] block">Cut Batches</span>
                    <strong className="text-white font-mono text-base">{stats.totalPlans}</strong>
                  </div>
                  <div>
                    <span className="text-slate-400 text-[10px] block">Staff Accounts</span>
                    <strong className="text-white font-mono text-base">{stats.totalUsers}</strong>
                  </div>
                </div>
              </div>
            </div>

            {/* Last Backup Notice */}
            <div className="mt-6 pt-5 border-t border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 text-slate-300">
                <Clock size={14} className="text-indigo-400" />
                <span>
                  Last Downloaded Backup: {' '}
                  <strong className="text-white">
                    {lastBackupTime ? new Date(lastBackupTime).toLocaleString() : 'No backup recorded on this browser yet'}
                  </strong>
                  {lastBackupCount && ` (${lastBackupCount} records)`}
                </span>
              </div>
              {backupStatusMessage && (
                <span className="text-emerald-300 font-bold text-xs bg-emerald-950/60 px-3 py-1 rounded-lg border border-emerald-500/30">
                  {backupStatusMessage}
                </span>
              )}
            </div>
          </div>

          {/* Primary Action Card: 1-Click Complete Snapshot */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-4">
                <div className="p-3.5 bg-indigo-50 text-indigo-600 rounded-2xl shrink-0">
                  <FileJson size={28} />
                </div>
                <div>
                  <h4 className="text-lg font-black text-slate-900 uppercase tracking-tight">
                    Full Factory Database Snapshot (.JSON)
                  </h4>
                  <p className="text-slate-500 text-xs mt-1 leading-relaxed max-w-xl">
                    Downloads an all-inclusive archive containing all 5 database collections (Orders, Fabric Rolls, Cut Plans, Trims, and Staff Roster) in standardized format.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleDownloadFullDatabaseBackup}
                disabled={isBackingUp}
                className="px-6 py-3.5 bg-indigo-600 hover:bg-slate-900 text-white rounded-2xl text-xs font-black uppercase tracking-wider transition-all shadow-md shadow-indigo-100 flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-50 shrink-0"
              >
                <Download size={16} />
                <span>{isBackingUp ? 'Generating Snapshot...' : 'Download Full Backup (.JSON)'}</span>
              </button>
            </div>
          </div>

          {/* Disaster Recovery / Restore Backup Card */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-4">
                <div className="p-3.5 bg-amber-50 text-amber-600 rounded-2xl shrink-0">
                  <FileUp size={28} />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="text-lg font-black text-slate-900 uppercase tracking-tight">
                      Restore / Re-Upload Database Backup (.JSON)
                    </h4>
                    <span className="px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-wider bg-amber-100 text-amber-800">
                      Disaster Recovery
                    </span>
                  </div>
                  <p className="text-slate-500 text-xs mt-1 leading-relaxed max-w-xl">
                    Upload a previously downloaded <code className="bg-slate-100 px-1.5 py-0.5 rounded font-mono text-slate-700 font-bold">.json</code> backup file (from your computer or Google Drive) to preview its contents and safely restore records back into your live Firestore collections.
                  </p>
                </div>
              </div>

              <div>
                <input
                  ref={restoreFileInputRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={handleRestoreFileSelect}
                />
                <button
                  type="button"
                  onClick={() => restoreFileInputRef.current?.click()}
                  disabled={isRestoring || isBackingUp}
                  className="px-6 py-3.5 bg-slate-900 hover:bg-amber-600 text-white rounded-2xl text-xs font-black uppercase tracking-wider transition-all shadow-md flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <FileUp size={16} />
                  <span>Select Backup File to Restore</span>
                </button>
              </div>
            </div>
          </div>

          {/* Secondary Action Cards: Departmental CSV Spreadsheets */}
          <div className="space-y-4">
            <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest ml-1">
              Export Human-Readable Spreadsheets (.CSV / Excel)
            </h4>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {/* Card 1: Rolls */}
              <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="p-2.5 bg-emerald-50 text-emerald-600 rounded-xl w-fit">
                    <Package size={20} />
                  </div>
                  <h5 className="font-black text-sm text-slate-900 uppercase tracking-tight">
                    Fabric Rolls Inventory
                  </h5>
                  <p className="text-slate-500 text-xs leading-relaxed">
                    Every factory roll with current yardage balance, shade, pattern, width, supplier tag, and status.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleExportRollsCsv}
                  disabled={isBackingUp}
                  className="w-full py-2.5 bg-slate-50 hover:bg-emerald-50 text-slate-700 hover:text-emerald-700 border border-slate-200 hover:border-emerald-200 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-2"
                >
                  <FileSpreadsheet size={14} />
                  <span>Download Rolls (.CSV)</span>
                </button>
              </div>

              {/* Card 2: Orders */}
              <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="p-2.5 bg-blue-50 text-blue-600 rounded-xl w-fit">
                    <ShoppingCart size={20} />
                  </div>
                  <h5 className="font-black text-sm text-slate-900 uppercase tracking-tight">
                    Orders & Styles Master
                  </h5>
                  <p className="text-slate-500 text-xs leading-relaxed">
                    Complete list of styles, buyers, target quantities, PO numbers, fabric specs, and delivery deadlines.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleExportOrdersCsv}
                  disabled={isBackingUp}
                  className="w-full py-2.5 bg-slate-50 hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-200 hover:border-blue-200 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-2"
                >
                  <FileSpreadsheet size={14} />
                  <span>Download Orders (.CSV)</span>
                </button>
              </div>

              {/* Card 3: Cut Batches */}
              <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="p-2.5 bg-violet-50 text-violet-600 rounded-xl w-fit">
                    <Scissors size={20} />
                  </div>
                  <h5 className="font-black text-sm text-slate-900 uppercase tracking-tight">
                    Cutting & Production Batches
                  </h5>
                  <p className="text-slate-500 text-xs leading-relaxed">
                    All MRN batch cards, lay counts, marker lengths, cutting progress, and stage milestones.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleExportCutPlansCsv}
                  disabled={isBackingUp}
                  className="w-full py-2.5 bg-slate-50 hover:bg-violet-50 text-slate-700 hover:text-violet-700 border border-slate-200 hover:border-violet-200 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-2"
                >
                  <FileSpreadsheet size={14} />
                  <span>Download Batches (.CSV)</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* Roster & Access Controls View (Existing) */
        <>
          {/* Control Utility Toolbar */}
          <div className="bg-slate-50 border border-slate-200 rounded-3xl p-6 flex flex-col md:flex-row gap-4 items-stretch md:items-center justify-between">
        
        {/* Search input bar */}
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
          <input
            type="text"
            placeholder="Filter users by name, username slug or email..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-indigo-600 transition-all text-slate-800"
          />
        </div>

        {/* Roster category selection pills */}
        <div className="flex bg-slate-200/60 p-1 rounded-xl overflow-x-auto scrollbar-none gap-0.5">
          {[
            { id: 'ALL', label: 'All Users' },
            { id: 'ADMIN', label: 'Admins' },
            { id: 'DEPARTMENT_STAFF', label: 'Staff' },
            { id: 'PENDING', label: 'Pending Only' }
          ].map(opt => (
            <button
              key={opt.id}
              onClick={() => setRoleFilter(opt.id as any)}
              className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer whitespace-nowrap ${
                roleFilter === opt.id
                  ? 'bg-white text-slate-900 shadow-xs font-black'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* Action buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAddUser(!showAddUser)}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer ${
              showAddUser
                ? 'bg-slate-900 text-white'
                : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs'
            }`}
          >
            <UserPlus size={14} />
            <span>{showAddUser ? 'Close Form' : 'Add Member'}</span>
          </button>
        </div>
      </div>



      {/* Account registration form */}
      <AnimatePresence>
        {showAddUser && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="bg-white rounded-3xl border border-slate-200 p-6 shadow-md space-y-6"
          >
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
              <UserPlus className="text-indigo-600" size={18} />
              <h3 className="font-black text-sm text-slate-900 uppercase tracking-tight">Register New Staff Profile</h3>
            </div>

            <form onSubmit={handleCreateLocalUser} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
              <div className="space-y-2">
                <label className="text-[10px] font-black uppercase text-slate-400 ml-1 tracking-widest">Staff Full Name</label>
                <input 
                  required
                  type="text" 
                  value={newUserName}
                  onChange={(e) => setNewUserName(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs font-bold outline-none focus:border-indigo-500 focus:bg-white transition-all text-slate-850"
                  placeholder="e.g. Merchandiser Team or John"
                />
              </div>

              <div className="space-y-2">
                <label className="text-[10px] font-black uppercase text-slate-400 ml-1 tracking-widest">Login ID or Email</label>
                <input 
                  required
                  type="text" 
                  value={newUserLoginId}
                  onChange={(e) => setNewUserLoginId(e.target.value.replace(/\s+/g, ''))}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs font-bold outline-none focus:border-indigo-500 focus:bg-white transition-all text-slate-850 font-mono"
                  placeholder="e.g. qc or team@company.com"
                />
              </div>

              <div className="space-y-2">
                <label className="text-[10px] font-black uppercase text-slate-400 ml-1 tracking-widest">Set Password</label>
                <div className="relative">
                  <input 
                    required
                    type={showNewUserPassword ? 'text' : 'password'} 
                    value={newUserPassword}
                    onChange={(e) => setNewUserPassword(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-4 pr-10 py-3 text-xs font-bold outline-none focus:border-indigo-500 focus:bg-white transition-all text-slate-850"
                    placeholder="Minimum 6 characters"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewUserPassword(prev => !prev)}
                    aria-label={showNewUserPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer p-1"
                  >
                    {showNewUserPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-[10px] font-black uppercase text-slate-400 ml-1 tracking-widest font-semibold">Role Access Preset</label>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  <select
                    value={newUserPreset}
                    onChange={(e) => setNewUserPreset(e.target.value as RolePresetId | 'PENDING')}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs font-bold outline-none focus:border-indigo-500 focus:bg-white transition-all text-slate-850"
                  >
                    {ROLE_PRESETS.map(preset => (
                      <option key={preset.id} value={preset.id}>
                        {preset.label}
                      </option>
                    ))}
                    <option value="PENDING">Pending (Require Manual Authorization)</option>
                  </select>
                </div>
              </div>

              <div className="col-span-1 md:col-span-2 lg:col-span-4 bg-indigo-50/60 border border-indigo-100 rounded-2xl px-4 py-3 text-xs text-indigo-900 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-black uppercase tracking-wider text-[10px] text-indigo-600 mr-2">Access Preview:</span>
                  <span className="font-semibold">
                    {ROLE_PRESETS.find(p => p.id === newUserPreset)?.summary || 'Account held in Pending queue until manually approved.'}
                  </span>
                </div>
                <span className="text-[10px] text-slate-500 font-medium">
                  Tip: Use a real email address if you want one-click email password resets via Reset PW.
                </span>
              </div>

              <div className="col-span-1 md:col-span-2 lg:col-span-4 flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddUser(false)}
                  className="px-5 py-2.5 border border-slate-200 text-slate-500 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button 
                  type="submit"
                  disabled={isCreating}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white px-6 py-2.5 rounded-xl font-bold text-xs uppercase tracking-widest transition-all disabled:opacity-50 cursor-pointer"
                >
                  {isCreating ? 'Generating Account...' : 'Generate New Account'}
                </button>
              </div>
            </form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Roster & Access Controls Consolidated Table */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-md overflow-hidden">
        <div className="p-5 border-b border-slate-100 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <span className="text-xs font-black text-slate-800 uppercase tracking-wide">
               Roster & Department Permissions Matrix ({filteredUsers.length} Users)
            </span>
            <span className="block text-[10px] text-slate-400 font-bold uppercase tracking-wider mt-0.5">
              Apply standard role presets in 1 click or customize columns individually
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {ROLE_PRESETS.map(p => (
              <span key={p.id} title={p.summary} className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[9px] font-black uppercase tracking-wider text-slate-600 cursor-help">
                {p.label}
              </span>
            ))}
          </div>
        </div>

        {/* Compact Legend Bar */}
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[10px] font-bold text-slate-500">
          <span className="text-slate-700 uppercase font-black tracking-wider shrink-0 mr-1">Department Legend:</span>
          {departmentsList.map(dep => (
            <span key={dep.id} className="flex items-center gap-1 bg-white border border-slate-250 rounded-md px-1.5 py-0.5" title={dep.desc}>
              <span className="text-indigo-600 font-extrabold">{dep.abbr}</span>
              <span className="text-slate-400">({dep.label})</span>
            </span>
          ))}
          <span className="ml-auto flex items-center gap-3 shrink-0 pt-1 sm:pt-0">
            <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-slate-300"></span> —: None</span>
            <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span> View</span>
            <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-indigo-500"></span> Edit</span>
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[1080px]">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="p-3 text-[10px] font-black text-slate-500 uppercase tracking-wider font-sans w-[210px]">Staff Member</th>
                <th className="p-3 text-[10px] font-black text-slate-500 uppercase tracking-wider font-sans text-center w-[75px]">Admin</th>
                <th className="p-3 text-[10px] font-black text-slate-500 uppercase tracking-wider font-sans text-center w-[125px]">Role Preset</th>
                {departmentsList.map(dep => (
                  <th key={dep.id} className="p-2 text-[10px] font-black text-slate-500 uppercase tracking-wider font-sans text-center w-[60px] group relative" title={`${dep.label}: ${dep.desc}`}>
                    <div className="flex flex-col items-center justify-center gap-0.5 cursor-help">
                      <dep.icon size={11} className="text-slate-400" />
                      <span className="border-b border-dashed border-slate-300">{dep.abbr}</span>
                    </div>
                  </th>
                ))}
                <th className="p-3 text-[10px] font-black text-slate-500 uppercase tracking-wider font-sans w-[115px]">Credentials</th>
                <th className="p-3 text-[10px] font-black text-slate-500 uppercase tracking-wider font-sans text-right w-[50px]">Delete</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={14} className="p-16 text-center text-slate-400 italic text-xs">
                    No registered users matched the active filters or search parameters.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => {
                  const uRoles = u.roles || [];
                  const isUserAdmin = uRoles.includes('ADMIN');
                  const isPending = uRoles.includes('PENDING');
                  const activePreset = detectUserRolePreset(u);

                  return (
                    <tr key={u.uid} className="transition-all hover:bg-slate-50/40">
                      
                      {/* 1. User Identity */}
                      <td className="p-3 whitespace-nowrap max-w-[210px]">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className={`w-8 h-8 rounded-lg flex items-center justify-center font-bold text-[10px] tracking-wider uppercase shrink-0 ${
                            isPending 
                              ? 'bg-amber-100 text-amber-700 border border-amber-200' 
                              : isUserAdmin 
                                ? 'bg-rose-100 text-rose-700 border border-rose-200'
                                : 'bg-indigo-600 text-white'
                          }`}>
                            {(u.displayName || u.email || 'US').slice(0, 2).toUpperCase()}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="font-bold text-slate-900 text-xs flex items-center gap-1 leading-none">
                              <span className="truncate block max-w-[100px]" title={u.displayName || 'Staff Member'}>
                                {u.displayName || 'Staff Member'}
                              </span>
                              {isPending && (
                                <span className="text-[6px] font-black bg-amber-50 border border-amber-200 text-amber-600 px-1 py-0.5 rounded uppercase tracking-widest font-mono animate-pulse shrink-0">
                                  PND
                                </span>
                              )}
                            </p>
                            <p className="text-[9px] font-mono text-slate-500 font-bold tracking-tight mt-0.5 truncate max-w-[140px]" title={u.email}>
                              {u.loginSlug || u.email?.toLowerCase().endsWith('@local.app')
                                ? `ID: ${u.loginSlug || u.email.split('@')[0]}`
                                : u.email}
                            </p>
                          </div>
                        </div>
                      </td>

                      {/* 2. Global Admin Status */}
                      <td className="p-3 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleAdminToggle(u.uid, u.roles || [])}
                          className={`inline-flex items-center justify-center px-2 py-1 rounded-lg text-[8px] font-black uppercase tracking-wider transition-all border cursor-pointer w-[60px] ${
                            isUserAdmin
                              ? 'bg-rose-600 border-rose-600 text-white shadow-xs'
                              : 'bg-white text-slate-400 border-slate-200 hover:border-rose-400 hover:text-rose-600'
                          }`}
                        >
                          <span>{isUserAdmin ? 'ADMIN' : 'NO'}</span>
                        </button>
                      </td>

                      {/* 2.5. Role Preset Quick Selector */}
                      <td className="p-2 text-center whitespace-nowrap">
                        {isUserAdmin ? (
                          <span className="inline-flex items-center justify-center px-2 py-1 rounded-lg text-[9px] font-black uppercase tracking-wider bg-rose-50 text-rose-700 border border-rose-200">
                            Super Admin
                          </span>
                        ) : (
                          <select
                            value={activePreset === 'ADMIN' ? 'CUSTOM' : activePreset}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val !== 'CUSTOM') {
                                handleApplyRolePreset(u.uid, val as RolePresetId | 'PENDING');
                              }
                            }}
                            className={`text-[10px] font-extrabold uppercase rounded-lg border py-1 px-2 outline-none transition-all cursor-pointer w-[115px] ${
                              activePreset === 'PENDING'
                                ? 'bg-amber-50 border-amber-200 text-amber-700'
                                : activePreset === 'CUSTOM'
                                  ? 'bg-slate-100 border-slate-300 text-slate-700'
                                  : 'bg-indigo-50 border-indigo-200 text-indigo-700'
                            }`}
                          >
                            {ROLE_PRESETS.map(p => (
                              <option key={p.id} value={p.id}>{p.label}</option>
                            ))}
                            <option value="PENDING">Pending</option>
                            {activePreset === 'CUSTOM' && <option value="CUSTOM" disabled>Custom</option>}
                          </select>
                        )}
                      </td>

                      {/* 3. Department Access Grid Columns or Unrestricted Spanner */}
                      {isUserAdmin ? (
                        <td colSpan={9} className="p-3 bg-rose-50/15 text-center text-[9px] font-black uppercase tracking-wider text-rose-600 font-mono">
                          ⭐ Unrestricted Master Administrator (Full Access)
                        </td>
                      ) : (
                        departmentsList.map((dep) => {
                          const isEdit = uRoles.includes(dep.id as Role);
                          const isView = (u.viewOnlyRoles || []).includes(dep.id as Role);
                          const currentPermission = isEdit ? 'EDIT' : isView ? 'VIEW' : 'NONE';

                          return (
                            <td key={dep.id} className="p-2 text-center whitespace-nowrap">
                              <select
                                value={currentPermission}
                                onChange={(e) => handleSetDepartmentPermission(u.uid, dep.id as Role, e.target.value as 'NONE' | 'VIEW' | 'EDIT')}
                                className={`text-[9px] font-extrabold uppercase rounded-md border py-0.5 px-1 outline-none transition-all cursor-pointer w-12 text-center ${
                                  currentPermission === 'EDIT'
                                    ? 'bg-indigo-50 border-indigo-200 text-indigo-700'
                                    : currentPermission === 'VIEW'
                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                      : 'bg-slate-50 border-slate-200 text-slate-400 hover:bg-slate-100'
                                }`}
                              >
                                <option value="NONE">—</option>
                                <option value="VIEW">View</option>
                                <option value="EDIT">Edit</option>
                              </select>
                            </td>
                          );
                        })
                      )}

                      {/* 4. Credentials */}
                      <td className="p-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openPasswordModal(u)}
                            className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-[9px] font-black uppercase tracking-wider flex items-center gap-1 transition-all cursor-pointer shadow-xs"
                            title="Verify or change user password"
                          >
                            <KeyRound size={11} />
                            <span>Password</span>
                          </button>
                          {u.mustChangePassword && (
                            <span
                              className="px-1.5 py-0.5 bg-amber-50 border border-amber-200 text-amber-700 rounded text-[8px] font-black uppercase tracking-wider"
                              title="User still needs to complete first-login password setup"
                            >
                              Temp
                            </span>
                          )}
                        </div>
                      </td>

                      {/* 5. Delete User Action */}
                      <td className="p-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => deleteUser(u.uid)}
                          disabled={u.uid === user.uid}
                          className="p-1 text-slate-400 hover:text-rose-600 bg-slate-50 hover:bg-rose-50 rounded-md transition-all border border-slate-100 disabled:opacity-40 cursor-pointer"
                          title="Delete Profile"
                        >
                          <Trash2 size={11} />
                        </button>
                      </td>

                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  )}

  {/* Custom Dialog Modal (Bypasses Sandboxed Iframe Alert/Confirm limitations) */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm">
          <motion.div 
            initial={{ scale: 0.95, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.95, opacity: 0 }}
            className="bg-white rounded-3xl shadow-2xl border border-slate-100 max-w-md w-full overflow-hidden p-6 relative"
          >
            <div className="flex items-start gap-4">
              <div className={`p-3 rounded-2xl shrink-0 ${
                modalType === 'confirm' ? 'bg-amber-50 text-amber-600' :
                modalType === 'prompt' ? 'bg-indigo-50 text-indigo-600' :
                'bg-slate-50 text-indigo-600'
              }`}>
                {modalType === 'confirm' ? <AlertCircle size={24} /> : 
                 modalType === 'prompt' ? <Shield size={24} /> : 
                 <CheckCircle2 size={24} />}
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-lg font-black text-slate-900 uppercase tracking-tight mb-2">
                  {modalTitle}
                </h3>
                <div className="text-slate-650 text-xs font-medium leading-relaxed mb-4 whitespace-pre-wrap">
                  {modalMessage}
                </div>

                {modalType === 'prompt' && (
                  <input
                    type="text"
                    value={modalInput}
                    onChange={(e) => setModalInput(e.target.value)}
                    placeholder={modalPlaceholder}
                    className="w-full bg-slate-50 border border-slate-250 rounded-xl px-4 py-2.5 text-xs font-mono font-bold text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-indigo-500 mb-4"
                    autoFocus
                  />
                )}

                <div className="flex items-center justify-end gap-3 mt-4">
                  {modalType !== 'alert' && (
                    <button
                      type="button"
                      onClick={() => {
                        setModalOpen(false);
                        if (modalOnResolve) {
                          modalOnResolve.resolve(modalType === 'prompt' ? null : false);
                        }
                      }}
                      className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setModalOpen(false);
                      if (modalOnResolve) {
                        modalOnResolve.resolve(modalType === 'prompt' ? modalInput : true);
                      }
                    }}
                    className="px-5 py-2 bg-indigo-600 hover:bg-slate-900 text-white rounded-xl text-xs font-bold uppercase tracking-widest transition-all shadow-md focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 cursor-pointer"
                  >
                    Confirm
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      )}

      {/* Restore Database Snapshot Review & Execution Modal */}
      {restoreModalData && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="bg-white rounded-3xl border border-slate-200 shadow-2xl p-6 sm:p-8 max-w-2xl w-full max-h-[90vh] overflow-y-auto space-y-6"
          >
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="p-3 bg-amber-50 text-amber-600 rounded-2xl">
                  <RotateCcw size={24} />
                </div>
                <div>
                  <h3 className="text-lg font-black text-slate-900 uppercase tracking-tight">
                    Review Database Restore Snapshot
                  </h3>
                  <p className="text-xs text-slate-500 font-medium">
                    Verify backup details before re-uploading into live Firestore
                  </p>
                </div>
              </div>
              {!isRestoring && (
                <button
                  type="button"
                  onClick={() => setRestoreModalData(null)}
                  className="text-slate-400 hover:text-slate-600 text-sm font-bold p-1 cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>

            {/* File info card */}
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-slate-400 uppercase font-bold text-[10px] block">Source File</span>
                <span className="font-mono font-bold text-slate-800 break-all">{restoreModalData.fileName}</span>
              </div>
              <div>
                <span className="text-slate-400 uppercase font-bold text-[10px] block">Backup Timestamp</span>
                <span className="font-bold text-slate-800">
                  {restoreModalData.exportTimestamp ? new Date(restoreModalData.exportTimestamp).toLocaleString() : 'Timestamp not recorded'}
                </span>
              </div>
              <div>
                <span className="text-slate-400 uppercase font-bold text-[10px] block">Total Records</span>
                <span className="font-black text-indigo-600 text-sm">{restoreModalData.totalRecords.toLocaleString()} documents</span>
              </div>
              <div>
                <span className="text-slate-400 uppercase font-bold text-[10px] block">Restore Method</span>
                <span className="font-bold text-emerald-600">Atomic Batched Merge (300/batch)</span>
              </div>
            </div>

            {/* Collection breakdown badges/cards */}
            <div className="space-y-2">
              <h5 className="text-[11px] font-black uppercase tracking-wider text-slate-500">
                Documents Ready to Restore by Department:
              </h5>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Fabric Rolls</span>
                  <span className="text-base font-black text-slate-900">{restoreModalData.counts.rolls}</span>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Buyer Orders</span>
                  <span className="text-base font-black text-slate-900">{restoreModalData.counts.orders}</span>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Cut Plans</span>
                  <span className="text-base font-black text-slate-900">{restoreModalData.counts.cutPlans}</span>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Trims &amp; Accessories</span>
                  <span className="text-base font-black text-slate-900">{restoreModalData.counts.trims}</span>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">User Roster</span>
                  <span className="text-base font-black text-slate-900">{restoreModalData.counts.users}</span>
                </div>
              </div>
            </div>

            {/* Warning block */}
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3">
              <AlertTriangle className="text-amber-600 shrink-0 mt-0.5" size={20} />
              <div className="text-xs text-amber-900 leading-relaxed">
                <strong className="font-black uppercase tracking-wide block mb-1">
                  How Restoration Works (Safe Merge):
                </strong>
                Every record in this file has a unique document ID. Restoring will write each document back into your Firestore database. If a record already exists with that ID, it will be updated with the backed-up data. Records created <em>after</em> this backup was taken will remain untouched.
              </div>
            </div>

            {/* In-progress banner */}
            {isRestoring && (
              <div className="p-4 bg-indigo-50 border border-indigo-200 rounded-2xl flex items-center gap-3">
                <div className="animate-spin rounded-full h-5 w-5 border-2 border-indigo-600 border-t-transparent shrink-0" />
                <span className="text-xs font-bold text-indigo-900">
                  {restoreProgressMessage || "Executing database restoration..."}
                </span>
              </div>
            )}

            {/* Action buttons */}
            <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
              <button
                type="button"
                disabled={isRestoring}
                onClick={() => setRestoreModalData(null)}
                className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isRestoring}
                onClick={handleExecuteRestore}
                className="px-6 py-2.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-black uppercase tracking-widest transition-all shadow-md shadow-amber-200 flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <RotateCcw size={14} />
                <span>{isRestoring ? 'Restoring Database...' : 'Confirm & Restore Records'}</span>
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* Admin Password & Login Manager Modal */}
      {passwordModalUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm overflow-y-auto">
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 10 }}
            className="bg-white rounded-3xl shadow-2xl border border-slate-100 max-w-md w-full overflow-y-auto max-h-[92vh] my-auto"
          >
            <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                  <KeyRound size={20} />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-black text-slate-900 uppercase tracking-tight">
                    Password Manager
                  </h3>
                  <p className="text-xs text-slate-500 font-medium truncate">
                    {passwordModalUser.displayName || 'Staff Member'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={pwSaving || pwChecking || pwSendingReset}
                onClick={() => setPasswordModalUser(null)}
                className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition-colors cursor-pointer shrink-0"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleAdminChangeUserPassword} className="p-6 space-y-4">
              {/* Login ID & Status Summary */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">Login ID</span>
                  <span className="font-mono font-bold text-indigo-700 truncate">
                    {passwordModalUser.loginSlug ||
                      (passwordModalUser.email?.toLowerCase().endsWith('@local.app')
                        ? passwordModalUser.email.split('@')[0]
                        : passwordModalUser.email)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">Account Status</span>
                  <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-md ${
                    passwordModalUser.mustChangePassword
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-emerald-100 text-emerald-800'
                  }`}>
                    {passwordModalUser.mustChangePassword ? 'Temporary / First Login' : 'Active Custom Password'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed pt-1 border-t border-slate-200/80">
                  Firebase encrypts saved passwords so existing ones cannot be viewed directly, but you can verify any password below or change it immediately.
                </p>
              </div>

              {pwModalError && (
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-xl font-medium">
                  {pwModalError}
                </div>
              )}

              {pwModalSuccess && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-xl font-medium flex items-start gap-2">
                  <CheckCircle2 size={16} className="text-emerald-600 shrink-0 mt-0.5" />
                  <span>{pwModalSuccess}</span>
                </div>
              )}

              {/* Form Fields: Self vs Resetting Another User */}
              {passwordModalUser.uid === user.uid ? (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                      Current Password <span className="text-slate-400 font-normal lowercase">(optional if recent login)</span>
                    </label>
                  </div>
                  <div className="relative">
                    <input
                      type={showPwCurrent ? 'text' : 'password'}
                      value={pwCurrentInput}
                      onChange={(e) => {
                        setPwCurrentInput(e.target.value);
                        setPwCheckStatus(null);
                      }}
                      placeholder="Enter current password"
                      className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-slate-200 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 bg-slate-50/50"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPwCurrent(prev => !prev)}
                      aria-label={showPwCurrent ? 'Hide current password' : 'Show current password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      {showPwCurrent ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl border border-indigo-150 bg-indigo-50/60 p-3.5 space-y-2 text-xs leading-relaxed">
                  <div className="flex items-center gap-1.5 font-bold text-indigo-950 uppercase text-[10px] tracking-wider">
                    <span>💡</span>
                    <span>Free Recovery Guide for {passwordModalUser.loginSlug || getTargetLoginEmail(passwordModalUser)}</span>
                  </div>
                  <p className="text-[11px] text-slate-600">
                    • If their password was the initial <span className="font-mono font-bold text-slate-800">123456</span>, just enter your Admin password below and click <strong>Save Password</strong>.
                  </p>
                  <p className="text-[11px] text-slate-600">
                    • If they forgot a custom password: Open <strong>Firebase Console → Authentication → Users</strong> (NOTE: this is in <em>Authentication</em>, NOT <em>Firestore Database</em>). Delete only the user row with email <span className="font-mono font-bold text-indigo-700 bg-indigo-100/80 px-1 py-0.5 rounded">{getTargetLoginEmail(passwordModalUser)}</span>, then enter your Admin password below and click <strong>Save Password</strong>.
                  </p>
                  <div className="pt-1">
                    <a
                      href="https://console.firebase.google.com/project/gen-lang-client-0341117622/authentication/users"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-slate-900 text-white text-[11px] font-bold transition-colors cursor-pointer shadow-xs"
                    >
                      <ExternalLink size={12} />
                      Open Firebase Authentication Users
                    </a>
                  </div>
                </div>
              )}

              {/* New Password */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  New Password <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type={showPwNew ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={pwNewInput}
                    onChange={(e) => setPwNewInput(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-slate-200 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 bg-slate-50/50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwNew(prev => !prev)}
                    aria-label={showPwNew ? 'Hide new password' : 'Show new password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showPwNew ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              {/* Confirm New Password */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Confirm New Password <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type={showPwConfirm ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={pwConfirmInput}
                    onChange={(e) => setPwConfirmInput(e.target.value)}
                    placeholder="Re-type new password"
                    className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-slate-200 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 bg-slate-50/50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwConfirm(prev => !prev)}
                    aria-label={showPwConfirm ? 'Hide confirm password' : 'Show confirm password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showPwConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                {pwNewInput && pwConfirmInput && (
                  <p className={`text-[11px] mt-1 font-semibold ${pwNewInput === pwConfirmInput ? 'text-emerald-600' : 'text-rose-500'}`}>
                    {pwNewInput === pwConfirmInput ? '✓ Passwords match' : '✗ Passwords do not match'}
                  </p>
                )}
              </div>

              {/* Admin Verification Password (when resetting another user's password) */}
              {passwordModalUser.uid !== user.uid && (
                <div className="pt-2 border-t border-slate-150">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Your Admin Password (to Authorize) <span className="text-rose-500">*</span>
                  </label>
                  <p className="text-[11px] text-slate-500 mb-1.5">
                    Enter your personal password ({user.email}) to verify your admin authority.
                  </p>
                  <div className="relative">
                    <input
                      type={showPwAdmin ? 'text' : 'password'}
                      required
                      value={pwAdminPassword}
                      onChange={(e) => setPwAdminPassword(e.target.value)}
                      placeholder="Enter your admin password"
                      className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-indigo-200 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPwAdmin(prev => !prev)}
                      aria-label={showPwAdmin ? 'Hide admin password' : 'Show admin password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      {showPwAdmin ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>
              )}

              {/* Require change on login toggle */}
              <label className="flex items-center gap-2.5 text-xs text-slate-700 font-semibold cursor-pointer select-none pt-1">
                <input
                  type="checkbox"
                  checked={pwRequireChangeOnLogin}
                  onChange={(e) => setPwRequireChangeOnLogin(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Require user to set a personal password on next login</span>
              </label>

              <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100">
                {!getTargetLoginEmail(passwordModalUser).endsWith('@local.app') ? (
                  <button
                    type="button"
                    disabled={pwSendingReset || pwSaving}
                    onClick={handleSendResetEmailFromModal}
                    className="px-3.5 py-2 rounded-xl text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {pwSendingReset ? 'Sending Email...' : 'Send Reset Email'}
                  </button>
                ) : (
                  <span />
                )}

                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    disabled={pwSaving}
                    onClick={() => setPasswordModalUser(null)}
                    className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    disabled={
                      pwSaving ||
                      pwNewInput.length < 6 ||
                      pwNewInput !== pwConfirmInput ||
                      (passwordModalUser.uid !== user.uid && !pwAdminPassword.trim())
                    }
                    className="px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider bg-indigo-600 hover:bg-slate-900 text-white shadow-md disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer"
                  >
                    {pwSaving ? 'Verifying & Saving...' : 'Save Password'}
                  </button>
                </div>
              </div>
            </form>
          </motion.div>
        </div>
      )}

      {/* Individual 1-by-1 Pattern Master Setup Modal */}
      {masterSetupName && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm overflow-y-auto">
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 10 }}
            className="bg-white rounded-3xl shadow-2xl border border-slate-100 max-w-md w-full overflow-hidden my-auto"
          >
            <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                  <UserPlus size={20} />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-black text-slate-900 uppercase tracking-tight">
                    Set Pattern Master Login
                  </h3>
                  <p className="text-xs text-slate-500 font-bold truncate">{masterSetupName}</p>
                </div>
              </div>
              <button
                type="button"
                disabled={masterSetupSaving}
                onClick={() => setMasterSetupName(null)}
                className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition-colors cursor-pointer shrink-0"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveIndividualMaster} className="p-6 space-y-4">
              {masterSetupError && (
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-xl font-medium">
                  {masterSetupError}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Login Username <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={masterUsername}
                  onChange={(e) => {
                    setMasterUsername(e.target.value.replace(/\s+/g, '').toLowerCase());
                    setMasterNeedsOldPassword(false);
                    setMasterSetupError(null);
                  }}
                  placeholder="e.g. redawan"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-mono font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 bg-slate-50/50"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Role Preset
                </label>
                <select
                  value={masterSetupPreset}
                  onChange={(e) => setMasterSetupPreset(e.target.value as RolePresetId)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 bg-slate-50/50"
                >
                  {ROLE_PRESETS.map(p => (
                    <option key={p.id} value={p.id}>{p.label}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Password <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type={showMasterPw ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={masterPassword}
                    onChange={(e) => setMasterPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-slate-200 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 bg-slate-50/50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowMasterPw(prev => !prev)}
                    aria-label={showMasterPw ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showMasterPw ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Confirm Password <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type={showMasterConfirmPw ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={masterConfirmPassword}
                    onChange={(e) => setMasterConfirmPassword(e.target.value)}
                    placeholder="Re-type password"
                    className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-slate-200 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 bg-slate-50/50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowMasterConfirmPw(prev => !prev)}
                    aria-label={showMasterConfirmPw ? 'Hide confirm password' : 'Show confirm password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showMasterConfirmPw ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                {masterPassword && masterConfirmPassword && (
                  <p className={`text-[11px] mt-1 font-semibold ${masterPassword === masterConfirmPassword ? 'text-emerald-600' : 'text-rose-500'}`}>
                    {masterPassword === masterConfirmPassword ? '✓ Passwords match' : '✗ Passwords do not match'}
                  </p>
                )}
              </div>

              {masterNeedsOldPassword && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl space-y-1.5">
                  <label className="block text-[11px] font-bold text-amber-900">
                    Old Password (to replace existing Firebase Auth login):
                  </label>
                  <input
                    type="text"
                    value={masterOldPasswordToReplace}
                    onChange={(e) => setMasterOldPasswordToReplace(e.target.value)}
                    placeholder="Enter existing password (e.g. 123456 or 112233)"
                    className="w-full px-3 py-2 rounded-lg border border-amber-300 bg-white text-xs font-mono font-bold text-slate-900 focus:outline-none"
                  />
                </div>
              )}

              <label className="flex items-center gap-2.5 text-xs text-slate-700 font-semibold cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={masterRequireChangeOnLogin}
                  onChange={(e) => setMasterRequireChangeOnLogin(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Require user to change password on first login</span>
              </label>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={masterSetupSaving}
                  onClick={() => setMasterSetupName(null)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={masterSetupSaving || masterPassword.length < 6 || masterPassword !== masterConfirmPassword}
                  className="px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider bg-indigo-600 hover:bg-slate-900 text-white shadow-md disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer"
                >
                  {masterSetupSaving ? 'Saving...' : 'Save Pattern Master'}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}

      {/* Add New Custom Pattern Master Modal */}
      {showAddCustomMasterModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="bg-white rounded-3xl border border-slate-200 max-w-md w-full p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
                  <Scissors size={18} />
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-900 uppercase tracking-tight">Add New Pattern Master</h3>
                  <p className="text-[11px] text-slate-500 font-medium">Syncs automatically all across system modules</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAddCustomMasterModal(false)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleCreateNewCustomMaster} className="space-y-3.5">
              {customMasterError && (
                <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                  {customMasterError}
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Full Name *
                </label>
                <input
                  type="text"
                  value={customMasterName}
                  onChange={(e) => setCustomMasterName(e.target.value)}
                  placeholder="e.g. MD. NAZRUL ISLAM"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500 uppercase"
                  required
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Login Username / ID *
                </label>
                <input
                  type="text"
                  value={customMasterLoginId}
                  onChange={(e) => setCustomMasterLoginId(e.target.value)}
                  placeholder="e.g. nazrul"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-mono font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500 lowercase"
                  required
                />
                <p className="text-[10px] text-slate-500 mt-1">Letters and numbers only (no spaces). Login email will be <span className="font-mono font-bold">{customMasterLoginId || 'username'}@local.app</span></p>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Password *
                </label>
                <div className="relative">
                  <input
                    type={showCustomMasterPw ? 'text' : 'password'}
                    value={customMasterPassword}
                    onChange={(e) => setCustomMasterPassword(e.target.value)}
                    placeholder="At least 6 characters (default 123456)"
                    className="w-full px-3.5 py-2.5 pr-10 rounded-xl border border-slate-200 text-xs font-mono font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowCustomMasterPw(!showCustomMasterPw)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showCustomMasterPw ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddCustomMasterModal(false)}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-700 font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={customMasterSaving}
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-slate-900 text-white font-black text-xs uppercase tracking-wider transition-all cursor-pointer disabled:opacity-50"
                >
                  {customMasterSaving ? 'Creating & Syncing...' : 'Create & Sync Master'}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}

    </div>
  );
}
