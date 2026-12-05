import React, { useState, useEffect } from 'react';
import { updateDoc, doc } from 'firebase/firestore';
import { db, OperationType, handleFirestoreError } from '../lib/firebase';
import { User, CutPlan, Order } from '../types';
import { 
  X, 
  Shield, 
  Clock, 
  CheckCircle, 
  Save, 
  AlertTriangle, 
  RotateCcw,
  User as UserIcon,
  Calendar,
  Layers,
  Sparkles
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import SewingIcon from './SewingIcon';
import WashIcon from './WashIcon';
import FinishingIcon from './FinishingIcon';

export type StageType = 'SEWING' | 'WASH' | 'FINISHING';

interface AdminStageTimeModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User;
  plan: CutPlan | null;
  order?: Order | null;
  initialStage?: StageType;
  onSuccess?: (message: string) => void;
}

// Helpers for ISO <-> datetime-local
function isoToDateTimeLocal(iso?: string | null): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    return `${year}-${month}-${day}T${hours}:${minutes}`;
  } catch {
    return '';
  }
}

function dateTimeLocalToIso(localStr?: string | null): string | null {
  if (!localStr || !localStr.trim()) return null;
  try {
    const d = new Date(localStr);
    if (isNaN(d.getTime())) return null;
    return d.toISOString();
  } catch {
    return null;
  }
}

