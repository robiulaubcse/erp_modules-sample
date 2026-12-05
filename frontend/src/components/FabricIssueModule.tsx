import React, { useState, useEffect, useMemo } from 'react';
import { collection, query, onSnapshot, orderBy, doc, runTransaction, updateDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { commitQueuedWrite, executeTransactionWithOfflineFallback } from '../lib/offlineSync';
import { User, Roll, CutPlan, Order, RollIssueLine } from '../types';
import {
  Search,
  CheckCircle2,
  MoveRight,
  Layers,
  Lock,
  Camera,
  CameraOff,
  Keyboard,
  AlertTriangle,
  X,
  Plus,
  Trash2,
  Check
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import QRCodeCameraScanner from './QRCodeCameraScanner';
import {
  checkAdditionalStyleFabricWarning,
  getRawRemainingAvailableYards,
  getRemainingAvailableYards,
  getRollIssueLines,
  getUncutPlannedYardsSum,
  isPartlyIssuedSharedRoll,
  normalizeStyleKey
} from '../lib/sharedRollHelpers';

export default function FabricIssueModule({ user }: { user: User }) {
  const [rolls, setRolls] = useState<Roll[]>([]);
  const [plans, setPlans] = useState<CutPlan[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [quickInput, setQuickInput] = useState('');
  const [useCameraScanner, setUseCameraScanner] = useState(false);
  const [issueFilter, setIssueFilter] = useState<'ALL' | 'AVAILABLE' | 'ISSUED'>('ALL');
  const [notification, setNotification] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  // Shared Roll Issue Modal state
  const [activeSharedRollId, setActiveSharedRollId] = useState<string | null>(null);
  const [additionalOrderId, setAdditionalOrderId] = useState<string>('');
  const [plannedYardsInput, setPlannedYardsInput] = useState<string>('');
  const [isSavingIssueLine, setIsSavingIssueLine] = useState(false);

  const hasEditPermission = Boolean(
    user.roles?.includes('FABRIC_ISSUE') ||
    user.roles?.includes('STORE') ||
    user.roles?.includes('ADMIN')
  );

  // Load rolls, plans and orders
  useEffect(() => {
    const qRolls = query(collection(db, 'rolls'), orderBy('receivedAt', 'desc'));
    const unsubscribeRolls = onSnapshot(
      qRolls,
      (snapshot) => {
        setRolls(snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Roll)));
        setLoading(false);
      },
      (error) => {
        console.error('Error loading rolls:', error);
        setLoading(false);
      }
    );

    const unsubscribePlans = onSnapshot(
      collection(db, 'cutPlans'),
      (snapshot) => {
        setPlans(snapshot.docs.map(d => ({ id: d.id, ...d.data() } as CutPlan)));
      },
      (error) => console.error('Error loading cutPlans:', error)
    );

    const unsubscribeOrders = onSnapshot(
      collection(db, 'orders'),
      (snapshot) => {
        setOrders(snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Order)));
      },
      (error) => console.error('Error loading orders:', error)
    );

    return () => {
      unsubscribeRolls();
      unsubscribePlans();
      unsubscribeOrders();
    };
  }, []);

  const triggerNotification = (message: string, type: 'success' | 'error' = 'success') => {
    setNotification({ message, type });
    setTimeout(() => setNotification(null), 4000);
  };

  const activeSharedRoll = useMemo(
    () => rolls.find(r => r.id === activeSharedRollId) || null,
    [rolls, activeSharedRollId]
  );

  // Active merchandiser orders available in dropdown (no free text allowed)
  const merchandiserStyleOptions = useMemo(() => {
    return orders
      .filter(o => o.status !== 'CANCELLED' && Boolean(o.styleCode?.trim()))
      .sort((a, b) => (a.styleCode || '').localeCompare(b.styleCode || ''));
  }, [orders]);

  const openSharedIssueModal = (roll: Roll) => {
    setActiveSharedRollId(roll.id);
    setAdditionalOrderId('');
    setPlannedYardsInput('');
  };

  const processRollScan = async (scannedValue: string) => {
    if (!scannedValue.trim()) return;

    if (!hasEditPermission) {
      triggerNotification('Permission Denied: You do not have permission to issue/return fabric rolls.', 'error');
      return;
    }

    const targetRoll = rolls.find(
      r =>
        r.factoryRollNo.toLowerCase() === scannedValue.trim().toLowerCase() ||
        (r.storeBarcode && r.storeBarcode.toLowerCase() === scannedValue.trim().toLowerCase())
    );
    if (!targetRoll) {
      triggerNotification(`Roll with ID/Barcode "${scannedValue}" not found in inventory.`, 'error');
      return;
    }

    // Shared roll -> open the Shared Roll Issue drawer/modal so user can issue to Main or Additional Style
    if (targetRoll.isShared) {
      if (targetRoll.status === 'CUT') {
        triggerNotification(`Roll ${targetRoll.factoryRollNo} is already CUT.`, 'error');
        return;
      }
      openSharedIssueModal(targetRoll);
      triggerNotification(`Loaded shared roll ${targetRoll.factoryRollNo}. Choose style & issue line.`);
      return;
    }

    // Non-shared roll -> exact existing toggle behavior with offline queue fallback
    try {
      const { result: outcome, queuedOffline } = await executeTransactionWithOfflineFallback({
        database: db,
        runTransactionImpl: runTransaction,
        txFn: async (tx) => {
          const rRef = doc(db, 'rolls', targetRoll.id);
          const snap = await tx.get(rRef);
          if (!snap.exists()) throw new Error('Roll no longer exists.');
          const current = { id: snap.id, ...snap.data() } as Roll;

          if (current.status === 'AVAILABLE') {
            tx.update(rRef, { status: 'ISSUED' });
            return 'ISSUED' as const;
          }
          if (current.status === 'ISSUED') {
            const activePlan = plans.find(p => p.rollIds.includes(current.id) && p.status !== 'CANCELLED');
            if (activePlan) {
              throw new Error(`Cannot return roll ${current.factoryRollNo}. It is active in Job: ${activePlan.id.slice(-6).toUpperCase()}`);
            }
            tx.update(rRef, { status: 'AVAILABLE' });
            return 'AVAILABLE' as const;
          }
          throw new Error(`Roll ${current.factoryRollNo} is currently "${current.status}" and cannot be toggled here.`);
        },
        offlineFallbackFn: async () => {
          const current = rolls.find(r => r.id === targetRoll.id) || targetRoll;
          const rRef = doc(db, 'rolls', current.id);
          if (current.status === 'AVAILABLE') {
            await commitQueuedWrite(updateDoc(rRef, { status: 'ISSUED' }));
            return 'ISSUED' as const;
          }
          if (current.status === 'ISSUED') {
            const activePlan = plans.find(p => p.rollIds.includes(current.id) && p.status !== 'CANCELLED');
            if (activePlan) {
              throw new Error(`Cannot return roll ${current.factoryRollNo}. It is active in Job: ${activePlan.id.slice(-6).toUpperCase()}`);
            }
            await commitQueuedWrite(updateDoc(rRef, { status: 'AVAILABLE' }));
            return 'AVAILABLE' as const;
          }
          throw new Error(`Roll ${current.factoryRollNo} is currently "${current.status}" and cannot be toggled here.`);
        }
      });

      const offlineSuffix = queuedOffline ? ' (Queued offline — Pending Sync)' : '';
      if (outcome === 'ISSUED') {
        triggerNotification(`Roll ${targetRoll.factoryRollNo} marked as ISSUED successfully.${offlineSuffix}`);
      } else {
        triggerNotification(`Roll ${targetRoll.factoryRollNo} returned to Store. Status is now AVAILABLE.${offlineSuffix}`);
      }
    } catch (err: any) {
      triggerNotification(err?.message || 'Firestore update failed.', 'error');
    }
  };

  const handleQuickAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickInput.trim()) return;
    await processRollScan(quickInput);
    setQuickInput('');
  };

  const handleIssueToggle = async (roll: Roll) => {
    if (!hasEditPermission) {
      triggerNotification('Permission Denied: You do not have permission to issue/return fabric rolls.', 'error');
      return;
    }

    if (roll.isShared) {
      openSharedIssueModal(roll);
      return;
    }

    try {
      const { result: outcome, queuedOffline } = await executeTransactionWithOfflineFallback({
        database: db,
        runTransactionImpl: runTransaction,
        txFn: async (tx) => {
          const rRef = doc(db, 'rolls', roll.id);
          const snap = await tx.get(rRef);
          if (!snap.exists()) throw new Error('Roll not found.');
          const current = { id: snap.id, ...snap.data() } as Roll;

          if (current.status === 'AVAILABLE') {
            tx.update(rRef, { status: 'ISSUED' });
            return 'ISSUED' as const;
          }
          if (current.status === 'ISSUED') {
            const activePlan = plans.find(
              p => p.rollIds.includes(current.id) && p.status !== 'CANCELLED' && p.status !== 'COMPLETED'
            );
            if (activePlan) {
              throw new Error(`Cannot return roll. Active in Plan: ${activePlan.id.slice(-6).toUpperCase()}`);
            }
            tx.update(rRef, { status: 'AVAILABLE' });
            return 'AVAILABLE' as const;
          }
          throw new Error(`Roll status "${current.status}" cannot be toggled.`);
        },
        offlineFallbackFn: async () => {
          const current = rolls.find(r => r.id === roll.id) || roll;
          const rRef = doc(db, 'rolls', current.id);
          if (current.status === 'AVAILABLE') {
            await commitQueuedWrite(updateDoc(rRef, { status: 'ISSUED' }));
            return 'ISSUED' as const;
          }
          if (current.status === 'ISSUED') {
            const activePlan = plans.find(
              p => p.rollIds.includes(current.id) && p.status !== 'CANCELLED' && p.status !== 'COMPLETED'
            );
            if (activePlan) {
              throw new Error(`Cannot return roll. Active in Plan: ${activePlan.id.slice(-6).toUpperCase()}`);
            }
            await commitQueuedWrite(updateDoc(rRef, { status: 'AVAILABLE' }));
            return 'AVAILABLE' as const;
          }
          throw new Error(`Roll status "${current.status}" cannot be toggled.`);
        }
      });

      const offlineSuffix = queuedOffline ? ' (Queued offline — Pending Sync)' : '';
      if (outcome === 'ISSUED') {
        triggerNotification(`Roll ${roll.factoryRollNo} ISSUED for production.${offlineSuffix}`);
      } else {
        triggerNotification(`Roll ${roll.factoryRollNo} restocked to Store.${offlineSuffix}`);
      }
    } catch (err: any) {
      triggerNotification(err?.message || 'Error updating roll status.', 'error');
    }
  };

  const handleToggleRollSharedFlag = async (roll: Roll, nextShared: boolean) => {
    if (!hasEditPermission) {
      triggerNotification('Permission Denied: Only Fabric Issue, Store, or Admin can edit roll sharing.', 'error');
      return;
    }
    try {
      const { queuedOffline } = await executeTransactionWithOfflineFallback({
        database: db,
        runTransactionImpl: runTransaction,
        txFn: async (tx) => {
          const rRef = doc(db, 'rolls', roll.id);
          const snap = await tx.get(rRef);
          if (!snap.exists()) throw new Error('Roll not found.');
          tx.update(rRef, { isShared: nextShared });
        },
        offlineFallbackFn: async () => {
          await commitQueuedWrite(updateDoc(doc(db, 'rolls', roll.id), { isShared: nextShared }));
        }
      });
      const offlineSuffix = queuedOffline ? ' (Pending Sync)' : '';
      triggerNotification(
        nextShared
          ? `Roll ${roll.factoryRollNo} enabled as SHARED roll.${offlineSuffix}`
          : `Roll ${roll.factoryRollNo} set to standard (non-shared) roll.${offlineSuffix}`
      );
    } catch (err: any) {
      triggerNotification(err?.message || 'Failed to update shared setting.', 'error');
    }
  };

  const handleAddSharedIssueLine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSharedRoll || !hasEditPermission) return;

    const mainOrder =
      (activeSharedRoll.orderId && orders.find(o => o.id === activeSharedRoll.orderId)) ||
      orders.find(o => normalizeStyleKey(o.styleCode) === normalizeStyleKey(activeSharedRoll.styleCode));

    const chosenOrder = additionalOrderId
      ? orders.find(o => o.id === additionalOrderId)
      : mainOrder;

    const targetStyleCode = chosenOrder?.styleCode || activeSharedRoll.styleCode || '';
    const targetReferenceNo = chosenOrder?.referenceNumber || chosenOrder?.poNumber || '';

    if (!targetStyleCode) {
      triggerNotification('Please choose a valid style from existing merchandiser orders.', 'error');
      return;
    }

    const parsedPlannedYards =
      plannedYardsInput.trim() === '' ? undefined : Number(plannedYardsInput);
    if (parsedPlannedYards !== undefined && (!Number.isFinite(parsedPlannedYards) || parsedPlannedYards <= 0)) {
      triggerNotification('Planned Yards must be a positive number (or leave blank).', 'error');
      return;
    }

    setIsSavingIssueLine(true);
    try {
      const { queuedOffline } = await executeTransactionWithOfflineFallback({
        database: db,
        runTransactionImpl: runTransaction,
        txFn: async (tx) => {
          const rRef = doc(db, 'rolls', activeSharedRoll.id);
          const snap = await tx.get(rRef);
          if (!snap.exists()) throw new Error('Roll no longer exists.');
          const currentRoll = { id: snap.id, ...snap.data() } as Roll;
          const currentYards = Number(currentRoll.currentYards) || 0;
          const existingLines = getRollIssueLines(currentRoll);

          const newLine: RollIssueLine = {
            id: `iss-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            styleCode: targetStyleCode,
            referenceNo: targetReferenceNo,
            ...(parsedPlannedYards !== undefined ? { plannedYards: Number(parsedPlannedYards.toFixed(2)) } : {}),
            issuedBy: user.displayName || user.email || user.uid,
            issuedAt: new Date().toISOString(),
            isCut: false
          };

          const updatedLines = [...existingLines, newLine];
          const nextStatus = currentYards <= 0 ? 'CUT' : currentRoll.status === 'CUT' ? 'CUT' : 'AVAILABLE';

          tx.update(rRef, {
            isShared: true,
            issueLines: updatedLines,
            status: nextStatus
          });
        },
        offlineFallbackFn: async () => {
          const currentRoll = rolls.find(r => r.id === activeSharedRoll.id) || activeSharedRoll;
          const currentYards = Number(currentRoll.currentYards) || 0;
          const existingLines = getRollIssueLines(currentRoll);
          const newLine: RollIssueLine = {
            id: `iss-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            styleCode: targetStyleCode,
            referenceNo: targetReferenceNo,
            ...(parsedPlannedYards !== undefined ? { plannedYards: Number(parsedPlannedYards.toFixed(2)) } : {}),
            issuedBy: user.displayName || user.email || user.uid,
            issuedAt: new Date().toISOString(),
            isCut: false
          };
          const updatedLines = [...existingLines, newLine];
          const nextStatus = currentYards <= 0 ? 'CUT' : currentRoll.status === 'CUT' ? 'CUT' : 'AVAILABLE';
          await commitQueuedWrite(
            updateDoc(doc(db, 'rolls', currentRoll.id), {
              isShared: true,
              issueLines: updatedLines,
              status: nextStatus
            })
          );
        }
      });

      setAdditionalOrderId('');
      setPlannedYardsInput('');
      triggerNotification(
        `Issued line for ${targetStyleCode} on ${activeSharedRoll.factoryRollNo}.${queuedOffline ? ' (Pending Sync)' : ''}`
      );
    } catch (err: any) {
      triggerNotification(err?.message || 'Failed to add issue line.', 'error');
    } finally {
      setIsSavingIssueLine(false);
    }
  };

  const handleRemoveIssueLine = async (roll: Roll, lineId: string) => {
    if (!hasEditPermission) return;
    try {
      const { queuedOffline } = await executeTransactionWithOfflineFallback({
        database: db,
        runTransactionImpl: runTransaction,
        txFn: async (tx) => {
          const rRef = doc(db, 'rolls', roll.id);
          const snap = await tx.get(rRef);
          if (!snap.exists()) throw new Error('Roll not found.');
          const currentRoll = { id: snap.id, ...snap.data() } as Roll;
          const updatedLines = getRollIssueLines(currentRoll).filter(l => l.id !== lineId);
          tx.update(rRef, { issueLines: updatedLines });
        },
        offlineFallbackFn: async () => {
          const currentRoll = rolls.find(r => r.id === roll.id) || roll;
          const updatedLines = getRollIssueLines(currentRoll).filter(l => l.id !== lineId);
          await commitQueuedWrite(updateDoc(doc(db, 'rolls', currentRoll.id), { issueLines: updatedLines }));
        }
      });
      triggerNotification(`Removed issue line from ${roll.factoryRollNo}.${queuedOffline ? ' (Pending Sync)' : ''}`);
    } catch (err: any) {
      triggerNotification(err?.message || 'Failed to remove issue line.', 'error');
    }
  };

  const handleMarkSharedRollFinished = async (roll: Roll) => {
    if (!hasEditPermission) return;
    try {
      const { result: nextStatus, queuedOffline } = await executeTransactionWithOfflineFallback({
        database: db,
        runTransactionImpl: runTransaction,
        txFn: async (tx) => {
          const rRef = doc(db, 'rolls', roll.id);
          const snap = await tx.get(rRef);
          if (!snap.exists()) throw new Error('Roll not found.');
          const currentRoll = { id: snap.id, ...snap.data() } as Roll;
          const rem = Number(currentRoll.currentYards) || 0;
          const computedStatus = rem <= 0 ? 'CUT' : 'ISSUED';
          tx.update(rRef, { status: computedStatus });
          return computedStatus;
        },
        offlineFallbackFn: async () => {
          const currentRoll = rolls.find(r => r.id === roll.id) || roll;
          const rem = Number(currentRoll.currentYards) || 0;
          const computedStatus = rem <= 0 ? 'CUT' : 'ISSUED';
          await commitQueuedWrite(updateDoc(doc(db, 'rolls', currentRoll.id), { status: computedStatus }));
          return computedStatus;
        }
      });
      triggerNotification(`Shared roll ${roll.factoryRollNo} marked as ${nextStatus}.${queuedOffline ? ' (Pending Sync)' : ''}`);
    } catch (err: any) {
      triggerNotification(err?.message || 'Failed to mark shared roll finished.', 'error');
    }
  };

  const handleReopenSharedRoll = async (roll: Roll) => {
    if (!hasEditPermission) return;
    const activePlan = plans.find(
      p => p.rollIds.includes(roll.id) && p.status !== 'CANCELLED' && p.status !== 'COMPLETED'
    );
    if (activePlan) {
      triggerNotification(`Cannot reopen roll while active in Plan ${activePlan.mrnNo}.`, 'error');
      return;
    }
    try {
      const { queuedOffline } = await executeTransactionWithOfflineFallback({
        database: db,
        runTransactionImpl: runTransaction,
        txFn: async (tx) => {
          const rRef = doc(db, 'rolls', roll.id);
          const snap = await tx.get(rRef);
          if (!snap.exists()) throw new Error('Roll not found.');
          const currentRoll = { id: snap.id, ...snap.data() } as Roll;
          if ((Number(currentRoll.currentYards) || 0) <= 0) {
            throw new Error('Cannot reopen a roll with 0 yards remaining.');
          }
          tx.update(rRef, { status: 'AVAILABLE' });
        },
        offlineFallbackFn: async () => {
          const currentRoll = rolls.find(r => r.id === roll.id) || roll;
          if ((Number(currentRoll.currentYards) || 0) <= 0) {
            throw new Error('Cannot reopen a roll with 0 yards remaining.');
          }
          await commitQueuedWrite(updateDoc(doc(db, 'rolls', currentRoll.id), { status: 'AVAILABLE' }));
        }
      });
      triggerNotification(`Shared roll ${roll.factoryRollNo} reopened (AVAILABLE).${queuedOffline ? ' (Pending Sync)' : ''}`);
    } catch (err: any) {
      triggerNotification(err?.message || 'Failed to reopen shared roll.', 'error');
    }
  };

  // Filter rolls specifically for issuing (e.g. AVAILABLE, ISSUED, or REMNANT)
  const filteredRolls = rolls.filter(r => {
    const term = searchTerm.toLowerCase();

    const rollNoMatches = r.factoryRollNo.toLowerCase().includes(term);
    const rollStyleMatches = (r.styleCode || '').toLowerCase().includes(term);
    const rollOrderIdMatches = (r.orderId || '').toLowerCase().includes(term);
    const storeBarcodeMatches = (r.storeBarcode || '').toLowerCase().includes(term);
    const issueLineMatches = getRollIssueLines(r).some(
      l =>
        (l.styleCode || '').toLowerCase().includes(term) ||
        (l.referenceNo || '').toLowerCase().includes(term)
    );

    const connectedOrders = orders.filter(
      o => o.id === r.orderId || (r.styleCode && o.styleCode.toLowerCase() === r.styleCode.toLowerCase())
    );
    const orderMatches = connectedOrders.some(
      o =>
        o.styleCode.toLowerCase().includes(term) ||
        o.poNumber.toLowerCase().includes(term) ||
        o.buyer.toLowerCase().includes(term) ||
        o.id.toLowerCase().includes(term)
    );

    const matchesSearch =
      rollNoMatches || rollStyleMatches || rollOrderIdMatches || orderMatches || storeBarcodeMatches || issueLineMatches;

    let matchesStatus = true;
    if (issueFilter === 'AVAILABLE') matchesStatus = r.status === 'AVAILABLE';
    if (issueFilter === 'ISSUED') {
      matchesStatus = r.status === 'ISSUED' || isPartlyIssuedSharedRoll(r);
    }

    return matchesSearch && matchesStatus && (r.status === 'AVAILABLE' || r.status === 'ISSUED' || r.status === 'REMNANT');
  });

  // Compute modal helpers for activeSharedRoll
  const modalDetails = useMemo(() => {
    if (!activeSharedRoll) return null;
    const mainOrder =
      (activeSharedRoll.orderId && orders.find(o => o.id === activeSharedRoll.orderId)) ||
      orders.find(o => normalizeStyleKey(o.styleCode) === normalizeStyleKey(activeSharedRoll.styleCode)) ||
      null;
    const additionalOrder = additionalOrderId
      ? orders.find(o => o.id === additionalOrderId) || null
      : null;

    const remainingAvailable = getRemainingAvailableYards(activeSharedRoll, plans);
    const rawRemaining = getRawRemainingAvailableYards(activeSharedRoll, plans);
    const uncutPlannedSum = getUncutPlannedYardsSum(activeSharedRoll, plans);
    const enteredPlanned = plannedYardsInput.trim() ? Number(plannedYardsInput) : 0;
    const exceedsAvailable = Number.isFinite(enteredPlanned) && enteredPlanned > remainingAvailable;

    const fabricWarning =
      additionalOrder
        ? checkAdditionalStyleFabricWarning(activeSharedRoll, additionalOrder, mainOrder)
        : null;

    return {
      mainOrder,
      additionalOrder,
      remainingAvailable,
      rawRemaining,
      uncutPlannedSum,
      exceedsAvailable,
      fabricWarning,
      issueLines: getRollIssueLines(activeSharedRoll)
    };
  }, [activeSharedRoll, orders, additionalOrderId, plannedYardsInput, plans]);

  const renderStatusBadge = (roll: Roll) => {
    const partlyIssued = isPartlyIssuedSharedRoll(roll);
    if (partlyIssued) {
      return (
        <div className="flex flex-col gap-1 items-start">
          <span className="px-2 py-1 rounded text-[9px] font-bold uppercase tracking-wider border bg-amber-100 text-amber-800 border-amber-200">
            Partly Issued
          </span>
          <span className="text-[9px] font-mono font-bold text-indigo-600 uppercase">SHARED</span>
        </div>
      );
    }
    return (
      <div className="flex flex-col gap-1 items-start">
        <span
          className={`px-2 py-1 rounded text-[9px] font-bold uppercase tracking-wider border ${
            roll.status === 'AVAILABLE'
              ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
              : 'bg-blue-100 text-blue-800 border-blue-200'
          }`}
        >
          {roll.status}
        </span>
        {roll.isShared && (
          <span className="text-[9px] font-mono font-bold text-indigo-600 uppercase">SHARED</span>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-8">
      {/* Notifications Toast */}
      <AnimatePresence>
        {notification && (
          <motion.div
            initial={{ opacity: 0, y: -20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className={`fixed top-6 right-6 z-50 p-4 rounded-xl shadow-xl flex items-center gap-3 border font-sans text-xs ${
              notification.type === 'success'
                ? 'bg-slate-900 border-emerald-500 text-emerald-400'
                : 'bg-rose-950 border-rose-800 text-rose-200'
            }`}
          >
            <CheckCircle2 size={16} className={notification.type === 'success' ? 'text-emerald-500' : 'text-rose-400'} />
            <p className="font-bold uppercase tracking-wider">{notification.message}</p>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
              <MoveRight className="text-brand-accent" size={24} />
              Fabric Issue Portal
            </h2>
            {!hasEditPermission && (
              <span className="px-2 py-0.5 bg-rose-50 border border-rose-200 rounded text-[9px] font-black uppercase tracking-wider text-rose-600 font-mono flex items-center gap-1">
                <Lock size={10} /> View Only
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Operator Scan and Fast Action Input */}
      <div className="bg-white text-slate-900 rounded-3xl p-6 border-2 border-slate-100 shadow-sm relative overflow-hidden">
        <div className="absolute top-0 right-0 w-32 h-32 bg-brand-accent/5 blur-3xl -mr-16 -mt-16 rounded-full" />
        <div className="relative space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Layers className="text-brand-accent" size={16} />
              <h3 className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">
                Search Roll/Style & Barcode Scanner
              </h3>
            </div>
            {hasEditPermission && (
              <button
                type="button"
                onClick={() => setUseCameraScanner(!useCameraScanner)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer border ${
                  useCameraScanner
                    ? 'bg-rose-50 border-rose-200 text-rose-600'
                    : 'bg-indigo-50 border-indigo-100 text-indigo-600 hover:bg-indigo-100'
                }`}
              >
                {useCameraScanner ? (
                  <>
                    <CameraOff size={11} />
                    Close Camera
                  </>
                ) : (
                  <>
                    <Camera size={11} className="animate-bounce" />
                    Scan Barcode
                  </>
                )}
              </button>
            )}
          </div>

          {useCameraScanner ? (
            <div className="space-y-4 max-w-xl mx-auto">
              <QRCodeCameraScanner
                active={useCameraScanner}
                onScanSuccess={async (text) => {
                  await processRollScan(text);
                  setSearchTerm(text);
                  setQuickInput('');
                  setUseCameraScanner(false);
                }}
                onScanError={(err) => console.log('Scan attempt...', err)}
              />
              <button
                type="button"
                onClick={() => setUseCameraScanner(false)}
                className="w-full bg-slate-50 hover:bg-slate-100 text-slate-600 font-bold text-[10px] uppercase tracking-wider py-2.5 rounded-xl border border-slate-200 transition-all cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Keyboard size={12} /> Use Manual Input
              </button>
            </div>
          ) : (
            <form onSubmit={handleQuickAction} className="flex flex-col sm:flex-row gap-3">
              <div className="flex-1 relative">
                <input
                  value={quickInput}
                  onChange={e => {
                    setQuickInput(e.target.value);
                    setSearchTerm(e.target.value);
                  }}
                  placeholder="Type or Scan Fabric Barcode..."
                  className="w-full pl-5 pr-12 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:bg-white outline-none font-mono text-sm tracking-wide text-slate-800 placeholder:text-slate-400 uppercase font-semibold transition-all"
                />
                {hasEditPermission && (
                  <button
                    type="button"
                    onClick={() => setUseCameraScanner(true)}
                    title="Scan Barcode"
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-indigo-500 hover:text-indigo-700 bg-indigo-50 hover:bg-indigo-100 p-2 rounded-xl transition-all cursor-pointer"
                  >
                    <Camera size={14} />
                  </button>
                )}
              </div>
              <button
                type="submit"
                className="px-8 py-3.5 bg-brand-accent hover:bg-slate-900 text-white rounded-2xl font-black text-xs uppercase tracking-widest transition-all min-h-[44px] shadow-sm hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 shrink-0"
              >
                Search
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Stats Counter Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <button
          onClick={() => setIssueFilter('ALL')}
          className={`professional-card p-5 text-left border relative transition-all ${issueFilter === 'ALL' ? 'ring-2 ring-brand-accent' : ''}`}
        >
          <p className="data-label">Total Warehoused Rolls</p>
          <p className="text-2xl font-black font-mono mt-1 text-slate-900">
            {rolls.filter(r => r.status === 'AVAILABLE' || r.status === 'ISSUED').length}
          </p>
        </button>
        <button
          onClick={() => setIssueFilter('AVAILABLE')}
          className={`professional-card p-5 text-left border relative transition-all ${issueFilter === 'AVAILABLE' ? 'ring-2 ring-brand-accent' : ''}`}
        >
          <p className="data-label text-emerald-600">Pure Available</p>
          <p className="text-2xl font-black font-mono mt-1 text-emerald-600">
            {rolls.filter(r => r.status === 'AVAILABLE').length}
          </p>
        </button>
        <button
          onClick={() => setIssueFilter('ISSUED')}
          className={`professional-card p-5 text-left border relative transition-all ${issueFilter === 'ISSUED' ? 'ring-2 ring-brand-accent' : ''}`}
        >
          <p className="data-label text-blue-600">Issued / Partly Issued</p>
          <p className="text-2xl font-black font-mono mt-1 text-blue-600">
            {rolls.filter(r => r.status === 'ISSUED' || isPartlyIssuedSharedRoll(r)).length}
          </p>
        </button>
      </div>

      {/* Main Roll Interactive Controller Sheet */}
      <div className="professional-card !p-0">
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/80 border-b border-slate-100">
                <th className="px-6 py-4 data-label">Factory Roll ID</th>
                <th className="px-6 py-4 data-label">Style / Issued Styles</th>
                <th className="px-6 py-4 data-label">Current Yardage</th>
                <th className="px-6 py-4 data-label">Status</th>
                <th className="px-6 py-4 data-label text-right">Quick Issue Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-xs text-slate-400 font-mono uppercase">
                    Loading inventory rolls...
                  </td>
                </tr>
              ) : filteredRolls.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center">
                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">
                      No matched rolls ready for issuing found.
                    </p>
                  </td>
                </tr>
              ) : (
                filteredRolls.map(roll => {
                  const lines = getRollIssueLines(roll);
                  const remainingAvail = getRemainingAvailableYards(roll, plans);
                  return (
                    <tr key={roll.id} className="hover:bg-slate-50/50 transition-colors">
                      <td className="px-6 py-4 font-mono text-xs font-bold text-slate-900">
                        <div>{roll.factoryRollNo}</div>
                        {roll.storeBarcode && (
                          <div className="text-[9px] text-indigo-600 bg-indigo-50 border border-indigo-100 rounded px-1.5 py-0.5 mt-1 inline-block font-sans font-bold">
                            Store Barcode: {roll.storeBarcode}
                          </div>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <p className="text-xs font-bold text-slate-800">{roll.styleCode || 'General'}</p>
                        <p className="text-[9px] text-slate-400 font-mono">SUP: {roll.supplierRollNo}</p>
                        {roll.isShared && lines.length > 0 && (
                          <p className="text-[10px] text-indigo-700 font-mono mt-1">
                            Lines:{' '}
                            {lines
                              .map(l => `${l.styleCode}${l.plannedYards ? ` (${l.plannedYards}y)` : ''}`)
                              .join(', ')}
                          </p>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <p className="text-xs font-bold font-mono text-slate-800">
                          {roll.currentYards.toFixed(2)} YDS
                        </p>
                        <p className="text-[9px] text-slate-400 font-mono">
                          Width: {roll.width}" | Shade: {roll.shade || 'N/A'}
                        </p>
                        {roll.isShared && (
                          <p className="text-[10px] font-mono text-emerald-700 font-semibold mt-0.5">
                            Avail: {remainingAvail.toFixed(2)} YDS
                          </p>
                        )}
                      </td>
                      <td className="px-6 py-4">{renderStatusBadge(roll)}</td>
                      <td className="px-6 py-4 text-right">
                        <div className="inline-flex items-center gap-2 justify-end">
                          {hasEditPermission && !roll.isShared && roll.status === 'AVAILABLE' && (
                            <button
                              type="button"
                              onClick={() => handleToggleRollSharedFlag(roll, true)}
                              className="px-2.5 py-2 rounded-lg text-[10px] font-bold uppercase tracking-wider border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
                              title="Mark this roll as Shared"
                            >
                              Make Shared
                            </button>
                          )}
                          <button
                            onClick={() => {
                              if (!hasEditPermission) {
                                triggerNotification('Permission Denied: You do not have permission to issue/return fabric rolls.', 'error');
                                return;
                              }
                              handleIssueToggle(roll);
                            }}
                            disabled={!hasEditPermission}
                            className={`px-4 py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all inline-flex items-center gap-1 ${
                              !hasEditPermission
                                ? 'bg-slate-100 text-slate-300 border border-slate-150 cursor-not-allowed shadow-none'
                                : roll.isShared
                                  ? 'bg-indigo-600 hover:bg-slate-900 text-white font-black cursor-pointer shadow-sm'
                                  : roll.status === 'AVAILABLE'
                                    ? 'bg-brand-accent hover:bg-slate-900 text-white font-black cursor-pointer shadow-sm hover:shadow-md'
                                    : 'bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold cursor-pointer'
                            }`}
                          >
                            {!hasEditPermission && <Lock size={12} />}
                            {roll.isShared
                              ? 'Issue Shared'
                              : roll.status === 'AVAILABLE'
                                ? 'Issue Roll'
                                : 'Return Roll'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile-Friendly Grid Cards List */}
        <div className="block md:hidden divide-y divide-slate-100">
          {filteredRolls.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">
                No matched rolls ready for issuing found.
              </p>
            </div>
          ) : (
            filteredRolls.map(roll => {
              const lines = getRollIssueLines(roll);
              const remainingAvail = getRemainingAvailableYards(roll, plans);
              return (
                <div key={roll.id} className="p-5 flex flex-col gap-4">
                  <div className="flex justify-between items-start gap-4">
                    <div>
                      <p className="font-mono text-xs font-bold text-slate-900 leading-tight break-all">
                        {roll.factoryRollNo}
                      </p>
                      {roll.storeBarcode && (
                        <p className="text-[9px] text-indigo-600 font-sans font-bold mt-1">
                          Store Barcode: {roll.storeBarcode}
                        </p>
                      )}
                      <div className="mt-1.5 flex flex-wrap gap-1.5 items-center">
                        {renderStatusBadge(roll)}
                        {roll.pattern && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[8px] font-bold text-slate-500 uppercase font-mono">
                            {roll.pattern}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs font-bold text-slate-800">{roll.styleCode || 'General'}</p>
                      <p className="text-[9px] text-slate-400 font-mono">SUP: {roll.supplierRollNo}</p>
                    </div>
                  </div>

                  {roll.isShared && lines.length > 0 && (
                    <div className="text-[10px] font-mono text-indigo-700 bg-indigo-50/70 px-3 py-1.5 rounded-lg border border-indigo-100">
                      Issued Lines: {lines.map(l => `${l.styleCode}${l.plannedYards ? ` (${l.plannedYards}y)` : ''}`).join(', ')}
                    </div>
                  )}

                  <div className="flex justify-between items-center bg-slate-50 p-3 rounded-xl border border-slate-100/80 gap-4">
                    <div>
                      <p className="text-xs font-black font-mono text-slate-800 leading-none mb-1">
                        {roll.currentYards.toFixed(2)} YDS
                      </p>
                      <p className="text-[9px] text-slate-400 font-mono">
                        W: {roll.width}" | S: {roll.shade || 'N/A'}
                        {roll.isShared ? ` | Avail: ${remainingAvail.toFixed(2)}y` : ''}
                      </p>
                    </div>
                    <button
                      onClick={() => {
                        if (!hasEditPermission) {
                          triggerNotification('Permission Denied: You do not have permission to issue/return fabric rolls.', 'error');
                          return;
                        }
                        handleIssueToggle(roll);
                      }}
                      disabled={!hasEditPermission}
                      className={`px-4 py-2 text-[9px] font-black uppercase tracking-widest rounded-lg transition-all inline-flex items-center gap-1 ${
                        !hasEditPermission
                          ? 'bg-slate-100 text-slate-300 border border-slate-150 cursor-not-allowed shadow-none'
                          : roll.isShared
                            ? 'bg-indigo-600 text-white font-black hover:bg-slate-900 cursor-pointer shadow-sm'
                            : roll.status === 'AVAILABLE'
                              ? 'bg-brand-accent text-white font-black hover:bg-slate-900 cursor-pointer shadow-sm'
                              : 'bg-slate-200 text-slate-800 font-bold hover:bg-slate-300 cursor-pointer'
                      }`}
                    >
                      {!hasEditPermission && <Lock size={10} />}
                      {roll.isShared ? 'Issue Shared' : roll.status === 'AVAILABLE' ? 'Issue' : 'Return'}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Shared Roll Issue Line Modal */}
      <AnimatePresence>
        {activeSharedRoll && modalDetails && (
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              className="bg-white rounded-2xl p-5 sm:p-6 max-w-xl w-full border border-slate-200 shadow-2xl space-y-5 my-4 max-h-[92dvh] overflow-y-auto"
            >
              <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-200">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-slate-900 font-mono">
                      {activeSharedRoll.factoryRollNo}
                    </h3>
                    <span className="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 border border-indigo-200 text-[10px] font-bold uppercase">
                      SHARED
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Main Style: <span className="font-bold text-slate-800">{activeSharedRoll.styleCode || 'N/A'}</span>
                    {activeSharedRoll.pattern ? ` · Pattern: ${activeSharedRoll.pattern}` : ''}
                    {modalDetails.mainOrder?.fabricType ? ` · Fabric: ${modalDetails.mainOrder.fabricType}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSharedRollId(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Roll Yardage Summary */}
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <p className="text-[10px] font-semibold text-slate-500 uppercase">Current Roll</p>
                  <p className="text-base font-mono font-bold text-slate-900 mt-0.5">
                    {activeSharedRoll.currentYards.toFixed(2)} Yds
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <p className="text-[10px] font-semibold text-slate-500 uppercase">Open Planned</p>
                  <p className="text-base font-mono font-bold text-amber-700 mt-0.5">
                    {modalDetails.uncutPlannedSum.toFixed(2)} Yds
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                  <p className="text-[10px] font-semibold text-emerald-700 uppercase">Remaining Avail.</p>
                  <p className="text-base font-mono font-bold text-emerald-800 mt-0.5">
                    {modalDetails.rawRemaining.toFixed(2)} Yds
                  </p>
                </div>
              </div>

              {/* Add Issue Line Form */}
              <form onSubmit={handleAddSharedIssueLine} className="space-y-4 bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700">
                    Additional Style <span className="font-normal text-slate-500">(optional — leave default for main style {activeSharedRoll.styleCode})</span>
                  </label>
                  <select
                    value={additionalOrderId}
                    onChange={e => setAdditionalOrderId(e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-xs font-semibold text-slate-800 outline-none focus:border-brand-accent"
                  >
                    <option value="">
                      -- Main Style: {activeSharedRoll.styleCode}
                      {modalDetails.mainOrder?.referenceNumber ? ` (${modalDetails.mainOrder.referenceNumber})` : ''} --
                    </option>
                    {merchandiserStyleOptions.map(ord => (
                      <option key={ord.id} value={ord.id}>
                        {ord.styleCode}
                        {ord.referenceNumber ? ` · Ref: ${ord.referenceNumber}` : ` · PO: ${ord.poNumber}`}
                        {ord.fabricType ? ` (${ord.fabricType})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700">
                    Planned Yards <span className="font-normal text-slate-500">(optional — reserves yards visually; deducted only at cutting)</span>
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={plannedYardsInput}
                    onChange={e => setPlannedYardsInput(e.target.value)}
                    placeholder={`Max ${modalDetails.remainingAvailable.toFixed(2)} Yds`}
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono font-bold text-slate-900 outline-none focus:border-brand-accent"
                  />
                </div>

                {/* Soft Warning: fabric/pattern mismatch (does NOT block) */}
                {modalDetails.fabricWarning && (
                  <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs">
                    <AlertTriangle size={15} className="shrink-0 mt-0.5 text-amber-600" />
                    <span>{modalDetails.fabricWarning}</span>
                  </div>
                )}

                {/* Soft Warning: plannedYards exceeds remaining available yards */}
                {modalDetails.exceedsAvailable && (
                  <div className="flex items-start gap-2 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs">
                    <AlertTriangle size={15} className="shrink-0 mt-0.5 text-rose-600" />
                    <span>
                      Warning: Planned yards ({Number(plannedYardsInput).toFixed(2)} Yds) exceeds remaining available yards ({modalDetails.remainingAvailable.toFixed(2)} Yds).
                    </span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-2">
                    {activeSharedRoll.status === 'AVAILABLE' ? (
                      <button
                        type="button"
                        onClick={() => handleMarkSharedRollFinished(activeSharedRoll)}
                        className="px-3 py-2 rounded-lg text-xs font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer flex items-center gap-1.5"
                      >
                        <Check size={14} />
                        <span>Mark Finished</span>
                      </button>
                    ) : activeSharedRoll.status === 'ISSUED' ? (
                      <button
                        type="button"
                        onClick={() => handleReopenSharedRoll(activeSharedRoll)}
                        className="px-3 py-2 rounded-lg text-xs font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        Reopen (Available)
                      </button>
                    ) : null}
                  </div>
                  <button
                    type="submit"
                    disabled={isSavingIssueLine || !hasEditPermission}
                    className="px-4 py-2 bg-brand-accent hover:bg-slate-900 disabled:opacity-50 text-white rounded-lg text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus size={14} />
                    <span>{isSavingIssueLine ? 'Saving...' : 'Add Issue Line'}</span>
                  </button>
                </div>
              </form>

              {/* Existing Issue Lines List */}
              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-700">
                  Issue Lines on Roll ({modalDetails.issueLines.length})
                </p>
                {modalDetails.issueLines.length === 0 ? (
                  <p className="text-xs text-slate-400 italic py-3 text-center border border-dashed border-slate-200 rounded-lg">
                    No issue lines logged yet. Add an issue line above.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                    {modalDetails.issueLines.map(line => (
                      <div key={line.id} className="px-3.5 py-2.5 bg-white flex items-center justify-between gap-3 text-xs">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-slate-900">{line.styleCode}</span>
                            {line.referenceNo && (
                              <span className="text-[11px] font-mono text-slate-500">({line.referenceNo})</span>
                            )}
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                                line.isCut
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {line.isCut ? 'Cut' : 'Open'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {line.plannedYards ? `Planned: ${line.plannedYards.toFixed(2)} Yds · ` : ''}
                            By {line.issuedBy} · {new Date(line.issuedAt).toLocaleDateString()}
                          </p>
                        </div>
                        {!line.isCut && hasEditPermission && (
                          <button
                            type="button"
                            onClick={() => handleRemoveIssueLine(activeSharedRoll, line.id)}
                            className="p-1.5 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg cursor-pointer"
                            title="Remove open issue line"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
