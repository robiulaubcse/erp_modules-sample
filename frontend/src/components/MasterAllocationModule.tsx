import React, { useState, useEffect, useMemo } from 'react';
import { 
  collection, 
  doc, 
  updateDoc, 
  onSnapshot 
} from 'firebase/firestore';
import { 
  db, 
  handleFirestoreError, 
  OperationType 
} from '../lib/firebase';
import { commitQueuedWrite, isOnline } from '../lib/offlineSync';
import { User, Order, CutPlan, Roll, OrderTrims, canUserEditSmvAndManpower } from '../types';
import {
  lookupMasterUid,
  removeMasterNotificationIfReassigned,
  syncAttachmentOrderMetadata,
  upsertMasterRequisitionNotification
} from '../lib/techPackService';
import { calculatePlanSewingTimeStats } from '../lib/sewingTimeHelpers';
import { doesRollHaveFabricForStyle } from '../lib/sharedRollHelpers';
import { useDynamicMasters } from '../lib/masterSync';
import { canUserAccessMasterAllocation } from '../lib/techPackHelpers';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Users, 
  UserCheck, 
  Search, 
  SlidersHorizontal,
  FolderLock,
  Award,
  CircleDot,
  CheckCircle2,
  AlertCircle,
  TrendingUp,
  Save,
  X,
  Calculator,
  Clock,
  ShieldCheck,
  Shirt,
  Scissors,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  Layers,
  Activity,
  PackageCheck,
  ArrowUpDown,
  Filter
} from 'lucide-react';

export const STYLE_MASTERS = [
  'SM TANVIR',
  'ABDUL MANNAN',
  'MD.MIZAN',
  'ABU RAIHAN',
  'REDAWAN',
  'MD.TARIQUL',
  'NURUL ISLAM',
  'MD.HABIBUR RAHMAN',
  'MD.HARUN',
  'ASAD MIAH',
  'ALOM HOSSAIN',
  'MD.SOLAIMAN',
  'NUR ALAM KHAN',
  'ABDUS SAMAD',
  'SHAHIN REZA',
  'MD.ARIFUL',
  'LIKHON MIAH',
  'MD.SHAMSURZZAMAN',
  'IMDADUL'
];

interface MasterAllocationModuleProps {
  user: User;
}

