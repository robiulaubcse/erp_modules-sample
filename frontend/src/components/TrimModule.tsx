import React, { useState, useEffect } from 'react';
import { collection, onSnapshot, setDoc, doc } from 'firebase/firestore';
import { db, OperationType, handleFirestoreError } from '../lib/firebase';
import { commitQueuedWrite } from '../lib/offlineSync';
import { User, Order, OrderTrims, TrimItem } from '../types';
import { 
  Search, 
  Tags, 
  CheckCircle2, 
  Calendar, 
  User as UserIcon, 
  Edit3, 
  AlertCircle, 
  CheckSquare, 
  Square,
  FileText,
  Clock,
  ChevronDown,
  Lock
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

export default function TrimModule({ user }: { user: User }) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [trimsList, setTrimsList] = useState<OrderTrims[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'COMPLETE' | 'PENDING'>('ALL');
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [notification, setNotification] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [styleDropdownOpen, setStyleDropdownOpen] = useState(false);
  const [styleSearchQuery, setStyleSearchQuery] = useState('');

  // Form states for receiving modal
  const [editingTrims, setEditingTrims] = useState<{
    thread: TrimItem;
    zipper: TrimItem;
    poly: TrimItem;
    button: TrimItem;
  } | null>(null);

  useEffect(() => {
    // 1. Listen to orders
    const unsubscribeOrders = onSnapshot(collection(db, 'orders'), (snapshot) => {
      setOrders(snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Order)));
      setLoading(false);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'orders');
    });

    // 2. Listen to trims tracking
    const unsubscribeTrims = onSnapshot(collection(db, 'trims'), (snapshot) => {
      setTrimsList(snapshot.docs.map(d => ({ id: d.id, ...d.data() } as OrderTrims)));
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'trims');
    });

    return () => {
      unsubscribeOrders();
      unsubscribeTrims();
    };
  }, []);

  // Close trim receiving form modal or search dropdown when ESC is pressed
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Esc') {
        if (selectedOrder) {
          setSelectedOrder(null);
          setEditingTrims(null);
          return;
        }
        if (styleDropdownOpen) {
          setStyleDropdownOpen(false);
          return;
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedOrder, styleDropdownOpen]);

  const triggerNotification = (message: string, type: 'success' | 'error' = 'success') => {
    setNotification({ message, type });
    setTimeout(() => setNotification(null), 3500);
  };

  // Helper to get trim data for an order or return defaults
  const getTrimsForOrder = (orderId: string, order: Order): OrderTrims => {
    const existing = trimsList.find(t => t.orderId === orderId);
    if (existing) return existing;

    const defaultItem = (): TrimItem => ({ received: false, receivedDate: '', receivedBy: '', remarks: '' });
    return {
      id: orderId,
      orderId,
      styleCode: order.styleCode,
      poNumber: order.poNumber,
      thread: defaultItem(),
      zipper: defaultItem(),
      poly: defaultItem(),
      button: defaultItem(),
      updatedAt: '',
      updatedBy: ''
    };
  };

  // Check if all 4 trims are received
  const isTrimsComplete = (trims: OrderTrims) => {
    return trims.thread.received && trims.zipper.received && trims.poly.received && trims.button.received;
  };

  // Prepare receiving modal
  const handleOpenReceiveModal = (order: Order) => {
    setSelectedOrder(order);
    const data = getTrimsForOrder(order.id, order);
    setEditingTrims({
      thread: { ...data.thread },
      zipper: { ...data.zipper },
      poly: { ...data.poly },
      button: { ...data.button }
    });
  };

  const handleToggleTrimItem = (key: 'thread' | 'zipper' | 'poly' | 'button') => {
    if (!editingTrims) return;
    const hasEditPermission = user.roles?.includes('TRIM_ACCES') || user.roles?.includes('ADMIN');
    if (!hasEditPermission) {
      triggerNotification("Permission Denied: You do not have permission to modify trims.", "error");
      return;
    }
    const current = editingTrims[key];
    const nextReceived = !current.received;

    setEditingTrims({
      ...editingTrims,
      [key]: {
        ...current,
        received: nextReceived,
        receivedDate: nextReceived ? new Date().toISOString().split('T')[0] : '',
        receivedBy: nextReceived ? (user.displayName || user.email) : '',
        remarks: nextReceived ? current.remarks : ''
      }
    });
  };

  const handleRemarksChange = (key: 'thread' | 'zipper' | 'poly' | 'button', val: string) => {
    if (!editingTrims) return;
    const hasEditPermission = user.roles?.includes('TRIM_ACCES') || user.roles?.includes('ADMIN');
    if (!hasEditPermission) return;
    setEditingTrims({
      ...editingTrims,
      [key]: {
        ...editingTrims[key],
        remarks: val
      }
    });
  };

  const handleDateChange = (key: 'thread' | 'zipper' | 'poly' | 'button', val: string) => {
    if (!editingTrims) return;
    const hasEditPermission = user.roles?.includes('TRIM_ACCES') || user.roles?.includes('ADMIN');
    if (!hasEditPermission) return;
    setEditingTrims({
      ...editingTrims,
      [key]: {
        ...editingTrims[key],
        receivedDate: val
      }
    });
  };

  const handleSaveTrims = async () => {
    if (!selectedOrder || !editingTrims) return;
    const hasEditPermission = user.roles?.includes('TRIM_ACCES') || user.roles?.includes('ADMIN');
    if (!hasEditPermission) {
      triggerNotification("Permission Denied: You do not have permission to receive trims.", "error");
      return;
    }

    try {
      const docRef = doc(db, 'trims', selectedOrder.id);
      const updateData: OrderTrims = {
        id: selectedOrder.id,
        orderId: selectedOrder.id,
        styleCode: selectedOrder.styleCode,
        poNumber: selectedOrder.poNumber,
        thread: editingTrims.thread,
        zipper: editingTrims.zipper,
        poly: editingTrims.poly,
        button: editingTrims.button,
        updatedAt: new Date().toISOString(),
        updatedBy: user.displayName || user.email
      };

      const writeRes = await commitQueuedWrite(setDoc(docRef, updateData));
      triggerNotification(
        `Trims status for Style ${selectedOrder.styleCode} updated successfully.${writeRes.queuedOffline ? ' (Pending Sync)' : ''}`
      );
      setSelectedOrder(null);
      setEditingTrims(null);
    } catch (err: any) {
      console.error(err);
      triggerNotification('Failed to update trims data.', 'error');
    }
  };

  // Filter orders based on search and status
  const filteredOrders = orders.filter(order => {
    const search = searchTerm.toLowerCase();
    const matchesSearch = 
      order.styleCode.toLowerCase().includes(search) ||
      order.poNumber.toLowerCase().includes(search) ||
      order.buyer.toLowerCase().includes(search);

    if (!matchesSearch) return false;

    const data = getTrimsForOrder(order.id, order);
    const complete = isTrimsComplete(data);

    if (statusFilter === 'COMPLETE') return complete;
    if (statusFilter === 'PENDING') return !complete;
    return true;
  });

  // Filter styles list for the custom searchable dropdown
  const filteredDropdownStyles = orders.filter(order => {
    const s = styleSearchQuery.toLowerCase();
    return order.styleCode.toLowerCase().includes(s) || 
           order.poNumber.toLowerCase().includes(s) ||
           order.buyer.toLowerCase().includes(s);
  });

  return (
    <div className="space-y-8">
      {/* Notifications Toast */}
      <AnimatePresence>
        {notification && (
          <motion.div 
            initial={{ opacity: 0, y: -20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -20, scale: 0.95 }}
            className={`fixed top-4 right-4 z-50 flex items-center gap-3 px-5 py-4 rounded-2xl shadow-xl border ${
              notification.type === 'success' 
                ? 'bg-white border-emerald-100 text-emerald-800' 
                : 'bg-white border-rose-100 text-rose-800'
            }`}
          >
            <div className={`w-8 h-8 rounded-full flex items-center justify-center ${
              notification.type === 'success' ? 'bg-emerald-50 text-emerald-500' : 'bg-rose-50 text-rose-500'
            }`}>
              <CheckCircle2 size={18} />
            </div>
            <p className="text-xs font-bold uppercase tracking-wider">{notification.message}</p>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 tracking-tight">Trims & Accessories Store</h2>
          <p className="text-slate-500 text-sm">Receive and track order accessories (thread, zipper, poly, buttons).</p>
        </div>
        <div className="flex items-center gap-3 bg-indigo-50 text-indigo-700 px-4 py-2 rounded-xl border border-indigo-100 self-start sm:self-auto">
          <Tags size={16} />
          <span className="text-[10px] font-bold uppercase tracking-widest font-mono">Store Department: ACTIVE</span>
        </div>
      </div>

      {/* Control Panel */}
      <div className="bg-white p-4 rounded-3xl border border-slate-150 shadow-sm flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4">
        
        {/* Custom Searchable Style Dropdown */}
        <div className="relative flex-1 md:max-w-md">
          <div className="flex items-center gap-2 w-full">
            <button
              type="button"
              onClick={() => setStyleDropdownOpen(!styleDropdownOpen)}
              className="flex-1 bg-slate-50 border-2 border-slate-200 rounded-2xl px-5 py-3.5 text-sm text-left font-black text-slate-700 flex items-center justify-between hover:bg-slate-100 hover:border-slate-300 transition-all focus:ring-2 focus:ring-brand-accent focus:bg-white"
            >
              <span className="truncate flex items-center gap-2">
                <Tags size={15} className="text-brand-accent" />
                {searchTerm ? `Style: ${searchTerm}` : 'Choose Style'}
              </span>
              <ChevronDown size={16} className="text-slate-400 shrink-0 ml-2" />
            </button>
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold px-4 py-3.5 rounded-2xl text-xs uppercase tracking-widest transition-colors shrink-0 border border-slate-200"
              >
                Clear
              </button>
            )}
          </div>
          
          {styleDropdownOpen && (
            <>
              {/* Fullscreen transparent backdrop for outside click detection */}
              <div 
                className="fixed inset-0 z-20 cursor-default" 
                onClick={() => setStyleDropdownOpen(false)} 
              />
              <div className="absolute left-0 mt-2 bg-white rounded-3xl border border-slate-150 shadow-2xl z-30 p-4 flex flex-col gap-3 w-full md:min-w-[320px]">
                <div>
                  <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Search & Select Style</p>
                  <p className="text-[10px] text-slate-500 font-medium">Click to instantly edit and filter the list.</p>
                </div>

                {/* Inner Dropdown Search */}
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                  <input
                    type="text"
                    placeholder="Type to search styles..."
                    value={styleSearchQuery}
                    onChange={e => setStyleSearchQuery(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-8 py-2 text-xs focus:ring-2 focus:ring-brand-accent outline-none transition-all font-semibold text-slate-800"
                    autoFocus
                  />
                  {styleSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setStyleSearchQuery('')}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 font-bold text-sm"
                    >
                      ×
                    </button>
                  )}
                </div>

                {/* Dropdown Options List */}
                <div className="overflow-y-auto max-h-56 divide-y divide-slate-100 pr-1">
                  {filteredDropdownStyles.map(order => {
                    const trims = getTrimsForOrder(order.id, order);
                    const complete = isTrimsComplete(trims);
                    return (
                      <button
                        key={order.id}
                        type="button"
                        onClick={() => {
                          handleOpenReceiveModal(order);
                          setSearchTerm(order.styleCode);
                          setStyleDropdownOpen(false);
                          setStyleSearchQuery('');
                        }}
                        className="w-full text-left px-3 py-2.5 hover:bg-indigo-50/50 rounded-xl transition-all flex items-center justify-between gap-3 group mt-1"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-800 group-hover:text-brand-accent transition-colors truncate">
                            {order.styleCode}
                          </p>
                          <p className="text-[10px] text-slate-400 font-mono font-bold">
                            PO: {order.poNumber} • {order.buyer}
                          </p>
                        </div>
                        <span className={`text-[8px] font-black px-1.5 py-0.5 rounded-md uppercase tracking-wider ${
                          complete 
                            ? 'bg-emerald-50 text-emerald-600 border border-emerald-100' 
                            : 'bg-amber-50 text-amber-600 border border-amber-100'
                        }`}>
                          {complete ? 'Ready' : 'Pending'}
                        </span>
                      </button>
                    );
                  })}

                  {filteredDropdownStyles.length === 0 && (
                    <p className="text-[10px] text-slate-400 font-mono text-center py-4 font-bold">No styles found</p>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Status Filters */}
        <div className="flex bg-slate-50 p-1.5 rounded-2xl border border-slate-200 items-center justify-between md:justify-start h-[52px]">
          {(['ALL', 'PENDING', 'COMPLETE'] as const).map(f => (
            <button
              key={f}
              onClick={() => setStatusFilter(f)}
              className={`flex-1 md:flex-none px-6 py-2 rounded-xl text-[9px] font-black uppercase tracking-widest transition-all h-full flex items-center justify-center ${
                statusFilter === f ? 'bg-slate-900 text-white shadow-md' : 'text-slate-400 hover:text-slate-600'
              }`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      {/* List / Table */}
      <div className="bg-white rounded-3xl border border-slate-150 shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-16 text-center">
            <div className="w-8 h-8 border-4 border-brand-accent border-t-transparent rounded-full animate-spin mx-auto mb-4" />
            <p className="text-xs text-slate-400 uppercase font-bold tracking-widest font-mono">Loading production styles...</p>
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="p-16 text-center">
            <Tags className="text-slate-300 mx-auto mb-4" size={44} />
            <p className="text-xs text-slate-400 uppercase font-black tracking-widest font-mono">No matching production styles found</p>
          </div>
        ) : (
          <>
            {/* Desktop View */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-slate-150">
                    <th className="px-6 py-4 text-[9px] font-black uppercase tracking-widest text-slate-400">Order & Style Info</th>
                    <th className="px-6 py-4 text-[9px] font-black uppercase tracking-widest text-slate-400 text-center">Sewing Thread</th>
                    <th className="px-6 py-4 text-[9px] font-black uppercase tracking-widest text-slate-400 text-center">Zipper</th>
                    <th className="px-6 py-4 text-[9px] font-black uppercase tracking-widest text-slate-400 text-center">Poly Bags</th>
                    <th className="px-6 py-4 text-[9px] font-black uppercase tracking-widest text-slate-400 text-center">Buttons</th>
                    <th className="px-6 py-4 text-[9px] font-black uppercase tracking-widest text-slate-400 text-center">Status</th>
                    <th className="px-6 py-4 text-[9px] font-black uppercase tracking-widest text-slate-400 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredOrders.map(order => {
                    const trims = getTrimsForOrder(order.id, order);
                    const complete = isTrimsComplete(trims);

                    const renderCell = (item: TrimItem, name: string) => (
                      <td className="px-6 py-4">
                        <div className="flex flex-col items-center">
                          {item.received ? (
                            <div className="flex flex-col items-center gap-0.5">
                              <span className="flex items-center gap-1 text-[10px] font-black text-emerald-600 bg-emerald-50 border border-emerald-100 px-2 py-0.5 rounded-md">
                                <CheckCircle2 size={10} /> REC
                              </span>
                              {item.receivedDate && (
                                <span className="text-[8px] font-mono text-slate-400 mt-0.5">{item.receivedDate}</span>
                              )}
                            </div>
                          ) : (
                            <span className="text-[10px] font-bold text-slate-400 bg-slate-50 border border-slate-100 px-2 py-0.5 rounded-md">
                              PENDING
                            </span>
                          )}
                        </div>
                      </td>
                    );

                    return (
                      <tr key={order.id} className="hover:bg-slate-50/50 transition-colors">
                        <td className="px-6 py-4">
                          <div>
                            <p className="text-sm font-black text-slate-900 tracking-tight">{order.styleCode}</p>
                            <p className="text-[10px] font-mono font-black text-slate-400 uppercase tracking-widest mt-0.5">
                              PO: {order.poNumber} • BYR: {order.buyer}
                            </p>
                          </div>
                        </td>
                        {renderCell(trims.thread, 'Thread')}
                        {renderCell(trims.zipper, 'Zipper')}
                        {renderCell(trims.poly, 'Poly')}
                        {renderCell(trims.button, 'Button')}
                        <td className="px-6 py-4 text-center">
                          <span className={`inline-block px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border ${
                            complete 
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200' 
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}>
                            {complete ? 'ALL RECEIVED' : 'INCOMPLETE'}
                          </span>
                        </td>
                        <td className="px-6 py-4 text-right">
                          <button
                            onClick={() => handleOpenReceiveModal(order)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-50 border border-indigo-100 hover:bg-indigo-100 text-indigo-700 rounded-xl text-[10px] font-bold uppercase tracking-wider transition-all"
                          >
                            <Edit3 size={12} /> Receive
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile / Card List View */}
            <div className="lg:hidden divide-y divide-slate-100">
              {filteredOrders.map(order => {
                const trims = getTrimsForOrder(order.id, order);
                const complete = isTrimsComplete(trims);

                const getStatusBadge = (item: TrimItem) => item.received ? (
                  <span className="text-[8px] font-black text-emerald-600 bg-emerald-50 border border-emerald-100 px-1.5 py-0.5 rounded">
                    REC ({item.receivedDate})
                  </span>
                ) : (
                  <span className="text-[8px] font-bold text-slate-400 bg-slate-50 border border-slate-100 px-1.5 py-0.5 rounded">
                    PENDING
                  </span>
                );

                return (
                  <div key={order.id} className="p-5 flex flex-col gap-4">
                    <div className="flex justify-between items-start gap-4">
                      <div>
                        <p className="text-base font-black text-slate-900 tracking-tight">{order.styleCode}</p>
                        <p className="text-[10px] font-mono font-bold text-slate-400 uppercase tracking-widest mt-0.5">
                          PO: {order.poNumber} • BUYER: {order.buyer}
                        </p>
                      </div>
                      <span className={`px-2.5 py-0.5 rounded-full text-[8px] font-black uppercase tracking-widest border ${
                        complete 
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200 shadow-xs' 
                          : 'bg-amber-50 text-amber-700 border-amber-200'
                      }`}>
                        {complete ? 'ALL' : 'SHORTAGE'}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-100/80">
                      <div className="flex items-center justify-between border-b border-slate-150/50 pb-2 col-span-full">
                        <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Item Type</span>
                        <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Status</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-black text-slate-600 uppercase tracking-wider">Sewing Thread</span>
                        {getStatusBadge(trims.thread)}
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-black text-slate-600 uppercase tracking-wider">Zipper</span>
                        {getStatusBadge(trims.zipper)}
                      </div>
                      <div className="flex items-center justify-between mt-1">
                        <span className="text-[10px] font-black text-slate-600 uppercase tracking-wider">Poly Bags</span>
                        {getStatusBadge(trims.poly)}
                      </div>
                      <div className="flex items-center justify-between mt-1">
                        <span className="text-[10px] font-black text-slate-600 uppercase tracking-wider">Buttons</span>
                        {getStatusBadge(trims.button)}
                      </div>
                    </div>

                    <button
                      onClick={() => handleOpenReceiveModal(order)}
                      className="w-full justify-center inline-flex items-center gap-1.5 px-4 py-3 bg-slate-900 hover:bg-brand-accent text-white rounded-xl text-[10px] font-black uppercase tracking-widest transition-all shadow-md active:scale-95"
                    >
                      <Edit3 size={12} /> Receive / Update Trims
                    </button>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Receive Trim Modal */}
      <AnimatePresence>
        {selectedOrder && editingTrims && (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="bg-white rounded-[32px] border border-slate-100 shadow-2xl w-full max-w-2xl overflow-hidden max-h-[90vh] flex flex-col"
            >
              {/* Header */}
              <div className="p-6 md:p-8 border-b border-slate-100 flex justify-between items-start shrink-0">
                <div>
                  <div className="flex items-center gap-2 mb-1.5">
                    <span className="px-2 py-0.5 bg-slate-100 border border-slate-200 rounded text-[9px] font-black uppercase tracking-wider text-slate-500 font-mono">
                      Receiving Desk
                    </span>
                    {!(user.roles?.includes('TRIM_ACCES') || user.roles?.includes('ADMIN')) && (
                      <span className="px-2 py-0.5 bg-rose-50 border border-rose-200 rounded text-[9px] font-black uppercase tracking-wider text-rose-600 font-mono flex items-center gap-1">
                        <Lock size={10} /> View Only Mode
                      </span>
                    )}
                  </div>
                  <h3 className="text-xl md:text-2xl font-black text-slate-900 tracking-tight">Receive Accessories</h3>
                  <p className="text-xs text-slate-400 font-medium font-mono uppercase mt-0.5">
                    Style: <span className="text-slate-800 font-black">{selectedOrder.styleCode}</span> • PO: <span className="text-slate-800 font-black">{selectedOrder.poNumber}</span>
                  </p>
                </div>
                <button 
                  onClick={() => { setSelectedOrder(null); setEditingTrims(null); }}
                  className="p-2 hover:bg-slate-50 rounded-xl text-slate-400 hover:text-slate-600 transition-colors font-black text-sm uppercase font-mono tracking-widest"
                >
                  Close
                </button>
              </div>

              {/* Scrollable Content */}
              <div className="p-6 md:p-8 space-y-6 overflow-y-auto flex-1">
                <div className="space-y-4">
                  {(['thread', 'zipper', 'poly', 'button'] as const).map(key => {
                    const item = editingTrims[key];
                    const label = key === 'thread' ? 'Sewing Thread' : key === 'zipper' ? 'Zipper / Fastener' : key === 'poly' ? 'Poly Bags' : 'Buttons';

                    return (
                      <div 
                        key={key} 
                        className={`p-4 md:p-5 rounded-2xl border-2 transition-all flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4 ${
                          item.received 
                            ? 'bg-emerald-50/50 border-emerald-100 hover:border-emerald-200' 
                            : 'bg-white border-slate-150 hover:border-slate-200'
                        }`}
                      >
                        {/* Left Info */}
                        <div className="flex items-center gap-4">
                          <button
                            type="button"
                            onClick={() => handleToggleTrimItem(key)}
                            className={`w-10 h-10 rounded-xl flex items-center justify-center transition-all ${
                              item.received 
                                ? 'bg-emerald-500 text-white shadow-md' 
                                : 'bg-slate-50 text-slate-400 hover:bg-slate-100 hover:text-slate-600'
                            }`}
                          >
                            {item.received ? <CheckSquare size={20} /> : <Square size={20} />}
                          </button>
                          <div>
                            <p className="text-xs font-black uppercase tracking-widest text-slate-700">{label}</p>
                            <p className="text-[9px] text-slate-400 font-mono uppercase mt-0.5">
                              {item.received ? `Received by ${item.receivedBy || 'Store staff'}` : 'Pending intake'}
                            </p>
                          </div>
                        </div>

                        {/* Input controls (Only visible if checked as received) */}
                        {item.received && (
                          <div className="flex flex-col sm:flex-row items-center gap-3 w-full md:w-auto">
                            <div className="relative w-full sm:w-36 shrink-0">
                              <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={12} />
                              <input
                                type="date"
                                value={item.receivedDate || ''}
                                onChange={e => handleDateChange(key, e.target.value)}
                                className="w-full bg-white border border-slate-200 rounded-xl pl-9 pr-3 py-2 text-xs font-mono outline-none focus:ring-1 focus:ring-brand-accent transition-all"
                              />
                            </div>
                            <div className="relative w-full sm:w-44">
                              <FileText className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={12} />
                              <input
                                type="text"
                                placeholder="Qty / Remarks (e.g. 5000 yds)"
                                value={item.remarks || ''}
                                onChange={e => handleRemarksChange(key, e.target.value)}
                                className="w-full bg-white border border-slate-200 rounded-xl pl-9 pr-3 py-2 text-xs outline-none focus:ring-1 focus:ring-brand-accent transition-all font-medium text-slate-800"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Footer */}
              <div className="p-6 md:p-8 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-end gap-4 shrink-0 bg-slate-50/50">
                <div className="flex gap-3 w-full sm:w-auto">
                  <button
                    onClick={() => { setSelectedOrder(null); setEditingTrims(null); }}
                    className="w-full sm:w-auto px-6 py-3.5 text-[10px] font-bold uppercase tracking-widest text-slate-400 hover:text-slate-600 transition-colors font-mono"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleSaveTrims}
                    disabled={!(user.roles?.includes('TRIM_ACCES') || user.roles?.includes('ADMIN'))}
                    className={`w-full sm:w-auto px-8 py-3.5 rounded-2xl text-[10px] font-black uppercase tracking-widest transition-all shadow-lg active:scale-95 flex items-center justify-center gap-1.5 ${
                      (user.roles?.includes('TRIM_ACCES') || user.roles?.includes('ADMIN'))
                        ? 'bg-slate-900 text-white hover:bg-brand-accent cursor-pointer'
                        : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed shadow-none'
                    }`}
                  >
                    <CheckCircle2 size={13} /> Save Receipt
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
