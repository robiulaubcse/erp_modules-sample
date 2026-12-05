import React, { useState, useEffect, useRef, useMemo } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db, OperationType, handleFirestoreError } from '../lib/firebase';
import { Order, CutPlan, Roll, User, OrderTrims, KAM_LIST } from '../types';
import {
  Search,
  TrendingUp,
  Calendar,
  Package,
  Scissors,
  CheckCircle,
  Clock,
  ChevronRight,
  ArrowLeft,
  QrCode,
  ShoppingBag,
  Activity,
  UserCheck,
  Shirt,
  Camera,
  CameraOff,
  Filter,
  X,
  ArrowRight,
  Pencil,
  Shield,
  SlidersHorizontal
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import SewingIcon from './SewingIcon';
import WashIcon from './WashIcon';
import FinishingIcon from './FinishingIcon';
import QRCodeCameraScanner from './QRCodeCameraScanner';
import AdminStageTimeModal, { StageType } from './AdminStageTimeModal';
import { useDynamicMasters } from '../lib/masterSync';
import { hasIssueLineForStyle, normalizeStyleKey } from '../lib/sharedRollHelpers';
import {
  calculatePlanSewingTimeStats,
  formatCompactSewingDuration
} from '../lib/sewingTimeHelpers';

const formatProcessTime = (isoString?: string) => {
  if (!isoString) return null;
  const d = new Date(isoString);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  });
};

const formatProcessDuration = (startIso?: string, endIso?: string) => {
  if (!startIso || !endIso) return null;
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  if (isNaN(start) || isNaN(end) || end < start) return null;
  const diffMinutes = Math.round((end - start) / 60000);
  if (diffMinutes < 60) return `${diffMinutes}m`;
  const hrs = Math.floor(diffMinutes / 60);
  const mins = diffMinutes % 60;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
};

const SELECT_CHEVRON_BG =
  "bg-[url('data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2020%2020%22%20fill%3D%22none%22%3E%3Cpath%20d%3D%22M7%209l3%203%203-3%22%20stroke%3D%22%2364748B%22%20stroke-width%3D%221.5%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%2F%3E%3C%2Fsvg%3E')] bg-[size:16px_16px] bg-[position:right_10px_center] bg-no-repeat";

