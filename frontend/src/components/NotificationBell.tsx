import React, { useState, useEffect, useRef } from 'react';
import { collection, onSnapshot, doc, updateDoc, query, where } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { commitQueuedWrite } from '../lib/offlineSync';
import { User, Order, Role, MasterNotification, MASTER_CREDENTIALS, MASTER_ACCOUNTS_MAP } from '../types';
import {
  buildNotificationId,
  canUserAccessMasterAllocation,
  isAdminUser,
  isMasterUser as checkIsMasterUser,
  isOrderAssignedToMaster,
  resolveLoggedInMasterName
} from '../lib/techPackHelpers';
import { useDynamicMasters } from '../lib/masterSync';
import { markNotificationRead } from '../lib/techPackService';
import {
  Bell,
  CheckCircle2,
  Clock,
  Ruler,
  AlertCircle,
  ChevronRight,
  X,
  Filter,
  Lock,
  Paperclip,
  FileText,
  PlayCircle
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

interface NotificationBellProps {
  user: User;
  onNavigate: (
    tab: Role | 'PROFILE' | 'FABRIC_ISSUE' | 'TRIM_ACCES' | 'DASHBOARD' | 'REPORT' | 'MASTER_ALLOCATION',
    context?: { styleCode?: string; planId?: string; orderId?: string; openDetails?: boolean }
  ) => void;
}

export default function NotificationBell({ user, onNavigate }: NotificationBellProps) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [notificationsMap, setNotificationsMap] = useState<Record<string, MasterNotification>>({});
  const [isOpen, setIsOpen] = useState(false);
  const [quickModalOrder, setQuickModalOrder] = useState<Order | null>(null);
  const [quickYdsPerDzn, setQuickYdsPerDzn] = useState('');
  const [quickTotalYards, setQuickTotalYards] = useState('');
  const [quickRemarks, setQuickRemarks] = useState('');
  const dropdownRef = useRef<HTMLDivElement>(null);

  const { masterAccounts: dynamicMasterAccounts } = useDynamicMasters(user);

  const userDispName = (user.displayName || '').trim().toLowerCase();
  const userSlug = (user.loginSlug || (user.email || '').split('@')[0]).trim().toLowerCase();
  const userEmail = (user.email || '').trim().toLowerCase();

  const loggedInMasterName =
    resolveLoggedInMasterName(user, dynamicMasterAccounts) ||
    MASTER_ACCOUNTS_MAP[userDispName] ||
    MASTER_ACCOUNTS_MAP[userSlug] ||
    MASTER_ACCOUNTS_MAP[userEmail] ||
    dynamicMasterAccounts.find(
      m =>
        m.name.toLowerCase() === userDispName ||
        m.loginId.toLowerCase() === userSlug ||
        m.aliases.includes(userDispName)
    )?.name ||
    null;

  const userRoles = user.roles || [];
  const isAdmin = isAdminUser(user);

  // Master isolation flag: covers both built-in masters and dynamic P_MASTER accounts (even when P_MASTER preset includes MERCHANDISER role)
  const isMasterUser =
    checkIsMasterUser(user, dynamicMasterAccounts) || (!isAdmin && Boolean(loggedInMasterName));
  const canViewAllNotifications =
    isAdmin || (!isMasterUser && (userRoles.includes('MERCHANDISER') || userRoles.includes('PLANNER')));
  const canAccessMasterAllocation = canUserAccessMasterAllocation(user, dynamicMasterAccounts);

  const [selectedMasterFilter, setSelectedMasterFilter] = useState<string>(
    loggedInMasterName ? loggedInMasterName : 'ALL'
  );

  useEffect(() => {
    if (loggedInMasterName) {
      setSelectedMasterFilter(loggedInMasterName);
    }
  }, [loggedInMasterName]);

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent | TouchEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, []);

  // Listen to orders in real-time (only for approved users)
  useEffect(() => {
    if (!db || userRoles.includes('PENDING')) return;
    const unsub = onSnapshot(
      collection(db, 'orders'),
      (snapshot) => {
        setOrders(snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Order)));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
    );
    return () => unsub();
  }, [userRoles.includes('PENDING')]);

  // Listen to persistent /notifications safely scoped by role
  useEffect(() => {
    setNotificationsMap({});
    if (!db || !user?.uid) return;
    if (!canViewAllNotifications && !isMasterUser && !userRoles.includes('SEWING')) return;

    const notifCollection = collection(db, 'notifications');
    const qNotifs = canViewAllNotifications
      ? notifCollection
      : query(notifCollection, where('recipientUid', '==', user.uid));

    const unsubUid = onSnapshot(
      qNotifs,
      (snap) => {
        setNotificationsMap(prev => {
          const next = canViewAllNotifications ? {} : { ...prev };
          snap.docs.forEach(d => {
            next[d.id] = { id: d.id, ...d.data() } as MasterNotification;
          });
          return next;
        });
      },
      (err) => {
        console.warn('Scoped notification listener warning:', err?.message || err);
      }
    );

    let unsubByName = () => {};
    if (!canViewAllNotifications && loggedInMasterName) {
      const qByName = query(notifCollection, where('recipientMaster', '==', loggedInMasterName));
      unsubByName = onSnapshot(
        qByName,
        (snap) => {
          setNotificationsMap(prev => {
            const next = { ...prev };
            snap.docs.forEach(d => {
              next[d.id] = { id: d.id, ...d.data() } as MasterNotification;
            });
            return next;
          });
        },
        () => {
          // Graceful fallback if rule rejects displayName mismatch; recipientUid + orders still cover
        }
      );
    }

    return () => {
      unsubUid();
      unsubByName();
      setNotificationsMap({});
    };
  }, [user?.uid, loggedInMasterName, canViewAllNotifications, isMasterUser]);

  // Filter orders that have been allocated to a Master
  const allocatedOrders = orders.filter(o => Boolean(o.allocatedMaster));

  // Filter allocated orders strictly relevant to logged-in master
  const myAllocatedOrders = allocatedOrders
    .filter(o => {
      if (isMasterUser) {
        return isOrderAssignedToMaster(o, user, dynamicMasterAccounts);
      }

      const orderMaster = (o.allocatedMaster || '').trim().toLowerCase();
      if (selectedMasterFilter && selectedMasterFilter !== 'ALL') {
        return orderMaster === selectedMasterFilter.trim().toLowerCase();
      }
      return true;
    })
    .sort((a, b) => {
      const aTime = new Date(a.updatedAt || a.createdAt || 0).getTime();
      const bTime = new Date(b.updatedAt || b.createdAt || 0).getTime();
      return bTime - aTime;
    });

  // Pending (Action Required): not yet completed (consumption pending OR master work not completed/started)
  const pendingNotifications = myAllocatedOrders.filter(o => {
    const sampleTypeLower = (o.sampleType || o.requestType || '').trim().toLowerCase();
    const isConsumption =
      sampleTypeLower === 'consumption' || sampleTypeLower.includes('cad') || sampleTypeLower.includes('yds');
    if (isConsumption) {
      return !o.consumptionSubmitted && o.consumptionYdsPerDzn === undefined;
    }
    return o.masterWorkStatus !== 'COMPLETED';
  });

  // Completed
  const completedNotifications = myAllocatedOrders.filter(o => !pendingNotifications.some(p => p.id === o.id));

  const unreadOrPendingCount = pendingNotifications.reduce((count, order) => {
    const notifId = order.allocatedMaster ? buildNotificationId(order.id, order.allocatedMaster) : '';
    const notif = notifId ? notificationsMap[notifId] : undefined;
    if (notif && notif.read && order.masterWorkStatus === 'IN_PROGRESS') {
      return count;
    }
    return count + 1;
  }, 0);

  const handleOpenNotificationOrder = (order: Order) => {
    if (order.allocatedMaster) {
      const notifId = buildNotificationId(order.id, order.allocatedMaster);
      markNotificationRead(notifId);
    }
    setIsOpen(false);
    onNavigate('MERCHANDISER', {
      orderId: order.id,
      styleCode: order.styleCode,
      openDetails: true
    });
  };

  const handleOpenQuickModal = (order: Order) => {
    setQuickModalOrder(order);
    setQuickYdsPerDzn(order.consumptionYdsPerDzn !== undefined ? String(order.consumptionYdsPerDzn) : '');
    setQuickTotalYards(order.consumptionTotalYards !== undefined ? String(order.consumptionTotalYards) : '');
    setQuickRemarks(order.consumptionRemarks || '');
  };

  const handleQuickSubmitConsumption = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickModalOrder) return;
    const ydsDzn = Number(quickYdsPerDzn);
    if (isNaN(ydsDzn) || ydsDzn <= 0) {
      alert("Please enter a valid Fabric Consumption (Yards / Dozen).");
      return;
    }

    try {
      const writeRes = await commitQueuedWrite(
        updateDoc(doc(db, 'orders', quickModalOrder.id), {
          consumptionYdsPerDzn: ydsDzn,
          consumptionTotalYards: quickTotalYards.trim() ? Number(quickTotalYards) : 0,
          consumptionRemarks: quickRemarks.trim(),
          consumptionSubmitted: true,
          consumptionSubmittedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          updatedBy: user.displayName || user.email
        })
      );
      alert(
        writeRes.queuedOffline
          ? `Offline Saved: Fabric Consumption for ${quickModalOrder.styleCode} (${quickModalOrder.referenceNumber || quickModalOrder.poNumber}) saved locally (Pending Sync) and will sync automatically when online.`
          : `Fabric Consumption for ${quickModalOrder.styleCode} (${quickModalOrder.referenceNumber || quickModalOrder.poNumber}) submitted! Marked as completed.`
      );
      setQuickModalOrder(null);
    } catch (err: any) {
      console.error("Consumption submission failed from notification:", err);
      handleFirestoreError(err, OperationType.UPDATE, `orders/${quickModalOrder.id}`);
    }
  };

  return (
    <div className="relative" ref={dropdownRef}>
      {/* Bell Button */}
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="relative p-2 rounded-full bg-slate-50 hover:bg-indigo-50 border border-slate-200 hover:border-indigo-300 text-slate-600 hover:text-indigo-600 transition-all cursor-pointer shadow-2xs group flex items-center justify-center"
        title="Requisition Notifications & Tech Pack Alerts"
      >
        <Bell size={18} className="group-hover:scale-110 transition-transform" />
        {unreadOrPendingCount > 0 && (
          <span className="absolute -top-1 -right-1 bg-rose-600 text-white font-mono font-black text-[10px] h-5 min-w-[20px] px-1 rounded-full flex items-center justify-center border-2 border-white shadow-xs animate-pulse">
            {unreadOrPendingCount > 99 ? '99+' : unreadOrPendingCount}
          </span>
        )}
      </button>

      {/* Dropdown Panel */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.95 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            className="fixed sm:absolute left-3 right-3 sm:left-auto sm:right-0 top-16 sm:top-full sm:mt-2 w-auto sm:w-[420px] bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden z-50 flex flex-col max-h-[80dvh]"
          >
            {/* Header */}
            <div className="p-4 bg-slate-900 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <div className="p-1.5 bg-indigo-600/30 text-indigo-300 rounded-xl">
                  <Bell size={16} />
                </div>
                <div>
                  <h4 className="text-xs font-black uppercase tracking-wider text-white">
                    Master Requisitions
                  </h4>
                  <p className="text-[10px] text-slate-400 font-medium">
                    Click any card to inspect Tech Pack &amp; Start Work
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {pendingNotifications.length > 0 ? (
                  <span className="px-2 py-0.5 bg-rose-500/20 text-rose-300 border border-rose-500/40 rounded-full font-mono text-[10px] font-black uppercase tracking-wider">
                    {pendingNotifications.length} Pending
                  </span>
                ) : (
                  <span className="px-2 py-0.5 bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 rounded-full font-mono text-[10px] font-black uppercase tracking-wider">
                    All Clear
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="p-1 text-slate-400 hover:text-white rounded-lg transition-colors cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Master Scope Filter Bar */}
            {isMasterUser ? (
              <div className="bg-slate-800 px-4 py-2 border-t border-slate-700/60 flex items-center justify-between text-xs text-slate-300 shrink-0">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1">
                  <Filter size={11} className="text-indigo-400" />
                  Master Scope:
                </span>
                <span className="bg-slate-900 border border-slate-700/80 rounded-lg px-2.5 py-1 text-[10px] font-bold text-amber-300 flex items-center gap-1 shadow-2xs">
                  <Lock size={10} className="text-amber-400" />
                  <span>👑 {loggedInMasterName || user.displayName}</span>
                  <span className="text-[9px] text-amber-400/80 font-normal">(Private)</span>
                </span>
              </div>
            ) : (
              <div className="bg-slate-800 px-4 py-2 border-t border-slate-700/60 flex items-center justify-between text-xs text-slate-300 shrink-0">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1">
                  <Filter size={11} className="text-indigo-400" />
                  Admin Filter Scope:
                </span>
                <select
                  value={selectedMasterFilter}
                  onChange={e => setSelectedMasterFilter(e.target.value)}
                  className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-[10px] font-bold text-white outline-none cursor-pointer max-w-[200px] truncate"
                >
                  <option value="ALL">All Masters (Overview)</option>
                  {dynamicMasterAccounts.map(m => (
                    <option key={m.loginId} value={m.name}>👑 {m.name}</option>
                  ))}
                </select>
              </div>
            )}

            {/* Notification Content List */}
            <div className="flex-1 overflow-y-auto p-3 space-y-4 custom-scrollbar">
              {/* SECTION 1: PENDING NOTIFICATIONS */}
              {pendingNotifications.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[10px] font-black uppercase tracking-widest text-amber-700 flex items-center gap-1">
                      <Clock size={12} className="text-amber-600" />
                      Assigned Requisitions ({pendingNotifications.length})
                    </span>
                    <span className="text-[9px] font-mono text-amber-600 bg-amber-50 px-2 py-0.5 rounded-full font-bold border border-amber-200">
                      Action Required
                    </span>
                  </div>

                  <div className="space-y-2">
                    {pendingNotifications.map((order) => {
                      const refNo = order.referenceNumber || order.poNumber;
                      const sampleTypeLower = (order.sampleType || order.requestType || '').trim().toLowerCase();
                      const isConsumption =
                        sampleTypeLower === 'consumption' || sampleTypeLower.includes('cad') || sampleTypeLower.includes('yds');

                      const notifId = order.allocatedMaster ? buildNotificationId(order.id, order.allocatedMaster) : '';
                      const notif = notifId ? notificationsMap[notifId] : undefined;
                      const docCount =
                        typeof notif?.documentCount === 'number'
                          ? notif.documentCount
                          : typeof order.attachmentCount === 'number'
                            ? order.attachmentCount
                            : (order.attachments?.length || 0);
                      const isWorkStarted = order.masterWorkStatus === 'IN_PROGRESS';
                      const ts = notif?.updatedAt || notif?.createdAt || order.updatedAt || order.createdAt;

                      return (
                        <div
                          key={order.id}
                          onClick={() => handleOpenNotificationOrder(order)}
                          className={`border rounded-2xl p-3.5 space-y-2.5 transition-all shadow-2xs group cursor-pointer ${
                            isConsumption
                              ? 'bg-cyan-50/70 hover:bg-cyan-50 border-cyan-300'
                              : 'bg-purple-50/70 hover:bg-purple-50 border-purple-300'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-mono text-xs font-black text-slate-900">{order.styleCode}</span>
                                <span className="text-[9px] font-mono font-bold text-slate-700 bg-white border border-slate-200 px-1.5 py-0.5 rounded">
                                  {refNo}
                                </span>
                                {docCount > 0 && (
                                  <span className="px-1.5 py-0.5 bg-indigo-600 text-white rounded-md text-[9px] font-black uppercase tracking-wider inline-flex items-center gap-1">
                                    <Paperclip size={10} />
                                    {docCount} Tech Pack{docCount === 1 ? '' : 's'}
                                  </span>
                                )}
                                {isWorkStarted && (
                                  <span className="px-1.5 py-0.5 bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-md text-[9px] font-black uppercase tracking-wider">
                                    Work Started
                                  </span>
                                )}
                              </div>
                              <p className="text-[10px] text-slate-600 font-semibold mt-1 flex items-center gap-1 flex-wrap">
                                <span>Buyer: <strong className="text-slate-900">{order.buyer}</strong></span>
                                <span>•</span>
                                {isConsumption ? (
                                  <span className="px-2 py-0.5 bg-cyan-200/80 text-cyan-950 border border-cyan-400 rounded-md font-black text-[9px] uppercase tracking-wider inline-flex items-center gap-1 shadow-2xs">
                                    📊 Consumption
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 bg-purple-200/80 text-purple-950 border border-purple-400 rounded-md font-black text-[9px] uppercase tracking-wider inline-flex items-center gap-1 shadow-2xs">
                                    👕 {order.sampleType || 'Sample'}
                                  </span>
                                )}
                              </p>
                              {ts && (
                                <p className="text-[9px] text-slate-400 font-mono mt-1">
                                  {new Date(ts).toLocaleString()}
                                </p>
                              )}
                            </div>
                            <span className="px-2 py-0.5 bg-slate-900 text-amber-300 border border-slate-700 text-[9px] font-black uppercase tracking-wider rounded-lg shrink-0 flex items-center gap-1 shadow-2xs">
                              👑 {order.allocatedMaster}
                            </span>
                          </div>

                          <div
                            className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/80 flex-wrap"
                            onClick={e => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => handleOpenNotificationOrder(order)}
                              className="px-2.5 py-1.5 bg-slate-900 hover:bg-indigo-600 text-white rounded-xl text-[10px] font-black uppercase tracking-wider transition-all shadow-2xs flex items-center gap-1.5 cursor-pointer"
                            >
                              {docCount > 0 ? <FileText size={11} /> : <PlayCircle size={11} />}
                              <span>{docCount > 0 ? 'Open Tech Pack & Work' : 'Open Requisition'}</span>
                              <ChevronRight size={11} />
                            </button>

                            {isConsumption && (
                              <button
                                type="button"
                                onClick={() => {
                                  setIsOpen(false);
                                  handleOpenQuickModal(order);
                                }}
                                className="px-2.5 py-1.5 bg-cyan-700 hover:bg-slate-900 text-white rounded-xl text-[10px] font-black uppercase tracking-wider transition-all shadow-2xs flex items-center gap-1 cursor-pointer"
                              >
                                <Ruler size={11} />
                                <span>Submit Cons.</span>
                              </button>
                            )}

                            {!isConsumption && (
                              <button
                                type="button"
                                onClick={() => {
                                  setIsOpen(false);
                                  onNavigate('SEWING', { styleCode: order.styleCode });
                                }}
                                className="text-[10px] font-bold text-purple-800 hover:text-slate-900 underline cursor-pointer"
                              >
                                Sewing Floor
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* SECTION 2: COMPLETED NOTIFICATIONS */}
              {completedNotifications.length > 0 && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[10px] font-black uppercase tracking-widest text-emerald-800 flex items-center gap-1">
                      <CheckCircle2 size={12} className="text-emerald-600" />
                      Completed Requisitions
                    </span>
                    <span className="text-[9px] font-mono text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-full font-bold border border-emerald-200">
                      {completedNotifications.length} Done
                    </span>
                  </div>

                  <div className="space-y-2">
                    {completedNotifications.map((order) => {
                      const refNo = order.referenceNumber || order.poNumber;
                      const docCount =
                        typeof order.attachmentCount === 'number'
                          ? order.attachmentCount
                          : (order.attachments?.length || 0);
                      return (
                        <div
                          key={order.id}
                          onClick={() => handleOpenNotificationOrder(order)}
                          className="bg-emerald-50/60 hover:bg-emerald-50 border border-emerald-200 rounded-2xl p-3 space-y-2 transition-all shadow-2xs cursor-pointer"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-mono text-xs font-black text-slate-900">{order.styleCode}</span>
                                <span className="text-[9px] font-mono text-slate-500 bg-white border border-slate-200 px-1.5 py-0.5 rounded">
                                  {refNo}
                                </span>
                                {docCount > 0 && (
                                  <span className="px-1.5 py-0.5 bg-indigo-100 text-indigo-800 rounded text-[9px] font-bold">
                                    📎 {docCount}
                                  </span>
                                )}
                              </div>
                              <p className="text-[10px] text-slate-600 font-medium mt-0.5">
                                Buyer: {order.buyer} • Master: <strong>{order.allocatedMaster}</strong>
                              </p>
                            </div>
                            <span className="px-2 py-0.5 bg-emerald-200/80 text-emerald-950 border border-emerald-400 text-[9px] font-black uppercase tracking-wider rounded-lg shrink-0 flex items-center gap-1 shadow-2xs">
                              <CheckCircle2 size={10} className="text-emerald-700" />
                              Completed
                            </span>
                          </div>

                          <div className="flex items-center justify-between pt-1 border-t border-emerald-200/60 text-[10px]" onClick={e => e.stopPropagation()}>
                            <span className="font-mono font-black text-emerald-950">
                              {order.consumptionYdsPerDzn !== undefined
                                ? `Yield: ${order.consumptionYdsPerDzn} Yds/Dzn ${order.consumptionTotalYards ? `(${order.consumptionTotalYards} Yds)` : ''}`
                                : 'Master Work Completed'}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleOpenNotificationOrder(order)}
                              className="text-indigo-700 hover:text-slate-900 font-bold text-[9px] uppercase tracking-wider flex items-center gap-0.5 cursor-pointer"
                            >
                              <span>Inspect Docs</span>
                              <ChevronRight size={10} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* EMPTY STATE */}
              {myAllocatedOrders.length === 0 && (
                <div className="py-12 text-center space-y-2">
                  <div className="w-12 h-12 bg-slate-100 text-slate-400 rounded-2xl flex items-center justify-center mx-auto">
                    <Bell size={20} />
                  </div>
                  <p className="text-xs font-bold text-slate-700">No Allocated Requisitions</p>
                  <p className="text-[11px] text-slate-400 max-w-[240px] mx-auto leading-normal">
                    When merchandisers or planners assign a Pattern Master to a style requisition, alerts and Tech Pack links appear here.
                  </p>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="p-3 bg-slate-50 border-t border-slate-150 flex justify-between items-center text-[10px] text-slate-500 font-semibold shrink-0">
              {canAccessMasterAllocation ? (
                <button
                  type="button"
                  onClick={() => {
                    setIsOpen(false);
                    onNavigate('MASTER_ALLOCATION');
                  }}
                  className="hover:text-indigo-600 font-bold uppercase tracking-wider cursor-pointer"
                >
                  Master Allocation
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  onNavigate('MERCHANDISER');
                }}
                className="text-indigo-600 hover:text-indigo-800 font-bold uppercase tracking-wider flex items-center gap-1 cursor-pointer"
              >
                <span>{isMasterUser ? 'Assigned Requisitions' : 'Merchandiser Module'}</span>
                <ChevronRight size={12} />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Quick Consumption Modal Triggered from Notification */}
      <AnimatePresence>
        {quickModalOrder && (
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs z-[100] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden flex flex-col"
            >
              <div className="flex justify-between items-center p-6 border-b border-slate-100 bg-emerald-50 shrink-0">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-emerald-100 text-emerald-700 rounded-xl">
                    <Ruler size={20} />
                  </div>
                  <div>
                    <h3 className="text-base font-black uppercase tracking-tight text-slate-900">
                      Submit Consumption for {quickModalOrder.styleCode}
                    </h3>
                    <p className="text-xs text-slate-500 font-medium">
                      Master Allocated: <strong>{quickModalOrder.allocatedMaster}</strong> • Ref: {quickModalOrder.referenceNumber || quickModalOrder.poNumber}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setQuickModalOrder(null)}
                  className="p-2 text-slate-400 hover:text-slate-600 rounded-xl cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleQuickSubmitConsumption} className="p-6 space-y-5">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-600 block">
                    CAD Consumption (Yards / Dozen) *
                  </label>
                  <input 
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={quickYdsPerDzn}
                    onChange={e => {
                      setQuickYdsPerDzn(e.target.value);
                      const yds = Number(e.target.value);
                      const pcs = quickModalOrder.targetQty || 0;
                      if (yds > 0 && pcs > 0 && !quickTotalYards) {
                        setQuickTotalYards(((pcs / 12) * yds).toFixed(1));
                      }
                    }}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-xs font-mono font-bold text-slate-900 focus:ring-2 focus:ring-emerald-600 outline-none"
                    placeholder="e.g. 1.85"
                  />
                </div>



                <div className="space-y-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-600 block">
                    CAD / Marker Remarks
                  </label>
                  <input 
                    type="text"
                    value={quickRemarks}
                    onChange={e => setQuickRemarks(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-xs text-slate-900 focus:ring-2 focus:ring-emerald-600 outline-none"
                    placeholder="e.g. Marker efficiency 86%, 57'' cuttable width"
                  />
                </div>

                <div className="flex justify-end gap-3 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setQuickModalOrder(null)}
                    className="px-4 py-2 text-xs font-bold uppercase tracking-wider text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all shadow-md cursor-pointer flex items-center gap-2"
                  >
                    <CheckCircle2 size={15} />
                    <span>Submit &amp; Mark Completed</span>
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
