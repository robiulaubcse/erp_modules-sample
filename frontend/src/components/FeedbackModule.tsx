import React, { useState, useEffect } from 'react';
import { collection, doc, setDoc, onSnapshot, query, orderBy } from 'firebase/firestore';
import { db, OperationType, handleFirestoreError } from '../lib/firebase';
import { commitQueuedWrite } from '../lib/offlineSync';
import { User, Order, CutPlan, StyleFeedback } from '../types';
import { MessageSquare, CheckCircle2, XCircle, AlertCircle, Send, Clock, Search, FileText, Eye, Shield } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

interface FeedbackModuleProps {
  user: User;
}

export default function FeedbackModule({ user }: FeedbackModuleProps) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [cutPlans, setCutPlans] = useState<CutPlan[]>([]);
  const [feedbacks, setFeedbacks] = useState<Record<string, StyleFeedback>>({});
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  
  // Selected style for feedback modal / drawer
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [feedbackStatus, setFeedbackStatus] = useState<'PENDING' | 'APPROVED' | 'REJECTED' | 'REVISION'>('PENDING');
  const [feedbackNotes, setFeedbackNotes] = useState('');
  const [buyerComments, setBuyerComments] = useState('');
  const [newCommentText, setNewCommentText] = useState('');
  const [saving, setSaving] = useState(false);

  // Permission: Allow MERCHANDISER (except P_MASTER view-only preset) and ADMIN to edit feedback; others see read-only
  const canEditFeedback = Boolean(
    user.roles?.includes('ADMIN') ||
    (user.roles?.includes('MERCHANDISER') && user.rolePreset !== 'P_MASTER')
  );

  useEffect(() => {
    const unsubOrders = onSnapshot(
      query(collection(db, 'orders'), orderBy('createdAt', 'desc')),
      (snapshot) => {
        setOrders(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order)));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
    );

    const unsubPlans = onSnapshot(
      collection(db, 'cutPlans'),
      (snapshot) => {
        setCutPlans(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as CutPlan)));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'cutPlans')
    );

    const unsubFeedbacks = onSnapshot(
      collection(db, 'styleFeedbacks'),
      (snapshot) => {
        const map: Record<string, StyleFeedback> = {};
        snapshot.docs.forEach(doc => {
          map[doc.id] = { id: doc.id, ...doc.data() } as StyleFeedback;
        });
        setFeedbacks(map);
        setLoading(false);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'styleFeedbacks');
        setLoading(false);
      }
    );

    return () => {
      unsubOrders();
      unsubPlans();
      unsubFeedbacks();
    };
  }, []);

  // Filter styles: show ONLY styles whose finishing is COMPLETED
  const finishedOrders = orders.filter(order => {
    if (order.status === 'CANCELLED') return false;
    const plansForOrder = cutPlans.filter(p => p.orderId === order.id && p.status !== 'CANCELLED');
    if (plansForOrder.length === 0) return false;
    return plansForOrder.every(p => p.finishingStatus === 'COMPLETED');
  });

  const filteredOrders = finishedOrders.filter(order => {
    const fb = feedbacks[order.id] || { status: 'PENDING' };
    const matchesSearch = 
      order.styleCode.toLowerCase().includes(searchTerm.toLowerCase()) ||
      order.poNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
      order.buyer.toLowerCase().includes(searchTerm.toLowerCase());
    
    const matchesStatus = statusFilter === 'ALL' ? true : fb.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const handleOpenFeedback = (order: Order) => {
    setSelectedOrder(order);
    const existing = feedbacks[order.id];
    if (existing) {
      setFeedbackStatus(existing.status || 'PENDING');
      setFeedbackNotes(existing.feedbackNotes || '');
      setBuyerComments(existing.buyerComments || '');
    } else {
      setFeedbackStatus('PENDING');
      setFeedbackNotes('');
      setBuyerComments('');
    }
    setNewCommentText('');
  };

  const handleSaveFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrder) return;
    if (!canEditFeedback) {
      alert("Permission Denied: Only MERCHANDISER and ADMIN can change feedback status or edit notes.");
      return;
    }

    setSaving(true);
    try {
      const existing = feedbacks[selectedOrder.id] || { comments: [] };
      const feedbackRef = doc(db, 'styleFeedbacks', selectedOrder.id);
      
      const updatedData: StyleFeedback = {
        id: selectedOrder.id,
        orderId: selectedOrder.id,
        styleCode: selectedOrder.styleCode,
        poNumber: selectedOrder.poNumber,
        buyer: selectedOrder.buyer,
        status: feedbackStatus,
        feedbackNotes: feedbackNotes.trim(),
        buyerComments: buyerComments.trim(),
        comments: existing.comments || [],
        updatedAt: new Date().toISOString(),
        updatedBy: user.email
      };

      await commitQueuedWrite(setDoc(feedbackRef, updatedData, { merge: true }));
      setSelectedOrder(null);
    } catch (err) {
      console.error("Failed to save feedback", err);
      alert("Failed to save feedback. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const handleAddComment = async () => {
    if (!selectedOrder || !newCommentText.trim()) return;
    if (!canEditFeedback) {
      alert("Permission Denied: Only MERCHANDISER and ADMIN can add comments.");
      return;
    }

    try {
      const existing = feedbacks[selectedOrder.id] || { comments: [], status: 'PENDING' };
      const newComment = {
        id: `c_${Date.now()}`,
        userEmail: user.email,
        userName: user.displayName || user.email.split('@')[0],
        text: newCommentText.trim(),
        createdAt: new Date().toISOString()
      };

      const updatedComments = [...(existing.comments || []), newComment];
      const feedbackRef = doc(db, 'styleFeedbacks', selectedOrder.id);

      await commitQueuedWrite(
        setDoc(feedbackRef, {
          id: selectedOrder.id,
          orderId: selectedOrder.id,
          styleCode: selectedOrder.styleCode,
          poNumber: selectedOrder.poNumber,
          buyer: selectedOrder.buyer,
          status: existing.status || 'PENDING',
          feedbackNotes: (existing as StyleFeedback).feedbackNotes || '',
          buyerComments: (existing as StyleFeedback).buyerComments || '',
          comments: updatedComments,
          updatedAt: new Date().toISOString(),
          updatedBy: user.email
        }, { merge: true })
      );

      setNewCommentText('');
    } catch (err) {
      console.error("Failed to add comment", err);
      alert("Failed to add comment.");
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'APPROVED':
        return <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1"><CheckCircle2 size={12} /> Approved</span>;
      case 'REJECTED':
        return <span className="px-2.5 py-1 bg-rose-100 text-rose-800 border border-rose-200 rounded-lg text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1"><XCircle size={12} /> Rejected</span>;
      case 'REVISION':
        return <span className="px-2.5 py-1 bg-amber-100 text-amber-800 border border-amber-200 rounded-lg text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1"><AlertCircle size={12} /> Revision</span>;
      default:
        return <span className="px-2.5 py-1 bg-slate-100 text-slate-700 border border-slate-200 rounded-lg text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1"><Clock size={12} /> Pending Review</span>;
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50 p-4 md:p-8 space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 rounded-3xl p-6 md:p-8 text-white shadow-xl relative overflow-hidden flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="absolute top-0 right-0 p-8 opacity-10 pointer-events-none">
          <MessageSquare size={160} />
        </div>
        <div className="relative z-10 max-w-2xl">
          <span className="px-3 py-1 bg-indigo-500/20 text-indigo-300 border border-indigo-400/30 rounded-full text-[10px] font-extrabold uppercase tracking-widest">
            Merchandising Review & Approval
          </span>
          <h1 className="text-3xl md:text-4xl font-black tracking-tight mt-3 uppercase">
            Style Feedback & Approvals
          </h1>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input 
              type="text"
              placeholder="Search by Style Code, PO number, or Buyer..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-indigo-600 outline-none"
            />
          </div>

          <div className="flex items-center gap-2 overflow-x-auto pb-1 md:pb-0">
            {['ALL', 'PENDING', 'APPROVED', 'REJECTED', 'REVISION'].map((status) => (
              <button
                key={status}
                onClick={() => setStatusFilter(status)}
                className={`px-3.5 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all whitespace-nowrap cursor-pointer ${
                  statusFilter === status 
                    ? 'bg-slate-900 text-white shadow-md' 
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {status}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Styles List Table */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-20 flex flex-col items-center justify-center space-y-4">
            <div className="w-10 h-10 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin"></div>
            <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Loading Finished Styles...</p>
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="py-20 text-center max-w-md mx-auto space-y-3">
            <div className="w-16 h-16 bg-slate-50 rounded-2xl flex items-center justify-center mx-auto text-slate-400 border border-dashed border-slate-200">
              <FileText size={24} />
            </div>
            <h4 className="text-sm font-bold text-slate-800 uppercase tracking-tight">No finished styles found</h4>
            <p className="text-xs text-slate-500 font-medium">Styles completing finishing operations will appear here for merchandising feedback.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/70 border-b border-slate-100 text-[10px] font-black text-slate-400 uppercase tracking-widest">
                  <th className="py-4 px-6">Style Code</th>
                  <th className="py-4 px-6">Buyer</th>
                  <th className="py-4 px-6">PO Number</th>
                  <th className="py-4 px-6 text-right">Target Qty</th>
                  <th className="py-4 px-6">Ex-Factory Date</th>
                  <th className="py-4 px-6">Finishing Completed</th>
                  <th className="py-4 px-6">Approval Status</th>
                  <th className="py-4 px-6">Feedback Notes</th>
                  <th className="py-4 px-6 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredOrders.map(order => {
                  const fb = feedbacks[order.id] || { status: 'PENDING', feedbackNotes: '' };
                  const plansForOrder = cutPlans.filter(p => p.orderId === order.id && p.status !== 'CANCELLED');
                  const finishTimes = plansForOrder.map(p => p.finishingCompletedAt ? new Date(p.finishingCompletedAt).getTime() : 0);
                  const latestFinish = finishTimes.length > 0 ? Math.max(...finishTimes) : 0;
                  const finishDateStr = latestFinish > 0 ? new Date(latestFinish).toLocaleDateString() : 'N/A';
                  return (
                    <tr key={order.id} className="hover:bg-slate-50/50 transition-colors">
                      <td className="py-4 px-6 font-bold font-mono text-slate-900">{order.styleCode}</td>
                      <td className="py-4 px-6 font-semibold text-slate-700">{order.buyer}</td>
                      <td className="py-4 px-6 font-mono text-slate-500">{order.poNumber}</td>
                      <td className="py-4 px-6 text-right font-mono font-bold text-slate-900">{order.targetQty.toLocaleString()} pcs</td>
                      <td className="py-4 px-6 font-mono text-slate-600">{order.deliveryDate ? new Date(order.deliveryDate).toLocaleDateString() : 'N/A'}</td>
                      <td className="py-4 px-6 font-mono text-slate-600">{finishDateStr}</td>
                      <td className="py-4 px-6">{getStatusBadge(fb.status)}</td>
                      <td className="py-4 px-6 text-slate-600 max-w-xs truncate">{fb.feedbackNotes || 'No notes added yet'}</td>
                      <td className="py-4 px-6 text-right">
                        <button
                          onClick={() => handleOpenFeedback(order)}
                          className={`px-4 py-2 rounded-xl font-black text-[10px] uppercase tracking-wider transition-all shadow-2xs cursor-pointer inline-flex items-center gap-1.5 ${
                            canEditFeedback
                              ? 'bg-indigo-50 hover:bg-indigo-600 hover:text-white text-indigo-700'
                              : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                          }`}
                        >
                          {canEditFeedback ? <MessageSquare size={13} /> : <Eye size={13} />}
                          <span>{canEditFeedback ? 'Review & Feedback' : 'View Feedback'}</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Feedback & Comment Modal / Drawer */}
      <AnimatePresence>
        {selectedOrder && (
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-3xl p-6 md:p-8 max-w-2xl w-full border border-slate-200 shadow-2xl space-y-6 max-h-[90vh] overflow-y-auto"
            >
              <div className="flex justify-between items-center pb-4 border-b border-slate-100">
                <div>
                  <span className="px-2.5 py-0.5 bg-indigo-50 text-indigo-700 rounded text-[9px] font-black uppercase tracking-wider font-mono">
                    Style Review
                  </span>
                  <h3 className="text-xl font-black text-slate-900 uppercase tracking-tight mt-1">
                    {selectedOrder.styleCode} ({selectedOrder.buyer})
                  </h3>
                  <p className="text-xs text-slate-500 font-mono mt-0.5">PO: {selectedOrder.poNumber} • Qty: {selectedOrder.targetQty} Pcs</p>
                </div>
                <button
                  onClick={() => setSelectedOrder(null)}
                  className="p-2 hover:bg-slate-100 rounded-xl text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                >
                  ✕
                </button>
              </div>

              {!canEditFeedback && (
                <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl flex items-center gap-2.5 text-xs text-amber-900">
                  <Shield size={16} className="text-amber-600 shrink-0" />
                  <span>
                    <strong>Read-Only Access:</strong> Modifying approval decision, updating notes, and posting comments are permitted for <strong>MERCHANDISER</strong> and <strong>ADMIN</strong> roles only.
                  </span>
                </div>
              )}

              <form onSubmit={handleSaveFeedback} className="space-y-5">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[10px] font-black uppercase tracking-wider text-slate-500">Buyer Approval Decision</label>
                    {!canEditFeedback && (
                      <span className="text-[10px] font-black text-amber-700 uppercase tracking-wider bg-amber-100 px-2 py-0.5 rounded">
                        Read-Only
                      </span>
                    )}
                  </div>

                  {canEditFeedback ? (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {[
                        { id: 'PENDING', label: 'Pending', color: 'border-slate-200 text-slate-700 hover:bg-slate-50' },
                        { id: 'APPROVED', label: 'Approved', color: 'border-emerald-200 text-emerald-800 hover:bg-emerald-50' },
                        { id: 'REJECTED', label: 'Rejected', color: 'border-rose-200 text-rose-800 hover:bg-rose-50' },
                        { id: 'REVISION', label: 'Revision', color: 'border-amber-200 text-amber-800 hover:bg-amber-50' }
                      ].map(st => (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => setFeedbackStatus(st.id as any)}
                          className={`py-2.5 px-3 rounded-xl border-2 font-black text-xs uppercase tracking-wider transition-all cursor-pointer ${
                            feedbackStatus === st.id 
                              ? 'bg-slate-900 text-white border-slate-900 shadow-md' 
                              : `bg-white ${st.color}`
                          }`}
                        >
                          {st.label}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-600">Decision:</span>
                        {getStatusBadge(feedbackStatus)}
                      </div>
                      <span className="text-[10px] text-slate-400 font-medium">Read-only view</span>
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-black uppercase tracking-wider text-slate-500">Merchandiser Feedback Notes</label>
                  {canEditFeedback ? (
                    <textarea
                      rows={3}
                      value={feedbackNotes}
                      onChange={e => setFeedbackNotes(e.target.value)}
                      placeholder="Enter quality remarks, fit comments, or inspection notes..."
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-medium focus:ring-2 focus:ring-indigo-600 outline-none"
                    />
                  ) : (
                    <div className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-medium text-slate-700 min-h-[4rem]">
                      {feedbackNotes || <span className="text-slate-400 italic">No merchandiser notes recorded.</span>}
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-black uppercase tracking-wider text-slate-500">Buyer Comments & Feedback</label>
                  {canEditFeedback ? (
                    <input
                      type="text"
                      value={buyerComments}
                      onChange={e => setBuyerComments(e.target.value)}
                      placeholder="What did the buyer say?"
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs font-medium focus:ring-2 focus:ring-indigo-600 outline-none"
                    />
                  ) : (
                    <div className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs font-medium text-slate-700">
                      {buyerComments || <span className="text-slate-400 italic">No buyer comments recorded.</span>}
                    </div>
                  )}
                </div>

                <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setSelectedOrder(null)}
                    className="px-5 py-2.5 text-xs font-bold font-mono text-slate-500 hover:text-slate-800 uppercase tracking-wider cursor-pointer"
                  >
                    {canEditFeedback ? 'Cancel' : 'Close'}
                  </button>
                  {canEditFeedback && (
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black uppercase tracking-widest transition-all shadow-md cursor-pointer disabled:opacity-50"
                    >
                      {saving ? 'Saving...' : 'Save Feedback'}
                    </button>
                  )}
                </div>
              </form>

              {/* Discussion & Comment Thread */}
              <div className="border-t border-slate-200 pt-6 space-y-4">
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-800 flex items-center gap-2">
                  <MessageSquare size={14} className="text-indigo-600" />
                  Discussion Thread &amp; Comments
                </h4>

                <div className="space-y-3 max-h-48 overflow-y-auto pr-2">
                  {(!feedbacks[selectedOrder.id]?.comments || feedbacks[selectedOrder.id].comments.length === 0) ? (
                    <p className="text-xs text-slate-400 italic">No comments in this thread yet.</p>
                  ) : (
                    feedbacks[selectedOrder.id].comments.map(c => (
                      <div key={c.id} className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-black text-[11px] text-slate-900">{c.userName}</span>
                          <span className="text-[9px] text-slate-400 font-mono">{new Date(c.createdAt).toLocaleString([], { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                        <p className="text-xs text-slate-700">{c.text}</p>
                      </div>
                    ))
                  )}
                </div>

                {canEditFeedback ? (
                  <div className="flex gap-2 pt-2">
                    <input
                      type="text"
                      value={newCommentText}
                      onChange={e => setNewCommentText(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') handleAddComment(); }}
                      placeholder="Type a comment or question..."
                      className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-medium focus:ring-2 focus:ring-indigo-600 outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleAddComment}
                      className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer flex items-center gap-1.5"
                    >
                      <Send size={13} />
                      <span>Send</span>
                    </button>
                  </div>
                ) : (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-center">
                    <p className="text-[11px] text-slate-500 font-medium">
                      Posting comments is reserved for <strong className="text-slate-700">MERCHANDISER</strong> and <strong className="text-slate-700">ADMIN</strong> roles.
                    </p>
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
