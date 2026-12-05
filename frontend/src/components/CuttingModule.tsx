import React, { useState, useEffect, useRef } from 'react';
import { collection, query, onSnapshot, where, updateDoc, doc, runTransaction, writeBatch } from 'firebase/firestore';
import { db, OperationType, handleFirestoreError } from '../lib/firebase';
import { commitQueuedWrite, executeTransactionWithOfflineFallback, extractPendingDocIds } from '../lib/offlineSync';
import { User, CutPlan, Roll, Order } from '../types';
import { Scissors, CheckCircle, Ruler, AlertTriangle, RefreshCcw, ArrowRight, LayoutDashboard, Package, ChevronRight, Search, Lock, QrCode, Camera, Keyboard, Info } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import QRCodeCameraScanner from './QRCodeCameraScanner';
import { markRollIssueLinesOnCut } from '../lib/sharedRollHelpers';

export default function CuttingModule({ 
  user,
  initialSearchTerm,
  initialJobId,
  onClearContext
}: { 
  user: User;
  initialSearchTerm?: string;
  initialJobId?: string;
  onClearContext?: () => void;
}) {
  const [activeJobs, setActiveJobs] = useState<CutPlan[]>([]);
  const [pendingJobIds, setPendingJobIds] = useState<Set<string>>(new Set());
  const [allRolls, setAllRolls] = useState<Roll[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(initialJobId || null);
  const [searchTerm, setSearchTerm] = useState(initialSearchTerm || '');

  useEffect(() => {
    if (initialSearchTerm !== undefined && initialSearchTerm !== '') {
      setSearchTerm(initialSearchTerm);
    }
    if (initialJobId) {
      setSelectedJobId(initialJobId);
    }
  }, [initialSearchTerm, initialJobId]);

  // Derived selected job
  const selectedJob = activeJobs.find(j => j.id === selectedJobId);

  // Filtered jobs list (by Style Code, PO number, MRN number, etc.)
  const filteredJobs = activeJobs.filter(job => {
    const order = orders.find(o => o.id === job.orderId);
    const code = (order?.styleCode || '').toLowerCase();
    const po = (order?.poNumber || '').toLowerCase();
    const buyer = (order?.buyer || '').toLowerCase();
    const mrn = (job.mrnNo || '').toLowerCase();
    const term = searchTerm.toLowerCase();
    return code.includes(term) || po.includes(term) || buyer.includes(term) || mrn.includes(term);
  });

  // Pattern Validation
  const selectedRolls = selectedJob?.rollIds.map(rid => allRolls.find(r => r.id === rid)).filter(Boolean) as Roll[];
  const uniquePatterns = Array.from(new Set(selectedRolls?.map(r => r.pattern || 'Unknown')));
  const patternConflict = uniquePatterns.length > 1;

  // Reconciliation state: actual physical remaining on each roll after cut & reject yards
  const [physicalLeftovers, setPhysicalLeftovers] = useState<Record<string, number>>({});
  const [rollRejects, setRollRejects] = useState<Record<string, number>>({});
  const [executing, setExecuting] = useState(false);

  // Calculate planned fabric consumption and expected remnant per roll
  const computeRollExpectations = (job: CutPlan) => {
    const totalFabricNeeded = (job.markerLength || 0) * job.layCount;
    let remaining = totalFabricNeeded;
    const expectations: Record<string, { plannedConsumed: number; expectedLeftover: number }> = {};

    for (const rollId of job.rollIds) {
      const roll = allRolls.find(r => r.id === rollId);
      if (!roll) continue;
      const consumed = Math.min(roll.currentYards, remaining);
      const rejectYds = rollRejects[rollId] || 0;
      const leftover = Math.max(0, Number((roll.currentYards - consumed - rejectYds).toFixed(2)));
      expectations[rollId] = {
        plannedConsumed: Number(consumed.toFixed(2)),
        expectedLeftover: leftover
      };
      remaining = Math.max(0, Number((remaining - consumed).toFixed(2)));
    }
    return expectations;
  };

  const rollExpectations = selectedJob ? computeRollExpectations(selectedJob) : {};

  // Scanning state
  const [scanInput, setScanInput] = useState('');
  const [scanMessage, setScanMessage] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);
  const [useCameraScanner, setUseCameraScanner] = useState(false);

  const scanInputRef = useRef<HTMLInputElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastProcessedRef = useRef<{ qrCode: string; time: number }>({ qrCode: '', time: 0 });

  // Auto-focus QR Code scanner input on manual mode
  useEffect(() => {
    if (!useCameraScanner && scanInputRef.current) {
      scanInputRef.current.focus();
    }
  }, [useCameraScanner, selectedJobId]);

  // Close active job form or camera scanner when ESC is pressed
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Esc') {
        if (useCameraScanner) {
          setUseCameraScanner(false);
          return;
        }
        if (selectedJobId) {
          setSelectedJobId(null);
          return;
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedJobId, useCameraScanner]);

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
        navigator.vibrate([80, 50, 80]);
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
      
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(120, ctx.currentTime);
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      osc.start();
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.35);
      osc.stop(ctx.currentTime + 0.35);
      
      if (navigator.vibrate) {
        navigator.vibrate(250);
      }
    } catch (e) {
      console.warn("Audio feedback failed:", e);
    }
  };

  const showFeedback = (text: string, type: 'success' | 'error' | 'info') => {
    setScanMessage({ text, type });
    setTimeout(() => setScanMessage(null), 5000);
  };

  const processScannedQRCode = (qrCode: string) => {
    const cleanQRCode = qrCode.trim().toUpperCase();
    if (!cleanQRCode) return false;

    const now = Date.now();
    if (cleanQRCode === lastProcessedRef.current.qrCode && now - lastProcessedRef.current.time < 2500) {
      return false;
    }
    lastProcessedRef.current = { qrCode: cleanQRCode, time: now };

    // Search for matching Cut Plan by MRN number
    let matchedPlan = activeJobs.find(plan => plan.mrnNo.trim().toUpperCase() === cleanQRCode);

    // Try finding by PO number or Reference Number
    if (!matchedPlan) {
      matchedPlan = activeJobs.find(plan => {
        const order = orders.find(o => o.id === plan.orderId);
        return order && (
          order.poNumber.trim().toUpperCase() === cleanQRCode ||
          order.referenceNumber?.trim().toUpperCase() === cleanQRCode
        );
      });
    }

    // Try partial MRN or PO/Style/Reference
    if (!matchedPlan) {
      matchedPlan = activeJobs.find(plan => {
        const order = orders.find(o => o.id === plan.orderId);
        const matchesStyle = order?.styleCode.trim().toUpperCase().includes(cleanQRCode);
        const matchesPO = order?.poNumber.trim().toUpperCase().includes(cleanQRCode);
        const matchesRef = order?.referenceNumber?.trim().toUpperCase().includes(cleanQRCode);
        const matchesMRN = plan.mrnNo.trim().toUpperCase().includes(cleanQRCode);
        return matchesStyle || matchesPO || matchesRef || matchesMRN;
      });
    }

    if (!matchedPlan) {
      showFeedback(`No active assignment found for: "${cleanQRCode}"`, 'error');
      playErrorSound();
      return false;
    }

    playSuccessSound();
    setSelectedJobId(matchedPlan.id);
    setPhysicalLeftovers({});
    showFeedback(`Successfully loaded assignment: ${matchedPlan.mrnNo}`, 'success');
    return true;
  };

  const handleQRCodeSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const success = processScannedQRCode(scanInput);
    if (success) {
      setScanInput('');
    }
  };

  const handleCameraScanSuccess = (decodedText: string) => {
    processScannedQRCode(decodedText);
  };

  useEffect(() => {
    // Active jobs
    const qJobs = query(collection(db, 'cutPlans'), where('status', 'in', ['PLANNED', 'IN_PROGRESS']));
    const unsubscribeJobs = onSnapshot(
      qJobs,
      { includeMetadataChanges: true },
      (snapshot) => {
        const jobs = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as CutPlan));
        setActiveJobs(jobs);
        setPendingJobIds(extractPendingDocIds(snapshot));
        // If the selected job is no longer in the active list (e.g. COMPLETED), deselect it
        if (selectedJobId && !jobs.some(j => j.id === selectedJobId)) {
          setSelectedJobId(null);
        }
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'cutPlans')
    );

    // Rolls (to get details)
    const unsubscribeRolls = onSnapshot(
      collection(db, 'rolls'), 
      (snapshot) => {
        setAllRolls(snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Roll)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'rolls')
    );

    // Orders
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
      unsubscribeJobs();
      unsubscribeRolls();
      unsubscribeOrders();
    };
  }, []);

  const handleStartJob = async () => {
    if (!selectedJob) return;
    const hasEditPermission = user.roles?.includes('CUTTER') || user.roles?.includes('ADMIN');
    if (!hasEditPermission) {
      alert("Permission Denied: You do not have permission to execute cutting jobs.");
      return;
    }

    setExecuting(true);
    try {
      const writeRes = await commitQueuedWrite(
        updateDoc(doc(db, 'cutPlans', selectedJob.id), { status: 'IN_PROGRESS' })
      );
      if (writeRes.queuedOffline) {
        showFeedback(`Cut job ${selectedJob.mrnNo} started offline (Pending Sync).`, 'info');
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `cutPlans/${selectedJob.id}`);
    } finally {
      setExecuting(false);
    }
  };

  const handleCompleteJob = async () => {
    if (!selectedJob) return;
    const hasEditPermission = user.roles?.includes('CUTTER') || user.roles?.includes('ADMIN');
    if (!hasEditPermission) {
      alert("Permission Denied: You do not have permission to execute cutting jobs.");
      return;
    }

    setExecuting(true);

    try {
      const computedVariances: Record<string, number> = {};

      const applyCutCompletion = (
        planData: CutPlan,
        planRefId: string,
        rollReads: { ref: any; rollId: string; data: any }[],
        updater: (ref: any, payload: Record<string, any>) => void
      ) => {
        if (planData.status !== 'IN_PROGRESS') {
          throw new Error(`Cut plan must be IN_PROGRESS before it can be completed (current status: ${planData.status}).`);
        }

        let remainingNeeded = (planData.markerLength || selectedJob.markerLength || 0) * (planData.layCount || selectedJob.layCount || 0);
        const txExpectations: Record<string, { plannedConsumed: number; expectedLeftover: number; currentYards: number }> = {};

        for (const { rollId, data: rollData } of rollReads) {
          const currentYards = Number(rollData.currentYards) || 0;
          const rejectYds = Number(rollRejects[rollId]) || 0;
          const consumed = Math.min(currentYards, remainingNeeded);
          const expectedLeftover = Math.max(0, Number((currentYards - consumed - rejectYds).toFixed(2)));

          txExpectations[rollId] = {
            plannedConsumed: Number(consumed.toFixed(2)),
            expectedLeftover,
            currentYards
          };

          remainingNeeded = Math.max(0, Number((remainingNeeded - consumed).toFixed(2)));
        }

        const rollConsumptions: Record<string, number> = {};
        const planOrder = orders.find(o => o.id === (planData.orderId || selectedJob.orderId));

        for (const { ref: rRef, rollId, data: rollData } of rollReads) {
          const exp = txExpectations[rollId];
          const confirmedLeftover = physicalLeftovers[rollId] !== undefined
            ? physicalLeftovers[rollId]
            : exp.expectedLeftover;

          if (confirmedLeftover < 0 || confirmedLeftover > exp.currentYards) {
            throw new Error(`Invalid confirmed leftover (${confirmedLeftover} Yds) for roll "${rollData.factoryRollNo || rollId}". Leftover must be between 0 and current balance (${exp.currentYards} Yds).`);
          }

          const variance = Number((confirmedLeftover - exp.expectedLeftover).toFixed(2));
          computedVariances[rollId] = variance;

          const remainingYards = Number(confirmedLeftover.toFixed(2));
          const actualConsumed = Math.max(0, Number((exp.currentYards - remainingYards).toFixed(2)));
          rollConsumptions[rollId] = actualConsumed;

          const rollUpdatePayload: Record<string, any> = {
            status: remainingYards < 0.1 ? 'CUT' : 'AVAILABLE',
            currentYards: remainingYards,
            reservedByPlan: null
          };

          if (rollData.isShared) {
            const cutStyleCode =
              planData.rollEntries?.find(e => e.rollId === rollId)?.styleCode ||
              planOrder?.styleCode ||
              rollData.styleCode ||
              '';
            rollUpdatePayload.issueLines = markRollIssueLinesOnCut(
              rollData.issueLines,
              cutStyleCode,
              planRefId
            );
          }

          updater(rRef, rollUpdatePayload);
        }

        updater(doc(db, 'cutPlans', planRefId), {
          status: 'COMPLETED',
          completedAt: new Date().toISOString(),
          rollAdjustments: computedVariances,
          rollConsumptions
        });
      };

      const { queuedOffline } = await executeTransactionWithOfflineFallback({
        database: db,
        runTransactionImpl: runTransaction,
        txFn: async (transaction) => {
          const planRef = doc(db, 'cutPlans', selectedJob.id);
          const planDoc = await transaction.get(planRef);
          if (!planDoc.exists()) {
            throw new Error("Cut plan not found in database.");
          }
          const planData = planDoc.data() as CutPlan;

          const rollReads: { ref: any; rollId: string; data: any }[] = [];
          for (const rollId of planData.rollIds || selectedJob.rollIds) {
            const rRef = doc(db, 'rolls', rollId);
            const rSnap = await transaction.get(rRef);
            if (!rSnap.exists()) {
              throw new Error(`Roll "${rollId}" was not found in inventory.`);
            }
            rollReads.push({ ref: rRef, rollId, data: rSnap.data() });
          }

          applyCutCompletion(planData, planRef.id, rollReads, (ref, payload) => {
            transaction.update(ref, payload);
          });
        },
        offlineFallbackFn: async () => {
          const batch = writeBatch(db);
          const rollReads = (selectedJob.rollIds || []).map((rollId) => {
            const cachedRoll = allRolls.find(r => r.id === rollId);
            if (!cachedRoll) {
              throw new Error(`Roll "${rollId}" is not available in local offline cache.`);
            }
            return {
              ref: doc(db, 'rolls', rollId),
              rollId,
              data: cachedRoll
            };
          });

          applyCutCompletion(selectedJob, selectedJob.id, rollReads, (ref, payload) => {
            batch.update(ref, payload);
          });

          await commitQueuedWrite(batch.commit());
        }
      });

      setSelectedJobId(null);
      setPhysicalLeftovers({});
      setRollRejects({});
      alert(
        queuedOffline
          ? "OFFLINE SAVED: Job completion and roll consumption were saved locally (Pending Sync) and will sync automatically when online."
          : "Job Completed & Inventory Reconciled Successfully!"
      );
    } catch (error: any) {
      console.error("Atomic job completion failed:", error);
      alert(error.message || "Failed to complete job.");
      handleFirestoreError(error, OperationType.UPDATE, `cutPlans/${selectedJob.id}`);
    } finally {
      setExecuting(false);
    }
  };

  const getRollData = (id: string) => allRolls.find(r => r.id === id);
  const getOrderData = (id: string) => orders.find(o => o.id === id);

  const hasEditPermission = Boolean(user.roles?.includes('CUTTER') || user.roles?.includes('ADMIN'));

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-2xl font-bold text-slate-900 tracking-tight">Cutting Room Floor</h2>
            {!hasEditPermission && (
              <span className="px-2 py-0.5 bg-rose-50 border border-rose-200 rounded text-[9px] font-black uppercase tracking-wider text-rose-600 font-mono flex items-center gap-1">
                <Lock size={10} /> View Only
              </span>
            )}
          </div>
          <p className="text-slate-500 text-sm">Execution of engineered cut jobs and material reconciliation.</p>
        </div>
        <div className="flex items-center gap-3 bg-emerald-50 text-emerald-700 px-4 py-2 rounded-xl border border-emerald-100 self-start sm:self-auto">
          <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          <span className="text-[10px] font-bold uppercase tracking-widest">Floor Status: Optimized</span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Jobs List */}
        <div className="lg:col-span-1 space-y-4">
          {/* Barcode / QR Code Scanning Portal */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <span className="text-[10px] font-black uppercase text-slate-800 tracking-wider flex items-center gap-1.5">
                <span className="p-1 bg-indigo-50 text-indigo-600 rounded-md">
                  <QrCode size={12} />
                </span>
                Scan Planner Barcode / QR Code
              </span>
              {useCameraScanner && (
                <button
                  type="button"
                  onClick={() => setUseCameraScanner(false)}
                  className="text-[9px] font-black text-rose-500 bg-rose-50 px-2 py-1 rounded hover:bg-rose-100 cursor-pointer transition-colors uppercase animate-pulse"
                >
                  Close Camera
                </button>
              )}
            </div>

            {!useCameraScanner ? (
              <form onSubmit={handleQRCodeSubmit} className="relative group">
                <QrCode className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-brand-accent transition-colors animate-pulse" size={14} />
                <input
                  ref={scanInputRef}
                  type="text"
                  placeholder="Scan planner code (MRN)..."
                  value={scanInput}
                  onChange={e => setScanInput(e.target.value)}
                  className="w-full pl-9 pr-20 sm:pr-24 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-brand-accent focus:bg-white font-mono font-bold text-xs text-slate-900 transition-all uppercase"
                />
                <div className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setUseCameraScanner(true)}
                    title="Scan with Camera"
                    className="bg-slate-100 hover:bg-slate-200 text-slate-600 p-1.5 rounded-lg transition-all cursor-pointer flex items-center justify-center border border-slate-200"
                  >
                    <Camera size={12} />
                  </button>
                  <button
                    type="submit"
                    className="bg-slate-900 hover:bg-brand-accent text-white font-bold text-[9px] uppercase tracking-wider px-2.5 py-1.5 rounded-lg transition-all cursor-pointer"
                  >
                    Load
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-3">
                <QRCodeCameraScanner
                  active={useCameraScanner}
                  onScanSuccess={handleCameraScanSuccess}
                  onScanError={(err) => console.log('Scan attempt...', err)}
                />
                <button
                  type="button"
                  onClick={() => setUseCameraScanner(false)}
                  className="w-full bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[10px] uppercase tracking-wider py-2 rounded-xl border border-slate-200 transition-all cursor-pointer flex items-center justify-center gap-1"
                >
                  <Keyboard size={12} /> Use Manual Input
                </button>
              </div>
            )}

            {/* Scan Feedback Message */}
            <AnimatePresence mode="wait">
              {scanMessage && (
                <motion.div
                  initial={{ opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -5 }}
                  className={`p-2.5 rounded-xl border text-[10px] font-bold flex items-center gap-2 ${
                    scanMessage.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : scanMessage.type === 'error'
                      ? 'bg-rose-50 border-rose-200 text-rose-800'
                      : 'bg-indigo-50 border-indigo-200 text-indigo-800'
                  }`}
                >
                  {scanMessage.type === 'success' ? (
                    <CheckCircle size={12} className="text-emerald-500 shrink-0" />
                  ) : scanMessage.type === 'error' ? (
                    <AlertTriangle size={12} className="text-rose-500 shrink-0" />
                  ) : (
                    <Info size={12} className="text-indigo-500 shrink-0" />
                  )}
                  <span>{scanMessage.text}</span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="space-y-3">
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
              <LayoutDashboard size={14} /> Available Assignments
            </h3>
            <div className="relative group">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-brand-accent transition-colors" size={14} />
              <input 
                type="text"
                placeholder="Search Style, PO, or MRN..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="pl-9 pr-4 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-brand-accent outline-none w-full shadow-sm transition-all text-slate-800"
              />
            </div>
          </div>
          
          {loading ? (
            <div className="py-20 text-center text-slate-400 font-mono text-xs uppercase animate-pulse">Syncing...</div>
          ) : activeJobs.length === 0 ? (
            <div className="py-24 text-center bg-white border-2 border-dashed border-slate-200 rounded-3xl">
              <Scissors size={48} className="mx-auto mb-4 text-slate-100" />
              <p className="text-slate-400 font-medium italic">No pending cut jobs synchronized for this station.</p>
            </div>
          ) : filteredJobs.length === 0 ? (
            <div className="py-24 text-center bg-white border-2 border-dashed border-slate-200 rounded-3xl">
              <Search size={48} className="mx-auto mb-4 text-slate-100" />
              <p className="text-slate-400 font-medium italic">No search results match your criteria.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              {filteredJobs.map(job => {
                const isActive = selectedJob?.id === job.id;
                return (
                  <motion.div 
                    key={job.id}
                    layout
                    className={`professional-card cursor-pointer transition-all !p-5 ${
                      isActive ? 'ring-4 ring-brand-accent/20 border-brand-accent bg-brand-accent/5' : 'hover:border-slate-300'
                    }`}
                    onClick={() => {
                      setSelectedJobId(job.id);
                      setPhysicalLeftovers({});
                    }}
                  >
                    <div className="flex justify-between items-center">
                      <div className="flex items-center gap-4">
                        <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${isActive ? 'bg-brand-accent text-white shadow-lg' : 'bg-slate-100 text-slate-400'}`}>
                          <Scissors size={18} />
                        </div>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-bold text-slate-900 font-mono tracking-tight underline decoration-slate-200 underline-offset-4">{job.mrnNo}</p>
                            {pendingJobIds.has(job.id) && (
                              <span className="px-2 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 rounded-md text-[9px] font-black uppercase tracking-wider">
                                Pending Sync
                              </span>
                            )}
                          </div>
                          <p className="text-[9px] font-mono font-bold text-slate-400 uppercase tracking-widest">PO: {getOrderData(job.orderId)?.poNumber || '?'}</p>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-lg font-mono font-bold text-slate-900 leading-tight">{job.totalPlannedPcs}</p>
                        <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest">Total PCS</p>
                      </div>
                    </div>
                    
                    {/* Size Ratio Preview */}
                    <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap gap-1.5 items-center">
                      <span className="text-[8px] font-black text-slate-400 uppercase tracking-widest mr-1">Ratios:</span>
                      {Object.entries(job.markerRatio || {}).map(([size, val]) => {
                        const numRatio = Number(val) || 0;
                        if (numRatio === 0) return null;
                        return (
                          <span key={size} className="px-1.5 py-0.5 bg-slate-100 text-[10px] font-mono font-black text-slate-700 rounded border border-slate-200 uppercase">
                            {size}:<span className="text-indigo-600 font-black">{numRatio}</span>
                          </span>
                        );
                      })}
                    </div>
                  </motion.div>
                );
              })}
            </div>
          )}
        </div>

        {/* Action Panel */}
        <div className="lg:col-span-2 space-y-4">
          <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
            <CheckCircle size={14} /> Job Execution Module
          </h3>
          
          <AnimatePresence mode="wait">
            {selectedJob ? (
              <motion.div 
                key={selectedJob.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 10 }}
                className="professional-card border-brand-accent/30 bg-slate-50/50 flex flex-col min-h-[500px]"
              >
                <div className="flex flex-col sm:flex-row justify-between items-start gap-3 mb-6 pb-6 border-b border-slate-200">
                  <div>
                    <h4 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tighter uppercase">{getOrderData(selectedJob.orderId)?.poNumber}</h4>
                    <p className="text-xs text-slate-500 font-bold uppercase font-mono tracking-widest mt-1">Material Requisition: {selectedJob.mrnNo}</p>
                  </div>
                  <div className="sm:text-right flex flex-col items-start sm:items-end">
                    <div className="flex items-center gap-2 mb-2">
                      {pendingJobIds.has(selectedJob.id) && (
                        <div className="px-2.5 py-1 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-black uppercase tracking-widest">
                          Pending Sync
                        </div>
                      )}
                      <div className="px-3 py-1 rounded bg-brand-accent text-white text-[10px] font-black uppercase tracking-widest shadow-lg shadow-brand-accent/20">
                        Execution Ready
                      </div>
                    </div>
                    <p className="text-sm font-bold text-slate-400 font-mono">STYLE: {getOrderData(selectedJob.orderId)?.styleCode}</p>
                  </div>
                </div>

                {patternConflict && (
                  <motion.div 
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className="mb-8 p-4 bg-rose-50 border-2 border-rose-200 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center gap-4 text-rose-700 shadow-sm"
                  >
                    <div className="w-12 h-12 bg-rose-500 rounded-xl flex items-center justify-center text-white shrink-0 shadow-lg shadow-rose-200">
                      <AlertTriangle size={24} />
                    </div>
                    <div className="flex-1">
                      <p className="text-sm font-black uppercase tracking-widest">CRITICAL: Pattern Mismatch Detected</p>
                      <p className="text-[10px] font-bold opacity-80 uppercase tracking-tight">The selected rolls for this batch contain different patterns: <span className="text-rose-900">{uniquePatterns.join(', ')}</span>. Mixing different patterns in a single cut job is strictly prohibited.</p>
                    </div>
                    <div className="bg-rose-100 px-3 py-1 rounded-lg text-[10px] font-black uppercase shrink-0">RECHECK ROLLS</div>
                  </motion.div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-10">
                  <div className="bg-white p-6 rounded-2xl border border-slate-100 shadow-sm">
                    <p className="data-label mb-2">Planned</p>
                    <p className="text-2xl font-mono font-bold text-slate-900">{selectedJob.totalPlannedPcs} <span className="text-xs font-normal text-slate-400">PCS</span></p>
                  </div>
                  <div className="bg-white p-6 rounded-2xl border border-slate-100 shadow-sm">
                    <p className="data-label mb-2">Lay</p>
                    <p className="text-2xl font-mono font-bold text-slate-900">{selectedJob.layCount} <span className="text-xs font-normal text-slate-400">Layers</span></p>
                  </div>
                  <div className="bg-white p-6 rounded-2xl border border-slate-100 shadow-sm">
                    <p className="data-label mb-2">Roll Qty.</p>
                    <p className="text-2xl font-mono font-bold text-slate-900">{selectedJob.rollIds.length} <span className="text-xs font-normal text-slate-400">Rolls</span></p>
                  </div>
                </div>

                {/* Marker Size Ratio Breakdown */}
                <div className="bg-indigo-50 border-2 border-indigo-100 rounded-2xl p-6 mb-10">
                  <span className="text-xs font-black uppercase text-indigo-700 tracking-wider font-sans mb-3.5 flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse" />
                    Marker Size Ratio Breakdown (Required Spreading / Cutting Guide)
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
                    {Object.entries(selectedJob.markerRatio || {}).map(([size, ratioVal]) => {
                      const numRatio = Number(ratioVal) || 0;
                      return (
                        <div key={size} className={`p-4 rounded-xl text-center border transition-all ${
                          numRatio > 0 
                            ? 'bg-white border-indigo-100 shadow-sm' 
                            : 'bg-indigo-50/30 border-dashed border-indigo-100/60 opacity-60'
                        }`}>
                          <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none mb-1.5">{size}</p>
                          <p className={`text-2xl font-black font-mono leading-none ${numRatio > 0 ? 'text-indigo-600' : 'text-slate-300'}`}>{numRatio}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-4 flex-1">
                  <div className="flex justify-between items-end">
                    <div>
                      <p className="data-label">Physical Reconciliation Audit</p>

                    </div>
                    <div className="bg-amber-50 text-amber-700 px-3 py-1 rounded-lg border border-amber-100 flex items-center gap-2">
                      <Ruler size={12} />
                      <span className="text-[9px] font-black uppercase tracking-widest">Floor Audit Logic</span>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3">
                    {selectedJob.rollIds.map(rid => {
                      const roll = getRollData(rid);
                      if (!roll) return null;
                      const exp = rollExpectations[rid] || { plannedConsumed: 0, expectedLeftover: 0 };
                      const currentVal = physicalLeftovers[rid] !== undefined ? physicalLeftovers[rid] : exp.expectedLeftover;
                      const variance = Number((currentVal - exp.expectedLeftover).toFixed(2));

                      return (
                        <div key={rid} className="bg-white p-5 rounded-2xl border border-slate-200 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-5 hover:shadow-md transition-shadow group">
                          <div className="flex items-center gap-4">
                            <div className="w-10 h-10 rounded-xl bg-slate-100 flex items-center justify-center text-slate-400 group-hover:bg-brand-accent group-hover:text-white transition-all shrink-0">
                              <Package size={20} />
                            </div>
                            <div>
                              <div className="flex items-center gap-2 mb-1.5">
                                <p className="text-xs font-bold text-slate-900 font-mono leading-none">{roll.factoryRollNo}</p>
                                {roll.isShared && (
                                  <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 border border-indigo-200 text-[8px] font-black uppercase">
                                    SHARED
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center flex-wrap gap-2 text-[9px] font-mono font-bold text-slate-500">
                                <span>{roll.shade} Shade</span>
                                <span>•</span>
                                <span>Start: <strong className="text-slate-800">{roll.currentYards.toFixed(2)} Yds</strong></span>
                                <span>•</span>
                                <span>Cut: <strong className="text-indigo-600">-{exp.plannedConsumed.toFixed(2)} Yds</strong></span>
                                <span>•</span>
                                <span>Expected Left: <strong className="text-emerald-700">{exp.expectedLeftover.toFixed(2)} Yds</strong></span>
                                {roll.pattern && (
                                  <span className={`px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-widest ${
                                    patternConflict ? 'bg-rose-100 text-rose-600 border border-rose-200' : 'bg-slate-100 text-slate-500'
                                  }`}>
                                    {roll.pattern}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                            {/* Reject Fabric Input */}
                            <div className="relative w-full sm:w-40">
                              <label className="absolute -top-2 left-3 bg-white px-1 text-[8px] font-black uppercase z-10 text-rose-600">
                                Reject Fabric (Yds)
                              </label>
                              <input 
                                type="number" 
                                step="0.01"
                                min="0"
                                max={roll.currentYards}
                                placeholder="0.00"
                                value={rollRejects[rid] === undefined ? '' : rollRejects[rid]}
                                onChange={e => {
                                  const val = e.target.value === '' ? 0 : Math.max(0, Number(e.target.value));
                                  setRollRejects(p => ({ ...p, [rid]: val }));
                                }}
                                className="w-full bg-rose-50/50 border-2 border-rose-200 rounded-xl px-3 py-3 text-base font-mono font-black text-rose-900 focus:border-rose-600 focus:bg-white outline-none text-right pr-10 transition-all"
                              />
                              <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[10px] font-black uppercase text-rose-400 pointer-events-none">
                                Yds
                              </span>
                            </div>

                            <div className="relative w-full sm:w-48">
                              <label className="absolute -top-2 left-3 bg-white px-1 text-[8px] font-black uppercase z-10 text-slate-500">
                                Physical Leftover
                              </label>
                              <input 
                                type="number" 
                                step="0.01"
                                min="0"
                                max={roll.currentYards + 100}
                                placeholder={exp.expectedLeftover.toFixed(2)}
                                value={physicalLeftovers[rid] === undefined ? exp.expectedLeftover : physicalLeftovers[rid]}
                                onChange={e => {
                                  const val = e.target.value === '' ? 0 : Math.max(0, Number(e.target.value));
                                  setPhysicalLeftovers(p => ({ ...p, [rid]: val }));
                                }}
                                className="w-full bg-slate-50 border-2 border-slate-200 rounded-xl px-3 py-3 text-base font-mono font-black focus:border-indigo-600 focus:bg-white outline-none text-right pr-10 transition-all"
                              />
                              <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[10px] font-black uppercase text-slate-400 pointer-events-none">
                                Yds
                              </span>
                            </div>

                            <div className="text-left sm:text-right w-full sm:w-auto sm:min-w-[110px]">
                              {variance === 0 ? (
                                <span className="inline-block text-[10px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 rounded-lg whitespace-nowrap">
                                  ✓ Exact Match
                                </span>
                              ) : variance > 0 ? (
                                <span className="inline-block text-[10px] font-extrabold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2.5 py-1.5 rounded-lg whitespace-nowrap">
                                  +{variance.toFixed(2)} Yds
                                </span>
                              ) : (
                                <span className="inline-block text-[10px] font-extrabold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1.5 rounded-lg whitespace-nowrap">
                                  {variance.toFixed(2)} Yds
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-10 pt-10 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-end gap-6">
                  <div className="flex flex-col sm:flex-row gap-3 w-full sm:w-auto">
                    <button 
                      onClick={() => setSelectedJobId(null)}
                      className="w-full sm:w-auto px-6 py-3.5 text-[10px] font-bold uppercase tracking-widest text-slate-400 hover:text-slate-600 transition-colors font-mono"
                    >
                      Cancel
                    </button>
                      {selectedJob.status === 'PLANNED' ? (
                        <button 
                          onClick={() => {
                            if (!hasEditPermission) {
                              alert("Permission Denied: You do not have permission to execute cutting room jobs.");
                              return;
                            }
                            handleStartJob();
                          }}
                          disabled={executing || !hasEditPermission}
                          className={`w-full sm:w-auto justify-center px-10 py-4 rounded-xl text-xs font-bold uppercase tracking-widest transition-all shadow-xl active:scale-95 flex items-center gap-2 ${
                            hasEditPermission
                              ? 'bg-brand-accent hover:bg-slate-900 text-white cursor-pointer'
                              : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed shadow-none'
                          }`}
                        >
                          {executing ? <RefreshCcw size={16} className="animate-spin" /> : hasEditPermission ? <ArrowRight size={16} /> : <Lock size={14} />}
                          Execute
                        </button>
                      ) : (
                        <button 
                          onClick={() => {
                            if (!hasEditPermission) {
                              alert("Permission Denied: You do not have permission to complete cutting room jobs.");
                              return;
                            }
                            handleCompleteJob();
                          }}
                          disabled={executing || !hasEditPermission}
                          className={`w-full sm:w-auto justify-center px-10 py-4 rounded-xl text-xs font-bold uppercase tracking-widest transition-all shadow-xl active:scale-95 flex items-center gap-2 ${
                            hasEditPermission
                              ? 'bg-slate-900 hover:bg-emerald-600 text-white cursor-pointer'
                              : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed shadow-none'
                          }`}
                        >
                          {executing ? <RefreshCcw size={16} className="animate-spin" /> : hasEditPermission ? <CheckCircle size={16} /> : <Lock size={14} />}
                          Complete & Reconcile
                        </button>
                      )}
                  </div>
                </div>
              </motion.div>
            ) : (
              <div className="professional-card border-none bg-slate-50 border-2 border-dashed border-slate-200 flex flex-col items-center justify-center h-full min-h-[500px] text-center p-8">
                <div className="w-20 h-20 bg-white rounded-3xl flex items-center justify-center text-slate-100 mb-6 shadow-sm border border-slate-100">
                  <Scissors size={32} />
                </div>
                <h4 className="text-sm font-bold text-slate-400 uppercase tracking-widest mb-2">Station Awaiting Connection</h4>
                <p className="text-xs text-slate-400 max-w-[240px] leading-relaxed">Select a high-priority cut assignment from the pool to the left to initialize execution protocols.</p>
              </div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
