import React, { useState, useEffect, useRef } from 'react';
import { collection, query, onSnapshot, updateDoc, doc } from 'firebase/firestore';
import { db, OperationType, handleFirestoreError } from '../lib/firebase';
import { commitQueuedWrite } from '../lib/offlineSync';
import { User, CutPlan, Order } from '../types';
import { 
  Play, 
  Square, 
  Search, 
  Lock, 
  Timer, 
  QrCode, 
  CheckCircle, 
  AlertTriangle, 
  Clock, 
  History, 
  User as UserIcon,
  Calendar,
  Camera,
  Keyboard,
  Pencil,
  Shield
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import QRCodeCameraScanner from './QRCodeCameraScanner';
import FinishingIcon from './FinishingIcon';
import AdminStageTimeModal, { StageType } from './AdminStageTimeModal';

export default function FinishingModule({ 
  user,
  initialSearchTerm,
  initialPlanId,
  onClearContext
}: { 
  user: User;
  initialSearchTerm?: string;
  initialPlanId?: string;
  onClearContext?: () => void;
}) {
  const [cutPlans, setCutPlans] = useState<CutPlan[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [scanInput, setScanInput] = useState('');
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(initialPlanId || null);
  const [searchTerm, setSearchTerm] = useState(initialSearchTerm || '');
  const [scanMessage, setScanMessage] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);
  const [useCameraScanner, setUseCameraScanner] = useState(false);

  useEffect(() => {
    if (initialSearchTerm !== undefined && initialSearchTerm !== '') {
      setSearchTerm(initialSearchTerm);
    }
    if (initialPlanId) {
      setSelectedPlanId(initialPlanId);
    }
  }, [initialSearchTerm, initialPlanId]);

  const scanInputRef = useRef<HTMLInputElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastProcessedRef = useRef<{ qrCode: string; time: number }>({ qrCode: '', time: 0 });

  // Initialize and unlock AudioContext on any user gesture
  useEffect(() => {
    const unlockAudio = () => {
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx && !audioCtxRef.current) {
          audioCtxRef.current = new AudioCtx();
        }
        if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
          audioCtxRef.current.resume();
        }
      } catch (e) {
        console.warn("Audio unlock gesture failed:", e);
      }
      window.removeEventListener('click', unlockAudio);
      window.removeEventListener('touchstart', unlockAudio);
    };

    window.addEventListener('click', unlockAudio, { passive: true });
    window.addEventListener('touchstart', unlockAudio, { passive: true });
    return () => {
      window.removeEventListener('click', unlockAudio);
      window.removeEventListener('touchstart', unlockAudio);
    };
  }, []);

  // Derive access permissions (Edit for FINISHING / ADMIN / IE; View-Only for other authorized roles)
  const hasEditPermission = Boolean(user?.roles?.includes('FINISHING') || user?.roles?.includes('ADMIN') || user?.rolePreset === 'IE');
  const isAdmin = Boolean(user?.roles?.includes('ADMIN') || user?.rolePreset === 'IE');
  const [adminEditPlan, setAdminEditPlan] = useState<{ plan: CutPlan; stage: StageType } | null>(null);

  // Load CutPlans and Orders in real-time
  useEffect(() => {
    const unsubscribePlans = onSnapshot(
      collection(db, 'cutPlans'),
      (snapshot) => {
        setCutPlans(snapshot.docs.map(d => ({ id: d.id, ...d.data() } as CutPlan)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'cutPlans')
    );

    const unsubscribeOrders = onSnapshot(
      collection(db, 'orders'),
      (snapshot) => {
        setOrders(snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Order)));
        setLoading(false);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'orders');
        setLoading(false);
      }
    );

    return () => {
      unsubscribePlans();
      unsubscribeOrders();
    };
  }, []);

  // Auto-focus QR Code scanner input
  useEffect(() => {
    if (scanInputRef.current) {
      scanInputRef.current.focus();
    }
  }, []);

  // Close camera scanner or plan card when ESC is pressed
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Esc') {
        if (useCameraScanner) {
          setUseCameraScanner(false);
          return;
        }
        if (selectedPlanId) {
          setSelectedPlanId(null);
          return;
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [useCameraScanner, selectedPlanId]);

  // Play Success Sound
  const playSuccessSound = () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        ctx.resume();
      }
      
      // Double pleasant high-pitch beep for successful capture
      const playBeep = (delay: number, pitch: number, duration: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.frequency.setValueAtTime(pitch, ctx.currentTime + delay);
        gain.gain.setValueAtTime(0.15, ctx.currentTime + delay);
        osc.start(ctx.currentTime + delay);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + delay + duration);
        osc.stop(ctx.currentTime + delay + duration);
      };

      playBeep(0, 1000, 0.08); // First beep
      playBeep(0.1, 1300, 0.08); // Second beep slightly higher
      
      if (navigator.vibrate) {
        navigator.vibrate([80, 50, 80]); // double haptic tap on supporting mobile devices
      }
    } catch (e) {
      console.warn("Audio feedback failed:", e);
    }
  };

  // Play Error Sound
  const playErrorSound = () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        ctx.resume();
      }
      
      // Low dual buzzing sound for warning / error
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      
      osc.type = 'sawtooth'; // Buzzer feel
      osc.frequency.setValueAtTime(120, ctx.currentTime);
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      osc.start();
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.35);
      osc.stop(ctx.currentTime + 0.35);
      
      if (navigator.vibrate) {
        navigator.vibrate(250); // longer single buzz for error
      }
    } catch (e) {
      console.warn("Audio feedback failed:", e);
    }
  };

  // Helper to flash temporary feedback messages on scan
  const showFeedback = (text: string, type: 'success' | 'error' | 'info') => {
    setScanMessage({ text, type });
    setTimeout(() => setScanMessage(null), 5000);
  };

  const processScannedQRCode = (qrCode: string) => {
    const cleanQRCode = qrCode.trim().toUpperCase();
    if (!cleanQRCode) return false;

    const now = Date.now();
    // Guard against rapid duplicate scans/inputs of the same code within 2.5 seconds
    if (cleanQRCode === lastProcessedRef.current.qrCode && now - lastProcessedRef.current.time < 2500) {
      return false;
    }
    lastProcessedRef.current = { qrCode: cleanQRCode, time: now };

    // 1. Search for a matching Cut Plan by MRN number
    let matchedPlan = cutPlans.find(plan => plan.mrnNo.trim().toUpperCase() === cleanQRCode);

    // 2. Try exact Style Code match
    if (!matchedPlan) {
      matchedPlan = cutPlans.find(plan => {
        const order = orders.find(o => o.id === plan.orderId);
        return order && order.styleCode.trim().toUpperCase() === cleanQRCode;
      });
    }

    // 3. Try partial Style Code match
    if (!matchedPlan) {
      matchedPlan = cutPlans.find(plan => {
        const order = orders.find(o => o.id === plan.orderId);
        return order && order.styleCode.trim().toUpperCase().includes(cleanQRCode);
      });
    }

    if (!matchedPlan) {
      showFeedback(`No batch card found with MRN or Style: "${cleanQRCode}"`, 'error');
      playErrorSound();
      return false;
    }

    // Play pleasant success chime/double beep
    playSuccessSound();

    // If already selected, trigger the next transition
    if (selectedPlanId === matchedPlan.id) {
      const currentFinishingStatus = matchedPlan.finishingStatus || 'NOT_STARTED';
      if (currentFinishingStatus === 'NOT_STARTED') {
        const order = orders.find(o => o.id === matchedPlan.orderId);
        const requiresWash = order?.washType !== 'NON-WASH';
        if (requiresWash && matchedPlan.washStatus !== 'COMPLETED') {
          showFeedback(`Cannot start finishing: Washing is not completed yet for batch ${matchedPlan.mrnNo} (Wash Status: ${matchedPlan.washStatus || 'NOT_STARTED'})`, 'error');
          playErrorSound();
          return false;
        }
        if (!requiresWash && matchedPlan.sewingStatus !== 'COMPLETED') {
          showFeedback(`Cannot start finishing: Sewing is not completed yet for batch ${matchedPlan.mrnNo} (Sewing Status: ${matchedPlan.sewingStatus || 'NOT_STARTED'})`, 'error');
          playErrorSound();
          return false;
        }
        handleStartFinishing(matchedPlan);
      } else if (currentFinishingStatus === 'IN_PROGRESS') {
        handleEndFinishing(matchedPlan);
      } else {
        showFeedback(`Batch ${matchedPlan.mrnNo} is already fully finished!`, 'info');
      }
    } else {
      // Select the plan and show feedback
      setSelectedPlanId(matchedPlan.id);
      const currentFinishingStatus = matchedPlan.finishingStatus || 'NOT_STARTED';
      const order = orders.find(o => o.id === matchedPlan.orderId);
      const requiresWash = order?.washType !== 'NON-WASH';
      const isPrereqMet = requiresWash 
        ? matchedPlan.washStatus === 'COMPLETED' 
        : matchedPlan.sewingStatus === 'COMPLETED';

      let statusLabel = 'Ready to Start';
      if (currentFinishingStatus === 'NOT_STARTED' && !isPrereqMet) {
        statusLabel = requiresWash 
          ? `Locked (Wash: ${matchedPlan.washStatus || 'NOT_STARTED'})` 
          : `Locked (Sewing: ${matchedPlan.sewingStatus || 'NOT_STARTED'})`;
      } else if (currentFinishingStatus === 'IN_PROGRESS') {
        statusLabel = 'In Progress (Scan again to End)';
      } else if (currentFinishingStatus === 'COMPLETED') {
        statusLabel = 'Completed';
      }

      showFeedback(`Loaded Batch ${matchedPlan.mrnNo} (${statusLabel})`, 'success');
    }
    return true;
  };

  // Handle QR Code submission (or Enter key from scanner)
  const handleQRCodeSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const success = processScannedQRCode(scanInput);
    if (success) {
      setScanInput('');
    }
  };

  // Handle camera scan success callback
  const handleCameraScanSuccess = (decodedText: string) => {
    processScannedQRCode(decodedText);
  };

  const handleStartFinishing = async (plan: CutPlan) => {
    if (!hasEditPermission) {
      alert("Permission Denied: You do not have permissions to manage finishing jobs.");
      return;
    }

    const order = orders.find(o => o.id === plan.orderId);
    const requiresWash = order?.washType !== 'NON-WASH';

    if (requiresWash) {
      if (plan.washStatus !== 'COMPLETED') {
        showFeedback(`Cannot start finishing: Washing must be completed first for batch ${plan.mrnNo} (Wash Status: ${plan.washStatus || 'NOT_STARTED'})`, 'error');
        playErrorSound();
        return;
      }
    } else {
      if (plan.sewingStatus !== 'COMPLETED') {
        showFeedback(`Cannot start finishing: Sewing must be completed first for batch ${plan.mrnNo} (Sewing Status: ${plan.sewingStatus || 'NOT_STARTED'})`, 'error');
        playErrorSound();
        return;
      }
    }

    try {
      const writeRes = await commitQueuedWrite(
        updateDoc(doc(db, 'cutPlans', plan.id), {
          finishingStatus: 'IN_PROGRESS',
          finishingStartedAt: new Date().toISOString(),
          finishingStartedBy: user.displayName || user.email
        })
      );
      showFeedback(`Finishing started for Batch: ${plan.mrnNo}${writeRes.queuedOffline ? ' (Pending Sync)' : ''}`, 'success');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `cutPlans/${plan.id}`);
    }
  };

  const handleEndFinishing = async (plan: CutPlan) => {
    if (!hasEditPermission) {
      alert("Permission Denied: You do not have permissions to manage finishing jobs.");
      return;
    }

    try {
      const writeRes = await commitQueuedWrite(
        updateDoc(doc(db, 'cutPlans', plan.id), {
          finishingStatus: 'COMPLETED',
          finishingCompletedAt: new Date().toISOString(),
          finishingCompletedBy: user.displayName || user.email
        })
      );
      showFeedback(`Finishing completed for Batch: ${plan.mrnNo}${writeRes.queuedOffline ? ' (Pending Sync)' : ''}`, 'success');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `cutPlans/${plan.id}`);
    }
  };

  // Derive currently selected plan and its order
  const selectedPlan = cutPlans.find(p => p.id === selectedPlanId);
  const selectedOrder = selectedPlan ? orders.find(o => o.id === selectedPlan.orderId) : null;

  // Filtered jobs list for the logs
  const filteredPlans = cutPlans.filter(plan => {
    const order = orders.find(o => o.id === plan.orderId);
    const code = (order?.styleCode || '').toLowerCase();
    const po = (order?.poNumber || '').toLowerCase();
    const mrn = (plan.mrnNo || '').toLowerCase();
    const term = searchTerm.toLowerCase();
    return code.includes(term) || po.includes(term) || mrn.includes(term);
  });

  const getOrderForPlan = (orderId: string) => orders.find(o => o.id === orderId);

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-2xl font-bold text-slate-900 tracking-tight">Finishing Operations</h2>
            {!hasEditPermission && (
              <span className="px-2 py-0.5 bg-rose-50 border border-rose-200 rounded text-[9px] font-black uppercase tracking-wider text-rose-600 font-mono flex items-center gap-1">
                <Lock size={10} /> View Only
              </span>
            )}
          </div>
          <p className="text-slate-500 text-sm">Scan batch card QR codes to track active garment finishing and packing progress.</p>
        </div>
        <div className="flex items-center gap-3 bg-indigo-50 text-indigo-700 px-4 py-2 rounded-xl border border-indigo-100 self-start sm:self-auto">
          <Timer size={14} className="animate-spin" />
          <span className="text-[10px] font-bold uppercase tracking-widest">Station: Real-Time Sync</span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left Side: Scan Control Panel */}
        <div className="lg:col-span-5 space-y-6">
          <div className="professional-card space-y-6 !p-6 border-slate-300">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-4">
              <QrCode className="text-indigo-600" size={20} />
              <h3 className="text-sm font-black uppercase tracking-widest text-slate-800">QR Code Portal</h3>
            </div>

            {/* Dynamic input depending on active method */}
            {!useCameraScanner ? (
              <form onSubmit={handleQRCodeSubmit} className="space-y-4">
                <div className="space-y-2">
                  <label className="text-[10px] font-black uppercase text-slate-400 tracking-widest block">
                    Scan / Input QR Code (MRN) or Style No
                  </label>
                  <div className="relative group">
                    <QrCode className="absolute left-3.5 sm:left-4 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-indigo-600 transition-colors animate-pulse" size={18} />
                    <input
                      ref={scanInputRef}
                      type="text"
                      placeholder="Scan QR, Type MRN or Style..."
                      value={scanInput}
                      onChange={(e) => setScanInput(e.target.value)}
                      className="w-full pl-10 sm:pl-12 pr-28 sm:pr-36 py-3.5 sm:py-4 bg-slate-50 border-2 border-slate-200 rounded-2xl outline-none focus:border-indigo-600 focus:bg-white font-mono font-bold text-slate-900 transition-all text-xs sm:text-sm uppercase"
                    />
                    <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setUseCameraScanner(true)}
                        title="Scan with Camera"
                        className="bg-indigo-50 hover:bg-indigo-100 text-indigo-600 p-2.5 rounded-xl transition-all cursor-pointer flex items-center justify-center border border-indigo-200 shadow-sm"
                      >
                        <Camera size={16} />
                      </button>
                      <button
                        type="submit"
                        className="bg-indigo-600 hover:bg-slate-900 text-white font-bold text-[10px] uppercase tracking-widest px-4 py-2.5 rounded-xl transition-all cursor-pointer"
                      >
                        Submit
                      </button>
                    </div>
                  </div>
                </div>
              </form>
            ) : (
              <div className="space-y-4">
                <QRCodeCameraScanner
                  active={useCameraScanner}
                  onScanSuccess={handleCameraScanSuccess}
                  onScanError={(err) => console.log('Scan attempt...', err)}
                />
                <button
                  type="button"
                  onClick={() => setUseCameraScanner(false)}
                  className="w-full bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs uppercase tracking-widest py-2.5 rounded-xl border border-slate-200 transition-all cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Keyboard size={14} /> Use USB / Manual Input Instead
                </button>
              </div>
            )}

            {/* Scan Feedback message */}
            <AnimatePresence mode="wait">
              {scanMessage && (
                <motion.div
                  initial={{ opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -5 }}
                  className={`p-3.5 rounded-xl border text-xs font-bold flex items-center gap-2.5 ${
                    scanMessage.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : scanMessage.type === 'error'
                      ? 'bg-rose-50 border-rose-200 text-rose-800'
                      : 'bg-indigo-50 border-indigo-200 text-indigo-800'
                  }`}
                >
                  {scanMessage.type === 'success' ? (
                    <CheckCircle size={16} className="text-emerald-500 shrink-0" />
                  ) : scanMessage.type === 'error' ? (
                    <AlertTriangle size={16} className="text-rose-500 shrink-0" />
                  ) : (
                    <Clock size={16} className="text-indigo-500 shrink-0" />
                  )}
                  <span>{scanMessage.text}</span>
                </motion.div>
              )}
            </AnimatePresence>

          </div>

          {/* Active Workpiece Details */}
          <AnimatePresence mode="wait">
            {selectedPlan ? (
              <motion.div
                key={selectedPlan.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="professional-card border-indigo-200/50 bg-indigo-50/10 !p-4 sm:!p-6"
              >
                <div className="flex flex-wrap justify-between items-start gap-2 border-b border-slate-150 pb-4 mb-4">
                  <div>
                    <span className="text-[9px] font-black tracking-widest text-indigo-600 uppercase">Selected Batch</span>
                    <h4 className="text-lg font-black text-slate-900 tracking-tight font-mono">{selectedPlan.mrnNo}</h4>
                    <p className="text-[10px] font-bold text-slate-400 font-mono mt-0.5">PO: {selectedOrder?.poNumber || 'N/A'}</p>
                  </div>
                  <div className="text-right">
                    {/* Finishing Status Badge */}
                    {(() => {
                      const status = selectedPlan.finishingStatus || 'NOT_STARTED';
                      if (status === 'NOT_STARTED') {
                        return <span className="px-2.5 py-1 rounded bg-slate-200 text-slate-700 text-[9px] font-black uppercase tracking-wider">Not Started</span>;
                      } else if (status === 'IN_PROGRESS') {
                        return <span className="px-2.5 py-1 rounded bg-amber-500 text-white text-[9px] font-black uppercase tracking-wider animate-pulse">Finishing In Progress</span>;
                      } else {
                        return <span className="px-2.5 py-1 rounded bg-emerald-600 text-white text-[9px] font-black uppercase tracking-wider">Completed</span>;
                      }
                    })()}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 text-xs mb-6">
                  <div>
                    <span className="text-[9px] font-black uppercase text-slate-400 tracking-widest block">Style Code</span>
                    <span className="text-xs font-black text-slate-900 block mt-0.5">{selectedOrder?.styleCode || 'N/A'}</span>
                  </div>
                  <div>
                    <span className="text-[9px] font-black uppercase text-slate-400 tracking-widest block">Fabric Type</span>
                    <span className="text-xs font-semibold text-slate-800 block mt-0.5">{selectedOrder?.fabricType || 'N/A'}</span>
                  </div>
                  <div>
                    <span className="text-[9px] font-black uppercase text-slate-400 tracking-widest block">Target Pieces</span>
                    <span className="text-xs font-bold text-indigo-600 font-mono block mt-0.5">{selectedPlan.totalPlannedPcs} PCS</span>
                  </div>
                  <div>
                    <span className="text-[9px] font-black uppercase text-slate-400 tracking-widest block">Planned On</span>
                    <span className="text-xs font-semibold text-slate-800 block mt-0.5">{new Date(selectedPlan.createdAt).toLocaleDateString()}</span>
                  </div>
                </div>

                {/* Tracking Timestamps */}
                <div className="bg-white p-4 rounded-xl border border-slate-150 space-y-3 mb-6">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                    <span className="text-[10px] font-black uppercase text-slate-400 tracking-wider flex items-center gap-1.5">
                      <Clock size={11} className="text-slate-400" /> Finishing Timestamps
                    </span>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => setAdminEditPlan({ plan: selectedPlan, stage: 'FINISHING' })}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[9px] font-black text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200/80 rounded-md transition-colors cursor-pointer uppercase tracking-wider shadow-2xs"
                        title="Admin: Edit Finishing Times and Status"
                      >
                        <Shield size={10} className="text-indigo-600" />
                        <Pencil size={9} /> Edit Time (Admin)
                      </button>
                    )}
                  </div>

                  <div className="flex justify-between items-center text-xs">
                    <span className="text-slate-400 font-medium flex items-center gap-1.5"><Clock size={12} /> Start Time</span>
                    <span className="font-mono font-bold text-slate-800">
                      {selectedPlan.finishingStartedAt ? new Date(selectedPlan.finishingStartedAt).toLocaleTimeString() : '—'}
                    </span>
                  </div>
                  {selectedPlan.finishingStartedBy && (
                    <div className="flex justify-between items-center text-[10px] -mt-1 pb-1 border-b border-slate-100">
                      <span className="text-slate-400 font-medium">Started By</span>
                      <span className="font-medium text-slate-500">{selectedPlan.finishingStartedBy}</span>
                    </div>
                  )}

                  <div className="flex justify-between items-center text-xs">
                    <span className="text-slate-400 font-medium flex items-center gap-1.5"><CheckCircle size={12} /> End Time</span>
                    <span className="font-mono font-bold text-slate-800">
                      {selectedPlan.finishingCompletedAt ? new Date(selectedPlan.finishingCompletedAt).toLocaleTimeString() : '—'}
                    </span>
                  </div>
                  {selectedPlan.finishingCompletedBy && (
                    <div className="flex justify-between items-center text-[10px] -mt-1">
                      <span className="text-slate-400 font-medium">Completed By</span>
                      <span className="font-medium text-slate-500">{selectedPlan.finishingCompletedBy}</span>
                    </div>
                  )}
                </div>

                {/* Direct Action Buttons */}
                <div className="flex flex-col gap-3">
                  {(() => {
                    const status = selectedPlan.finishingStatus || 'NOT_STARTED';
                    const requiresWash = selectedOrder?.washType !== 'NON-WASH';
                    const isWashCompleted = selectedPlan.washStatus === 'COMPLETED';
                    const isSewingCompleted = selectedPlan.sewingStatus === 'COMPLETED';
                    const isPrereqMet = requiresWash ? isWashCompleted : isSewingCompleted;

                    if (status === 'NOT_STARTED') {
                      if (!isPrereqMet) {
                        return (
                          <div className="space-y-3">
                            <div className="p-3.5 bg-amber-50 border border-amber-200/80 rounded-xl text-amber-900 text-xs flex items-start gap-2.5">
                              <Lock className="text-amber-600 shrink-0 mt-0.5" size={16} />
                              <div>
                                <p className="font-bold text-[11px] uppercase tracking-wider text-amber-800">
                                  {requiresWash 
                                    ? `Washing Incomplete (Status: ${selectedPlan.washStatus || 'NOT_STARTED'})` 
                                    : `Sewing Incomplete (Status: ${selectedPlan.sewingStatus || 'NOT_STARTED'})`}
                                </p>
                                <p className="text-[11px] text-amber-700 mt-1 leading-relaxed">
                                  {requiresWash 
                                    ? 'Finishing cannot begin until this batch has returned from Washing. Please complete washing before finishing.'
                                    : 'Finishing cannot begin until Sewing is completed for this Non-Wash style.'}
                                </p>
                              </div>
                            </div>
                            <button
                              disabled
                              title="Previous manufacturing stage must be completed first"
                              className="w-full bg-slate-100 text-slate-400 border border-slate-200 font-bold text-xs uppercase tracking-widest py-3.5 px-4 rounded-xl flex items-center justify-center gap-2 cursor-not-allowed select-none"
                            >
                              <Lock size={14} className="text-slate-400" /> Start Finishing (Locked)
                            </button>
                          </div>
                        );
                      }
                      return (
                        <button
                          onClick={() => handleStartFinishing(selectedPlan)}
                          className="w-full bg-emerald-600 hover:bg-slate-900 text-white font-bold text-xs uppercase tracking-widest py-3.5 px-4 rounded-xl flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/10 transition-all cursor-pointer"
                        >
                          <Play size={14} /> Start Finishing
                        </button>
                      );
                    } else if (status === 'IN_PROGRESS') {
                      return (
                        <button
                          onClick={() => handleEndFinishing(selectedPlan)}
                          className="w-full bg-rose-600 hover:bg-slate-900 text-white font-bold text-xs uppercase tracking-widest py-3.5 px-4 rounded-xl flex items-center justify-center gap-2 shadow-lg shadow-rose-600/10 transition-all cursor-pointer"
                        >
                          <Square size={14} /> End Finishing
                        </button>
                      );
                    } else {
                      return (
                        <div className="w-full bg-emerald-100 text-emerald-800 font-black text-xs uppercase tracking-widest py-3.5 px-4 rounded-xl flex items-center justify-center gap-2 border border-emerald-200">
                          <CheckCircle size={14} /> Finishing Fully Completed
                        </div>
                      );
                    }
                  })()}
                </div>
              </motion.div>
            ) : (
              <div className="professional-card border-dashed border-2 border-slate-200 py-16 text-center text-slate-400">
                <QrCode className="mx-auto text-slate-200 mb-3 animate-pulse" size={40} />
                <p className="text-xs font-semibold italic">Scan or select a batch to view work progress and logs.</p>
              </div>
            )}
          </AnimatePresence>
        </div>

        {/* Right Side: Finishing Dashboard Logs & Search */}
        <div className="lg:col-span-7 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
              <History size={14} /> Active & Historic Finishing Batchess
            </h3>
            <div className="relative group min-w-[240px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-indigo-600 transition-colors" size={14} />
              <input
                type="text"
                placeholder="Search MRN, Style, PO..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="pl-9 pr-4 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-indigo-600 outline-none w-full shadow-sm transition-all text-slate-800"
              />
            </div>
          </div>

          {loading ? (
            <div className="py-20 text-center text-slate-400 font-mono text-xs uppercase animate-pulse">Syncing...</div>
          ) : cutPlans.length === 0 ? (
            <div className="py-24 text-center bg-white border-2 border-dashed border-slate-200 rounded-3xl">
              <FinishingIcon size={48} className="mx-auto mb-4 text-slate-100" />
              <p className="text-slate-400 font-medium italic">No cut plans currently created in the system.</p>
            </div>
          ) : filteredPlans.length === 0 ? (
            <div className="py-24 text-center bg-white border-2 border-dashed border-slate-200 rounded-3xl">
              <Search size={48} className="mx-auto mb-4 text-slate-100" />
              <p className="text-slate-400 font-medium italic">No batches match your filter terms.</p>
            </div>
          ) : (
            <div className="space-y-3 max-h-[640px] overflow-y-auto pr-1">
              {filteredPlans.map(plan => {
                const isSelected = selectedPlanId === plan.id;
                const order = getOrderForPlan(plan.orderId);
                const status = plan.finishingStatus || 'NOT_STARTED';

                return (
                  <motion.div
                    key={plan.id}
                    layout
                    onClick={() => {
                      setSelectedPlanId(plan.id);
                    }}
                    className={`professional-card cursor-pointer transition-all !p-4 border-2 ${
                      isSelected 
                        ? 'border-indigo-600 bg-indigo-50/5 ring-4 ring-indigo-600/10' 
                        : 'hover:border-slate-300'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3">
                      <div className="flex items-center gap-3">
                        <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                          isSelected 
                            ? 'bg-indigo-600 text-white' 
                            : 'bg-slate-100 text-slate-400'
                        }`}>
                          <FinishingIcon size={16} />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-black text-xs text-slate-900 underline decoration-slate-100 underline-offset-4">
                              {plan.mrnNo}
                            </span>
                            {/* Finishing Status Badge */}
                            {status === 'NOT_STARTED' && (
                              <span className="px-1.5 py-0.2 bg-slate-100 text-slate-500 rounded text-[8px] font-bold uppercase tracking-wider border border-slate-200">
                                Not Started
                              </span>
                            )}
                            {status === 'IN_PROGRESS' && (
                              <span className="px-1.5 py-0.2 bg-amber-100 text-amber-700 rounded text-[8px] font-black uppercase tracking-wider border border-amber-200 animate-pulse">
                                In Progress
                              </span>
                            )}
                            {status === 'COMPLETED' && (
                              <span className="px-1.5 py-0.2 bg-emerald-100 text-emerald-700 rounded text-[8px] font-black uppercase tracking-wider border border-emerald-200">
                                Completed
                              </span>
                            )}

                            {/* Prerequisite Status Badge */}
                            {(() => {
                              const reqWash = order?.washType !== 'NON-WASH';
                              if (reqWash) {
                                return plan.washStatus === 'COMPLETED' ? (
                                  <span className="px-1.5 py-0.2 bg-emerald-50 text-emerald-700 rounded text-[8px] font-bold uppercase tracking-wider border border-emerald-200">
                                    Wash Done
                                  </span>
                                ) : (
                                  <span className="px-1.5 py-0.2 bg-amber-50 text-amber-700 rounded text-[8px] font-bold uppercase tracking-wider border border-amber-200 flex items-center gap-0.5">
                                    <Lock size={8} /> Wash Pending
                                  </span>
                                );
                              } else {
                                return plan.sewingStatus === 'COMPLETED' ? (
                                  <span className="px-1.5 py-0.2 bg-emerald-50 text-emerald-700 rounded text-[8px] font-bold uppercase tracking-wider border border-emerald-200">
                                    Sew Done
                                  </span>
                                ) : (
                                  <span className="px-1.5 py-0.2 bg-amber-50 text-amber-700 rounded text-[8px] font-bold uppercase tracking-wider border border-amber-200 flex items-center gap-0.5">
                                    <Lock size={8} /> Sew Pending
                                  </span>
                                );
                              }
                            })()}
                          </div>
                          <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-0.5">
                            Style: {order?.styleCode || 'N/A'} • PO: {order?.poNumber || 'N/A'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-4 border-t sm:border-t-0 pt-2.5 sm:pt-0 border-slate-100">
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setAdminEditPlan({ plan, stage: 'FINISHING' });
                            }}
                            className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors cursor-pointer border border-transparent hover:border-indigo-200 shrink-0"
                            title="Admin: Edit Finishing Times and Status"
                          >
                            <Pencil size={13} />
                          </button>
                        )}

                        <div className="text-right">
                          <p className="text-xs font-black text-indigo-600 font-mono leading-none">{plan.totalPlannedPcs} PCS</p>
                          <span className="text-[8px] font-bold text-slate-400 uppercase tracking-wider">Total Output</span>
                        </div>

                        {/* Detailed timestamp logging */}
                        <div className="text-right text-[10px] text-slate-400 font-semibold space-y-0.5">
                          {plan.finishingStartedAt && (
                            <div className="flex items-center gap-1 justify-end">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                              <span>S: {new Date(plan.finishingStartedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                            </div>
                          )}
                          {plan.finishingCompletedAt && (
                            <div className="flex items-center gap-1 justify-end">
                              <span className="w-1.5 h-1.5 rounded-full bg-indigo-500" />
                              <span>E: {new Date(plan.finishingCompletedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                            </div>
                          )}
                          {!plan.finishingStartedAt && <span className="text-slate-300 italic">No activity logged</span>}
                        </div>
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Admin Stage Time & Status Modal */}
      {adminEditPlan && (
        <AdminStageTimeModal
          isOpen={!!adminEditPlan}
          onClose={() => setAdminEditPlan(null)}
          user={user}
          plan={adminEditPlan.plan}
          order={orders.find(o => o.id === adminEditPlan.plan.orderId)}
          initialStage={adminEditPlan.stage}
          onSuccess={(msg) => showFeedback(msg, 'success')}
        />
      )}
    </div>
  );
}