export default function TrackingDashboard({
  user,
  onNavigate
}: {
  user: User;
  onNavigate?: (tab: any, context?: { styleCode?: string; planId?: string }) => void;
}) {
  const { masterNames: dynamicMasterNames } = useDynamicMasters(user);
  const [orders, setOrders] = useState<Order[]>([]);
  const [cutPlans, setCutPlans] = useState<CutPlan[]>([]);
  const [rolls, setRolls] = useState<Roll[]>([]);
  const [trims, setTrims] = useState<OrderTrims[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedKam, setSelectedKam] = useState('');
  const [selectedBuyer, setSelectedBuyer] = useState('');
  const [selectedMaster, setSelectedMaster] = useState('');
  const [selectedStyleId, setSelectedStyleId] = useState<string | null>(null);
  const [activeBatchHighlight, setActiveBatchHighlight] = useState<string | null>(null);
  const [qrCodeInput, setQrCodeInput] = useState('');
  const [scanMessage, setScanMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [showScanner, setShowScanner] = useState(false);
  const [trackedItem, setTrackedItem] = useState<{ type: 'batch' | 'style'; data: CutPlan | Order; order?: Order } | null>(null);
  const [activePopupTab, setActivePopupTab] = useState<'summary' | 'details' | 'trims' | 'rolls' | 'marker'>('summary');
  const isAdmin = Boolean(user?.roles?.includes('ADMIN') || user?.rolePreset === 'IE');
  const [adminEditPlan, setAdminEditPlan] = useState<{ plan: CutPlan; stage: StageType } | null>(null);

  // Day-wise filter state
  const [dateFilterType, setDateFilterType] = useState<'all' | 'today' | 'yesterday' | 'specific'>('all');
  const [customFilterStartDate, setCustomFilterStartDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [customFilterEndDate, setCustomFilterEndDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [filterTarget, setFilterTarget] = useState<'activity' | 'delivery' | 'created'>('activity');

  const qrCodeInputRef = useRef<HTMLInputElement>(null);
  const inspectorRef = useRef<HTMLDivElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  // Load Firestore data in real-time
  useEffect(() => {
    const unsubOrders = onSnapshot(
      collection(db, 'orders'),
      (snapshot) => {
        setOrders(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'orders')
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
      (snapshot) => {
        setRolls(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Roll)));
        setLoading(false);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'rolls');
        setLoading(false);
      }
    );

    const unsubTrims = onSnapshot(
      collection(db, 'trims'),
      (snapshot) => {
        setTrims(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as OrderTrims)));
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'trims');
      }
    );

    return () => {
      unsubOrders();
      unsubPlans();
      unsubRolls();
      unsubTrims();
    };
  }, []);

  // Close scanner or tracked item details popup when ESC is pressed
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Esc') {
        if (trackedItem) {
          setTrackedItem(null);
          return;
        }
        if (showScanner) {
          setShowScanner(false);
          return;
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [trackedItem, showScanner]);

  // Initialize and unlock AudioContext on user gesture
  useEffect(() => {
    const unlockAudio = () => {
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx && !audioCtxRef.current) {
          audioCtxRef.current = new AudioCtx();
        }
      } catch (e) {
        console.warn("Audio unlock gesture failed:", e);
      }
      window.removeEventListener('click', unlockAudio);
    };
    window.addEventListener('click', unlockAudio, { passive: true });
    return () => window.removeEventListener('click', unlockAudio);
  }, []);

  const playSuccessSound = () => {
    try {
      if (!audioCtxRef.current) {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (!ctx) return;
      if (ctx.state === 'suspended') ctx.resume();

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.frequency.setValueAtTime(1100, ctx.currentTime);
      gain.gain.setValueAtTime(0.1, ctx.currentTime);
      osc.start();
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.15);
      osc.stop(ctx.currentTime + 0.15);
    } catch (e) {
      console.warn("Audio feedback failed:", e);
    }
  };

  const playErrorSound = () => {
    try {
      if (!audioCtxRef.current) {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (!ctx) return;
      if (ctx.state === 'suspended') ctx.resume();

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(150, ctx.currentTime);
      gain.gain.setValueAtTime(0.1, ctx.currentTime);
      osc.start();
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.3);
      osc.stop(ctx.currentTime + 0.3);
    } catch (e) {
      console.warn("Audio feedback failed:", e);
    }
  };

  const handleSelectStyle = (orderId: string) => {
    setSelectedStyleId(orderId);
    setActiveBatchHighlight(null);
    if (window.innerWidth < 1024) {
      setTimeout(() => {
        inspectorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
    }
  };

  // QR Code scanning / fast search
  const handleQRCodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanQRCode = qrCodeInput.trim().toUpperCase();
    if (!cleanQRCode) return;

    const matchedPlan = cutPlans.find(plan => plan.mrnNo.trim().toUpperCase() === cleanQRCode);
    if (matchedPlan) {
      const matchedOrder = orders.find(o => o.id === matchedPlan.orderId);
      setSelectedStyleId(matchedPlan.orderId);
      setActiveBatchHighlight(matchedPlan.id);
      playSuccessSound();
      setScanMessage({ text: `Found Batch Card: ${matchedPlan.mrnNo}`, type: 'success' });
      setTrackedItem({ type: 'batch', data: matchedPlan, order: matchedOrder });
      setActivePopupTab('summary');
      setQrCodeInput('');
      setTimeout(() => setScanMessage(null), 4000);
      return;
    }

    const matchedOrder = orders.find(o =>
      o.styleCode.trim().toUpperCase() === cleanQRCode ||
      o.poNumber.trim().toUpperCase() === cleanQRCode ||
      o.referenceNumber?.trim().toUpperCase() === cleanQRCode
    );
    if (matchedOrder) {
      setSelectedStyleId(matchedOrder.id);
      setActiveBatchHighlight(null);
      playSuccessSound();
      setScanMessage({ text: `Found Style: ${matchedOrder.styleCode}`, type: 'success' });
      setTrackedItem({ type: 'style', data: matchedOrder });
      setActivePopupTab('summary');
      setQrCodeInput('');
      setTimeout(() => setScanMessage(null), 4000);
      return;
    }

    playErrorSound();
    setScanMessage({ text: `No Style or Batch matching QR Code "${cleanQRCode}" found.`, type: 'error' });
    setTimeout(() => setScanMessage(null), 4000);
  };

  // Camera QR Code scan handler
  const handleCameraScanSuccess = (decodedText: string) => {
    const cleanQRCode = decodedText.trim().toUpperCase();
    if (!cleanQRCode) return;

    const matchedPlan = cutPlans.find(plan => plan.mrnNo.trim().toUpperCase() === cleanQRCode);
    if (matchedPlan) {
      const matchedOrder = orders.find(o => o.id === matchedPlan.orderId);
      setSelectedStyleId(matchedPlan.orderId);
      setActiveBatchHighlight(matchedPlan.id);
      playSuccessSound();
      setScanMessage({ text: `Camera Scanned Batch: ${matchedPlan.mrnNo}`, type: 'success' });
      setTrackedItem({ type: 'batch', data: matchedPlan, order: matchedOrder });
      setActivePopupTab('summary');
      setShowScanner(false);
      setTimeout(() => setScanMessage(null), 4000);
      return;
    }

    const matchedOrder = orders.find(o =>
      o.styleCode.trim().toUpperCase() === cleanQRCode ||
      o.poNumber.trim().toUpperCase() === cleanQRCode ||
      o.referenceNumber?.trim().toUpperCase() === cleanQRCode
    );
    if (matchedOrder) {
      setSelectedStyleId(matchedOrder.id);
      setActiveBatchHighlight(null);
      playSuccessSound();
      setScanMessage({ text: `Camera Scanned Style: ${matchedOrder.styleCode}`, type: 'success' });
      setTrackedItem({ type: 'style', data: matchedOrder });
      setActivePopupTab('summary');
      setShowScanner(false);
      setTimeout(() => setScanMessage(null), 4000);
      return;
    }

    playErrorSound();
    setScanMessage({ text: `No Style or Batch matching scanned QR Code "${cleanQRCode}" found.`, type: 'error' });
    setTimeout(() => setScanMessage(null), 4000);
  };

  // Get local date string YYYY-MM-DD
  const getLocalDateStr = (d: Date) => {
    const offset = d.getTimezoneOffset();
    const localDate = new Date(d.getTime() - (offset * 60 * 1000));
    return localDate.toISOString().slice(0, 10);
  };

  const getTodayStr = () => getLocalDateStr(new Date());
  const getYesterdayStr = () => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return getLocalDateStr(d);
  };

  const getFilterRange = () => {
    if (dateFilterType === 'all') return null;
    if (dateFilterType === 'today') {
      const today = getTodayStr();
      return { start: today, end: today };
    }
    if (dateFilterType === 'yesterday') {
      const yesterday = getYesterdayStr();
      return { start: yesterday, end: yesterday };
    }
    return { start: customFilterStartDate, end: customFilterEndDate };
  };

  const activeRange = getFilterRange();

  const isDateInRange = (dateStr: string | null | undefined) => {
    if (!activeRange) return true;
    if (!dateStr) return false;
    const d = dateStr.slice(0, 10);
    const { start, end } = activeRange;
    if (start && d < start) return false;
    if (end && d > end) return false;
    return true;
  };

  // Filtered orders list based on date filter
  const dateFilteredOrders = orders.filter(order => {
    if (!activeRange) return true;
    if (filterTarget === 'delivery') {
      return isDateInRange(order.deliveryDate);
    }
    if (filterTarget === 'created') {
      return isDateInRange(order.createdAt);
    }
    if (filterTarget === 'activity') {
      const stylePlans = cutPlans.filter(p => p.orderId === order.id);
      const hasCuttingActivity = stylePlans.some(p => p.status === 'COMPLETED' && isDateInRange(p.completedAt || p.createdAt));
      const hasSewingActivity = stylePlans.some(p => p.sewingStatus === 'COMPLETED' && isDateInRange(p.sewingCompletedAt));
      const hasWashActivity = stylePlans.some(p => p.washStatus === 'COMPLETED' && isDateInRange(p.washCompletedAt));
      const hasFinishingActivity = stylePlans.some(p => p.finishingStatus === 'COMPLETED' && isDateInRange(p.finishingCompletedAt));
      return hasCuttingActivity || hasSewingActivity || hasWashActivity || hasFinishingActivity;
    }
    return true;
  });

  // Compute derived values for each filtered order
  const orderTrackings = dateFilteredOrders.map(order => {
    const stylePlans = cutPlans.filter(p => p.orderId === order.id);
    const planRollIds = new Set(stylePlans.flatMap(p => p.rollIds || []));
    const styleKey = normalizeStyleKey(order.styleCode);
    const styleRolls = rolls.filter(r =>
      r.orderId === order.id ||
      (styleKey && normalizeStyleKey(r.styleCode) === styleKey) ||
      (r.isShared && hasIssueLineForStyle(r, order.styleCode, rolls)) ||
      planRollIds.has(r.id)
    );

    const plannedQty = stylePlans.reduce((acc, curr) => acc + (curr.totalPlannedPcs || 0), 0);
    const totalRolls = styleRolls.length;
    const issuedRolls = styleRolls.filter(r =>
      r.status === 'ISSUED' ||
      r.status === 'CUT' ||
      (r.isShared && hasIssueLineForStyle(r, order.styleCode, rolls))
    ).length;

    const totalBatches = stylePlans.length;
    const completedCuttingBatches = stylePlans.filter(p => p.status === 'COMPLETED').length;
    const completedSewingBatches = stylePlans.filter(p => p.sewingStatus === 'COMPLETED').length;
    const completedWashBatches = stylePlans.filter(p => p.washStatus === 'COMPLETED').length;
    const completedFinishingBatches = stylePlans.filter(p => p.finishingStatus === 'COMPLETED').length;

    const cutPcs = stylePlans
      .filter(p => {
        if (p.status !== 'COMPLETED') return false;
        if (activeRange && filterTarget === 'activity') {
          return isDateInRange(p.completedAt || p.createdAt);
        }
        return true;
      })
      .reduce((acc, curr) => acc + (curr.totalPlannedPcs || 0), 0);

    const sewingPcs = stylePlans
      .filter(p => {
        if (p.sewingStatus !== 'COMPLETED') return false;
        if (activeRange && filterTarget === 'activity') {
          return isDateInRange(p.sewingCompletedAt);
        }
        return true;
      })
      .reduce((acc, curr) => acc + (curr.totalPlannedPcs || 0), 0);

    const washPcs = stylePlans
      .filter(p => {
        if (p.washStatus !== 'COMPLETED') return false;
        if (activeRange && filterTarget === 'activity') {
          return isDateInRange(p.washCompletedAt);
        }
        return true;
      })
      .reduce((acc, curr) => acc + (curr.totalPlannedPcs || 0), 0);

    const finishingPcs = stylePlans
      .filter(p => {
        if (p.finishingStatus !== 'COMPLETED') return false;
        if (activeRange && filterTarget === 'activity') {
          return isDateInRange(p.finishingCompletedAt);
        }
        return true;
      })
      .reduce((acc, curr) => acc + (curr.totalPlannedPcs || 0), 0);

    return {
      order,
      plannedQty,
      totalRolls,
      issuedRolls,
      totalBatches,
      completedCuttingBatches,
      completedSewingBatches,
      completedWashBatches,
      completedFinishingBatches,
      cutPcs,
      sewingPcs,
      washPcs,
      finishingPcs,
    };
  });

  // Available KAMs list
  const availableKams = useMemo(() => {
    const byKey = new Map<string, string>();
    KAM_LIST.forEach(k => {
      byKey.set(k.toLowerCase(), k);
    });
    orders.forEach(o => {
      const clean = o.kam?.trim();
      if (clean) {
        const key = clean.toLowerCase();
        if (!byKey.has(key)) {
          byKey.set(key, clean);
        }
      }
    });
    return Array.from(byKey.values());
  }, [orders]);

  // Available Buyers list
  const availableBuyers = useMemo(() => {
    const byKey = new Map<string, string>();
    orders.forEach(o => {
      const clean = o.buyer?.trim();
      if (clean) {
        const key = clean.toLowerCase();
        if (!byKey.has(key)) {
          byKey.set(key, clean);
        }
      }
    });
    return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b));
  }, [orders]);

  // Available Masters list
  const availableMasters = useMemo(() => {
    const set = new Set<string>();
    dynamicMasterNames.forEach(m => {
      if (m?.trim()) set.add(m.trim());
    });
    orders.forEach(o => {
      if (o.allocatedMaster?.trim()) {
        set.add(o.allocatedMaster.trim());
      }
    });
    return Array.from(set).filter(Boolean).sort();
  }, [orders, dynamicMasterNames]);

  // Available Styles for dropdown
  const availableStylesForDropdown = useMemo(() => {
    let orderPool = orders.filter(o => o.styleCode);
    if (selectedKam) {
      if (selectedKam === '__UNASSIGNED_KAM__') {
        orderPool = orderPool.filter(o => !o.kam || !o.kam.trim());
      } else {
        const targetKam = selectedKam.trim().toLowerCase();
        orderPool = orderPool.filter(o => o.kam?.trim().toLowerCase() === targetKam);
      }
    }
    if (selectedBuyer) {
      if (selectedBuyer === '__UNSPECIFIED__') {
        orderPool = orderPool.filter(o => !o.buyer || !o.buyer.trim());
      } else {
        const targetBuyer = selectedBuyer.trim().toLowerCase();
        orderPool = orderPool.filter(o => o.buyer?.trim().toLowerCase() === targetBuyer);
      }
    }
    if (selectedMaster) {
      if (selectedMaster === '__UNASSIGNED__') {
        orderPool = orderPool.filter(o => !o.allocatedMaster || !o.allocatedMaster.trim());
      } else {
        orderPool = orderPool.filter(o => o.allocatedMaster?.trim() === selectedMaster);
      }
    }
    return Array.from(new Map<string, Order>(orderPool.map(o => [o.styleCode, o])).values())
      .sort((a, b) => a.styleCode.localeCompare(b.styleCode));
  }, [orders, selectedKam, selectedBuyer, selectedMaster]);

  // Filter applied on top of date filtered list
  const filteredTrackings = orderTrackings.filter(item => {
    if (selectedKam) {
      if (selectedKam === '__UNASSIGNED_KAM__') {
        if (item.order.kam && item.order.kam.trim() !== '') return false;
      } else {
        if ((item.order.kam?.trim().toLowerCase() || '') !== selectedKam.trim().toLowerCase()) return false;
      }
    }

    if (selectedBuyer) {
      if (selectedBuyer === '__UNSPECIFIED__') {
        if (item.order.buyer && item.order.buyer.trim() !== '') return false;
      } else {
        if ((item.order.buyer?.trim().toLowerCase() || '') !== selectedBuyer.trim().toLowerCase()) return false;
      }
    }

    if (selectedMaster) {
      if (selectedMaster === '__UNASSIGNED__') {
        if (item.order.allocatedMaster && item.order.allocatedMaster.trim() !== '') return false;
      } else {
        if (item.order.allocatedMaster?.trim() !== selectedMaster) return false;
      }
    }

    if (searchTerm) {
      if (item.order.styleCode.toLowerCase() !== searchTerm.toLowerCase()) return false;
    }

    return true;
  });

  // Efficiency calculation helper (respects sewing break exclusion helper)
  const calculateOrderEfficiency = (order: Order) => {
    const smv = Number(order.smv) || 0;
    const pcs = Number(order.targetQty) || 0;
    const manpower = Number(order.manpower) || 0;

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

  // Compute aggregate stats from filteredTrackings
  const totalOrders = filteredTrackings.length;
  const totalTargetQty = filteredTrackings.reduce((acc, t) => acc + (t.order.targetQty || 0), 0);
  const completedCuttingPcs = filteredTrackings.reduce((acc, t) => acc + t.cutPcs, 0);
  const completedSewingPcs = filteredTrackings.reduce((acc, t) => acc + t.sewingPcs, 0);
  const completedWashPcs = filteredTrackings.reduce((acc, t) => acc + t.washPcs, 0);
  const completedFinishingPcs = filteredTrackings.reduce((acc, t) => acc + t.finishingPcs, 0);
  const totalPlannedQty = filteredTrackings.reduce((acc, t) => acc + t.plannedQty, 0);

  const validEfficiencies = filteredTrackings
    .map(t => calculateOrderEfficiency(t.order))
    .filter((eff): eff is number => eff !== null);
  const averageEfficiency = validEfficiencies.length > 0
    ? Number((validEfficiencies.reduce((a, b) => a + b, 0) / validEfficiencies.length).toFixed(1))
    : 0;

  const selectedTracking = orderTrackings.find(t => t.order.id === selectedStyleId);
  const selectedStylePlans = cutPlans.filter(p => p.orderId === selectedStyleId);

  const activeFilterSummary = [
    selectedKam ? (selectedKam === '__UNASSIGNED_KAM__' ? 'No KAM' : selectedKam) : '',
    selectedBuyer ? (selectedBuyer === '__UNSPECIFIED__' ? 'Unspecified' : selectedBuyer) : '',
    selectedMaster ? (selectedMaster === '__UNASSIGNED__' ? 'Unallocated' : selectedMaster) : ''
  ].filter(Boolean).join(' · ');

  const pctOfTarget = (pcs: number) =>
    totalTargetQty > 0 ? Math.min(100, Math.round((pcs / totalTargetQty) * 100)) : 0;

  return (
    <div className="space-y-5">
      {/* 1. Command Header & Quick QR Lookup */}
      <section className="bg-slate-900 text-white rounded-2xl border border-slate-800 p-4 sm:p-6 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2.5">
              <div className="p-2 bg-indigo-500/15 border border-indigo-400/25 text-indigo-300 rounded-xl shrink-0">
                <Activity size={18} />
              </div>
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-white">
                Live Production Tracking
              </h1>
            </div>
            <p className="text-xs text-slate-400 pl-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
              <span>{totalOrders} active styles</span>
              <span aria-hidden="true">·</span>
              <span>{totalTargetQty.toLocaleString()} target pcs</span>
              <span aria-hidden="true">·</span>
              <span>{totalPlannedQty.toLocaleString()} planned pcs</span>
              {activeFilterSummary && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-indigo-300 font-medium">{activeFilterSummary}</span>
                </>
              )}
            </p>
          </div>

          {/* QR Scan & Quick Find Bar */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full lg:max-w-xl">
            <form onSubmit={handleQRCodeSubmit} className="relative flex-1 min-w-0">
              <QrCode className="absolute left-3.5 top-1/2 -translate-y-1/2 text-indigo-400 pointer-events-none" size={16} />
              <input
                ref={qrCodeInputRef}
                type="text"
                placeholder="Scan or enter BDL / MRN / Style Code..."
                value={qrCodeInput}
                onChange={(e) => setQrCodeInput(e.target.value)}
                className="w-full pl-10 pr-20 py-2.5 bg-slate-800/90 border border-slate-700 rounded-xl text-xs font-mono font-semibold tracking-wide outline-none focus:border-indigo-400 focus:bg-slate-800 transition-colors text-white placeholder:text-slate-400"
              />
              <button
                type="submit"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs px-3 py-1.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                Find
              </button>
            </form>
            <button
              type="button"
              onClick={() => setShowScanner(!showScanner)}
              className={`px-4 py-2.5 rounded-xl font-semibold text-xs flex items-center justify-center gap-2 border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                showScanner
                  ? 'bg-rose-500/15 border-rose-400/40 text-rose-200 hover:bg-rose-500/25'
                  : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700/80 hover:text-white'
              }`}
            >
              {showScanner ? (
                <>
                  <CameraOff size={15} />
                  <span>Close Camera</span>
                </>
              ) : (
                <>
                  <Camera size={15} />
                  <span>Scan QR</span>
                </>
              )}
            </button>
          </div>
        </div>
      </section>

      {/* Camera Live QR Code Scanner Drawer */}
      <AnimatePresence>
        {showScanner && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <div className="max-w-md mx-auto p-2 bg-white rounded-2xl border border-slate-200 shadow-sm">
              <QRCodeCameraScanner
                active={showScanner}
                onScanSuccess={handleCameraScanSuccess}
                onScanError={(err) => console.log('Scan attempt...', err)}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Scan Notification Banner */}
      <AnimatePresence>
        {scanMessage && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className={`px-4 py-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-3 ${
              scanMessage.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            <div className="flex items-center gap-2">
              <CheckCircle size={15} className={scanMessage.type === 'success' ? 'text-emerald-600 shrink-0' : 'text-rose-600 shrink-0'} />
              <span>{scanMessage.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setScanMessage(null)}
              className="text-slate-400 hover:text-slate-700 cursor-pointer"
              aria-label="Dismiss notification"
            >
              <X size={14} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 2. Unified Production Throughput KPI Ledger */}
      <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-slate-100">
          {/* Metric 1: Active Styles */}
          <div className="p-4 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500">Active Styles</span>
              <ShoppingBag size={14} className="text-indigo-500 shrink-0" />
            </div>
            <div>
              <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 leading-none">{totalOrders}</p>
              <p className="text-[11px] text-slate-400 mt-1.5 truncate" title={activeFilterSummary || 'Styles on Floor'}>
                {activeFilterSummary || 'Styles on floor'}
              </p>
            </div>
          </div>

          {/* Metric 2: Cutting Output */}
          <div className="p-4 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500">Cutting</span>
              <Scissors size={14} className="text-slate-500 shrink-0" />
            </div>
            <div>
              <div className="flex items-baseline gap-1.5 flex-wrap">
                <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 leading-none">
                  {completedCuttingPcs.toLocaleString()}
                </p>
                <span className="text-xs font-mono tabular-nums text-slate-400">
                  / {totalTargetQty.toLocaleString()}
                </span>
              </div>
              <div className="w-full bg-slate-100 h-1.5 rounded-full mt-2 overflow-hidden">
                <div
                  className="bg-slate-700 h-full rounded-full transition-all"
                  style={{ width: `${pctOfTarget(completedCuttingPcs)}%` }}
                />
              </div>
            </div>
          </div>

          {/* Metric 3: Sewing Output */}
          <div className="p-4 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500">Sewing</span>
              <SewingIcon size={14} className="text-blue-500 shrink-0" />
            </div>
            <div>
              <div className="flex items-baseline gap-1.5">
                <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 leading-none">
                  {completedSewingPcs.toLocaleString()}
                </p>
                <span className="text-[11px] font-medium text-slate-400">pcs</span>
              </div>
              <p className="text-[11px] text-slate-400 mt-1.5 tabular-nums">
                {pctOfTarget(completedSewingPcs)}% of target · Stitched
              </p>
            </div>
          </div>

          {/* Metric 4: Wash Output */}
          <div className="p-4 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500">Wash</span>
              <WashIcon size={14} className="text-amber-500 shrink-0" />
            </div>
            <div>
              <div className="flex items-baseline gap-1.5">
                <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 leading-none">
                  {completedWashPcs.toLocaleString()}
                </p>
                <span className="text-[11px] font-medium text-slate-400">pcs</span>
              </div>
              <p className="text-[11px] text-slate-400 mt-1.5 tabular-nums">
                {pctOfTarget(completedWashPcs)}% of target · Laundry
              </p>
            </div>
          </div>

          {/* Metric 5: Finished & Pack */}
          <div className="p-4 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-emerald-700">Finished</span>
              <FinishingIcon size={14} className="text-emerald-600 shrink-0" />
            </div>
            <div>
              <div className="flex items-baseline gap-1.5">
                <p className="text-2xl font-bold font-mono tabular-nums text-emerald-600 leading-none">
                  {completedFinishingPcs.toLocaleString()}
                </p>
                <span className="text-[11px] font-medium text-slate-400">pcs</span>
              </div>
              <p className="text-[11px] text-emerald-600/80 mt-1.5 tabular-nums">
                {pctOfTarget(completedFinishingPcs)}% packed & ready
              </p>
            </div>
          </div>

          {/* Metric 6: Floor Efficiency */}
          <div className="p-4 flex flex-col justify-between gap-2 bg-indigo-50/40">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-indigo-800">Efficiency</span>
              <TrendingUp size={14} className="text-indigo-600 shrink-0" />
            </div>
            <div>
              <p className="text-2xl font-bold font-mono tabular-nums text-indigo-700 leading-none">
                {averageEfficiency}%
              </p>
              <p className="text-[11px] text-indigo-600/80 mt-1.5">
                Floor style avg ({validEfficiencies.length} measured)
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Unified Time Range & Attribute Filter Bar */}
      <section className="bg-white rounded-2xl border border-slate-200 p-3.5 sm:p-4 space-y-3.5">
        {/* Top Row: Time Window Controls */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 text-slate-700 mr-1">
              <Filter size={14} className="text-indigo-600 shrink-0" />
              <span className="text-xs font-semibold">Date Filter</span>
            </div>

            <div className="inline-flex items-center p-1 bg-slate-100 rounded-xl gap-0.5">
              {([
                { id: 'all', label: 'All Time' },
                { id: 'today', label: 'Today' },
                { id: 'yesterday', label: 'Yesterday' }
              ] as const).map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDateFilterType(opt.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    dateFilterType === opt.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Custom Calendar Range */}
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 focus-within:ring-2 focus-within:ring-indigo-600 focus-within:bg-white transition-all flex-1 sm:flex-initial min-w-[135px]">
                <span className="text-[11px] font-semibold text-slate-400">From</span>
                <Calendar size={12} className="text-slate-400 shrink-0" />
                <input
                  type="date"
                  value={customFilterStartDate}
                  onChange={(e) => {
                    setCustomFilterStartDate(e.target.value);
                    setDateFilterType('specific');
                  }}
                  className="bg-transparent border-none text-xs font-semibold font-mono outline-none text-slate-800 cursor-pointer w-full sm:w-28 min-w-0"
                />
              </div>

              <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 focus-within:ring-2 focus-within:ring-indigo-600 focus-within:bg-white transition-all flex-1 sm:flex-initial min-w-[135px]">
                <span className="text-[11px] font-semibold text-slate-400">To</span>
                <Calendar size={12} className="text-slate-400 shrink-0" />
                <input
                  type="date"
                  value={customFilterEndDate}
                  onChange={(e) => {
                    setCustomFilterEndDate(e.target.value);
                    setDateFilterType('specific');
                  }}
                  className="bg-transparent border-none text-xs font-semibold font-mono outline-none text-slate-800 cursor-pointer w-full sm:w-28 min-w-0"
                />
              </div>
            </div>
          </div>

          {/* Right Side: Date Match Target & Active Range Clear */}
          <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 pt-2 lg:pt-0 border-t lg:border-t-0 border-slate-100">
            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-[11px] text-slate-400 font-medium">Match by:</span>
              <select
                aria-label="Date filter target"
                value={filterTarget}
                onChange={(e) => setFilterTarget(e.target.value as 'activity' | 'delivery' | 'created')}
                className={`pl-2.5 pr-7 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 outline-none focus:ring-2 focus:ring-indigo-600 appearance-none cursor-pointer ${SELECT_CHEVRON_BG}`}
              >
                <option value="activity">Floor Activity</option>
                <option value="delivery">Delivery Date</option>
                <option value="created">Order Created</option>
              </select>
            </div>

            {dateFilterType !== 'all' && activeRange && (
              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-indigo-700 font-semibold font-mono tabular-nums bg-indigo-50 px-2.5 py-1 rounded-lg">
                  {activeRange.start ? new Date(activeRange.start).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : ''}
                  {activeRange.start !== activeRange.end && activeRange.end
                    ? ` – ${new Date(activeRange.end).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
                    : ''}
                </span>
                <button
                  type="button"
                  onClick={() => setDateFilterType('all')}
                  className="p-1.5 hover:bg-rose-50 text-rose-500 rounded-lg transition-colors cursor-pointer"
                  title="Clear day filter"
                >
                  <X size={14} />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Bottom Row: KAM, Buyer, Master, Style Filters */}
        <div className="pt-3 border-t border-slate-100 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex items-center justify-between sm:justify-start gap-3">
            <div className="flex items-center gap-2">
              <SlidersHorizontal size={14} className="text-slate-400 shrink-0" />
              <h2 className="text-xs font-bold text-slate-700">Style Progress Pipeline</h2>
            </div>
            <span className="text-xs text-slate-400 tabular-nums">
              {filteredTrackings.length} of {orders.length} styles
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap items-center gap-2 w-full xl:w-auto">
            {/* KAM Dropdown */}
            <div className="relative w-full lg:w-auto lg:min-w-[165px]">
              <select
                aria-label="Filter by KAM"
                value={selectedKam}
                onChange={(e) => {
                  const newKam = e.target.value;
                  setSelectedKam(newKam);
                  if (newKam && searchTerm) {
                    const targetKam = newKam.trim().toLowerCase();
                    const kamOrders = orders.filter(o =>
                      newKam === '__UNASSIGNED_KAM__'
                        ? (!o.kam || !o.kam.trim())
                        : (o.kam?.trim().toLowerCase() === targetKam)
                    );
                    const stillValid = kamOrders.some(o => o.styleCode.toLowerCase() === searchTerm.toLowerCase());
                    if (!stillValid) setSearchTerm('');
                  }
                }}
                className={`w-full pl-3 pr-9 py-2 bg-slate-50 hover:bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-indigo-600 focus:bg-white outline-none text-slate-800 appearance-none cursor-pointer transition-colors ${SELECT_CHEVRON_BG}`}
              >
                <option value="">All KAMs</option>
                {availableKams.map(kamName => (
                  <option key={kamName} value={kamName}>
                    {kamName}
                  </option>
                ))}
                {orders.some(o => !o.kam || !o.kam.trim()) && (
                  <option value="__UNASSIGNED_KAM__">No KAM Assigned</option>
                )}
              </select>
            </div>

            {/* Buyer Dropdown */}
            <div className="relative w-full lg:w-auto lg:min-w-[160px]">
              <select
                aria-label="Filter by Buyer"
                value={selectedBuyer}
                onChange={(e) => {
                  const newBuyer = e.target.value;
                  setSelectedBuyer(newBuyer);
                  if (newBuyer && searchTerm) {
                    const targetBuyer = newBuyer.trim().toLowerCase();
                    const buyerOrders = orders.filter(o =>
                      newBuyer === '__UNSPECIFIED__'
                        ? (!o.buyer || !o.buyer.trim())
                        : (o.buyer?.trim().toLowerCase() === targetBuyer)
                    );
                    const stillValid = buyerOrders.some(o => o.styleCode.toLowerCase() === searchTerm.toLowerCase());
                    if (!stillValid) setSearchTerm('');
                  }
                }}
                className={`w-full pl-3 pr-9 py-2 bg-slate-50 hover:bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-indigo-600 focus:bg-white outline-none text-slate-800 appearance-none cursor-pointer transition-colors ${SELECT_CHEVRON_BG}`}
              >
                <option value="">All Buyers</option>
                {availableBuyers.map(buyer => (
                  <option key={buyer} value={buyer}>
                    {buyer}
                  </option>
                ))}
                {orders.some(o => !o.buyer || !o.buyer.trim()) && (
                  <option value="__UNSPECIFIED__">Unspecified Buyer</option>
                )}
              </select>
            </div>

            {/* Master Dropdown */}
            <div className="relative w-full lg:w-auto lg:min-w-[165px]">
              <select
                aria-label="Filter by Master"
                value={selectedMaster}
                onChange={(e) => {
                  const newMaster = e.target.value;
                  setSelectedMaster(newMaster);
                  if (newMaster && searchTerm) {
                    const masterOrders = orders.filter(o =>
                      newMaster === '__UNASSIGNED__'
                        ? (!o.allocatedMaster || !o.allocatedMaster.trim())
                        : (o.allocatedMaster?.trim() === newMaster)
                    );
                    const stillValid = masterOrders.some(o => o.styleCode.toLowerCase() === searchTerm.toLowerCase());
                    if (!stillValid) setSearchTerm('');
                  }
                }}
                className={`w-full pl-3 pr-9 py-2 bg-slate-50 hover:bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-indigo-600 focus:bg-white outline-none text-slate-800 appearance-none cursor-pointer transition-colors ${SELECT_CHEVRON_BG}`}
              >
                <option value="">All Masters</option>
                {availableMasters.map(master => (
                  <option key={master} value={master}>
                    {master}
                  </option>
                ))}
                <option value="__UNASSIGNED__">Unallocated Styles</option>
              </select>
            </div>

            {/* Style Dropdown */}
            <div className="relative w-full lg:w-auto lg:min-w-[180px]">
              <select
                aria-label="Filter by Style"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className={`w-full pl-3 pr-9 py-2 bg-slate-50 hover:bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-indigo-600 focus:bg-white outline-none text-slate-800 appearance-none cursor-pointer transition-colors ${SELECT_CHEVRON_BG}`}
              >
                <option value="">
                  {activeFilterSummary ? `All Styles (${activeFilterSummary})` : 'All Styles'}
                </option>
                {availableStylesForDropdown.map(o => (
                  <option key={o.id} value={o.styleCode}>
                    {o.styleCode} ({o.buyer})
                  </option>
                ))}
              </select>
            </div>

            {/* Reset Filters */}
            {(selectedKam || selectedBuyer || selectedMaster || searchTerm) && (
              <button
                type="button"
                onClick={() => {
                  setSelectedKam('');
                  setSelectedBuyer('');
                  setSelectedMaster('');
                  setSearchTerm('');
                }}
                className="px-3 py-2 text-xs font-semibold text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap"
                title="Reset KAM, Buyer, Master & Style filters"
              >
                <X size={13} />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* 4. Main Workspace: Style Pipeline Feed + Live Batch Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left/Main Panel: Style Pipeline */}
        <div className={`${selectedStyleId ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-3`}>
          {loading ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 space-y-3">
              {[1, 2, 3].map(i => (
                <div key={i} className="h-24 bg-slate-50 border border-slate-100 rounded-xl animate-pulse" />
              ))}
            </div>
          ) : filteredTrackings.length === 0 ? (
            <div className="py-16 px-4 text-center bg-white border border-dashed border-slate-300 rounded-2xl">
              <Package size={36} className="mx-auto text-slate-300 mb-3" />
              <p className="text-sm font-semibold text-slate-700">No styles match the current filters</p>
              <p className="text-xs text-slate-400 mt-1">
                Try clearing a date range or resetting your KAM, Buyer, Master, or Style selections.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 lg:max-h-[680px] lg:overflow-y-auto lg:pr-1 custom-scrollbar">
              {filteredTrackings.map(({ order, plannedQty, totalBatches, cutPcs, sewingPcs, washPcs, finishingPcs }) => {
                const isSelected = selectedStyleId === order.id;
                const target = order.targetQty || 1;
                const cutPercent = Math.min(100, Math.round((cutPcs / target) * 100));
                const sewingPercent = Math.min(100, Math.round((sewingPcs / target) * 100));
                const washPercent = order.washType === 'NON-WASH' ? 100 : Math.min(100, Math.round((washPcs / target) * 100));
                const finishingPercent = Math.min(100, Math.round((finishingPcs / target) * 100));
                const orderEff = calculateOrderEfficiency(order);

                return (
                  <motion.div
                    key={order.id}
                    layout="position"
                    onClick={() => handleSelectStyle(order.id)}
                    className={`bg-white rounded-2xl p-4 sm:p-5 border cursor-pointer transition-all ${
                      isSelected
                        ? 'border-indigo-600 ring-2 ring-indigo-600/15 bg-indigo-50/15'
                        : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50/40'
                    }`}
                  >
                    {/* Top Row: Style Identity & Volume Summary */}
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                          <span className="font-mono font-bold text-base text-slate-900 tracking-tight">
                            {order.styleCode}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="text-xs font-semibold text-slate-700">{order.buyer}</span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          {order.allocatedMaster ? (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700">
                              <UserCheck size={12} className="shrink-0" />
                              <span>{order.allocatedMaster}</span>
                            </span>
                          ) : (
                            <span className="text-xs font-medium text-amber-700">Unallocated</span>
                          )}
                        </div>

                        <p className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                          {order.kam && (
                            <>
                              <span>KAM: {order.kam}</span>
                              <span aria-hidden="true">·</span>
                            </>
                          )}
                          <span>PO {order.poNumber}</span>
                          <span aria-hidden="true">·</span>
                          <span>Ex-Factory {order.deliveryDate ? new Date(order.deliveryDate).toLocaleDateString() : 'TBD'}</span>
                          {orderEff !== null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-indigo-600 font-semibold font-mono">{orderEff}% eff</span>
                            </>
                          )}
                        </p>
                      </div>

                      {/* Quantity Summary */}
                      <div className="flex sm:flex-col items-baseline sm:items-end justify-between gap-1 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 shrink-0">
                        <p className="text-sm font-bold text-slate-900 font-mono tabular-nums">
                          {finishingPcs.toLocaleString()}{' '}
                          <span className="text-slate-400 font-normal">/ {order.targetQty.toLocaleString()} pcs</span>
                        </p>
                        <span className="text-[11px] text-slate-500 tabular-nums">
                          {totalBatches} {totalBatches === 1 ? 'batch' : 'batches'} · {plannedQty.toLocaleString()} planned
                        </span>
                      </div>
                    </div>

                    {/* Stage Pipeline Grid (Clickable Dept Shortcuts) */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4 pt-3.5 border-t border-slate-100">
                      {/* Cutting */}
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          onNavigate?.('CUTTER', { styleCode: order.styleCode });
                        }}
                        className="p-2 -m-1 rounded-xl hover:bg-slate-100/80 transition-colors cursor-pointer group/bar"
                        title={`Click to open Cutting Floor for style ${order.styleCode}`}
                      >
                        <div className="flex justify-between items-center text-xs mb-1.5">
                          <span className="text-slate-600 group-hover/bar:text-indigo-700 font-medium flex items-center gap-1.5 transition-colors">
                            <Scissors size={12} className="shrink-0" />
                            <span>Cutting</span>
                          </span>
                          <span className="text-slate-900 font-mono font-semibold tabular-nums flex items-center gap-0.5">
                            {cutPercent}%
                            <ArrowRight size={10} className="opacity-0 group-hover/bar:opacity-100 transition-opacity text-indigo-600" />
                          </span>
                        </div>
                        <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                          <div className="bg-slate-600 group-hover/bar:bg-indigo-600 h-full rounded-full transition-all" style={{ width: `${cutPercent}%` }} />
                        </div>
                        <span className="text-[11px] text-slate-400 font-mono tabular-nums mt-1 block">
                          {cutPcs} / {order.targetQty}
                        </span>
                      </div>

                      {/* Sewing */}
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          onNavigate?.('SEWING', { styleCode: order.styleCode });
                        }}
                        className="p-2 -m-1 rounded-xl hover:bg-blue-50/70 transition-colors cursor-pointer group/bar"
                        title={`Click to open Sewing for style ${order.styleCode}`}
                      >
                        <div className="flex justify-between items-center text-xs mb-1.5">
                          <span className="text-slate-600 group-hover/bar:text-blue-700 font-medium flex items-center gap-1.5 transition-colors">
                            <SewingIcon size={12} className="shrink-0" />
                            <span>Sewing</span>
                          </span>
                          <span className="text-slate-900 font-mono font-semibold tabular-nums flex items-center gap-0.5">
                            {sewingPercent}%
                            <ArrowRight size={10} className="opacity-0 group-hover/bar:opacity-100 transition-opacity text-blue-600" />
                          </span>
                        </div>
                        <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                          <div className="bg-blue-500 h-full rounded-full transition-all" style={{ width: `${sewingPercent}%` }} />
                        </div>
                        <span className="text-[11px] text-slate-400 font-mono tabular-nums mt-1 block">
                          {sewingPcs} / {order.targetQty}
                        </span>
                      </div>

                      {/* Washing */}
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          if (order.washType !== 'NON-WASH') {
                            onNavigate?.('WASH', { styleCode: order.styleCode });
                          }
                        }}
                        className={`p-2 -m-1 rounded-xl transition-colors ${
                          order.washType === 'NON-WASH'
                            ? 'cursor-default'
                            : 'hover:bg-amber-50/70 cursor-pointer group/bar'
                        }`}
                        title={order.washType === 'NON-WASH' ? 'Non-Wash Fabric Style' : `Click to open Washing for style ${order.styleCode}`}
                      >
                        <div className="flex justify-between items-center text-xs mb-1.5">
                          <span className="text-slate-600 group-hover/bar:text-amber-700 font-medium flex items-center gap-1.5 transition-colors">
                            <WashIcon size={12} className="shrink-0" />
                            <span>Wash</span>
                          </span>
                          <span className="text-slate-900 font-mono font-semibold tabular-nums flex items-center gap-0.5">
                            {order.washType === 'NON-WASH' ? 'Skip' : `${washPercent}%`}
                            {order.washType !== 'NON-WASH' && (
                              <ArrowRight size={10} className="opacity-0 group-hover/bar:opacity-100 transition-opacity text-amber-600" />
                            )}
                          </span>
                        </div>
                        <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${order.washType === 'NON-WASH' ? 'bg-slate-200' : 'bg-amber-500'}`}
                            style={{ width: `${washPercent}%` }}
                          />
                        </div>
                        <span className="text-[11px] text-slate-400 font-mono tabular-nums mt-1 block">
                          {order.washType === 'NON-WASH' ? 'Non-wash' : `${washPcs} / ${order.targetQty}`}
                        </span>
                      </div>

                      {/* Finishing */}
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          onNavigate?.('FINISHING', { styleCode: order.styleCode });
                        }}
                        className="p-2 -m-1 rounded-xl hover:bg-emerald-50/70 transition-colors cursor-pointer group/bar"
                        title={`Click to open Finishing for style ${order.styleCode}`}
                      >
                        <div className="flex justify-between items-center text-xs mb-1.5">
                          <span className="text-slate-600 group-hover/bar:text-emerald-700 font-medium flex items-center gap-1.5 transition-colors">
                            <FinishingIcon size={12} className="shrink-0" />
                            <span>Finish</span>
                          </span>
                          <span className="text-emerald-700 font-mono font-semibold tabular-nums flex items-center gap-0.5">
                            {finishingPercent}%
                            <ArrowRight size={10} className="opacity-0 group-hover/bar:opacity-100 transition-opacity text-emerald-600" />
                          </span>
                        </div>
                        <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                          <div className="bg-emerald-500 h-full rounded-full transition-all" style={{ width: `${finishingPercent}%` }} />
                        </div>
                        <span className="text-[11px] text-slate-400 font-mono tabular-nums mt-1 block">
                          {finishingPcs} / {order.targetQty}
                        </span>
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Panel: Deep-Dive Active Style Inspector */}
        <AnimatePresence>
          {selectedStyleId && selectedTracking && (
            <motion.aside
              ref={inspectorRef}
              initial={{ opacity: 0, x: 16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 16 }}
              transition={{ duration: 0.18 }}
              className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 overflow-hidden h-fit"
            >
              {/* Inspector Header */}
              <div className="p-4 sm:p-5 bg-slate-50 border-b border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedStyleId(null)}
                    className="text-indigo-600 hover:text-indigo-800 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <ArrowLeft size={13} />
                    <span>All styles</span>
                  </button>
                  <span className="text-[11px] font-semibold text-emerald-700">
                    {selectedTracking.order.washType || 'WASHED'}
                  </span>
                </div>

                <div>
                  <h3 className="text-lg font-bold text-slate-900 font-mono tracking-tight">
                    {selectedTracking.order.styleCode}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span>{selectedTracking.order.buyer}</span>
                    {selectedTracking.order.kam && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>KAM: {selectedTracking.order.kam}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>PO {selectedTracking.order.poNumber}</span>
                    {selectedTracking.order.allocatedMaster && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-indigo-700 font-medium inline-flex items-center gap-1">
                          <UserCheck size={11} />
                          {selectedTracking.order.allocatedMaster}
                        </span>
                      </>
                    )}
                  </p>
                </div>
              </div>

              <div className="p-4 sm:p-5 space-y-5">
                {/* 4-Cell Key Quantities Grid */}
                <div className="grid grid-cols-2 gap-px bg-slate-200 rounded-xl overflow-hidden border border-slate-200">
                  <div className="bg-white p-3">
                    <span className="text-[11px] font-medium text-slate-400 block">Target Qty</span>
                    <span className="text-sm font-mono font-bold tabular-nums text-slate-900 mt-0.5 block">
                      {selectedTracking.order.targetQty} pcs
                    </span>
                  </div>
                  <div className="bg-white p-3">
                    <span className="text-[11px] font-medium text-slate-400 block">Total Planned</span>
                    <span className="text-sm font-mono font-bold tabular-nums text-indigo-600 mt-0.5 block">
                      {selectedTracking.plannedQty} pcs
                    </span>
                  </div>
                  <div className="bg-white p-3">
                    <span className="text-[11px] font-medium text-slate-400 block">Delivery Date</span>
                    <span className="text-sm font-semibold text-slate-800 mt-0.5 block">
                      {selectedTracking.order.deliveryDate
                        ? new Date(selectedTracking.order.deliveryDate).toLocaleDateString()
                        : 'TBD'}
                    </span>
                  </div>
                  <div className="bg-white p-3">
                    <span className="text-[11px] font-medium text-slate-400 block">Remaining to Plan</span>
                    <span className="text-sm font-mono font-bold tabular-nums text-rose-600 mt-0.5 block">
                      {Math.max(0, selectedTracking.order.targetQty - selectedTracking.plannedQty)} pcs
                    </span>
                  </div>
                </div>

                {/* Tracked Bundle Cards */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-slate-700">
                      Tracked Bundle Cards ({selectedStylePlans.length})
                    </h4>
                  </div>

                  {selectedStylePlans.length === 0 ? (
                    <div className="py-8 text-center bg-slate-50 border border-dashed border-slate-200 rounded-xl text-slate-400 text-xs">
                      No cut plans or bundle cards created yet for this style.
                    </div>
                  ) : (
                    <div className="space-y-3 lg:max-h-[430px] lg:overflow-y-auto lg:pr-1 pt-1 pb-2 custom-scrollbar">
                      {selectedStylePlans.map(plan => {
                        const isHighlighted = activeBatchHighlight === plan.id;
                        const hasWash = selectedTracking.order.washType !== 'NON-WASH';

                        return (
                          <div
                            key={plan.id}
                            className={`p-3.5 rounded-xl border text-xs space-y-2.5 transition-all ${
                              isHighlighted
                                ? 'bg-amber-50/40 border-amber-500 ring-2 ring-amber-500/15'
                                : 'bg-white border-slate-200'
                            }`}
                          >
                            <div className="flex flex-wrap justify-between items-center gap-2">
                              <div className="flex items-center gap-2">
                                <span className="font-mono font-bold text-slate-900">{plan.mrnNo}</span>
                                <span aria-hidden="true" className="text-slate-300">·</span>
                                <span className="text-indigo-700 font-mono font-semibold tabular-nums">
                                  {plan.totalPlannedPcs} pcs
                                </span>
                              </div>
                              <span className="text-[11px] text-slate-400 tabular-nums">
                                {new Date(plan.createdAt).toLocaleDateString()}
                              </span>
                            </div>

                            {/* Interactive 4-Step Pipeline with Hover Detail Popovers */}
                            <div className="flex items-center justify-between gap-1 pt-2 border-t border-slate-100 font-mono text-[10px]">
                              {/* Cutting step */}
                              <div
                                onClick={() => onNavigate?.('CUTTER', { styleCode: selectedTracking.order.styleCode, planId: plan.id })}
                                className="group/step relative flex flex-col items-center flex-1 text-center py-1 px-0.5 rounded-lg transition-colors hover:bg-slate-100 cursor-pointer"
                                title="Click to jump to Cutting Floor for this batch"
                              >
                                <span className="font-sans text-[10px] font-semibold text-slate-500 group-hover/step:text-indigo-600 transition-colors">
                                  Cutting
                                </span>
                                <div className={`w-3.5 h-3.5 rounded-full flex items-center justify-center my-1.5 transition-transform group-hover/step:scale-115 ${
                                  plan.status === 'COMPLETED'
                                    ? 'bg-emerald-500 text-white'
                                    : plan.status === 'IN_PROGRESS'
                                    ? 'bg-amber-400 text-white'
                                    : 'bg-slate-200'
                                }`}>
                                  {plan.status === 'COMPLETED' && <CheckCircle size={10} />}
                                </div>
                                <span className={`font-semibold text-[9px] truncate max-w-full ${
                                  plan.status === 'COMPLETED' ? 'text-emerald-700' : 'text-slate-400'
                                }`}>{plan.status}</span>

                                {/* Hover Popover: Cutting Details */}
                                <div className="pointer-events-none opacity-0 group-hover/step:opacity-100 group-hover/step:pointer-events-auto transition-all duration-150 absolute bottom-full left-0 mb-2 w-56 bg-slate-900 text-white text-[11px] p-3 rounded-xl shadow-xl border border-slate-700 z-50 text-left">
                                  <div className="flex items-center justify-between gap-1 pb-1.5 border-b border-slate-800 font-sans">
                                    <span className="font-semibold text-slate-100 flex items-center gap-1.5">
                                      <Scissors size={11} className="text-amber-400" /> Cutting Process
                                    </span>
                                    <span className={`text-[10px] font-semibold ${
                                      plan.status === 'COMPLETED' ? 'text-emerald-400' :
                                      plan.status === 'IN_PROGRESS' ? 'text-amber-300' : 'text-slate-400'
                                    }`}>
                                      {plan.status}
                                    </span>
                                  </div>
                                  <div className="mt-2 space-y-1.5 font-sans text-[10px]">
                                    <div className="flex items-start justify-between gap-2">
                                      <span className="text-slate-400 shrink-0">Start:</span>
                                      <span className="font-mono text-slate-200 text-right">
                                        {formatProcessTime(plan.createdAt) || 'Not Started'}
                                      </span>
                                    </div>
                                    <div className="flex items-start justify-between gap-2">
                                      <span className="text-slate-400 shrink-0">End:</span>
                                      <span className="font-mono text-slate-200 text-right">
                                        {formatProcessTime(plan.completedAt) || (plan.status === 'IN_PROGRESS' ? 'In Progress' : 'Pending')}
                                      </span>
                                    </div>
                                    {plan.completedAt && (
                                      <div className="flex items-center justify-between pt-1 border-t border-slate-800">
                                        <span className="text-slate-400">Duration:</span>
                                        <span className="font-mono font-semibold text-emerald-400">
                                          {formatProcessDuration(plan.createdAt, plan.completedAt) || 'Completed'}
                                        </span>
                                      </div>
                                    )}
                                    {plan.plannedBy && (
                                      <div className="flex items-center justify-between text-slate-400">
                                        <span>Planned By:</span>
                                        <span className="truncate max-w-[110px] text-slate-200">{plan.plannedBy}</span>
                                      </div>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onNavigate?.('CUTTER', { styleCode: selectedTracking.order.styleCode, planId: plan.id });
                                    }}
                                    className="w-full mt-2.5 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-[10px] py-1.5 px-2 rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer font-sans"
                                  >
                                    <span>Open Cutting Floor</span>
                                    <ArrowRight size={10} />
                                  </button>
                                </div>
                              </div>

                              <ChevronRight size={10} className="text-slate-300 shrink-0" />

                              {/* Sewing step */}
                              <div
                                onClick={() => onNavigate?.('SEWING', { styleCode: selectedTracking.order.styleCode, planId: plan.id })}
                                className="group/step relative flex flex-col items-center flex-1 text-center py-1 px-0.5 rounded-lg transition-colors hover:bg-blue-50/70 cursor-pointer"
                                title="Click to jump to Sewing Station for this batch"
                              >
                                <span className="font-sans text-[10px] font-semibold text-slate-500 group-hover/step:text-blue-600 transition-colors">
                                  Sewing
                                </span>
                                <div className={`w-3.5 h-3.5 rounded-full flex items-center justify-center my-1.5 transition-transform group-hover/step:scale-115 ${
                                  plan.sewingStatus === 'COMPLETED'
                                    ? 'bg-emerald-500 text-white'
                                    : plan.sewingStatus === 'IN_PROGRESS'
                                    ? 'bg-amber-400 text-white'
                                    : plan.sewingStatus === 'PAUSED'
                                    ? 'bg-amber-500 text-white'
                                    : 'bg-slate-200'
                                }`}>
                                  {plan.sewingStatus === 'COMPLETED' && <CheckCircle size={10} />}
                                </div>
                                <span className={`font-semibold text-[9px] truncate max-w-full ${
                                  plan.sewingStatus === 'COMPLETED' ? 'text-emerald-700' : 'text-slate-400'
                                }`}>{plan.sewingStatus || 'PENDING'}</span>

                                {/* Hover Popover: Sewing Details */}
                                <div className="pointer-events-none opacity-0 group-hover/step:opacity-100 group-hover/step:pointer-events-auto transition-all duration-150 absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-56 bg-slate-900 text-white text-[11px] p-3 rounded-xl shadow-xl border border-slate-700 z-50 text-left">
                                  <div className="flex items-center justify-between gap-1 pb-1.5 border-b border-slate-800 font-sans">
                                    <span className="font-semibold text-slate-100 flex items-center gap-1.5">
                                      <SewingIcon size={11} className="text-blue-400" /> Sewing Process
                                    </span>
                                    <span className={`text-[10px] font-semibold ${
                                      plan.sewingStatus === 'COMPLETED' ? 'text-emerald-400' :
                                      plan.sewingStatus === 'IN_PROGRESS' ? 'text-amber-300' : 'text-slate-400'
                                    }`}>
                                      {plan.sewingStatus || 'NOT_STARTED'}
                                    </span>
                                  </div>
                                  <div className="mt-2 space-y-1.5 font-sans text-[10px]">
                                    <div className="flex items-start justify-between gap-2">
                                      <span className="text-slate-400 shrink-0">Start:</span>
                                      <span className="font-mono text-slate-200 text-right">
                                        {formatProcessTime(plan.sewingStartedAt) || 'Not Started'}
                                      </span>
                                    </div>
                                    <div className="flex items-start justify-between gap-2">
                                      <span className="text-slate-400 shrink-0">End:</span>
                                      <span className="font-mono text-slate-200 text-right">
                                        {formatProcessTime(plan.sewingCompletedAt) || (plan.sewingStatus === 'IN_PROGRESS' ? 'In Progress' : 'Pending')}
                                      </span>
                                    </div>
                                    {plan.sewingCompletedAt && (
                                      <div className="flex items-center justify-between pt-1 border-t border-slate-800">
                                        <span className="text-slate-400">Net Duration:</span>
                                        <span className="font-mono font-semibold text-emerald-400">
                                          {formatCompactSewingDuration(plan) || 'Completed'}
                                        </span>
                                      </div>
                                    )}
                                    {(plan.sewingStartedBy || plan.sewingCompletedBy) && (
                                      <div className="flex items-center justify-between text-slate-400">
                                        <span>Operator:</span>
                                        <span className="truncate max-w-[110px] text-slate-200">
                                          {plan.sewingCompletedBy || plan.sewingStartedBy}
                                        </span>
                                      </div>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onNavigate?.('SEWING', { styleCode: selectedTracking.order.styleCode, planId: plan.id });
                                    }}
                                    className="w-full mt-2.5 bg-blue-600 hover:bg-blue-500 text-white font-semibold text-[10px] py-1.5 px-2 rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer font-sans"
                                  >
                                    <span>Open Sewing Station</span>
                                    <ArrowRight size={10} />
                                  </button>
                                </div>
                              </div>

                              <ChevronRight size={10} className="text-slate-300 shrink-0" />

                              {/* Wash step */}
                              <div
                                onClick={() => {
                                  if (hasWash) {
                                    onNavigate?.('WASH', { styleCode: selectedTracking.order.styleCode, planId: plan.id });
                                  }
                                }}
                                className={`group/step relative flex flex-col items-center flex-1 text-center py-1 px-0.5 rounded-lg transition-colors ${
                                  hasWash ? 'hover:bg-amber-50/70 cursor-pointer' : 'cursor-default'
                                }`}
                                title={hasWash ? "Click to jump to Washing Department for this batch" : "Non-Wash Item"}
                              >
                                <span className="font-sans text-[10px] font-semibold text-slate-500 group-hover/step:text-amber-600 transition-colors">
                                  Wash
                                </span>
                                <div className={`w-3.5 h-3.5 rounded-full flex items-center justify-center my-1.5 transition-transform group-hover/step:scale-115 ${
                                  !hasWash
                                    ? 'bg-slate-100 text-slate-300'
                                    : plan.washStatus === 'COMPLETED'
                                    ? 'bg-emerald-500 text-white'
                                    : plan.washStatus === 'IN_PROGRESS'
                                    ? 'bg-amber-400 text-white'
                                    : 'bg-slate-200'
                                }`}>
                                  {plan.washStatus === 'COMPLETED' && <CheckCircle size={10} />}
                                </div>
                                <span className={`font-semibold text-[9px] truncate max-w-full ${
                                  !hasWash ? 'text-slate-300' : plan.washStatus === 'COMPLETED' ? 'text-emerald-700' : 'text-slate-400'
                                }`}>{!hasWash ? 'SKIP' : (plan.washStatus || 'PENDING')}</span>

                                {/* Hover Popover: Wash Details */}
                                <div className="pointer-events-none opacity-0 group-hover/step:opacity-100 group-hover/step:pointer-events-auto transition-all duration-150 absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-56 bg-slate-900 text-white text-[11px] p-3 rounded-xl shadow-xl border border-slate-700 z-50 text-left">
                                  <div className="flex items-center justify-between gap-1 pb-1.5 border-b border-slate-800 font-sans">
                                    <span className="font-semibold text-slate-100 flex items-center gap-1.5">
                                      <WashIcon size={11} className="text-amber-400" /> Washing Process
                                    </span>
                                    <span className={`text-[10px] font-semibold ${
                                      !hasWash ? 'text-slate-400' :
                                      plan.washStatus === 'COMPLETED' ? 'text-emerald-400' :
                                      plan.washStatus === 'IN_PROGRESS' ? 'text-amber-300' : 'text-slate-400'
                                    }`}>
                                      {!hasWash ? 'NON-WASH' : (plan.washStatus || 'NOT_STARTED')}
                                    </span>
                                  </div>
                                  <div className="mt-2 space-y-1.5 font-sans text-[10px]">
                                    {!hasWash ? (
                                      <p className="text-slate-400 py-1">Non-Wash fabric style. Wash stage is skipped.</p>
                                    ) : (
                                      <>
                                        <div className="flex items-start justify-between gap-2">
                                          <span className="text-slate-400 shrink-0">Start:</span>
                                          <span className="font-mono text-slate-200 text-right">
                                            {formatProcessTime(plan.washStartedAt) || 'Not Started'}
                                          </span>
                                        </div>
                                        <div className="flex items-start justify-between gap-2">
                                          <span className="text-slate-400 shrink-0">End:</span>
                                          <span className="font-mono text-slate-200 text-right">
                                            {formatProcessTime(plan.washCompletedAt) || (plan.washStatus === 'IN_PROGRESS' ? 'In Progress' : 'Pending')}
                                          </span>
                                        </div>
                                        {plan.washCompletedAt && (
                                          <div className="flex items-center justify-between pt-1 border-t border-slate-800">
                                            <span className="text-slate-400">Duration:</span>
                                            <span className="font-mono font-semibold text-emerald-400">
                                              {formatProcessDuration(plan.washStartedAt, plan.washCompletedAt) || 'Completed'}
                                            </span>
                                          </div>
                                        )}
                                        {(plan.washStartedBy || plan.washCompletedBy) && (
                                          <div className="flex items-center justify-between text-slate-400">
                                            <span>Operator:</span>
                                            <span className="truncate max-w-[110px] text-slate-200">
                                              {plan.washCompletedBy || plan.washStartedBy}
                                            </span>
                                          </div>
                                        )}
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            onNavigate?.('WASH', { styleCode: selectedTracking.order.styleCode, planId: plan.id });
                                          }}
                                          className="w-full mt-2.5 bg-amber-600 hover:bg-amber-500 text-white font-semibold text-[10px] py-1.5 px-2 rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer font-sans"
                                        >
                                          <span>Open Wash Operations</span>
                                          <ArrowRight size={10} />
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <ChevronRight size={10} className="text-slate-300 shrink-0" />

                              {/* Finishing step */}
                              <div
                                onClick={() => onNavigate?.('FINISHING', { styleCode: selectedTracking.order.styleCode, planId: plan.id })}
                                className="group/step relative flex flex-col items-center flex-1 text-center py-1 px-0.5 rounded-lg transition-colors hover:bg-emerald-50/70 cursor-pointer"
                                title="Click to jump to Finishing Department for this batch"
                              >
                                <span className="font-sans text-[10px] font-semibold text-slate-500 group-hover/step:text-emerald-600 transition-colors">
                                  Finish
                                </span>
                                <div className={`w-3.5 h-3.5 rounded-full flex items-center justify-center my-1.5 transition-transform group-hover/step:scale-115 ${
                                  plan.finishingStatus === 'COMPLETED'
                                    ? 'bg-emerald-500 text-white'
                                    : plan.finishingStatus === 'IN_PROGRESS'
                                    ? 'bg-amber-400 text-white'
                                    : 'bg-slate-200'
                                }`}>
                                  {plan.finishingStatus === 'COMPLETED' && <CheckCircle size={10} />}
                                </div>
                                <span className={`font-semibold text-[9px] truncate max-w-full ${
                                  plan.finishingStatus === 'COMPLETED' ? 'text-emerald-700' : 'text-slate-400'
                                }`}>{plan.finishingStatus || 'PENDING'}</span>

                                {/* Hover Popover: Finishing Details */}
                                <div className="pointer-events-none opacity-0 group-hover/step:opacity-100 group-hover/step:pointer-events-auto transition-all duration-150 absolute bottom-full right-0 mb-2 w-56 bg-slate-900 text-white text-[11px] p-3 rounded-xl shadow-xl border border-slate-700 z-50 text-left">
                                  <div className="flex items-center justify-between gap-1 pb-1.5 border-b border-slate-800 font-sans">
                                    <span className="font-semibold text-slate-100 flex items-center gap-1.5">
                                      <FinishingIcon size={11} className="text-emerald-400" /> Finishing Process
                                    </span>
                                    <span className={`text-[10px] font-semibold ${
                                      plan.finishingStatus === 'COMPLETED' ? 'text-emerald-400' :
                                      plan.finishingStatus === 'IN_PROGRESS' ? 'text-amber-300' : 'text-slate-400'
                                    }`}>
                                      {plan.finishingStatus || 'NOT_STARTED'}
                                    </span>
                                  </div>
                                  <div className="mt-2 space-y-1.5 font-sans text-[10px]">
                                    <div className="flex items-start justify-between gap-2">
                                      <span className="text-slate-400 shrink-0">Start:</span>
                                      <span className="font-mono text-slate-200 text-right">
                                        {formatProcessTime(plan.finishingStartedAt) || 'Not Started'}
                                      </span>
                                    </div>
                                    <div className="flex items-start justify-between gap-2">
                                      <span className="text-slate-400 shrink-0">End:</span>
                                      <span className="font-mono text-slate-200 text-right">
                                        {formatProcessTime(plan.finishingCompletedAt) || (plan.finishingStatus === 'IN_PROGRESS' ? 'In Progress' : 'Pending')}
                                      </span>
                                    </div>
                                    {plan.finishingCompletedAt && (
                                      <div className="flex items-center justify-between pt-1 border-t border-slate-800">
                                        <span className="text-slate-400">Duration:</span>
                                        <span className="font-mono font-semibold text-emerald-400">
                                          {formatProcessDuration(plan.finishingStartedAt, plan.finishingCompletedAt) || 'Completed'}
                                        </span>
                                      </div>
                                    )}
                                    {(plan.finishingStartedBy || plan.finishingCompletedBy) && (
                                      <div className="flex items-center justify-between text-slate-400">
                                        <span>Operator:</span>
                                        <span className="truncate max-w-[110px] text-slate-200">
                                          {plan.finishingCompletedBy || plan.finishingStartedBy}
                                        </span>
                                      </div>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onNavigate?.('FINISHING', { styleCode: selectedTracking.order.styleCode, planId: plan.id });
                                    }}
                                    className="w-full mt-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-[10px] py-1.5 px-2 rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer font-sans"
                                  >
                                    <span>Open Finishing</span>
                                    <ArrowRight size={10} />
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </motion.aside>
          )}
        </AnimatePresence>
      </div>

      {/* 5. Live Scanning Tracking Pop-up Modal */}
      <AnimatePresence>
        {trackedItem && (
          <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center p-2.5 sm:p-4 bg-slate-950/70 backdrop-blur-sm overflow-y-auto">
            <motion.div
              initial={{ y: -24, opacity: 0, scale: 0.97 }}
              animate={{ y: 0, opacity: 1, scale: 1 }}
              exit={{ y: -24, opacity: 0, scale: 0.97 }}
              transition={{ duration: 0.18 }}
              className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-xl overflow-hidden flex flex-col relative my-2 sm:my-8 max-h-[92dvh]"
            >
              {/* Modal Header */}
              <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-200 bg-slate-900 text-white shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="p-2 rounded-xl bg-indigo-500/20 text-indigo-300 border border-indigo-400/30 shrink-0">
                    {trackedItem.type === 'batch' ? <QrCode size={18} /> : <Shirt size={18} />}
                  </div>
                  <div className="min-w-0">
                    <span className="text-[11px] font-medium text-slate-400 block">
                      {trackedItem.type === 'batch' ? 'Batch Scan Match' : 'Style Scan Match'}
                    </span>
                    <h3 className="text-base font-mono font-bold text-white truncate">
                      {trackedItem.type === 'batch' ? (trackedItem.data as CutPlan).mrnNo : (trackedItem.data as Order).styleCode}
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTrackedItem(null)}
                  className="p-1.5 hover:bg-slate-800 rounded-lg transition-colors text-slate-400 hover:text-white cursor-pointer shrink-0"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Tab Navigation */}
              <div className="flex border-b border-slate-200 bg-slate-50 px-4 sm:px-5 gap-1 overflow-x-auto scrollbar-none shrink-0">
                <button
                  type="button"
                  onClick={() => setActivePopupTab('summary')}
                  className={`py-3 px-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                    activePopupTab === 'summary'
                      ? 'border-indigo-600 text-indigo-700'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Summary
                </button>
                <button
                  type="button"
                  onClick={() => setActivePopupTab('details')}
                  className={`py-3 px-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                    activePopupTab === 'details'
                      ? 'border-indigo-600 text-indigo-700'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {trackedItem.type === 'batch' ? 'Timeline Logs' : 'Sizes & Batches'}
                </button>
                {trackedItem.type === 'batch' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setActivePopupTab('marker')}
                      className={`py-3 px-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                        activePopupTab === 'marker'
                          ? 'border-indigo-600 text-indigo-700'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Marker & Lay
                    </button>
                    <button
                      type="button"
                      onClick={() => setActivePopupTab('rolls')}
                      className={`py-3 px-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                        activePopupTab === 'rolls'
                          ? 'border-indigo-600 text-indigo-700'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Rolls Used
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setActivePopupTab('trims')}
                      className={`py-3 px-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                        activePopupTab === 'trims'
                          ? 'border-indigo-600 text-indigo-700'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Trims & Acc.
                    </button>
                    <button
                      type="button"
                      onClick={() => setActivePopupTab('rolls')}
                      className={`py-3 px-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                        activePopupTab === 'rolls'
                          ? 'border-indigo-600 text-indigo-700'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Fabric Allocated
                    </button>
                  </>
                )}
              </div>

              {/* Body */}
              <div className="p-4 sm:p-6 space-y-5 flex-1 overflow-y-auto">
                {/* Order Summary Grid */}
                <div className="grid grid-cols-2 gap-px bg-slate-200 rounded-xl overflow-hidden border border-slate-200">
                  <div className="bg-slate-50 p-3">
                    <span className="text-[11px] font-medium text-slate-400 block">Buyer</span>
                    <span className="text-sm font-bold text-slate-900">
                      {trackedItem.type === 'batch' ? trackedItem.order?.buyer || 'N/A' : (trackedItem.data as Order).buyer}
                    </span>
                  </div>
                  <div className="bg-slate-50 p-3">
                    <span className="text-[11px] font-medium text-slate-400 block">PO Number</span>
                    <span className="text-xs font-mono font-bold text-slate-800">
                      {trackedItem.type === 'batch' ? trackedItem.order?.poNumber || 'N/A' : (trackedItem.data as Order).poNumber}
                    </span>
                  </div>
                  <div className="bg-slate-50 p-3">
                    <span className="text-[11px] font-medium text-slate-400 block">Style Code</span>
                    <span className="text-sm font-mono font-bold text-slate-900">
                      {trackedItem.type === 'batch' ? trackedItem.order?.styleCode || 'N/A' : (trackedItem.data as Order).styleCode}
                    </span>
                  </div>
                  <div className="bg-slate-50 p-3">
                    <span className="text-[11px] font-medium text-slate-400 block">Sample Type</span>
                    <span className="text-xs font-semibold text-indigo-700">
                      {trackedItem.type === 'batch' ? trackedItem.order?.sampleType || 'N/A' : (trackedItem.data as Order).sampleType || 'N/A'}
                    </span>
                  </div>
                </div>

                {/* Dynamic Tab Content */}
                {trackedItem.type === 'batch' ? (
                  (() => {
                    const plan = trackedItem.data as CutPlan;
                    const isWashReq = trackedItem.order?.washType === 'WASH';

                    if (activePopupTab === 'summary') {
                      return (
                        <div className="space-y-3">
                          <div className="flex items-center justify-between">
                            <h4 className="text-xs font-bold text-slate-700">Department Pipeline</h4>
                            <span className="text-xs font-mono font-bold text-indigo-700 tabular-nums">{plan.totalPlannedPcs} pcs</span>
                          </div>

                          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                            {/* Cutting */}
                            <div className="flex items-center justify-between p-3.5 bg-white">
                              <div className="flex items-center gap-3">
                                <Scissors size={15} className={plan.status === 'COMPLETED' ? 'text-emerald-600' : 'text-slate-400'} />
                                <div>
                                  <span className="text-xs font-semibold text-slate-800 block">Cutting Floor</span>
                                  <span className="text-[11px] text-slate-400">MRN Allocation</span>
                                </div>
                              </div>
                              <span className={`text-xs font-semibold ${
                                plan.status === 'COMPLETED' ? 'text-emerald-700' : plan.status === 'IN_PROGRESS' ? 'text-indigo-700' : 'text-slate-500'
                              }`}>
                                {plan.status === 'COMPLETED' ? 'Done' : plan.status}
                              </span>
                            </div>

                            {/* Sewing */}
                            <div className="flex items-center justify-between p-3.5 bg-white">
                              <div className="flex items-center gap-3">
                                <SewingIcon size={15} className={plan.sewingStatus === 'COMPLETED' ? 'text-emerald-600' : 'text-slate-400'} />
                                <div>
                                  <span className="text-xs font-semibold text-slate-800 block">Sewing Assembly</span>
                                  <span className="text-[11px] text-slate-400">Garment Stitching</span>
                                </div>
                              </div>
                              <span className={`text-xs font-semibold ${
                                plan.sewingStatus === 'COMPLETED' ? 'text-emerald-700' : plan.sewingStatus === 'IN_PROGRESS' ? 'text-indigo-700' : plan.sewingStatus === 'PAUSED' ? 'text-amber-700' : 'text-slate-500'
                              }`}>
                                {plan.sewingStatus || 'NOT_STARTED'}
                              </span>
                            </div>

                            {/* Wash */}
                            <div className="flex items-center justify-between p-3.5 bg-white">
                              <div className="flex items-center gap-3">
                                <WashIcon size={15} className={!isWashReq ? 'text-slate-300' : plan.washStatus === 'COMPLETED' ? 'text-emerald-600' : 'text-slate-400'} />
                                <div>
                                  <span className="text-xs font-semibold text-slate-800 block">Washing Plant</span>
                                  <span className="text-[11px] text-slate-400">{!isWashReq ? 'Non-Wash Styling' : 'Enzyme / Stone Wash'}</span>
                                </div>
                              </div>
                              <span className={`text-xs font-semibold ${
                                !isWashReq ? 'text-slate-400' : plan.washStatus === 'COMPLETED' ? 'text-emerald-700' : plan.washStatus === 'IN_PROGRESS' ? 'text-indigo-700' : 'text-slate-500'
                              }`}>
                                {!isWashReq ? 'Skipped' : plan.washStatus || 'NOT_STARTED'}
                              </span>
                            </div>

                            {/* Finishing */}
                            <div className="flex items-center justify-between p-3.5 bg-white">
                              <div className="flex items-center gap-3">
                                <FinishingIcon size={15} className={plan.finishingStatus === 'COMPLETED' ? 'text-emerald-600' : 'text-slate-400'} />
                                <div>
                                  <span className="text-xs font-semibold text-slate-800 block">Finishing & Packing</span>
                                  <span className="text-[11px] text-slate-400">Quality, Ironing & Boxed</span>
                                </div>
                              </div>
                              <span className={`text-xs font-semibold ${
                                plan.finishingStatus === 'COMPLETED' ? 'text-emerald-700' : plan.finishingStatus === 'IN_PROGRESS' ? 'text-indigo-700' : 'text-slate-500'
                              }`}>
                                {plan.finishingStatus || 'NOT_STARTED'}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    }

                    if (activePopupTab === 'details') {
                      const formatLogDate = (d?: string) => d ? new Date(d).toLocaleString() : 'Pending Setup';
                      return (
                        <div className="space-y-4">
                          <div className="flex items-center justify-between">
                            <h4 className="text-xs font-bold text-slate-700">Floor Log Timeline</h4>
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => setAdminEditPlan({ plan, stage: 'SEWING' })}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors cursor-pointer"
                                title="Admin: Edit Stage Times & Status"
                              >
                                <Shield size={11} />
                                <Pencil size={10} />
                                <span>Edit Times (Admin)</span>
                              </button>
                            )}
                          </div>

                          <div className="relative border-l-2 border-slate-200 pl-4 ml-2 space-y-5">
                            {/* Cutting */}
                            <div className="relative">
                              <div className={`absolute -left-[21px] top-1 w-2.5 h-2.5 rounded-full border-2 border-white ${plan.status === 'COMPLETED' ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                              <div>
                                <span className="text-[11px] font-semibold text-slate-400 block">Cutting Floor Allocation</span>
                                <div className="flex flex-wrap justify-between items-center gap-2 mt-0.5">
                                  <span className="text-xs font-semibold text-slate-800">
                                    Status: <span className="text-indigo-600">{plan.status}</span>
                                  </span>
                                  {plan.completedAt && <span className="text-[11px] text-slate-400 font-mono">{formatLogDate(plan.completedAt)}</span>}
                                </div>
                                <p className="text-[11px] text-slate-400 mt-0.5">Planned by {plan.plannedBy || 'System Planner'}</p>
                              </div>
                            </div>

                            {/* Sewing */}
                            <div className="relative">
                              <div className={`absolute -left-[21px] top-1 w-2.5 h-2.5 rounded-full border-2 border-white ${plan.sewingStatus === 'COMPLETED' ? 'bg-emerald-500' : plan.sewingStatus === 'IN_PROGRESS' ? 'bg-amber-400' : plan.sewingStatus === 'PAUSED' ? 'bg-amber-500' : 'bg-slate-300'}`} />
                              <div>
                                <div className="flex items-center justify-between">
                                  <span className="text-[11px] font-semibold text-slate-400 block">Sewing Assembly Line</span>
                                  {isAdmin && (
                                    <button
                                      type="button"
                                      onClick={() => setAdminEditPlan({ plan, stage: 'SEWING' })}
                                      className="p-1 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded transition-colors cursor-pointer"
                                      title="Admin: Edit Sewing Time"
                                    >
                                      <Pencil size={11} />
                                    </button>
                                  )}
                                </div>
                                <div className="flex flex-wrap justify-between items-center gap-2 mt-0.5">
                                  <span className="text-xs font-semibold text-slate-800">
                                    Status: <span className="text-indigo-600">{plan.sewingStatus || 'NOT_STARTED'}</span>
                                  </span>
                                  {plan.sewingStartedAt && <span className="text-[11px] text-slate-400 font-mono">{formatLogDate(plan.sewingStartedAt)}</span>}
                                </div>
                                {(plan.sewingStartedBy || plan.sewingCompletedBy) && (
                                  <p className="text-[11px] text-slate-400 mt-0.5">
                                    {plan.sewingStartedBy && `Started by ${plan.sewingStartedBy}`}
                                    {plan.sewingStartedBy && plan.sewingCompletedBy && ' · '}
                                    {plan.sewingCompletedBy && `Completed by ${plan.sewingCompletedBy}`}
                                  </p>
                                )}
                              </div>
                            </div>

                            {/* Wash */}
                            {isWashReq && (
                              <div className="relative">
                                <div className={`absolute -left-[21px] top-1 w-2.5 h-2.5 rounded-full border-2 border-white ${plan.washStatus === 'COMPLETED' ? 'bg-emerald-500' : plan.washStatus === 'IN_PROGRESS' ? 'bg-amber-400' : 'bg-slate-300'}`} />
                                <div>
                                  <div className="flex items-center justify-between">
                                    <span className="text-[11px] font-semibold text-slate-400 block">Washing & Laundry Plant</span>
                                    {isAdmin && (
                                      <button
                                        type="button"
                                        onClick={() => setAdminEditPlan({ plan, stage: 'WASH' })}
                                        className="p-1 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded transition-colors cursor-pointer"
                                        title="Admin: Edit Wash Time"
                                      >
                                        <Pencil size={11} />
                                      </button>
                                    )}
                                  </div>
                                  <div className="flex flex-wrap justify-between items-center gap-2 mt-0.5">
                                    <span className="text-xs font-semibold text-slate-800">
                                      Status: <span className="text-indigo-600">{plan.washStatus || 'NOT_STARTED'}</span>
                                    </span>
                                    {plan.washStartedAt && <span className="text-[11px] text-slate-400 font-mono">{formatLogDate(plan.washStartedAt)}</span>}
                                  </div>
                                  {(plan.washStartedBy || plan.washCompletedBy) && (
                                    <p className="text-[11px] text-slate-400 mt-0.5">
                                      {plan.washStartedBy && `Started by ${plan.washStartedBy}`}
                                      {plan.washStartedBy && plan.washCompletedBy && ' · '}
                                      {plan.washCompletedBy && `Completed by ${plan.washCompletedBy}`}
                                    </p>
                                  )}
                                </div>
                              </div>
                            )}

                            {/* Finishing */}
                            <div className="relative">
                              <div className={`absolute -left-[21px] top-1 w-2.5 h-2.5 rounded-full border-2 border-white ${plan.finishingStatus === 'COMPLETED' ? 'bg-emerald-500' : plan.finishingStatus === 'IN_PROGRESS' ? 'bg-amber-400' : 'bg-slate-300'}`} />
                              <div>
                                <div className="flex items-center justify-between">
                                  <span className="text-[11px] font-semibold text-slate-400 block">Finishing & Packing Floor</span>
                                  {isAdmin && (
                                    <button
                                      type="button"
                                      onClick={() => setAdminEditPlan({ plan, stage: 'FINISHING' })}
                                      className="p-1 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded transition-colors cursor-pointer"
                                      title="Admin: Edit Finishing Time"
                                    >
                                      <Pencil size={11} />
                                    </button>
                                  )}
                                </div>
                                <div className="flex flex-wrap justify-between items-center gap-2 mt-0.5">
                                  <span className="text-xs font-semibold text-slate-800">
                                    Status: <span className="text-indigo-600">{plan.finishingStatus || 'NOT_STARTED'}</span>
                                  </span>
                                  {plan.finishingStartedAt && <span className="text-[11px] text-slate-400 font-mono">{formatLogDate(plan.finishingStartedAt)}</span>}
                                </div>
                                {(plan.finishingStartedBy || plan.finishingCompletedBy) && (
                                  <p className="text-[11px] text-slate-400 mt-0.5">
                                    {plan.finishingStartedBy && `Started by ${plan.finishingStartedBy}`}
                                    {plan.finishingStartedBy && plan.finishingCompletedBy && ' · '}
                                    {plan.finishingCompletedBy && `Completed by ${plan.finishingCompletedBy}`}
                                  </p>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    }

                    if (activePopupTab === 'marker') {
                      return (
                        <div className="space-y-4">
                          <h4 className="text-xs font-bold text-slate-700">Lay Height & Marker Specifications</h4>
                          <div className="grid grid-cols-2 gap-px bg-slate-200 rounded-xl overflow-hidden border border-slate-200">
                            <div className="bg-slate-50 p-3">
                              <span className="text-[11px] font-medium text-slate-400 block">Plies Lay Count</span>
                              <span className="text-sm font-bold font-mono tabular-nums text-slate-900">{plan.layCount || 0} layers</span>
                            </div>
                            <div className="bg-slate-50 p-3">
                              <span className="text-[11px] font-medium text-slate-400 block">Standard Consumption</span>
                              <span className="text-sm font-bold font-mono tabular-nums text-slate-900">{plan.consumption || 'N/A'} yds/pc</span>
                            </div>
                            <div className="bg-slate-50 p-3">
                              <span className="text-[11px] font-medium text-slate-400 block">Marker Length</span>
                              <span className="text-sm font-bold font-mono tabular-nums text-slate-900">{plan.markerLength || 'N/A'} yds</span>
                            </div>
                            <div className="bg-slate-50 p-3">
                              <span className="text-[11px] font-medium text-slate-400 block">Planned Yield</span>
                              <span className="text-sm font-bold font-mono tabular-nums text-indigo-700">{plan.totalPlannedPcs} pcs</span>
                            </div>
                          </div>

                          <div className="space-y-2">
                            <span className="text-xs font-semibold text-slate-500 block">Ratio Multiplication (Sizes)</span>
                            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                              {Object.entries(plan.markerRatio || {}).map(([size, ratio]) => (
                                <div key={size} className="bg-slate-50 p-2.5 rounded-xl border border-slate-200 text-center">
                                  <span className="text-[11px] font-semibold text-slate-500 block">{size}</span>
                                  <span className="text-xs font-mono font-bold text-slate-900">x{ratio}</span>
                                  <span className="text-[10px] text-indigo-600 block mt-0.5 tabular-nums">({ratio * (plan.layCount || 0)} pcs)</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      );
                    }

                    if (activePopupTab === 'rolls') {
                      const batchRolls = rolls.filter(r => (plan.rollIds || []).includes(r.id));
                      return (
                        <div className="space-y-3">
                          <div className="flex justify-between items-center">
                            <h4 className="text-xs font-bold text-slate-700">Fabric Rolls Sourced in Batch</h4>
                            <span className="text-xs font-semibold text-indigo-700 tabular-nums">{batchRolls.length} rolls</span>
                          </div>

                          {batchRolls.length === 0 ? (
                            <div className="p-6 text-center bg-slate-50 border border-dashed border-slate-200 rounded-xl text-slate-400 text-xs">
                              No raw fabric roll records bound to this batch ID.
                            </div>
                          ) : (
                            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl max-h-[240px] overflow-y-auto">
                              {batchRolls.map(roll => {
                                const adj = plan.rollAdjustments?.[roll.id];
                                return (
                                  <div key={roll.id} className="p-3 bg-white flex items-center justify-between text-xs">
                                    <div className="space-y-0.5">
                                      <span className="font-mono font-bold text-slate-900 block">#{roll.factoryRollNo}</span>
                                      <span className="text-[11px] text-slate-400 block">
                                        Supplier: {roll.supplierRollNo} · Shade: <strong className="text-indigo-600">{roll.shade}</strong> · {roll.pattern}
                                      </span>
                                    </div>
                                    <div className="text-right tabular-nums">
                                      <span className="font-mono font-bold text-slate-900 block">{roll.currentYards} yds left</span>
                                      {adj !== undefined && (
                                        <span className="text-[11px] text-rose-600 font-semibold block">Used: -{adj} yds</span>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    }

                    return null;
                  })()
                ) : (
                  (() => {
                    const style = trackedItem.data as Order;
                    const stylePlans = cutPlans.filter(p => p.orderId === style.id);

                    if (activePopupTab === 'summary') {
                      const plannedQty = stylePlans.reduce((acc, curr) => acc + (curr.totalPlannedPcs || 0), 0);
                      const finishedPcs = stylePlans
                        .filter(p => p.finishingStatus === 'COMPLETED')
                        .reduce((acc, curr) => acc + (curr.totalPlannedPcs || 0), 0);
                      const progressPercentage = style.targetQty > 0
                        ? Math.round((finishedPcs / style.targetQty) * 100)
                        : 0;

                      return (
                        <div className="space-y-4">
                          <div className="flex justify-between items-center">
                            <h4 className="text-xs font-bold text-slate-700">Style Production Status</h4>
                            <span className="text-xs font-semibold text-indigo-700 tabular-nums">
                              {stylePlans.length} active batches
                            </span>
                          </div>

                          <div className="space-y-4 p-4 bg-slate-50 border border-slate-200 rounded-xl">
                            <div>
                              <div className="flex justify-between text-xs font-semibold mb-1.5">
                                <span className="text-slate-600">Overall Target Completion</span>
                                <span className="text-emerald-700 font-mono font-bold tabular-nums">{progressPercentage}%</span>
                              </div>
                              <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-emerald-500 rounded-full transition-all duration-500"
                                  style={{ width: `${Math.min(progressPercentage, 100)}%` }}
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-3 gap-px bg-slate-200 rounded-xl overflow-hidden border border-slate-200 text-center">
                              <div className="p-2.5 bg-white">
                                <span className="text-[11px] font-medium text-slate-400 block">Target</span>
                                <span className="text-xs font-mono font-bold tabular-nums text-slate-900">{style.targetQty} pcs</span>
                              </div>
                              <div className="p-2.5 bg-white">
                                <span className="text-[11px] font-medium text-slate-400 block">Planned</span>
                                <span className="text-xs font-mono font-bold tabular-nums text-indigo-600">{plannedQty} pcs</span>
                              </div>
                              <div className="p-2.5 bg-white">
                                <span className="text-[11px] font-medium text-slate-400 block">Finished</span>
                                <span className="text-xs font-mono font-bold tabular-nums text-emerald-600">{finishedPcs} pcs</span>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    }

                    if (activePopupTab === 'details') {
                      return (
                        <div className="space-y-4">
                          <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3">
                            <h4 className="text-xs font-bold text-slate-700">Size Breakdown Requirements</h4>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                              {Object.entries(style.sizeBreakdown || {}).map(([size, targetQty]) => (
                                <div key={size} className="bg-white p-2 rounded-lg border border-slate-200 text-center">
                                  <span className="text-[11px] font-semibold text-slate-500 block">{size}</span>
                                  <span className="text-xs font-mono font-bold tabular-nums text-slate-900">{targetQty} pcs</span>
                                </div>
                              ))}
                            </div>
                          </div>

                          <div className="space-y-2">
                            <h4 className="text-xs font-bold text-slate-700">Active Floor Batches ({stylePlans.length})</h4>
                            {stylePlans.length === 0 ? (
                              <p className="text-xs text-slate-400 p-4 bg-slate-50 border border-slate-200 rounded-xl">
                                No active batches created for this style.
                              </p>
                            ) : (
                              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl max-h-[180px] overflow-y-auto">
                                {stylePlans.map(plan => (
                                  <div
                                    key={plan.id}
                                    onClick={() => {
                                      setTrackedItem({ type: 'batch', data: plan, order: style });
                                      setActivePopupTab('summary');
                                    }}
                                    className="p-3 bg-white hover:bg-indigo-50/40 flex items-center justify-between text-xs cursor-pointer transition-colors"
                                  >
                                    <div>
                                      <span className="font-mono font-bold text-slate-900 block">MRN: {plan.mrnNo}</span>
                                      <span className="text-[11px] text-slate-400 block">Planned: {plan.totalPlannedPcs} pcs</span>
                                    </div>
                                    <div className="flex items-center gap-2">
                                      <span className={`text-[11px] font-semibold ${
                                        plan.status === 'COMPLETED' ? 'text-emerald-700' : 'text-slate-500'
                                      }`}>
                                        Cut: {plan.status === 'COMPLETED' ? 'Done' : plan.status}
                                      </span>
                                      <ChevronRight size={14} className="text-indigo-600" />
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    }

                    if (activePopupTab === 'trims') {
                      const orderTrims = trims.find(t => t.orderId === style.id);
                      return (
                        <div className="space-y-3">
                          <div className="flex justify-between items-center">
                            <h4 className="text-xs font-bold text-slate-700">Accessories & Trims Readiness</h4>
                            {orderTrims && (
                              <span className="text-[11px] text-indigo-700 font-medium tabular-nums">
                                Synced {new Date(orderTrims.updatedAt || Date.now()).toLocaleDateString()}
                              </span>
                            )}
                          </div>

                          {!orderTrims ? (
                            <div className="p-6 text-center bg-slate-50 border border-dashed border-slate-200 rounded-xl text-slate-400 text-xs">
                              No accessories trims tracking records checked in yet.
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              {[
                                { label: 'Sewing Thread', item: orderTrims.thread, fallback: 'Standard Thread' },
                                { label: 'Zippers', item: orderTrims.zipper, fallback: 'Polyester zippers' },
                                { label: 'Poly Bags', item: orderTrims.poly, fallback: 'Standard self-adhesive' },
                                { label: 'Buttons', item: orderTrims.button, fallback: 'Embossed buttons' }
                              ].map(({ label, item, fallback }) => (
                                <div key={label} className={`p-3 rounded-xl border ${item.received ? 'bg-emerald-50/40 border-emerald-200' : 'bg-slate-50 border-slate-200'}`}>
                                  <div className="flex items-center justify-between">
                                    <span className="text-[11px] font-semibold text-slate-500">{label}</span>
                                    <span className={`text-[11px] font-bold ${item.received ? 'text-emerald-700' : 'text-amber-700'}`}>
                                      {item.received ? 'Received' : 'Pending'}
                                    </span>
                                  </div>
                                  <p className="text-xs font-semibold text-slate-800 mt-1.5 truncate">{item.remarks || fallback}</p>
                                  {item.receivedDate && (
                                    <p className="text-[11px] text-slate-400 mt-0.5 truncate">By {item.receivedBy}</p>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    }

                    if (activePopupTab === 'rolls') {
                      const stylePlanRollIds = new Set(
                        cutPlans.filter(p => p.orderId === style.id).flatMap(p => p.rollIds || [])
                      );
                      const styleRolls = rolls.filter(
                        r =>
                          r.orderId === style.id ||
                          (r.styleCode && normalizeStyleKey(r.styleCode) === normalizeStyleKey(style.styleCode)) ||
                          (r.isShared && hasIssueLineForStyle(r, style.styleCode, rolls)) ||
                          stylePlanRollIds.has(r.id)
                      );
                      const totalYardsAvailable = styleRolls.reduce((acc, curr) => acc + (curr.currentYards || 0), 0);
                      const totalYardsOriginal = styleRolls.reduce((acc, curr) => acc + (curr.originalYards || 0), 0);

                      return (
                        <div className="space-y-3">
                          <div className="flex justify-between items-center">
                            <h4 className="text-xs font-bold text-slate-700">Allocated Fabric Rolls ({styleRolls.length})</h4>
                            <span className="text-xs font-mono font-bold text-indigo-700 tabular-nums">
                              {totalYardsAvailable.toLocaleString()} / {totalYardsOriginal.toLocaleString()} yds left
                            </span>
                          </div>

                          {styleRolls.length === 0 ? (
                            <div className="p-6 text-center bg-slate-50 border border-dashed border-slate-200 rounded-xl text-slate-400 text-xs">
                              No raw fabric rolls bound to this style.
                            </div>
                          ) : (
                            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl max-h-[220px] overflow-y-auto">
                              {styleRolls.map(roll => (
                                <div key={roll.id} className="p-3 bg-white flex items-center justify-between text-xs">
                                  <div className="space-y-0.5">
                                    <span className="font-mono font-bold text-slate-900 block">#{roll.factoryRollNo}</span>
                                    <span className="text-[11px] text-slate-400 block">
                                      Supplier: {roll.supplierRollNo} · Shade: <strong className="text-indigo-600">{roll.shade}</strong>
                                    </span>
                                  </div>
                                  <div className="text-right tabular-nums">
                                    <span className="font-mono font-bold text-slate-900 block">{roll.currentYards} yds</span>
                                    <span className="text-[11px] font-semibold text-emerald-700 block">{roll.status}</span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    }

                    return null;
                  })()
                )}
              </div>

              {/* Footer Actions */}
              <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-between items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (trackedItem.type === 'batch') {
                      const plan = trackedItem.data as CutPlan;
                      handleSelectStyle(plan.orderId);
                      setActiveBatchHighlight(plan.id);
                    } else {
                      const style = trackedItem.data as Order;
                      handleSelectStyle(style.id);
                      setActiveBatchHighlight(null);
                    }
                    setTrackedItem(null);
                  }}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer flex items-center gap-1.5"
                >
                  <Activity size={14} />
                  <span>Inspect Style</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTrackedItem(null)}
                  className="px-4 py-2 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-xl transition-colors cursor-pointer"
                >
                  Close
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Admin Stage Time & Status Editor Modal */}
      {adminEditPlan && (
        <AdminStageTimeModal
          isOpen={!!adminEditPlan}
          onClose={() => setAdminEditPlan(null)}
          user={user}
          plan={adminEditPlan.plan}
          order={orders.find(o => o.id === adminEditPlan.plan.orderId)}
          initialStage={adminEditPlan.stage}
          onSuccess={(msg) => setScanMessage({ text: msg, type: 'success' })}
        />
      )}
    </div>
  );
}