function getCurrentLocalDateTime(): string {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

export default function AdminStageTimeModal({
  isOpen,
  onClose,
  user,
  plan,
  order,
  initialStage = 'SEWING',
  onSuccess
}: AdminStageTimeModalProps) {
  const [activeStage, setActiveStage] = useState<StageType>(initialStage);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Sewing State
  const [sewingStatus, setSewingStatus] = useState<'NOT_STARTED' | 'IN_PROGRESS' | 'PAUSED' | 'COMPLETED'>('NOT_STARTED');
  const [sewingStartedAt, setSewingStartedAt] = useState('');
  const [sewingStartedBy, setSewingStartedBy] = useState('');
  const [sewingCompletedAt, setSewingCompletedAt] = useState('');
  const [sewingCompletedBy, setSewingCompletedBy] = useState('');
  const [sewingPausedAt, setSewingPausedAt] = useState('');
  const [sewingTotalPausedMin, setSewingTotalPausedMin] = useState(0);

  // Wash State
  const [washStatus, setWashStatus] = useState<'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED'>('NOT_STARTED');
  const [washStartedAt, setWashStartedAt] = useState('');
  const [washStartedBy, setWashStartedBy] = useState('');
  const [washCompletedAt, setWashCompletedAt] = useState('');
  const [washCompletedBy, setWashCompletedBy] = useState('');

  // Finishing State
  const [finishingStatus, setFinishingStatus] = useState<'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED'>('NOT_STARTED');
  const [finishingStartedAt, setFinishingStartedAt] = useState('');
  const [finishingStartedBy, setFinishingStartedBy] = useState('');
  const [finishingCompletedAt, setFinishingCompletedAt] = useState('');
  const [finishingCompletedBy, setFinishingCompletedBy] = useState('');

  // Remarks
  const [adminNote, setAdminNote] = useState('');

  // Check admin / IE authorization
  const isAdmin = Boolean(
    user?.roles?.includes('ADMIN') ||
    user?.rolePreset === 'IE' ||
    user?.email?.toLowerCase() === 'frshafi.tex@gmail.com'
  );

  // Synchronize initial state when modal opens or plan changes
  useEffect(() => {
    if (initialStage) {
      setActiveStage(initialStage);
    }
  }, [initialStage, isOpen]);

  useEffect(() => {
    if (!plan) return;

    // Sewing
    setSewingStatus(plan.sewingStatus || 'NOT_STARTED');
    setSewingStartedAt(isoToDateTimeLocal(plan.sewingStartedAt));
    setSewingStartedBy(plan.sewingStartedBy || '');
    setSewingCompletedAt(isoToDateTimeLocal(plan.sewingCompletedAt));
    setSewingCompletedBy(plan.sewingCompletedBy || '');
    setSewingPausedAt(isoToDateTimeLocal(plan.sewingPausedAt));
    setSewingTotalPausedMin(Math.round((plan.sewingTotalPausedMs || 0) / 60000));

    // Wash
    setWashStatus(plan.washStatus || 'NOT_STARTED');
    setWashStartedAt(isoToDateTimeLocal(plan.washStartedAt));
    setWashStartedBy(plan.washStartedBy || '');
    setWashCompletedAt(isoToDateTimeLocal(plan.washCompletedAt));
    setWashCompletedBy(plan.washCompletedBy || '');

    // Finishing
    setFinishingStatus(plan.finishingStatus || 'NOT_STARTED');
    setFinishingStartedAt(isoToDateTimeLocal(plan.finishingStartedAt));
    setFinishingStartedBy(plan.finishingStartedBy || '');
    setFinishingCompletedAt(isoToDateTimeLocal(plan.finishingCompletedAt));
    setFinishingCompletedBy(plan.finishingCompletedBy || '');

    setAdminNote('');
    setErrorMessage(null);
  }, [plan, isOpen]);

  // Handle ESC key to close
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !plan) return null;

  // Strict guard for non-admins / non-IE
  if (!isAdmin) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
        <div className="bg-white rounded-3xl p-6 max-w-md w-full border border-rose-200 shadow-2xl text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
            <Shield size={24} />
          </div>
          <h3 className="text-lg font-bold text-slate-900">Access Restricted</h3>
          <p className="text-sm text-slate-500">
            Editing process timestamps and stage status is restricted to system Administrators and IE managers.
          </p>
          <button
            onClick={onClose}
            className="w-full bg-slate-900 hover:bg-slate-800 text-white font-bold py-2.5 rounded-xl text-xs uppercase tracking-wider cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    );
  }

  // Handle saving the current stage or all stages
  const handleSaveStage = async (stage: StageType) => {
    setSaving(true);
    setErrorMessage(null);

    try {
      const now = new Date().toISOString();
      const planRef = doc(db, 'cutPlans', plan.id);
      let updates: Record<string, any> = {};

      if (stage === 'SEWING') {
        const startIso = dateTimeLocalToIso(sewingStartedAt);
        const endIso = dateTimeLocalToIso(sewingCompletedAt);
        const pausedIso = dateTimeLocalToIso(sewingPausedAt);

        // Sanity validation
        if (startIso && endIso && new Date(endIso) < new Date(startIso)) {
          setErrorMessage('End time cannot be earlier than start time.');
          setSaving(false);
          return;
        }

        updates = {
          sewingStatus,
          sewingStartedAt: startIso,
          sewingStartedBy: sewingStartedBy.trim() || (startIso ? user.displayName || user.email : null),
          sewingCompletedAt: endIso,
          sewingCompletedBy: sewingCompletedBy.trim() || (endIso ? user.displayName || user.email : null),
          sewingPausedAt: sewingStatus === 'PAUSED' ? (pausedIso || now) : null,
          sewingTotalPausedMs: Math.max(0, sewingTotalPausedMin * 60000),
          lastAdminEditAt: now,
          lastAdminEditBy: user.displayName || user.email,
          ...(adminNote ? { lastAdminEditRemarks: adminNote } : {})
        };

        // Sync with order if present
        if (plan.orderId) {
          const orderUpdates: Record<string, any> = { updatedAt: now };
          if (startIso) orderUpdates.sewingStartDate = startIso.split('T')[0];
          if (endIso) orderUpdates.sewingEndDate = endIso.split('T')[0];
          await updateDoc(doc(db, 'orders', plan.orderId), orderUpdates).catch(() => {});
        }
      } else if (stage === 'WASH') {
        const startIso = dateTimeLocalToIso(washStartedAt);
        const endIso = dateTimeLocalToIso(washCompletedAt);

        if (startIso && endIso && new Date(endIso) < new Date(startIso)) {
          setErrorMessage('End time cannot be earlier than start time.');
          setSaving(false);
          return;
        }

        updates = {
          washStatus,
          washStartedAt: startIso,
          washStartedBy: washStartedBy.trim() || (startIso ? user.displayName || user.email : null),
          washCompletedAt: endIso,
          washCompletedBy: washCompletedBy.trim() || (endIso ? user.displayName || user.email : null),
          lastAdminEditAt: now,
          lastAdminEditBy: user.displayName || user.email,
          ...(adminNote ? { lastAdminEditRemarks: adminNote } : {})
        };
      } else if (stage === 'FINISHING') {
        const startIso = dateTimeLocalToIso(finishingStartedAt);
        const endIso = dateTimeLocalToIso(finishingCompletedAt);

        if (startIso && endIso && new Date(endIso) < new Date(startIso)) {
          setErrorMessage('End time cannot be earlier than start time.');
          setSaving(false);
          return;
        }

        updates = {
          finishingStatus,
          finishingStartedAt: startIso,
          finishingStartedBy: finishingStartedBy.trim() || (startIso ? user.displayName || user.email : null),
          finishingCompletedAt: endIso,
          finishingCompletedBy: finishingCompletedBy.trim() || (endIso ? user.displayName || user.email : null),
          lastAdminEditAt: now,
          lastAdminEditBy: user.displayName || user.email,
          ...(adminNote ? { lastAdminEditRemarks: adminNote } : {})
        };
      }

      await updateDoc(planRef, updates);

      if (onSuccess) {
        onSuccess(`${stage} time and status updated successfully by Admin.`);
      }
      onClose();
    } catch (err: any) {
      console.error('Failed to update stage time:', err);
      setErrorMessage(err.message || 'Failed to update time in Firestore.');
      handleFirestoreError(err, OperationType.UPDATE, `cutPlans/${plan.id}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/70 backdrop-blur-xs overflow-y-auto">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 10 }}
        className="relative bg-white w-full max-w-2xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden my-auto"
      >
        {/* Modal Header */}
        <div className="bg-slate-900 text-white p-5 sm:p-6 flex items-start justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-indigo-500/20 text-indigo-400 border border-indigo-400/30">
                <Shield size={16} />
              </span>
              <span className="text-[10px] font-black tracking-widest uppercase text-indigo-400">
                Admin Control • Timestamp & Status Override
              </span>
            </div>
            <h3 className="text-xl font-black tracking-tight font-mono text-white flex items-center gap-2">
              {plan.mrnNo}
            </h3>
            <p className="text-xs text-slate-400 font-sans">
              Style: <strong className="text-slate-200">{order?.styleCode || 'N/A'}</strong> • PO: <strong className="text-slate-200">{order?.poNumber || 'N/A'}</strong> • Target: <strong className="text-indigo-300 font-mono">{plan.totalPlannedPcs} PCS</strong>
            </p>
          </div>

          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1.5 rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        {/* Stage Selector Tabs */}
        <div className="flex border-b border-slate-200 bg-slate-50/70 p-2 gap-1.5">
          <button
            type="button"
            onClick={() => setActiveStage('SEWING')}
            className={`flex-1 py-2.5 px-3 rounded-xl font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer ${
              activeStage === 'SEWING'
                ? 'bg-white text-indigo-600 shadow-xs border border-indigo-200/60 font-black'
                : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <SewingIcon size={14} className={activeStage === 'SEWING' ? 'text-indigo-600' : 'text-slate-400'} />
            <span>Sewing</span>
            <span className={`text-[8px] px-1.5 py-0.5 rounded uppercase font-mono ${
              sewingStatus === 'COMPLETED' ? 'bg-emerald-100 text-emerald-700' :
              sewingStatus === 'IN_PROGRESS' ? 'bg-amber-100 text-amber-700' :
              sewingStatus === 'PAUSED' ? 'bg-amber-200 text-amber-800' :
              'bg-slate-200 text-slate-600'
            }`}>
              {sewingStatus}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveStage('WASH')}
            className={`flex-1 py-2.5 px-3 rounded-xl font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer ${
              activeStage === 'WASH'
                ? 'bg-white text-indigo-600 shadow-xs border border-indigo-200/60 font-black'
                : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <WashIcon size={14} className={activeStage === 'WASH' ? 'text-indigo-600' : 'text-slate-400'} />
            <span>Wash</span>
            <span className={`text-[8px] px-1.5 py-0.5 rounded uppercase font-mono ${
              washStatus === 'COMPLETED' ? 'bg-emerald-100 text-emerald-700' :
              washStatus === 'IN_PROGRESS' ? 'bg-amber-100 text-amber-700' :
              'bg-slate-200 text-slate-600'
            }`}>
              {washStatus}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveStage('FINISHING')}
            className={`flex-1 py-2.5 px-3 rounded-xl font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer ${
              activeStage === 'FINISHING'
                ? 'bg-white text-indigo-600 shadow-xs border border-indigo-200/60 font-black'
                : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <FinishingIcon size={14} className={activeStage === 'FINISHING' ? 'text-indigo-600' : 'text-slate-400'} />
            <span>Finishing</span>
            <span className={`text-[8px] px-1.5 py-0.5 rounded uppercase font-mono ${
              finishingStatus === 'COMPLETED' ? 'bg-emerald-100 text-emerald-700' :
              finishingStatus === 'IN_PROGRESS' ? 'bg-amber-100 text-amber-700' :
              'bg-slate-200 text-slate-600'
            }`}>
              {finishingStatus}
            </span>
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-6 max-h-[60vh] overflow-y-auto">
          {/* Error Banner */}
          {errorMessage && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs font-semibold text-rose-700 flex items-center gap-2">
              <AlertTriangle size={15} className="shrink-0 text-rose-500" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* ACTIVE TAB: SEWING */}
          {activeStage === 'SEWING' && (
            <div className="space-y-5">
              {/* Status Picker */}
              <div>
                <label className="text-[10px] font-black uppercase text-slate-400 tracking-widest block mb-2">
                  Sewing Process Status
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(['NOT_STARTED', 'IN_PROGRESS', 'PAUSED', 'COMPLETED'] as const).map(st => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => {
                        setSewingStatus(st);
                        if (st === 'IN_PROGRESS' && !sewingStartedAt) {
                          setSewingStartedAt(getCurrentLocalDateTime());
                          setSewingStartedBy(user.displayName || user.email);
                        } else if (st === 'COMPLETED') {
                          if (!sewingStartedAt) setSewingStartedAt(getCurrentLocalDateTime());
                          if (!sewingCompletedAt) setSewingCompletedAt(getCurrentLocalDateTime());
                          setSewingCompletedBy(user.displayName || user.email);
                        } else if (st === 'NOT_STARTED') {
                          // keep times or option to clear
                        }
                      }}
                      className={`py-2 px-3 rounded-xl text-xs font-black uppercase tracking-wider border transition-all cursor-pointer text-center ${
                        sewingStatus === st
                          ? st === 'COMPLETED'
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                            : st === 'IN_PROGRESS'
                            ? 'bg-amber-500 text-white border-amber-500 shadow-sm'
                            : st === 'PAUSED'
                            ? 'bg-amber-700 text-white border-amber-700 shadow-sm'
                            : 'bg-slate-700 text-white border-slate-700 shadow-sm'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {st.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              </div>

              {/* Start Time Section */}
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <Clock size={13} className="text-indigo-600" /> Start Time & Operator
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSewingStartedAt(getCurrentLocalDateTime())}
                      className="px-2 py-0.5 text-[10px] font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded-md border border-indigo-200 transition-colors cursor-pointer"
                    >
                      Set to Now
                    </button>
                    <button
                      type="button"
                      onClick={() => setSewingStartedAt('')}
                      className="px-2 py-0.5 text-[10px] font-bold text-slate-500 hover:text-slate-800 bg-white rounded-md border border-slate-200 transition-colors cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[9px] font-black uppercase text-slate-400 tracking-wider block mb-1">
                      Start Datetime
                    </label>
                    <input
                      type="datetime-local"
                      value={sewingStartedAt}
                      onChange={e => setSewingStartedAt(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-600"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between items-center mb-1">
                      <label className="text-[9px] font-black uppercase text-slate-400 tracking-wider">
                        Started By (Operator)
                      </label>
                      <button
                        type="button"
                        onClick={() => setSewingStartedBy(user.displayName || user.email)}
                        className="text-[9px] text-indigo-600 font-bold hover:underline cursor-pointer"
                      >
                        Set to Me
                      </button>
                    </div>
                    <input
                      type="text"
                      placeholder="e.g. zakir"
                      value={sewingStartedBy}
                      onChange={e => setSewingStartedBy(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-600"
                    />
                  </div>
                </div>
              </div>

              {/* End Time Section */}
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <CheckCircle size={13} className="text-emerald-600" /> End Time & Operator
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSewingCompletedAt(getCurrentLocalDateTime())}
                      className="px-2 py-0.5 text-[10px] font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-md border border-emerald-200 transition-colors cursor-pointer"
                    >
                      Set to Now
                    </button>
                    <button
                      type="button"
                      onClick={() => setSewingCompletedAt('')}
                      className="px-2 py-0.5 text-[10px] font-bold text-slate-500 hover:text-slate-800 bg-white rounded-md border border-slate-200 transition-colors cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[9px] font-black uppercase text-slate-400 tracking-wider block mb-1">
                      Completion Datetime
                    </label>
                    <input
                      type="datetime-local"
                      value={sewingCompletedAt}
                      onChange={e => setSewingCompletedAt(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-600"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between items-center mb-1">
                      <label className="text-[9px] font-black uppercase text-slate-400 tracking-wider">
                        Completed By
                      </label>
                      <button
                        type="button"
                        onClick={() => setSewingCompletedBy(user.displayName || user.email)}
                        className="text-[9px] text-indigo-600 font-bold hover:underline cursor-pointer"
                      >
                        Set to Me
                      </button>
                    </div>
                    <input
                      type="text"
                      placeholder="e.g. zakir"
                      value={sewingCompletedBy}
                      onChange={e => setSewingCompletedBy(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-600"
                    />
                  </div>
                </div>
              </div>

              {/* Pause Configuration for Sewing */}
              <div className="bg-amber-50/60 p-4 rounded-2xl border border-amber-200/80 space-y-3">
                <span className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                  <RotateCcw size={13} className="text-amber-700" /> Pause Tracking Adjustments
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[9px] font-black uppercase text-amber-700 tracking-wider block mb-1">
                      Total Cumulative Paused (Minutes)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={sewingTotalPausedMin}
                      onChange={e => setSewingTotalPausedMin(Math.max(0, parseInt(e.target.value) || 0))}
                      className="w-full bg-white border border-amber-300 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-amber-600"
                    />
                  </div>
                  <div>
                    <label className="text-[9px] font-black uppercase text-amber-700 tracking-wider block mb-1">
                      Active Pause Started At
                    </label>
                    <input
                      type="datetime-local"
                      value={sewingPausedAt}
                      onChange={e => setSewingPausedAt(e.target.value)}
                      disabled={sewingStatus !== 'PAUSED'}
                      className={`w-full bg-white border border-amber-300 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-amber-600 ${
                        sewingStatus !== 'PAUSED' ? 'opacity-50 cursor-not-allowed bg-slate-100' : ''
                      }`}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ACTIVE TAB: WASH */}
          {activeStage === 'WASH' && (
            <div className="space-y-5">
              {/* Status Picker */}
              <div>
                <label className="text-[10px] font-black uppercase text-slate-400 tracking-widest block mb-2">
                  Wash Process Status
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED'] as const).map(st => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => {
                        setWashStatus(st);
                        if (st === 'IN_PROGRESS' && !washStartedAt) {
                          setWashStartedAt(getCurrentLocalDateTime());
                          setWashStartedBy(user.displayName || user.email);
                        } else if (st === 'COMPLETED') {
                          if (!washStartedAt) setWashStartedAt(getCurrentLocalDateTime());
                          if (!washCompletedAt) setWashCompletedAt(getCurrentLocalDateTime());
                          setWashCompletedBy(user.displayName || user.email);
                        }
                      }}
                      className={`py-2 px-3 rounded-xl text-xs font-black uppercase tracking-wider border transition-all cursor-pointer text-center ${
                        washStatus === st
                          ? st === 'COMPLETED'
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                            : st === 'IN_PROGRESS'
                            ? 'bg-amber-500 text-white border-amber-500 shadow-sm'
                            : 'bg-slate-700 text-white border-slate-700 shadow-sm'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {st.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              </div>

              {/* Start Time Section */}
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <Clock size={13} className="text-indigo-600" /> Sent for Wash Time
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setWashStartedAt(getCurrentLocalDateTime())}
                      className="px-2 py-0.5 text-[10px] font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded-md border border-indigo-200 transition-colors cursor-pointer"
                    >
                      Set to Now
                    </button>
                    <button
                      type="button"
                      onClick={() => setWashStartedAt('')}
                      className="px-2 py-0.5 text-[10px] font-bold text-slate-500 hover:text-slate-800 bg-white rounded-md border border-slate-200 transition-colors cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[9px] font-black uppercase text-slate-400 tracking-wider block mb-1">
                      Sent to Wash Datetime
                    </label>
                    <input
                      type="datetime-local"
                      value={washStartedAt}
                      onChange={e => setWashStartedAt(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-600"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between items-center mb-1">
                      <label className="text-[9px] font-black uppercase text-slate-400 tracking-wider">
                        Sent By (Operator)
                      </label>
                      <button
                        type="button"
                        onClick={() => setWashStartedBy(user.displayName || user.email)}
                        className="text-[9px] text-indigo-600 font-bold hover:underline cursor-pointer"
                      >
                        Set to Me
                      </button>
                    </div>
                    <input
                      type="text"
                      placeholder="e.g. zakir"
                      value={washStartedBy}
                      onChange={e => setWashStartedBy(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-600"
                    />
                  </div>
                </div>
              </div>

              {/* End Time Section */}
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <CheckCircle size={13} className="text-emerald-600" /> Returned From Wash Time
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setWashCompletedAt(getCurrentLocalDateTime())}
                      className="px-2 py-0.5 text-[10px] font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-md border border-emerald-200 transition-colors cursor-pointer"
                    >
                      Set to Now
                    </button>
                    <button
                      type="button"
                      onClick={() => setWashCompletedAt('')}
                      className="px-2 py-0.5 text-[10px] font-bold text-slate-500 hover:text-slate-800 bg-white rounded-md border border-slate-200 transition-colors cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[9px] font-black uppercase text-slate-400 tracking-wider block mb-1">
                      Returned Datetime
                    </label>
                    <input
                      type="datetime-local"
                      value={washCompletedAt}
                      onChange={e => setWashCompletedAt(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-600"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between items-center mb-1">
                      <label className="text-[9px] font-black uppercase text-slate-400 tracking-wider">
                        Received By
                      </label>
                      <button
                        type="button"
                        onClick={() => setWashCompletedBy(user.displayName || user.email)}
                        className="text-[9px] text-indigo-600 font-bold hover:underline cursor-pointer"
                      >
                        Set to Me
                      </button>
                    </div>
                    <input
                      type="text"
                      placeholder="e.g. zakir"
                      value={washCompletedBy}
                      onChange={e => setWashCompletedBy(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-600"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ACTIVE TAB: FINISHING */}
          {activeStage === 'FINISHING' && (
            <div className="space-y-5">
              {/* Status Picker */}
              <div>
                <label className="text-[10px] font-black uppercase text-slate-400 tracking-widest block mb-2">
                  Finishing Process Status
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED'] as const).map(st => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => {
                        setFinishingStatus(st);
                        if (st === 'IN_PROGRESS' && !finishingStartedAt) {
                          setFinishingStartedAt(getCurrentLocalDateTime());
                          setFinishingStartedBy(user.displayName || user.email);
                        } else if (st === 'COMPLETED') {
                          if (!finishingStartedAt) setFinishingStartedAt(getCurrentLocalDateTime());
                          if (!finishingCompletedAt) setFinishingCompletedAt(getCurrentLocalDateTime());
                          setFinishingCompletedBy(user.displayName || user.email);
                        }
                      }}
                      className={`py-2 px-3 rounded-xl text-xs font-black uppercase tracking-wider border transition-all cursor-pointer text-center ${
                        finishingStatus === st
                          ? st === 'COMPLETED'
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                            : st === 'IN_PROGRESS'
                            ? 'bg-amber-500 text-white border-amber-500 shadow-sm'
                            : 'bg-slate-700 text-white border-slate-700 shadow-sm'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {st.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              </div>

              {/* Start Time Section */}
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <Clock size={13} className="text-indigo-600" /> Start Finishing Time
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setFinishingStartedAt(getCurrentLocalDateTime())}
                      className="px-2 py-0.5 text-[10px] font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded-md border border-indigo-200 transition-colors cursor-pointer"
                    >
                      Set to Now
                    </button>
                    <button
                      type="button"
                      onClick={() => setFinishingStartedAt('')}
                      className="px-2 py-0.5 text-[10px] font-bold text-slate-500 hover:text-slate-800 bg-white rounded-md border border-slate-200 transition-colors cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[9px] font-black uppercase text-slate-400 tracking-wider block mb-1">
                      Start Datetime
                    </label>
                    <input
                      type="datetime-local"
                      value={finishingStartedAt}
                      onChange={e => setFinishingStartedAt(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-600"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between items-center mb-1">
                      <label className="text-[9px] font-black uppercase text-slate-400 tracking-wider">
                        Started By (Operator)
                      </label>
                      <button
                        type="button"
                        onClick={() => setFinishingStartedBy(user.displayName || user.email)}
                        className="text-[9px] text-indigo-600 font-bold hover:underline cursor-pointer"
                      >
                        Set to Me
                      </button>
                    </div>
                    <input
                      type="text"
                      placeholder="e.g. zakir"
                      value={finishingStartedBy}
                      onChange={e => setFinishingStartedBy(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-600"
                    />
                  </div>
                </div>
              </div>

              {/* End Time Section */}
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <CheckCircle size={13} className="text-emerald-600" /> Finishing Completed Time
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setFinishingCompletedAt(getCurrentLocalDateTime())}
                      className="px-2 py-0.5 text-[10px] font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-md border border-emerald-200 transition-colors cursor-pointer"
                    >
                      Set to Now
                    </button>
                    <button
                      type="button"
                      onClick={() => setFinishingCompletedAt('')}
                      className="px-2 py-0.5 text-[10px] font-bold text-slate-500 hover:text-slate-800 bg-white rounded-md border border-slate-200 transition-colors cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[9px] font-black uppercase text-slate-400 tracking-wider block mb-1">
                      Completion Datetime
                    </label>
                    <input
                      type="datetime-local"
                      value={finishingCompletedAt}
                      onChange={e => setFinishingCompletedAt(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-600"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between items-center mb-1">
                      <label className="text-[9px] font-black uppercase text-slate-400 tracking-wider">
                        Completed By
                      </label>
                      <button
                        type="button"
                        onClick={() => setFinishingCompletedBy(user.displayName || user.email)}
                        className="text-[9px] text-indigo-600 font-bold hover:underline cursor-pointer"
                      >
                        Set to Me
                      </button>
                    </div>
                    <input
                      type="text"
                      placeholder="e.g. zakir"
                      value={finishingCompletedBy}
                      onChange={e => setFinishingCompletedBy(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-600"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Optional Admin Note / Reason */}
          <div>
            <label className="text-[10px] font-black uppercase text-slate-400 tracking-wider block mb-1">
              Admin Adjustment Note / Remarks (Optional)
            </label>
            <input
              type="text"
              placeholder="e.g. Corrected missed operator QR scan from morning shift"
              value={adminNote}
              onChange={e => setAdminNote(e.target.value)}
              className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 outline-none focus:border-indigo-600"
            />
          </div>
        </div>

        {/* Modal Footer */}
        <div className="p-4 sm:p-5 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3">
          <span className="text-[11px] text-slate-400 flex items-center gap-1.5 self-start sm:self-auto">
            <Shield size={13} className="text-indigo-600 shrink-0" />
            Changes are logged under Admin ID: <strong className="text-slate-700">{user.email}</strong>
          </span>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="flex-1 sm:flex-none px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => handleSaveStage(activeStage)}
              disabled={saving}
              className="flex-1 sm:flex-none px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 shadow-md shadow-indigo-600/20 cursor-pointer disabled:opacity-50"
            >
              {saving ? (
                <>
                  <Clock size={14} className="animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Save size={14} />
                  Save {activeStage.charAt(0) + activeStage.slice(1).toLowerCase()} Time
                </>
              )}
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