export default function MasterAllocationModule({ user }: MasterAllocationModuleProps) {
  const { masterNames: activeStyleMasters, masterAccounts: dynamicMasterAccounts } = useDynamicMasters(user);
  const hasMasterAllocationAccess = useMemo(
    () => canUserAccessMasterAllocation(user, dynamicMasterAccounts),
    [user, dynamicMasterAccounts]
  );
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedBuyer, setSelectedBuyer] = useState('');
  const [selectedMaster, setSelectedMaster] = useState('');
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  const [editingOrderModal, setEditingOrderModal] = useState<Order | null>(null);
  const [editSmv, setEditSmv] = useState('');
  const [editManpower, setEditManpower] = useState('');
  const [isSavingSmv, setIsSavingSmv] = useState(false);
  const [smvError, setSmvError] = useState<string | null>(null);

  // Close modal when ESC is pressed
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Esc') {
        if (editingOrderModal) {
          setEditingOrderModal(null);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [editingOrderModal]);

  const [cutPlans, setCutPlans] = useState<CutPlan[]>([]);
  const [rolls, setRolls] = useState<Roll[]>([]);
  const [trims, setTrims] = useState<OrderTrims[]>([]);
  const [expandedMaster, setExpandedMaster] = useState<string | null>(null);
  const [workloadFilter, setWorkloadFilter] = useState<'ACTIVE' | 'ALL' | 'HAS_PENDING' | 'HAS_ONGOING'>('ACTIVE');
  const [loadMetric, setLoadMetric] = useState<'STYLES' | 'PCS'>('STYLES');
  const [workloadSort, setWorkloadSort] = useState<'LOAD' | 'NAME'>('LOAD');
  const [activeWorkloadTabs, setActiveWorkloadTabs] = useState<Record<string, 'PENDING' | 'ONGOING'>>({});

  const calculateEfficiency = (order: Order) => {
    const smv = Number(order.smv) || 0;
    const pcs = Number(order.targetQty) || 0;
    const manpower = Number(order.manpower) || 0;

    // Pull sewing hours directly from Sewing Module timestamps if available
    const plansForOrder = cutPlans.filter(p => p.orderId === order.id && p.status !== 'CANCELLED');
    let sewingHours = 0;

    const completedPlanWithSewing = plansForOrder.find(p => p.sewingStartedAt && p.sewingCompletedAt);
    if (completedPlanWithSewing) {
      const { netDurationMs } = calculatePlanSewingTimeStats(completedPlanWithSewing);
      sewingHours = Math.max(0.1, netDurationMs / (1000 * 60 * 60));
    } else {
      const startStr = order.sewingStartDate;
      const endStr = order.sewingEndDate;
      if (!startStr || !endStr) return null;
      const startDate = new Date(startStr);
      const endDate = new Date(endStr);
      const diffMs = endDate.getTime() - startDate.getTime();
      if (diffMs <= 0) return 0;
      const diffHours = diffMs / (1000 * 60 * 60);
      sewingHours = diffHours < 24 ? Math.max(1, diffHours) : Math.max(8, diffHours);
    }

    if (smv <= 0 || pcs <= 0 || manpower <= 0 || sewingHours <= 0) {
      return null;
    }

    const totalMinutes = manpower * sewingHours * 60;
    const totalEarnedMinutes = smv * pcs;
    const efficiency = (totalEarnedMinutes / totalMinutes) * 100;
    return Number(efficiency.toFixed(1));
  };

  const canEditSmvAndManpower = useMemo(() => canUserEditSmvAndManpower(user), [user]);

  const openSmvModal = (order: Order) => {
    if (!canEditSmvAndManpower) return;
    setSmvError(null);
    setEditingOrderModal(order);
    setEditSmv(order.smv !== undefined && order.smv !== null ? String(order.smv) : '');
    setEditManpower(order.manpower !== undefined && order.manpower !== null ? String(order.manpower) : '');
  };

  const handleSaveSmvDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOrderModal || !canEditSmvAndManpower) return;

    setSmvError(null);
    setIsSavingSmv(true);
    try {
      const orderRef = doc(db, 'orders', editingOrderModal.id);
      await commitQueuedWrite(
        updateDoc(orderRef, {
          smv: editSmv ? Number(editSmv) : null,
          manpower: editManpower ? Number(editManpower) : null,
          updatedAt: new Date().toISOString(),
          updatedBy: user.email
        })
      );
      setEditingOrderModal(null);
      setSaveSuccess(editingOrderModal.id);
      setTimeout(() => setSaveSuccess(null), 2000);
    } catch (err) {
      console.error("Failed to update SMV and efficiency parameters", err);
      setSmvError("Failed to save SMV & Manpower parameters. Only IE and Admin can update these fields.");
    } finally {
      setIsSavingSmv(false);
    }
  };

  // Load orders, cutPlans, rolls, and trims in real-time
  useEffect(() => {
    const unsubOrders = onSnapshot(
      collection(db, 'orders'),
      (snapshot) => {
        setOrders(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order)));
        setLoading(false);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'orders');
        setLoading(false);
      }
    );

    const unsubPlans = onSnapshot(
      collection(db, 'cutPlans'),
      (snapshot) => {
        setCutPlans(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as CutPlan)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'cutPlans')
    );

    const unsubRolls = onSnapshot(
      collection(db, 'rolls'),
      (snapshot) => setRolls(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Roll))),
      (err) => handleFirestoreError(err, OperationType.LIST, 'rolls')
    );

    const unsubTrims = onSnapshot(
      collection(db, 'trims'),
      (snapshot) => setTrims(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as OrderTrims))),
      (err) => handleFirestoreError(err, OperationType.LIST, 'trims')
    );

    return () => {
      unsubOrders();
      unsubPlans();
      unsubRolls();
      unsubTrims();
    };
  }, []);

  const buyers = useMemo(() => {
    const list = orders.map(o => o.buyer).filter(Boolean);
    return Array.from(new Set(list)).sort();
  }, [orders]);

  // Check if current user is authorized to perform allocations
  const canAllocate = useMemo(() => {
    const roles = user.roles || [];
    if (roles.includes('ADMIN')) return true;
    if (user.rolePreset === 'P_MASTER' || user.rolePreset === 'IE') return true;
    if (user.rolePreset === 'MERCHANDISER' || user.rolePreset === 'QC' || user.rolePreset === 'STORE' || user.rolePreset === 'GUEST') {
      return false;
    }
    return roles.includes('MERCHANDISER') || roles.includes('PLANNER');
  }, [user]);

  // Master Workload calculation (Pending vs Ongoing)
  const masterWorkloadMap = useMemo(() => {
    const map: Record<string, {
      name: string;
      pendingCount: number;
      pendingPcs: number;
      ongoingCount: number;
      ongoingPcs: number;
      totalAllocatedCount: number;
      totalAllocatedPcs: number;
      readyToSewCount: number;
      pendingStyles: Order[];
      ongoingStyles: Order[];
    }> = {};

    activeStyleMasters.forEach(m => {
      map[m] = {
        name: m,
        pendingCount: 0,
        pendingPcs: 0,
        ongoingCount: 0,
        ongoingPcs: 0,
        totalAllocatedCount: 0,
        totalAllocatedPcs: 0,
        readyToSewCount: 0,
        pendingStyles: [],
        ongoingStyles: []
      };
    });

    orders.forEach(o => {
      if (!o.allocatedMaster) return;
      const masterName = o.allocatedMaster.trim();

      if (!map[masterName]) {
        map[masterName] = {
          name: masterName,
          pendingCount: 0,
          pendingPcs: 0,
          ongoingCount: 0,
          ongoingPcs: 0,
          totalAllocatedCount: 0,
          totalAllocatedPcs: 0,
          readyToSewCount: 0,
          pendingStyles: [],
          ongoingStyles: []
        };
      }

      const targetQty = Number(o.targetQty) || 0;
      const plansForOrder = cutPlans.filter(p => p.orderId === o.id && p.status !== 'CANCELLED');

      // Ongoing if style has started sewing
      const isOngoing = plansForOrder.some(p => 
        p.sewingStatus === 'IN_PROGRESS' || 
        p.sewingStatus === 'PAUSED' || 
        Boolean(p.sewingStartedAt)
      );

      // Fabric & Trims check for Pending readiness (main style OR shared issueLines)
      const hasFabric = rolls.some(r => doesRollHaveFabricForStyle(r, o.styleCode, rolls));
      const trimDoc = trims.find(t => t.orderId === o.id || t.styleCode === o.styleCode);
      const hasTrims = Boolean(
        trimDoc && (trimDoc.thread?.received || trimDoc.zipper?.received || trimDoc.poly?.received || trimDoc.button?.received)
      );

      map[masterName].totalAllocatedCount += 1;
      map[masterName].totalAllocatedPcs += targetQty;

      if (isOngoing) {
        map[masterName].ongoingCount += 1;
        map[masterName].ongoingPcs += targetQty;
        map[masterName].ongoingStyles.push(o);
      } else {
        // Pending remains until sewing starts
        map[masterName].pendingCount += 1;
        map[masterName].pendingPcs += targetQty;
        map[masterName].pendingStyles.push(o);

        if (hasFabric && hasTrims) {
          map[masterName].readyToSewCount += 1;
        }
      }
    });

    return map;
  }, [orders, cutPlans, rolls, trims, activeStyleMasters]);

  const displayedMastersWorkload = useMemo(() => {
    const baseList = activeStyleMasters.map(m => masterWorkloadMap[m] || {
      name: m,
      pendingCount: 0,
      pendingPcs: 0,
      ongoingCount: 0,
      ongoingPcs: 0,
      totalAllocatedCount: 0,
      totalAllocatedPcs: 0,
      readyToSewCount: 0,
      pendingStyles: [],
      ongoingStyles: []
    });

    // Include any dynamically allocated master names outside activeStyleMasters if present
    Object.values(masterWorkloadMap).forEach(entry => {
      if (!activeStyleMasters.includes(entry.name)) {
        baseList.push(entry);
      }
    });

    let filtered = baseList;
    if (workloadFilter === 'ACTIVE') {
      filtered = baseList.filter(w => w.totalAllocatedCount > 0);
    } else if (workloadFilter === 'HAS_PENDING') {
      filtered = baseList.filter(w => w.pendingCount > 0);
    } else if (workloadFilter === 'HAS_ONGOING') {
      filtered = baseList.filter(w => w.ongoingCount > 0);
    }

    return [...filtered].sort((a, b) => {
      if (workloadSort === 'NAME') {
        return a.name.localeCompare(b.name);
      }
      const aLoad = loadMetric === 'PCS' ? a.totalAllocatedPcs : a.totalAllocatedCount;
      const bLoad = loadMetric === 'PCS' ? b.totalAllocatedPcs : b.totalAllocatedCount;
      if (bLoad !== aLoad) return bLoad - aLoad;
      if (b.ongoingCount !== a.ongoingCount) return b.ongoingCount - a.ongoingCount;
      return a.name.localeCompare(b.name);
    });
  }, [masterWorkloadMap, workloadFilter, workloadSort, loadMetric, activeStyleMasters]);

  const maxWorkloadValue = useMemo(() => {
    const vals = displayedMastersWorkload.map(w =>
      loadMetric === 'PCS' ? w.totalAllocatedPcs : w.totalAllocatedCount
    );
    return Math.max(1, ...vals);
  }, [displayedMastersWorkload, loadMetric]);

  const totalPendingWorkloadStyles = useMemo(() => {
    return Object.values(masterWorkloadMap).reduce((sum, w) => sum + w.pendingCount, 0);
  }, [masterWorkloadMap]);

  const totalOngoingWorkloadStyles = useMemo(() => {
    return Object.values(masterWorkloadMap).reduce((sum, w) => sum + w.ongoingCount, 0);
  }, [masterWorkloadMap]);

  const filteredOrders = useMemo(() => {
    const list = orders.filter(order => {
      const matchesSearch = 
        order.styleCode.toLowerCase().includes(search.toLowerCase()) ||
        order.poNumber.toLowerCase().includes(search.toLowerCase()) ||
        order.buyer.toLowerCase().includes(search.toLowerCase());
      
      const matchesBuyer = selectedBuyer ? order.buyer === selectedBuyer : true;
      
      const matchesMaster = selectedMaster 
        ? selectedMaster === 'UNALLOCATED' 
          ? !order.allocatedMaster 
          : order.allocatedMaster === selectedMaster
        : true;

      return matchesSearch && matchesBuyer && matchesMaster;
    });

    // Sort so unallocated styles (no allocatedMaster) appear at the top
    return list.sort((a, b) => {
      const aUnalloc = !a.allocatedMaster ? 0 : 1;
      const bUnalloc = !b.allocatedMaster ? 0 : 1;
      if (aUnalloc !== bUnalloc) {
        return aUnalloc - bUnalloc;
      }
      return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
    });
  }, [orders, search, selectedBuyer, selectedMaster]);

  const stats = useMemo(() => {
    const total = orders.length;
    const allocated = orders.filter(o => o.allocatedMaster).length;
    const unallocated = total - allocated;
    const uniqueAllocatedMasters = new Set(orders.map(o => o.allocatedMaster).filter(Boolean)).size;

    return {
      total,
      allocated,
      unallocated,
      uniqueAllocatedMasters
    };
  }, [orders]);

  const handleAssignMaster = async (orderId: string, masterName: string) => {
    if (!canAllocate) {
      alert("Permission Denied: You do not have permission to allocate masters.");
      return;
    }

    const existingOrder = orders.find(o => o.id === orderId);
    const previousMaster = existingOrder?.allocatedMaster || null;

    try {
      setUpdatingId(orderId);
      const cleanMaster = masterName.trim();
      const masterUid = cleanMaster ? await lookupMasterUid(cleanMaster, user) : null;
      const orderRef = doc(db, 'orders', orderId);
      const nowIso = new Date().toISOString();

      await commitQueuedWrite(
        updateDoc(orderRef, {
          allocatedMaster: cleanMaster || null,
          allocatedMasterUid: masterUid,
          updatedAt: nowIso,
          updatedBy: user.email
        })
      );

      if (existingOrder) {
        const updatedOrder: Order = {
          ...existingOrder,
          allocatedMaster: cleanMaster || undefined,
          allocatedMasterUid: masterUid,
          updatedAt: nowIso
        };

        if (isOnline()) {
          await syncAttachmentOrderMetadata(updatedOrder).catch(console.warn);
        }
        await removeMasterNotificationIfReassigned(orderId, previousMaster, cleanMaster).catch(console.warn);
        if (cleanMaster) {
          await upsertMasterRequisitionNotification({
            order: updatedOrder,
            actorUser: user,
            type: 'REQUISITION_ASSIGNED'
          }).catch(console.warn);
        }
      }

      setSaveSuccess(orderId);
      setTimeout(() => setSaveSuccess(null), 2000);
    } catch (err) {
      console.error("Master allocation failed", err);
      alert("Failed to allocate master. Please check your network and permissions.");
    } finally {
      setUpdatingId(null);
    }
  };

  if (!hasMasterAllocationAccess) {
    return (
      <div className="bg-white rounded-3xl border border-rose-200 p-12 text-center shadow-sm max-w-lg mx-auto my-12">
        <div className="w-16 h-16 bg-rose-50 text-rose-600 rounded-2xl flex items-center justify-center mx-auto mb-4">
          <FolderLock size={28} />
        </div>
        <h2 className="text-lg font-black text-slate-900 uppercase tracking-tight">Access Restricted</h2>
        <p className="text-xs text-slate-500 mt-2 font-medium">
          Merchandiser accounts do not have permission to view or access the Master Allocation module.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 rounded-2xl p-5 sm:p-7 text-white shadow-sm relative overflow-hidden flex flex-col md:flex-row md:items-center justify-between gap-4 sm:gap-6">
        <div className="relative z-10 max-w-2xl">
          <p className="text-[11px] font-semibold text-indigo-300 uppercase tracking-widest">
            Sample Operations
          </p>
          <h1 className="text-xl sm:text-2xl md:text-3xl font-bold tracking-tight mt-1">
            Master Allocation
          </h1>
        </div>
      </div>

      {/* Unified Metrics Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white p-4 rounded-xl border border-slate-200 flex items-center gap-3 min-w-0">
          <div className="p-2 bg-slate-100 text-slate-700 rounded-lg shrink-0">
            <Users size={18} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider truncate">Total Samples</p>
            <p className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-0.5">{stats.total}</p>
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 flex items-center gap-3 min-w-0">
          <div className="p-2 bg-emerald-50 text-emerald-700 rounded-lg shrink-0">
            <UserCheck size={18} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider truncate">Allocated</p>
            <p className="text-lg font-bold text-emerald-700 font-mono tabular-nums mt-0.5">{stats.allocated}</p>
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 flex items-center gap-3 min-w-0">
          <div className="p-2 bg-slate-100 text-slate-700 rounded-lg shrink-0">
            <CircleDot size={18} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider truncate">Unallocated</p>
            <p className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-0.5">{stats.unallocated}</p>
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 flex items-center gap-3 min-w-0">
          <div className="p-2 bg-blue-50 text-blue-700 rounded-lg shrink-0">
            <Activity size={18} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider truncate">Ongoing Sewing</p>
            <p className="text-lg font-bold text-blue-700 font-mono tabular-nums mt-0.5">{totalOngoingWorkloadStyles}</p>
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 flex items-center gap-3 min-w-0">
          <div className="p-2 bg-amber-50 text-amber-700 rounded-lg shrink-0">
            <Clock size={18} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider truncate">Pending Queue</p>
            <p className="text-lg font-bold text-amber-700 font-mono tabular-nums mt-0.5">{totalPendingWorkloadStyles}</p>
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 flex items-center gap-3 min-w-0">
          <div className="p-2 bg-indigo-50 text-indigo-700 rounded-lg shrink-0">
            <Award size={18} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider truncate">Active Masters</p>
            <p className="text-lg font-bold text-indigo-700 font-mono tabular-nums mt-0.5">{stats.uniqueAllocatedMasters}</p>
          </div>
        </div>
      </div>

      {/* Master Workload Table + Inline Horizontal Load Bar Chart */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        {/* Controls Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 tracking-tight">
              Master Workload &amp; Load Distribution
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Click any master row to inspect assigned styles or filter the allocation table below.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
            {/* Workload Status Filter */}
            <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg text-xs font-medium text-slate-600 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setWorkloadFilter('ACTIVE')}
                className={`flex-1 sm:flex-initial px-2.5 sm:px-3 py-1.5 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  workloadFilter === 'ACTIVE' ? 'bg-white text-slate-900 shadow-2xs font-semibold' : 'hover:text-slate-900'
                }`}
              >
                Active
              </button>
              <button
                type="button"
                onClick={() => setWorkloadFilter('HAS_ONGOING')}
                className={`flex-1 sm:flex-initial px-2.5 sm:px-3 py-1.5 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  workloadFilter === 'HAS_ONGOING' ? 'bg-white text-slate-900 shadow-2xs font-semibold' : 'hover:text-slate-900'
                }`}
              >
                Ongoing
              </button>
              <button
                type="button"
                onClick={() => setWorkloadFilter('HAS_PENDING')}
                className={`flex-1 sm:flex-initial px-2.5 sm:px-3 py-1.5 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  workloadFilter === 'HAS_PENDING' ? 'bg-white text-slate-900 shadow-2xs font-semibold' : 'hover:text-slate-900'
                }`}
              >
                Pending
              </button>
              <button
                type="button"
                onClick={() => setWorkloadFilter('ALL')}
                className={`flex-1 sm:flex-initial px-2.5 sm:px-3 py-1.5 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  workloadFilter === 'ALL' ? 'bg-white text-slate-900 shadow-2xs font-semibold' : 'hover:text-slate-900'
                }`}
              >
                All {activeStyleMasters.length} Masters
              </button>
            </div>

            {/* Load Basis Toggle */}
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg text-xs font-medium text-slate-600">
              <button
                type="button"
                onClick={() => setLoadMetric('STYLES')}
                className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  loadMetric === 'STYLES' ? 'bg-white text-blue-700 shadow-2xs font-semibold' : 'hover:text-slate-900'
                }`}
              >
                By Styles
              </button>
              <button
                type="button"
                onClick={() => setLoadMetric('PCS')}
                className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  loadMetric === 'PCS' ? 'bg-white text-blue-700 shadow-2xs font-semibold' : 'hover:text-slate-900'
                }`}
              >
                By Volume (Pcs)
              </button>
            </div>

            {/* Sort Toggle */}
            <button
              type="button"
              onClick={() => setWorkloadSort(prev => (prev === 'LOAD' ? 'NAME' : 'LOAD'))}
              className="px-3 py-1.5 border border-slate-200 bg-white hover:bg-slate-50 rounded-lg text-xs font-semibold text-slate-700 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ArrowUpDown size={13} className="text-slate-500" />
              <span>{workloadSort === 'LOAD' ? 'Sort: Highest Load' : 'Sort: Name A–Z'}</span>
            </button>
          </div>
        </div>

        {/* Table + Side-by-Side Horizontal Load Bar Chart */}
        {loading ? (
          <div className="p-6 space-y-3">
            {[0, 1, 2, 3].map(idx => (
              <div key={idx} className="h-11 bg-slate-100 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : displayedMastersWorkload.length === 0 ? (
          <div className="py-14 px-6 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-800">No pattern masters match this workload filter</p>
            <p className="text-xs text-slate-500">
              Switch to &ldquo;All {activeStyleMasters.length} Masters&rdquo; to inspect full team capacity or assign unallocated styles below.
            </p>
            <button
              type="button"
              onClick={() => setWorkloadFilter('ALL')}
              className="mt-2 px-4 py-2 bg-slate-900 text-white rounded-lg text-xs font-semibold hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Show All {activeStyleMasters.length} Masters
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left min-w-[760px]">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
                  <th className="py-3 pl-6 pr-3 w-[24%]">Master</th>
                  <th className="py-3 px-3 text-right w-[10%]">Allocated</th>
                  <th className="py-3 px-3 text-right w-[10%]">Ongoing</th>
                  <th className="py-3 px-3 text-right w-[10%]">Pending</th>
                  <th className="py-3 pl-4 pr-6 w-[46%] border-l border-slate-200">
                    <div className="flex items-center justify-between gap-4">
                      <span>
                        Load ({loadMetric === 'PCS' ? 'Volume Pcs' : 'Styles'})
                      </span>
                      <div className="flex items-center gap-3 normal-case tracking-normal font-medium text-[11px] text-slate-500">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 bg-blue-600 inline-block" aria-hidden="true" />
                          Ongoing
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 bg-sky-300 inline-block" aria-hidden="true" />
                          Pending
                        </span>
                        <span className="font-mono tabular-nums text-slate-400">
                          Max: {maxWorkloadValue.toLocaleString()}
                        </span>
                      </div>
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {displayedMastersWorkload.map((wl) => {
                  const isExpanded = expandedMaster === wl.name;
                  const totalValue = loadMetric === 'PCS' ? wl.totalAllocatedPcs : wl.totalAllocatedCount;
                  const ongoingValue = loadMetric === 'PCS' ? wl.ongoingPcs : wl.ongoingCount;
                  const pendingValue = loadMetric === 'PCS' ? wl.pendingPcs : wl.pendingCount;

                  const ongoingWidthPct = maxWorkloadValue > 0 ? (ongoingValue / maxWorkloadValue) * 100 : 0;
                  const pendingWidthPct = maxWorkloadValue > 0 ? (pendingValue / maxWorkloadValue) * 100 : 0;
                  const totalWidthPct = Math.min(100, ongoingWidthPct + pendingWidthPct);
                  const currentTab = activeWorkloadTabs[wl.name] || (wl.ongoingCount > 0 && wl.pendingCount === 0 ? 'ONGOING' : 'PENDING');
                  const activeItems = currentTab === 'PENDING' ? wl.pendingStyles : wl.ongoingStyles;

                  return (
                    <React.Fragment key={wl.name}>
                      <tr
                        onClick={() => setExpandedMaster(isExpanded ? null : wl.name)}
                        className={`group transition-colors duration-150 cursor-pointer ${
                          isExpanded ? 'bg-blue-50/40' : 'hover:bg-slate-50/90'
                        }`}
                      >
                        {/* Master Name */}
                        <td className="py-2.5 pl-6 pr-3 align-middle">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="text-slate-400 group-hover:text-slate-700 transition-colors shrink-0">
                              {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                            </span>
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 text-xs tracking-tight truncate">
                                {wl.name}
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono tabular-nums truncate">
                                {wl.totalAllocatedPcs.toLocaleString()} pcs
                                {wl.readyToSewCount > 0 ? ` · ${wl.readyToSewCount} ready` : ''}
                              </div>
                            </div>
                          </div>
                        </td>

                        {/* Allocated */}
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900 align-middle">
                          {wl.totalAllocatedCount}
                        </td>

                        {/* Ongoing */}
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-blue-700 align-middle">
                          {wl.ongoingCount}
                        </td>

                        {/* Pending */}
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-700 align-middle">
                          {wl.pendingCount}
                        </td>

                        {/* Inline Horizontal Load Bar (Flush to left axis, directly aligned beside row numbers) */}
                        <td className="py-0 pl-0 pr-6 border-l border-slate-200 align-middle relative">
                          <div className="flex items-center gap-3 w-full h-11">
                            {/* Bar Coordinate Track (0% - 100% shared scale) */}
                            <div className="relative flex-1 h-full flex items-center">
                              {/* Subtle vertical scale gridlines (25%, 50%, 75%) */}
                              <div className="absolute inset-y-0 left-1/4 w-px bg-slate-100 pointer-events-none" aria-hidden="true" />
                              <div className="absolute inset-y-0 left-1/2 w-px bg-slate-100 pointer-events-none" aria-hidden="true" />
                              <div className="absolute inset-y-0 left-3/4 w-px bg-slate-100 pointer-events-none" aria-hidden="true" />

                              {totalValue > 0 && (
                                <div
                                  className="relative z-10 h-9 flex overflow-hidden transition-all duration-200 origin-left group-hover:brightness-95"
                                  style={{ width: `${Math.max(totalWidthPct, 2)}%` }}
                                  title={`${wl.name}: ${wl.ongoingCount} ongoing (${wl.ongoingPcs.toLocaleString()} pcs), ${wl.pendingCount} pending (${wl.pendingPcs.toLocaleString()} pcs)`}
                                >
                                  {ongoingWidthPct > 0 && (
                                    <div
                                      className="h-full bg-blue-600 transition-all duration-200"
                                      style={{
                                        width: `${(ongoingWidthPct / (ongoingWidthPct + pendingWidthPct)) * 100}%`
                                      }}
                                    />
                                  )}
                                  {pendingWidthPct > 0 && (
                                    <div
                                      className="h-full bg-sky-300 transition-all duration-200"
                                      style={{
                                        width: `${(pendingWidthPct / (ongoingWidthPct + pendingWidthPct)) * 100}%`
                                      }}
                                    />
                                  )}
                                </div>
                              )}
                            </div>

                            {/* Fixed-width right-aligned value readout */}
                            <span
                              className={`w-20 text-right text-[11px] font-mono tabular-nums whitespace-nowrap shrink-0 ${
                                totalValue > 0 ? 'font-semibold text-slate-600' : 'font-medium text-slate-400'
                              }`}
                            >
                              {totalValue > 0
                                ? loadMetric === 'PCS'
                                  ? `${totalValue.toLocaleString()} pcs`
                                  : `${totalValue} ${totalValue === 1 ? 'style' : 'styles'}`
                                : 'Free'}
                            </span>
                          </div>
                        </td>
                      </tr>

                      {/* Expandable Style Breakdown Drawer */}
                      {isExpanded && (
                        <tr className="bg-slate-50/70">
                          <td colSpan={5} className="px-6 py-4 border-t border-slate-200/80">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
                              <div className="flex items-center gap-1 bg-slate-200/70 p-1 rounded-lg text-xs font-medium w-fit">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setActiveWorkloadTabs(prev => ({ ...prev, [wl.name]: 'ONGOING' }));
                                  }}
                                  className={`px-3 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                                    currentTab === 'ONGOING'
                                      ? 'bg-white text-blue-700 shadow-2xs font-semibold'
                                      : 'text-slate-600 hover:text-slate-900'
                                  }`}
                                >
                                  Ongoing ({wl.ongoingCount})
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setActiveWorkloadTabs(prev => ({ ...prev, [wl.name]: 'PENDING' }));
                                  }}
                                  className={`px-3 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                                    currentTab === 'PENDING'
                                      ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                                      : 'text-slate-600 hover:text-slate-900'
                                  }`}
                                >
                                  Pending ({wl.pendingCount})
                                </button>
                              </div>

                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedMaster(prev => (prev === wl.name ? '' : wl.name));
                                }}
                                className="px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 flex items-center gap-1.5 transition-colors cursor-pointer w-fit whitespace-nowrap"
                              >
                                <Filter size={12} />
                                <span>
                                  {selectedMaster === wl.name
                                    ? 'Clear Table Filter'
                                    : `Filter Allocation Table by ${wl.name}`}
                                </span>
                              </button>
                            </div>

                            {activeItems.length === 0 ? (
                              <p className="text-xs text-slate-500 py-2">
                                No {currentTab.toLowerCase()} styles currently assigned to {wl.name}.
                              </p>
                            ) : (
                              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                                {activeItems.map(st => (
                                  <div
                                    key={st.id}
                                    className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-3"
                                  >
                                    <div className="min-w-0">
                                      <div className="font-mono font-bold text-xs text-slate-900 truncate">
                                        {st.styleCode}
                                      </div>
                                      <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                        {st.buyer} · PO {st.referenceNumber || st.poNumber}
                                      </div>
                                    </div>
                                    <div className="text-right shrink-0">
                                      <div className="font-mono tabular-nums font-bold text-xs text-slate-900">
                                        {st.targetQty.toLocaleString()} pcs
                                      </div>
                                      <div className={`text-[10px] font-semibold mt-0.5 ${
                                        currentTab === 'ONGOING' ? 'text-blue-700' : 'text-amber-700'
                                      }`}>
                                        {currentTab === 'ONGOING' ? 'In Sewing' : 'Pending'}
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-200 bg-slate-50 text-xs font-bold text-slate-800">
                  <td className="py-3 pl-6 pr-3">
                    Total ({displayedMastersWorkload.length} {displayedMastersWorkload.length === 1 ? 'Master' : 'Masters'})
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">
                    {displayedMastersWorkload.reduce((s, w) => s + w.totalAllocatedCount, 0)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-blue-700">
                    {displayedMastersWorkload.reduce((s, w) => s + w.ongoingCount, 0)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                    {displayedMastersWorkload.reduce((s, w) => s + w.pendingCount, 0)}
                  </td>
                  <td className="py-3 pl-4 pr-6 border-l border-slate-200 font-mono tabular-nums text-slate-600 font-semibold">
                    {displayedMastersWorkload.reduce((s, w) => s + w.totalAllocatedPcs, 0).toLocaleString()} total pcs
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Main Filter and Allocation Workspace */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
        {/* Controls Bar */}
        <div className="p-4 sm:p-6 border-b border-slate-100 bg-slate-50/50 flex flex-col md:flex-row gap-4 justify-between items-stretch md:items-center">
          <div className="flex items-center gap-2">
            <SlidersHorizontal size={16} className="text-slate-500" />
            <h3 className="text-sm font-black text-slate-800 uppercase tracking-wider">
              Allocation Dashboard
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:flex sm:flex-wrap gap-2.5 sm:gap-3">
            {/* Search Input */}
            <div className="relative sm:min-w-[200px] sm:flex-1 md:flex-initial">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
              <input
                type="text"
                placeholder="Style, PO, Buyer..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-4 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-indigo-600 outline-none shadow-xs text-slate-800"
              />
            </div>

            {/* Buyer Selector */}
            <select
              value={selectedBuyer}
              onChange={(e) => setSelectedBuyer(e.target.value)}
              className="w-full sm:w-auto bg-white border border-slate-200 px-3 py-2 rounded-xl text-xs font-semibold text-slate-700 outline-none focus:ring-2 focus:ring-indigo-600 cursor-pointer"
            >
              <option value="">All Buyers</option>
              {buyers.map(b => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>

            {/* Master Assignment Status Selector */}
            <select
              value={selectedMaster}
              onChange={(e) => setSelectedMaster(e.target.value)}
              className="w-full sm:w-auto bg-white border border-slate-200 px-3 py-2 rounded-xl text-xs font-semibold text-slate-700 outline-none focus:ring-2 focus:ring-indigo-600 cursor-pointer"
            >
              <option value="">All Master Allocations</option>
              <option value="UNALLOCATED">⚠️ Unallocated Styles</option>
              {activeStyleMasters.map(m => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Desktop Table View */}
        {loading ? (
          <div className="py-20 flex flex-col items-center justify-center space-y-4">
            <div className="w-12 h-12 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin"></div>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Loading Sample Database...</p>
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="py-20 text-center max-w-md mx-auto space-y-3">
            <div className="w-16 h-16 bg-slate-50 rounded-2xl flex items-center justify-center mx-auto text-slate-400 border border-dashed border-slate-200">
              <Search size={24} />
            </div>
            <h4 className="text-sm font-bold text-slate-800 uppercase tracking-tight">No style codes match filters</h4>
            <p className="text-xs text-slate-500 font-medium">Try resetting your active search keywords or dropdown selections.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/70 border-b border-slate-100 text-[10px] font-black text-slate-400 uppercase tracking-widest">
                  <th className="py-4 px-6">Style Code</th>
                  <th className="py-4 px-6">Buyer</th>
                  <th className="py-4 px-6">PO Number</th>
                  <th className="py-4 px-6">Sample Type</th>
                  <th className="py-4 px-6 text-right">Target Volume</th>
                  <th className="py-4 px-6">SMV & Manpower</th>
                  <th className="py-4 px-6">Efficiency</th>
                  <th className="py-4 px-6">Master Assignment</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredOrders.map((order) => {
                  const isUpdating = updatingId === order.id;
                  const isSuccess = saveSuccess === order.id;

                  return (
                    <tr 
                      key={order.id} 
                      className="hover:bg-slate-50/50 transition-colors duration-150 group"
                    >
                      {/* Style Code */}
                      <td className="py-4 px-6">
                        <div className="font-bold text-slate-900 group-hover:text-indigo-600 transition-colors">
                          {order.styleCode}
                        </div>
                      </td>

                      {/* Buyer */}
                      <td className="py-4 px-6 font-medium text-slate-600">{order.buyer}</td>

                      {/* PO Number */}
                      <td className="py-4 px-6 font-mono font-medium text-slate-500">{order.poNumber}</td>

                      {/* Sample Type */}
                      <td className="py-4 px-6">
                        {(() => {
                          const typeLower = (order.sampleType || order.requestType || '').trim().toLowerCase();
                          const isCons = typeLower === 'consumption' || typeLower.includes('cad') || typeLower.includes('yds');
                          return isCons ? (
                            <span className="px-2.5 py-1 rounded-lg bg-cyan-100 text-cyan-950 border border-cyan-300 text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1 shadow-2xs">
                              📊 CAD Consumption
                            </span>
                          ) : (
                            <span className="px-2.5 py-1 rounded-lg bg-purple-100 text-purple-950 border border-purple-300 text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1 shadow-2xs">
                              👕 Physical ({order.sampleType || 'Sample'})
                            </span>
                          );
                        })()}
                      </td>

                      {/* Target Volume */}
                      <td className="py-4 px-6 text-right font-mono font-bold text-slate-900">
                        {order.targetQty.toLocaleString()} pcs
                      </td>

                      {/* SMV & Manpower */}
                      <td className="py-4 px-6">
                        {canEditSmvAndManpower ? (
                          <button
                            type="button"
                            onClick={() => openSmvModal(order)}
                            className="text-left group/btn hover:bg-indigo-50 p-2 rounded-xl transition-colors cursor-pointer border border-transparent hover:border-indigo-100"
                            title="Configure SMV & Manpower"
                          >
                            <div className="font-mono text-xs font-bold text-slate-800">
                              SMV: {order.smv !== undefined && order.smv !== null ? `${order.smv}m` : '—'}
                            </div>
                            <div className="font-mono text-[10px] text-slate-500 mt-0.5">
                              MP: {order.manpower !== undefined && order.manpower !== null ? `${order.manpower} op.` : '—'}
                            </div>
                          </button>
                        ) : (
                          <div
                            className="text-left p-2 rounded-xl bg-slate-50/70 border border-slate-200/70"
                            title="View only — IE or Admin access required to set SMV & Manpower"
                          >
                            <div className="font-mono text-xs font-bold text-slate-700 flex items-center gap-1.5">
                              <FolderLock size={11} className="text-slate-400 shrink-0" />
                              <span>SMV: {order.smv !== undefined && order.smv !== null ? `${order.smv}m` : '—'}</span>
                            </div>
                            <div className="font-mono text-[10px] text-slate-500 mt-0.5 pl-4">
                              MP: {order.manpower !== undefined && order.manpower !== null ? `${order.manpower} op.` : '—'}
                            </div>
                          </div>
                        )}
                      </td>

                      {/* Efficiency */}
                      <td className="py-4 px-6">
                        {(() => {
                          const eff = calculateEfficiency(order);
                          if (eff === null) {
                            return canEditSmvAndManpower ? (
                              <button
                                type="button"
                                onClick={() => openSmvModal(order)}
                                className="text-[10px] font-bold text-indigo-600 hover:underline cursor-pointer"
                              >
                                + Set Params
                              </button>
                            ) : (
                              <span className="text-xs font-mono text-slate-400">—</span>
                            );
                          }
                          const colorClass = eff >= 85 
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-200' 
                            : eff >= 70 
                              ? 'bg-indigo-100 text-indigo-800 border-indigo-200' 
                              : 'bg-amber-100 text-amber-800 border-amber-200';
                          return (
                            <span className={`px-2.5 py-1 rounded-lg text-xs font-mono font-black border inline-block ${colorClass}`}>
                              {eff}%
                            </span>
                          );
                        })()}
                      </td>

                      {/* Master Assignment */}
                      <td className="py-4 px-6">
                        <div className="flex items-center gap-2 max-w-[240px]">
                          {canAllocate ? (
                            <div className="relative flex-1">
                              <select
                                disabled={isUpdating}
                                value={order.allocatedMaster || ''}
                                onChange={(e) => handleAssignMaster(order.id, e.target.value)}
                                className={`w-full py-1.5 pl-3 pr-8 rounded-lg border text-xs font-semibold appearance-none cursor-pointer outline-none transition-all duration-200 ${
                                  order.allocatedMaster 
                                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800 focus:ring-2 focus:ring-emerald-400' 
                                    : 'bg-amber-50/60 border-amber-200/80 text-amber-800 focus:ring-2 focus:ring-amber-400'
                                }`}
                                style={{
                                  backgroundImage: `url("data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2020%2020%22%20fill%3D%22none%22%3E%3Cpath%20d%3D%22M7%209l3%203%203-3%22%20stroke%3D%22%23475569%22%20stroke-width%3D%221.5%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%2F%3E%3C%2Fsvg%3E")`,
                                  backgroundSize: '16px 16px',
                                  backgroundPosition: 'right 8px center',
                                  backgroundRepeat: 'no-repeat'
                                }}
                              >
                                <option value="" className="text-slate-500 font-semibold bg-white">
                                  ⚠️ Unallocated (Click to Assign)
                                </option>
                                {activeStyleMasters.map((master) => {
                                  const wl = masterWorkloadMap[master];
                                  const pCount = wl?.pendingCount || 0;
                                  const oCount = wl?.ongoingCount || 0;
                                  return (
                                    <option 
                                      key={master} 
                                      value={master}
                                      className="bg-white text-slate-800 font-semibold"
                                    >
                                      👑 {master} — ⏳ {pCount} Pending | ⚡ {oCount} Ongoing
                                    </option>
                                  );
                                })}
                              </select>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2 w-full py-1.5 px-3 bg-slate-50 border border-slate-200/80 rounded-lg text-xs font-semibold text-slate-500">
                              <FolderLock size={12} className="shrink-0 text-slate-400" />
                              <span className="truncate">
                                {order.allocatedMaster || 'Unallocated'}
                              </span>
                            </div>
                          )}

                          {/* Save Status Indicators */}
                          <div className="w-5 h-5 flex items-center justify-center shrink-0">
                            {isUpdating && (
                              <div className="w-3.5 h-3.5 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
                            )}
                            {isSuccess && (
                              <CheckCircle2 size={16} className="text-emerald-500 animate-in zoom-in duration-300" />
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* SMV & Efficiency Configuration Modal */}
      <AnimatePresence>
        {editingOrderModal && canEditSmvAndManpower && (
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl p-6 max-w-lg w-full border border-slate-200 shadow-2xl space-y-6"
            >
              <div className="flex justify-between items-center pb-4 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <Calculator className="text-indigo-600" size={20} />
                  <div>
                    <h3 className="text-base font-black text-slate-900 uppercase tracking-tight">Style Efficiency Parameters</h3>
                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">Style: {editingOrderModal.styleCode} • PO: {editingOrderModal.poNumber}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingOrderModal(null)}
                  className="text-slate-400 hover:text-slate-600 p-1.5 hover:bg-slate-100 rounded-lg transition-all cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleSaveSmvDetails} className="space-y-4">
                {smvError && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700 flex items-center gap-2">
                    <AlertCircle size={15} className="shrink-0" />
                    <span>{smvError}</span>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="data-label text-slate-600">SMV (Mins / Piece)</label>
                    <input
                      required
                      type="number"
                      step="0.01"
                      min="0.01"
                      placeholder="e.g. 12.5"
                      value={editSmv}
                      onChange={e => setEditSmv(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm font-mono font-bold outline-none focus:ring-2 focus:ring-indigo-600"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="data-label text-slate-600">Manpower (Operators)</label>
                    <input
                      required
                      type="number"
                      step="0.01"
                      min="0.01"
                      placeholder="e.g. 24.5"
                      value={editManpower}
                      onChange={e => setEditManpower(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm font-mono font-bold outline-none focus:ring-2 focus:ring-indigo-600"
                    />
                  </div>
                </div>



                <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setEditingOrderModal(null)}
                    className="px-4 py-2 text-xs font-bold text-slate-500 hover:text-slate-700 uppercase tracking-widest cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingSmv}
                    className="bg-indigo-600 hover:bg-slate-900 text-white px-6 py-2.5 rounded-xl text-xs font-black uppercase tracking-widest flex items-center gap-2 transition-all shadow-md cursor-pointer"
                  >
                    {isSavingSmv ? 'Saving...' : 'Save & Calculate'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

    </div>
  );
}
