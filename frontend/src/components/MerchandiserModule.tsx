import React, { useState, useEffect, useRef } from 'react';
import { collection, query, onSnapshot, orderBy, updateDoc, setDoc, doc, deleteDoc, getDocs, where } from 'firebase/firestore';
import { db, OperationType, handleFirestoreError } from '../lib/firebase';
import { commitQueuedWrite, createAutoDocRef, extractPendingDocIds, isOnline } from '../lib/offlineSync';
import { User, Order, CutPlan, Roll, OrderAttachment, KAM_LIST } from '../types';
import { useDynamicMasters } from '../lib/masterSync';
import {
  buildNotificationId,
  canUserAccessOrderAttachments,
  canUserModifyOrderAttachments,
  formatFileSize,
  getFileCategory,
  isAdminUser as isTechAdminUser,
  isMasterOnlyUser,
  isOrderAssignedToMaster,
  isPreviewableAttachment,
  validateAttachmentFile
} from '../lib/techPackHelpers';
import {
  findAssociatedPlansForOrder,
  findRollsToDeleteForOrder
} from '../lib/inventoryCleanupHelpers';
import {
  checkDriveStorageStatus,
  deleteAllAttachmentsForOrder,
  deleteAllNotificationsForOrder,
  deleteOrderAttachment,
  downloadAttachmentFile,
  lookupMasterUid,
  markNotificationRead,
  removeMasterNotificationIfReassigned,
  resolveAttachmentAccessUrl,
  startMasterWorkOnOrder,
  syncAttachmentOrderMetadata,
  syncOrderAttachmentSummary,
  uploadOrderAttachment,
  upsertMasterRequisitionNotification
} from '../lib/techPackService';
import { 
  Plus, ShoppingCart, Trash2, CheckCircle2, 
  Warehouse, Search, Pencil, X, Lock, QrCode, Printer, Link2, 
  GitBranch, ArrowRight, Copy, Check, Eye, FileText, Download, Ruler, AlertTriangle, Loader2,
  Paperclip, UploadCloud, FileSpreadsheet, Image as ImageIcon, File as FileIcon, PlayCircle, Crown, Tag
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import QRCode from 'qrcode';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

export const PRESET_SAMPLE_TYPES = [
  "Consumption",
  "Development Sample",
  "Proto Sample",
  "Fit Sample",
  "Pre-Production (PP) Sample",
  "Size-Set Sample",
  "Salesman Sample (SMS)",
  "Top of Production (TOP)",
  "White Seal Sample",
  "Black Seal Sample",
  "Marketing Sample",
  "Color Sample",
  "Test Sample",
  "Counter Sample",
  "Buying Seal",
  "Free for Production (FPP)",
  "Shipment/Gold Seal Sample",
  "Bulk Production",
  "Custom"
];

export const BUYER_OPTIONS = [
  "ROCK&ROCK",
  "BETTY BARCLAY",
  "GIFT BAG",
  "H&M",
  "ZARA",
  "JO-Y-JO",
  "NEXT",
  "CONTEMPO",
  "TRUE ALLIANCE",
  "DEER HUNTER",
  "MONOPRIX",
  "GEORGE",
  "BRAND MACHINE",
  "MORIS MJ",
  "BDS",
  "TJX",
  "KONTOOR",
  "SAINSBURY",
  "VERTBAUDET",
  "MANGO",
  "LC WAIKIKI",
  "SIMONS",
  "TARGET",
  "CECIL",
  "PERRY ELLIS",
  "DKC",
  "ZXY",
  "NUTMEG",
  "ZERO",
  "BS ASIA",
  "MEIJER",
  "LPP",
  "FYNCH HATTON",
  "POP",
  "RICHA GLOBAL",
  "RED POINT",
  "CARTOON",
  "SPRING FIELD",
  "BBSL",
  "FIFTY FACTORY",
  "OVS",
  "FALABALA",
  "ALTON DOCK",
  "BASS PRO",
  "LF WRANGLER",
  "LF",
  "UNIFROM",
  "ORN",
  "NKD",
  "NOISE JEANS",
  "ASOS",
  "KAZO",
  "ETAM LINGERIE",
  "CEN COSUD",
  "AS ASLA",
  "FINCH HATTON",
  "SONS",
  "DUCHAMP",
  "OCS",
  "CANCOSUD",
  "BRTTY BARCLAY",
  "JEMLTA",
  "FUSSEL",
  "ASMARA",
  "Custom"
];

// Requisition QR Code renderer
function RequisitionQRCode({ value, size = 96 }: { value: string; size?: number }) {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    if (value) {
      QRCode.toDataURL(value, { margin: 1, width: size })
        .then(setDataUrl)
        .catch(console.error);
    }
  }, [value, size]);

  if (!dataUrl) {
    return <div style={{ width: size, height: size }} className="animate-pulse bg-slate-100 rounded-lg mx-auto border border-slate-200" />;
  }
  return (
    <img 
      src={dataUrl} 
      alt={`QR Code for ${value}`} 
      width={size} 
      height={size} 
      className="rounded-lg border border-slate-200 bg-white p-1 mx-auto shadow-xs" 
    />
  );
}

// Helper to sanitize style code for reference prefix
function cleanStyleCode(style: string): string {
  const clean = style.trim().toUpperCase().replace(/[^A-Z0-9]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return clean || 'STYLE';
}

// Helper to generate next reference number and sequence for a style
function calculateNextRequisitionDetails(styleCode: string, existingOrders: Order[]) {
  const clean = cleanStyleCode(styleCode);
  const styleOrders = existingOrders.filter(
    o => o.styleCode.trim().toLowerCase() === styleCode.trim().toLowerCase()
  );
  const nextSeq = styleOrders.length + 1;
  const seqFormatted = String(nextSeq).padStart(3, '0');
  const refNo = `REQ-${clean}-${seqFormatted}`;
  const requestLabel = `Request ${seqFormatted}`;

  // Suggest default stage based on sequence
  let suggestedStage = "Consumption";
  if (nextSeq === 2) suggestedStage = "Proto Sample";
  else if (nextSeq === 3) suggestedStage = "Fit Sample";
  else if (nextSeq === 4) suggestedStage = "Pre-Production (PP) Sample";
  else if (nextSeq === 5) suggestedStage = "Size-Set Sample";
  else if (nextSeq >= 6) suggestedStage = "Bulk Production";

  return { refNo, nextSeq, requestLabel, suggestedStage, styleOrders };
}

interface MerchandiserModuleProps {
  user: User;
  initialOrderId?: string;
  openDetails?: boolean;
  onClearContext?: () => void;
}

interface QueuedAttachmentItem {
  localId: string;
  file: File;
  status: 'QUEUED' | 'UPLOADING' | 'UPLOADED' | 'ERROR';
  progress: number;
  error?: string;
}

export default function MerchandiserModule({
  user,
  initialOrderId,
  openDetails,
  onClearContext
}: MerchandiserModuleProps) {
  const { masterAccounts: dynamicMasters } = useDynamicMasters(user);
  const [orders, setOrders] = useState<Order[]>([]);
  const [pendingOrderIds, setPendingOrderIds] = useState<Set<string>>(new Set());
  const [plans, setPlans] = useState<CutPlan[]>([]);
  const [rolls, setRolls] = useState<Roll[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  const [isDeletingOrder, setIsDeletingOrder] = useState<string | null>(null);
  const [deleteStatusMessage, setDeleteStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Viewing Requisition Slip Modal
  const [viewingSlipOrder, setViewingSlipOrder] = useState<Order | null>(null);
  const [copiedRef, setCopiedRef] = useState<string | null>(null);

  // Viewing Requisition Details & Tech Pack Documents Modal
  const [viewingDetailsOrder, setViewingDetailsOrder] = useState<Order | null>(null);
  const [detailsAttachments, setDetailsAttachments] = useState<OrderAttachment[]>([]);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [startingWork, setStartingWork] = useState(false);
  const [startingWorkError, setStartingWorkError] = useState<string | null>(null);
  const [downloadingAttId, setDownloadingAttId] = useState<string | null>(null);

  // Preview Lightbox State
  const [previewState, setPreviewState] = useState<{
    attachment: OrderAttachment;
    url: string;
    revokeOnClose: boolean;
  } | null>(null);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);

  // Tech Pack & Supporting Documents Form State
  const [allocatedMaster, setAllocatedMaster] = useState('');
  const [queuedFiles, setQueuedFiles] = useState<QueuedAttachmentItem[]>([]);
  const [existingAttachments, setExistingAttachments] = useState<OrderAttachment[]>([]);
  const [loadingExistingAttachments, setLoadingExistingAttachments] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [attachmentFormError, setAttachmentFormError] = useState<string | null>(null);
  const [attachmentFormSuccess, setAttachmentFormSuccess] = useState<string | null>(null);
  const [isSubmittingOrder, setIsSubmittingOrder] = useState(false);
  const [deletingAttachmentId, setDeletingAttachmentId] = useState<string | null>(null);
  const [driveConfigStatus, setDriveConfigStatus] = useState<{
    configured: boolean;
    missingVars: string[];
    error?: string;
    httpStatus?: number;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Form State
  const [referenceNumber, setReferenceNumber] = useState('');
  const [isRefNumberManual, setIsRefNumberManual] = useState(false);
  const [requestSequence, setRequestSequence] = useState<number>(1);
  const [requestLabel, setRequestLabel] = useState('Request 001');
  const [linkedReferenceNumbers, setLinkedReferenceNumbers] = useState<string[]>([]);
  const [notes, setNotes] = useState('');

  const [poNumber, setPoNumber] = useState('');
  const [buyer, setBuyer] = useState('');
  const [buyerType, setBuyerType] = useState('');
  const [customBuyer, setCustomBuyer] = useState('');
  const [kam, setKam] = useState('');
  const [styleCode, setStyleCode] = useState('');
  const [fabricType, setFabricType] = useState('');
  const [sizeCategory, setSizeCategory] = useState('ALPHA');
  const [sizes, setSizes] = useState<Record<string, string>>({ 'S': '', 'M': '', 'L': '', 'XL': '', 'XXL': '' });
  const [sizeConsumptions, setSizeConsumptions] = useState<Record<string, string>>({ 'S': '', 'M': '', 'L': '', 'XL': '', 'XXL': '' });
  const [newSizeLabel, setNewSizeLabel] = useState('');
  const [deliveryDate, setDeliveryDate] = useState('');
  const [washType, setWashType] = useState<'WASH' | 'NON-WASH'>('NON-WASH');
  const [sampleType, setSampleType] = useState('Consumption');
  const [customSampleType, setCustomSampleType] = useState('');

  // Fabric Consumption Submission State
  const [consumptionYdsPerDzn, setConsumptionYdsPerDzn] = useState('');
  const [consumptionTotalYards, setConsumptionTotalYards] = useState('');
  const [consumptionRemarks, setConsumptionRemarks] = useState('');
  const [consumptionSubmitted, setConsumptionSubmitted] = useState(false);

  // Quick Consumption Submission Modal State
  const [quickConsOrder, setQuickConsOrder] = useState<Order | null>(null);
  const [quickYdsPerDzn, setQuickYdsPerDzn] = useState('');
  const [quickTotalYards, setQuickTotalYards] = useState('');
  const [quickRemarks, setQuickRemarks] = useState('');

  const masterOnlyMode = isMasterOnlyUser(user, dynamicMasters);

  const resetForm = () => {
    setReferenceNumber('');
    setIsRefNumberManual(false);
    setRequestSequence(1);
    setRequestLabel('Request 001');
    setLinkedReferenceNumbers([]);
    setNotes('');
    setAllocatedMaster('');
    setQueuedFiles([]);
    setExistingAttachments([]);
    setAttachmentFormError(null);
    setAttachmentFormSuccess(null);
    setIsSubmittingOrder(false);
    setPoNumber('');
    setBuyer('');
    setBuyerType('');
    setCustomBuyer('');
    setKam('');
    setStyleCode('');
    setFabricType('');
    setSizeCategory('ALPHA');
    setSizes({ 'XS': '', 'S': '', 'M': '', 'L': '', 'XL': '', 'XXL': '' });
    setSizeConsumptions({ 'XS': '', 'S': '', 'M': '', 'L': '', 'XL': '', 'XXL': '' });
    setDeliveryDate('');
    setWashType('NON-WASH');
    setSampleType('Consumption');
    setCustomSampleType('');
    setConsumptionYdsPerDzn('');
    setConsumptionTotalYards('');
    setConsumptionRemarks('');
    setConsumptionSubmitted(false);
    setEditingOrder(null);
    setShowAddForm(false);
  };

  useEffect(() => {
    if (buyerType === 'Custom') {
      setBuyer(customBuyer.trim());
    } else {
      setBuyer(buyerType);
    }
  }, [buyerType, customBuyer]);

  // Real-time Firestore subscriptions
  useEffect(() => {
    const qOrders = query(collection(db, 'orders'), orderBy('createdAt', 'desc'));
    const unsubscribeOrders = onSnapshot(qOrders, { includeMetadataChanges: true }, (snapshot) => {
      setOrders(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order)));
      setPendingOrderIds(extractPendingDocIds(snapshot));
      setLoading(false);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'orders');
    });

    const unsubscribeRolls = onSnapshot(collection(db, 'rolls'), (snapshot) => {
      setRolls(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Roll)));
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'rolls'));

    const unsubscribePlans = onSnapshot(collection(db, 'cutPlans'), (snapshot) => {
      setPlans(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as CutPlan)));
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'cutPlans');
    });

    return () => {
      unsubscribeOrders();
      unsubscribeRolls();
      unsubscribePlans();
    };
  }, []);

  // Check Drive configuration when form opens (retry if previous check errored)
  useEffect(() => {
    if (showAddForm && (driveConfigStatus === null || driveConfigStatus.error)) {
      checkDriveStorageStatus().then(setDriveConfigStatus).catch(() => {});
    }
  }, [showAddForm]);

  // Open Requisition Details & Tech Pack Modal (deep-linked from Master Notification or card button)
  const openRequisitionDetails = (order: Order) => {
    setViewingDetailsOrder(order);
    setDetailsAttachments([]);
    setDetailsError(null);
    setStartingWorkError(null);
    setDetailsLoading(true);

    if (order.allocatedMaster) {
      markNotificationRead(buildNotificationId(order.id, order.allocatedMaster));
    }
  };

  // Load subcollection attachments in real time for viewingDetailsOrder
  useEffect(() => {
    if (!viewingDetailsOrder || !db) return;

    // Keep viewingDetailsOrder synchronized with live orders updates
    const latest = orders.find(o => o.id === viewingDetailsOrder.id);
    if (latest && latest !== viewingDetailsOrder) {
      setViewingDetailsOrder(latest);
    }

    if (!canUserAccessOrderAttachments(user, viewingDetailsOrder)) {
      setDetailsAttachments([]);
      setDetailsLoading(false);
      setDetailsError('You are not authorized to access confidential Tech Pack files for this requisition.');
      return;
    }

    setDetailsLoading(true);
    setDetailsError(null);
    const unsub = onSnapshot(
      collection(db, 'orders', viewingDetailsOrder.id, 'attachments'),
      (snap) => {
        const list = snap.docs
          .map(d => ({ id: d.id, ...d.data() } as OrderAttachment))
          .sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime());
        setDetailsAttachments(list);
        setDetailsLoading(false);
      },
      (err) => {
        console.warn('Attachment listener error:', err);
        setDetailsAttachments(viewingDetailsOrder.attachments || []);
        setDetailsLoading(false);
        setDetailsError('Could not load protected attachment records. Verify Firestore permissions.');
      }
    );

    return () => unsub();
  }, [viewingDetailsOrder?.id, orders, user]);

  // Auto-open deep-linked requisition when navigated via NotificationBell or ?reqId=
  useEffect(() => {
    if (!initialOrderId || !openDetails || loading || orders.length === 0) return;
    const target = orders.find(o => o.id === initialOrderId);
    if (!target) return;
    if (masterOnlyMode && !isOrderAssignedToMaster(target, user, dynamicMasters)) {
      onClearContext?.();
      return;
    }
    if (viewingDetailsOrder?.id !== target.id) {
      openRequisitionDetails(target);
    }
  }, [initialOrderId, openDetails, loading, orders, masterOnlyMode]);

  // Close Preview Lightbox cleanly and revoke Blob URL
  const closePreviewLightbox = () => {
    if (previewState?.revokeOnClose && previewState.url) {
      URL.revokeObjectURL(previewState.url);
    }
    setPreviewState(null);
  };

  const handleOpenPreview = async (att: OrderAttachment) => {
    setPreviewLoadingId(att.id);
    try {
      const { url, revokeOnClose } = await resolveAttachmentAccessUrl(att, 'preview');
      setPreviewState({ attachment: att, url, revokeOnClose });
    } catch (err: any) {
      alert(`Preview failed: ${err?.message || String(err)}`);
    } finally {
      setPreviewLoadingId(null);
    }
  };

  const handleDownloadDocument = async (att: OrderAttachment) => {
    setDownloadingAttId(att.id);
    try {
      await downloadAttachmentFile(att);
    } catch (err: any) {
      alert(`Download failed: ${err?.message || String(err)}`);
    } finally {
      setDownloadingAttId(null);
    }
  };

  // Keyboard shortcut ESC
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Esc') {
        if (previewState) {
          closePreviewLightbox();
          return;
        }
        if (viewingDetailsOrder) {
          setViewingDetailsOrder(null);
          onClearContext?.();
          return;
        }
        if (viewingSlipOrder) {
          setViewingSlipOrder(null);
          return;
        }
        if (confirmingDelete) {
          setConfirmingDelete(null);
          return;
        }
        if (showAddForm && !isSubmittingOrder) {
          resetForm();
          return;
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showAddForm, confirmingDelete, viewingSlipOrder, viewingDetailsOrder, previewState, isSubmittingOrder]);

  // Auto-generate reference number & sequence when styleCode changes (unless user manually typed one or editing)
  const handleStyleCodeChange = (newStyle: string) => {
    setStyleCode(newStyle);
    if (!editingOrder && newStyle.trim()) {
      const { refNo, nextSeq, requestLabel: nextLabel, suggestedStage, styleOrders } = calculateNextRequisitionDetails(newStyle, orders);
      setReferenceNumber(refNo);
      setRequestSequence(nextSeq);
      setRequestLabel(nextLabel);
      if (!sampleType || sampleType === 'Consumption') {
        setSampleType(suggestedStage);
      }
      // Auto-link all previous reference numbers for this style
      const prevRefs = styleOrders.map(o => o.referenceNumber || o.poNumber).filter(Boolean);
      setLinkedReferenceNumbers(prevRefs);
    }
  };

  // 1-Click Action: Create Follow-up Request for a style
  const handleCreateFollowUpRequest = (parentOrder: Order) => {
    const hasEditPermission = user.roles?.includes('MERCHANDISER') || user.roles?.includes('ADMIN');
    if (!hasEditPermission) {
      alert("Permission Denied: You do not have permission to create sample requests.");
      return;
    }

    const { refNo, nextSeq, requestLabel: nextLabel, suggestedStage, styleOrders } = calculateNextRequisitionDetails(parentOrder.styleCode, orders);
    
    // Auto-link previous reference numbers including parent
    const previousRefs = Array.from(new Set([
      ...(parentOrder.linkedReferenceNumbers || []),
      parentOrder.referenceNumber || parentOrder.poNumber
    ])).filter(Boolean);

    setEditingOrder(null);
    setStyleCode(parentOrder.styleCode);
    setBuyer(parentOrder.buyer);
    if (BUYER_OPTIONS.filter(b => b !== 'Custom').includes(parentOrder.buyer)) {
      setBuyerType(parentOrder.buyer);
      setCustomBuyer('');
    } else {
      setBuyerType('Custom');
      setCustomBuyer(parentOrder.buyer);
    }

    setKam(parentOrder.kam || '');
    setFabricType(parentOrder.fabricType || '');
    setWashType(parentOrder.washType || 'NON-WASH');
    setSizeCategory(parentOrder.sizeCategory || 'ALPHA');
    
    // Copy sizes structure with empty or default quantities
    const s: Record<string, string> = {};
    if (parentOrder.sizeBreakdown) {
      Object.keys(parentOrder.sizeBreakdown).forEach(k => {
        s[k] = '';
      });
    } else {
      s['S'] = ''; s['M'] = ''; s['L'] = ''; s['XL'] = '';
    }
    setSizes(s);
    setSizeConsumptions({});

    setReferenceNumber(refNo);
    setIsRefNumberManual(false);
    setRequestSequence(nextSeq);
    setRequestLabel(nextLabel);
    setSampleType(suggestedStage);
    setCustomSampleType('');
    setLinkedReferenceNumbers(previousRefs);
    setNotes(`Follow-up to ${parentOrder.referenceNumber || parentOrder.poNumber} (${parentOrder.sampleType || 'Previous Request'})`);
    setDeliveryDate('');
    setShowAddForm(true);
  };

  const loadExistingAttachmentsForEdit = async (order: Order) => {
    setLoadingExistingAttachments(true);
    setAttachmentFormError(null);
    try {
      const snap = await getDocs(collection(db, 'orders', order.id, 'attachments'));
      const list = snap.docs
        .map(d => ({ id: d.id, ...d.data() } as OrderAttachment))
        .sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime());
      setExistingAttachments(list);
    } catch {
      setExistingAttachments(order.attachments || []);
    } finally {
      setLoadingExistingAttachments(false);
    }
  };

  const handleFilesAddedToQueue = (files: FileList | File[]) => {
    setAttachmentFormError(null);
    setAttachmentFormSuccess(null);
    const arr = Array.from(files);
    const errors: string[] = [];
    const additions: QueuedAttachmentItem[] = [];

    for (const file of arr) {
      const check = validateAttachmentFile(file);
      if (!check.valid) {
        errors.push(check.error || `"${file.name}" is not supported.`);
        continue;
      }
      const dup = queuedFiles.some(
        q => q.file.name === file.name && q.file.size === file.size && q.status !== 'UPLOADED'
      );
      if (!dup) {
        additions.push({
          localId: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          file,
          status: 'QUEUED',
          progress: 0
        });
      }
    }

    if (additions.length > 0) {
      setQueuedFiles(prev => [...prev, ...additions]);
    }
    if (errors.length > 0) {
      setAttachmentFormError(errors.join(' '));
    }
  };

  const handleRemoveQueuedFile = (localId: string) => {
    setQueuedFiles(prev => prev.filter(q => q.localId !== localId));
  };

  const handleDeleteExistingAttachment = async (att: OrderAttachment) => {
    if (!editingOrder) return;
    setDeletingAttachmentId(att.id);
    setAttachmentFormError(null);
    try {
      const remaining = await deleteOrderAttachment(editingOrder.id, att);
      setExistingAttachments(remaining);
      setAttachmentFormSuccess(`Removed "${att.fileName}".`);
    } catch (err: any) {
      setAttachmentFormError(`Could not delete "${att.fileName}": ${err?.message || String(err)}`);
    } finally {
      setDeletingAttachmentId(null);
    }
  };

  const handleEditClick = (order: Order) => {
    const hasEditPermission = user.roles?.includes('MERCHANDISER') || isTechAdminUser(user);
    if (!hasEditPermission) {
      alert("Permission Denied: You do not have permission to edit orders.");
      return;
    }

    setEditingOrder(order);
    setReferenceNumber(order.referenceNumber || order.poNumber || '');
    setIsRefNumberManual(true);
    setRequestSequence(order.requestSequence || 1);
    setRequestLabel(order.requestLabel || `Request ${String(order.requestSequence || 1).padStart(3, '0')}`);
    setLinkedReferenceNumbers(order.linkedReferenceNumbers || []);
    setNotes(order.notes || '');
    setAllocatedMaster(order.allocatedMaster || '');
    setQueuedFiles([]);
    setAttachmentFormError(null);
    setAttachmentFormSuccess(null);
    loadExistingAttachmentsForEdit(order);

    setPoNumber(order.poNumber || '');
    
    const orderBuyer = order.buyer || '';
    setBuyer(orderBuyer);
    if (orderBuyer) {
      if (BUYER_OPTIONS.filter(b => b !== 'Custom').includes(orderBuyer)) {
        setBuyerType(orderBuyer);
        setCustomBuyer('');
      } else {
        setBuyerType('Custom');
        setCustomBuyer(orderBuyer);
      }
    } else {
      setBuyerType('');
      setCustomBuyer('');
    }

    setKam(order.kam || '');
    setStyleCode(order.styleCode || '');
    setFabricType(order.fabricType || '');
    setWashType(order.washType || 'NON-WASH');
    
    if (order.sampleType) {
      if (PRESET_SAMPLE_TYPES.filter(t => t !== 'Custom').includes(order.sampleType)) {
        setSampleType(order.sampleType);
        setCustomSampleType('');
      } else {
        setSampleType('Custom');
        setCustomSampleType(order.sampleType);
      }
    } else {
      setSampleType('Consumption');
      setCustomSampleType('');
    }
    
    const cat = order.sizeCategory || 'CUSTOM';
    setSizeCategory(cat);
    
    let defaultSizes: Record<string, string> = {};
    if (cat === 'ALPHA') {
      defaultSizes = { 'XS': '', 'S': '', 'M': '', 'L': '', 'XL': '', 'XXL': '' };
    } else if (cat === 'NUMERIC') {
      defaultSizes = { '28': '', '30': '', '32': '', '34': '', '36': '', '38': '' };
    } else if (cat === 'AGE-BASED') {
      defaultSizes = { '2/3': '', '4/5': '', '6/7': '', '8/9': '', '10/12': '' };
    } else if (cat === 'INCHES/CM') {
      defaultSizes = { '30CM': '', '40CM': '', '50CM': '', '60CM': '' };
    }

    const s = { ...defaultSizes };
    if (order.sizeBreakdown) {
      Object.entries(order.sizeBreakdown).forEach(([k, v]) => s[k] = (v ?? '').toString());
    }
    setSizes(s);

    const c = { ...defaultSizes };
    if (order.sizeConsumption) {
      Object.entries(order.sizeConsumption).forEach(([k, v]) => c[k] = (v ?? '').toString());
    }
    setSizeConsumptions(c);

    setDeliveryDate(order.deliveryDate || '');
    setConsumptionYdsPerDzn(order.consumptionYdsPerDzn !== undefined ? String(order.consumptionYdsPerDzn) : '');
    setConsumptionTotalYards(order.consumptionTotalYards !== undefined ? String(order.consumptionTotalYards) : '');
    setConsumptionRemarks(order.consumptionRemarks || '');
    setConsumptionSubmitted(Boolean(order.consumptionSubmitted));
    setShowAddForm(true);
  };

  const checkActiveOrCompletedPlans = (orderId: string): { blocked: boolean; message?: string; sampleInfo?: string; activeCount: number } => {
    const targetOrder = orders.find(o => o.id === orderId);
    if (!targetOrder) return { blocked: false, activeCount: 0 };

    const styleCodeLower = (targetOrder.styleCode || '').toLowerCase().trim();

    // Check all plans that belong to this order ID or have the same styleCode
    const relatedPlans = plans.filter(p => {
      if (p.orderId === orderId) return true;
      const planOrder = orders.find(o => o.id === p.orderId);
      if (planOrder && (planOrder.styleCode || '').toLowerCase().trim() === styleCodeLower) return true;
      return false;
    });

    const activeOrFinished = relatedPlans.filter(p => p.status === 'IN_PROGRESS' || p.status === 'COMPLETED');
    if (activeOrFinished.length > 0) {
      const sample = activeOrFinished[0];
      const sampleInfo = `MRN: ${sample.mrnNo || sample.id}, status: ${sample.status}`;
      return {
        blocked: true,
        message: `ACTION BLOCKED: Style "${targetOrder.styleCode}" has ${activeOrFinished.length} cutting job(s) in progress or completed (e.g. ${sampleInfo}). Requisitions cannot be deleted or cancelled once cutting has started or completed.`,
        sampleInfo,
        activeCount: activeOrFinished.length
      };
    }

    return { blocked: false, activeCount: 0 };
  };

  const isAdminUser = Boolean(
    user.roles?.includes('ADMIN') || 
    user.rolePreset === 'IE' ||
    user.email?.toLowerCase() === 'frshafi.tex@gmail.com' || 
    user.email?.toLowerCase().includes('admin')
  );

  const handleCancelOrder = async (orderId: string) => {
    const hasEditPermission = user.roles?.includes('MERCHANDISER') || isAdminUser;
    if (!hasEditPermission) {
      alert("Permission Denied: You do not have permission to cancel orders.");
      return;
    }

    const check = checkActiveOrCompletedPlans(orderId);
    if (check.blocked && !isAdminUser) {
      alert(check.message);
      return;
    }

    if (check.blocked && isAdminUser) {
      const confirmCancel = window.confirm(
        `⚠️ ADMIN / IE OVERRIDE:\n\nStyle has active/completed cutting jobs (${check.sampleInfo}).\n\nCancelling will mark the requisition status as CANCELLED.\n\nDo you want to proceed?`
      );
      if (!confirmCancel) return;
    }

    try {
      await commitQueuedWrite(
        updateDoc(doc(db, 'orders', orderId), {
          status: 'CANCELLED',
          updatedAt: new Date().toISOString(),
          updatedBy: user.displayName || user.email
        })
      );

      setConfirmingDelete(null);
      resetForm();
      alert("Requisition marked as CANCELLED. All associated fabric, roll, and plan records have been preserved.");
    } catch (error: any) {
      console.error("CANCEL ORDER FAILED:", error);
      alert(`Cancel Failed: ${error.message || String(error)}`);
    }
  };

  const handleDeleteOrder = async (orderId: string, force: boolean = false) => {
    if (!isAdminUser) {
      setDeleteStatusMessage({ type: 'error', text: "Permission Denied: Only Administrators and IE managers can permanently delete requisitions." });
      return;
    }

    if (!orderId) {
      setDeleteStatusMessage({ type: 'error', text: "Error: Missing Order ID." });
      return;
    }

    const targetOrder = orders.find(o => o.id === orderId);
    if (!targetOrder) {
      setDeleteStatusMessage({ type: 'error', text: "Error: Requisition not found." });
      return;
    }

    const check = checkActiveOrCompletedPlans(orderId);
    if (check.blocked && !force && !isAdminUser) {
      setDeleteStatusMessage({ type: 'error', text: check.message || 'Cannot delete: active cutting jobs exist.' });
      return;
    }

    setIsDeletingOrder(orderId);
    setDeleteStatusMessage(null);

    try {
      // 1. Delete associated cut plans
      const associatedPlans = findAssociatedPlansForOrder(targetOrder, orders, plans);

      for (const plan of associatedPlans) {
        if (plan.id) {
          try {
            await commitQueuedWrite(deleteDoc(doc(db, 'cutPlans', plan.id)));
          } catch (e) {
            console.warn(`Could not delete cutPlan ${plan.id}:`, e);
          }
        }
      }

      // 2. Collect and permanently delete ALL Store/Inventory fabric rolls for this order/style
      const rollsToDelete = findRollsToDeleteForOrder(targetOrder, orders, plans, rolls);
      const rollIdsToDelete = new Set<string>(rollsToDelete.map(r => r.id));

      // Also query Firestore directly for rolls matching orderId (or styleCode if last order of style)
      if (isOnline()) {
        try {
          const orderRollsSnap = await getDocs(query(collection(db, 'rolls'), where('orderId', '==', orderId)));
          orderRollsSnap.docs.forEach(d => rollIdsToDelete.add(d.id));
        } catch (e) {
          console.warn('Could not query rolls by orderId during deletion:', e);
        }

        const targetStyleLower = (targetOrder.styleCode || '').toLowerCase().trim();
        const hasOtherOrdersWithStyle = orders.some(
          o => o.id !== orderId && (o.styleCode || '').toLowerCase().trim() === targetStyleLower
        );
        if (!hasOtherOrdersWithStyle && targetOrder.styleCode) {
          try {
            const styleRollsSnap = await getDocs(
              query(collection(db, 'rolls'), where('styleCode', '==', targetOrder.styleCode))
            );
            const remainingOrderIds = new Set(orders.filter(o => o.id !== orderId).map(o => o.id));
            styleRollsSnap.docs.forEach(d => {
              const data = d.data() as Partial<Roll>;
              if (!data.orderId || data.orderId === orderId || !remainingOrderIds.has(data.orderId)) {
                rollIdsToDelete.add(d.id);
              }
            });
          } catch (e) {
            console.warn('Could not query rolls by styleCode during deletion:', e);
          }
        }
      }

      let deletedRollCount = 0;
      for (const rollId of rollIdsToDelete) {
        try {
          await commitQueuedWrite(deleteDoc(doc(db, 'rolls', rollId)));
          deletedRollCount++;
        } catch (e) {
          console.warn(`Could not delete roll ${rollId}:`, e);
        }
      }

      // 3. Delete style's trims documents (keyed by orderId or styleCode query)
      try {
        await commitQueuedWrite(deleteDoc(doc(db, 'trims', orderId)));
      } catch (e) {}
      if (isOnline()) {
        try {
          const trimsSnap = await getDocs(query(collection(db, 'trims'), where('orderId', '==', orderId)));
          for (const d of trimsSnap.docs) {
            await commitQueuedWrite(deleteDoc(d.ref)).catch(() => {});
          }
        } catch (err) {}
      }

      // 4. Delete style's styleFeedbacks documents (keyed by orderId or styleCode query)
      try {
        await commitQueuedWrite(deleteDoc(doc(db, 'styleFeedbacks', orderId)));
      } catch (e) {}
      if (isOnline()) {
        try {
          const fbSnap = await getDocs(query(collection(db, 'styleFeedbacks'), where('orderId', '==', orderId)));
          for (const d of fbSnap.docs) {
            await commitQueuedWrite(deleteDoc(d.ref)).catch(() => {});
          }
        } catch (err) {}
      }
      
      // 5. Delete Tech Pack attachments in Google Drive + Firestore & notifications
      if (isOnline()) {
        await deleteAllAttachmentsForOrder(orderId).catch(() => {});
        await deleteAllNotificationsForOrder(orderId).catch(() => {});
      }

      // 6. Delete the order document itself
      await commitQueuedWrite(deleteDoc(doc(db, 'orders', orderId)));

      // 7. Optimistic state cleanup
      setOrders(prev => prev.filter(o => o.id !== orderId));
      setPlans(prev => prev.filter(p => p.orderId !== orderId && !associatedPlans.some(ap => ap.id === p.id)));
      setRolls(prev => prev.filter(r => !rollIdsToDelete.has(r.id)));

      setConfirmingDelete(null);
      resetForm();
      setDeleteStatusMessage({
        type: 'success',
        text: `Requisition "${targetOrder.referenceNumber || targetOrder.styleCode}"${deletedRollCount > 0 ? ` and ${deletedRollCount} store inventory roll(s)` : ''} were permanently deleted.`
      });

      setTimeout(() => {
        setDeleteStatusMessage(null);
      }, 5000);
    } catch (error: any) {
      console.error("CASCADE DELETE FAILED:", error);
      setDeleteStatusMessage({
        type: 'error',
        text: `Deletion Failed: ${error.message || String(error)}`
      });
    } finally {
      setIsDeletingOrder(null);
    }
  };

  const calculateTotalFromSizes = (): number => {
    let total = 0;
    Object.values(sizes).forEach(qty => {
      total += (Number(qty) || 0);
    });
    return total;
  };

  const addNewSizeField = () => {
    if (!newSizeLabel.trim()) return;
    const label = newSizeLabel.trim().toUpperCase();
    if (sizes[label] !== undefined) return;
    setSizes(prev => ({ ...prev, [label]: '' }));
    setSizeConsumptions(prev => ({ ...prev, [label]: '' }));
    setNewSizeLabel('');
    setSizeCategory('CUSTOM');
  };

  const handleCategoryChange = (cat: string) => {
    setSizeCategory(cat);
    switch (cat) {
      case 'ALPHA':
        setSizes({ 'XS': '', 'S': '', 'M': '', 'L': '', 'XL': '', 'XXL': '' });
        setSizeConsumptions({ 'XS': '', 'S': '', 'M': '', 'L': '', 'XL': '', 'XXL': '' });
        break;
      case 'NUMERIC':
        setSizes({ '28': '', '30': '', '32': '', '34': '', '36': '', '38': '' });
        setSizeConsumptions({ '28': '', '30': '', '32': '', '34': '', '36': '', '38': '' });
        break;
      case 'AGE-BASED':
        setSizes({ '2/3': '', '4/5': '', '6/7': '', '8/9': '', '10/12': '' });
        setSizeConsumptions({ '2/3': '', '4/5': '', '6/7': '', '8/9': '', '10/12': '' });
        break;
      case 'INCHES/CM':
        setSizes({ '30CM': '', '40CM': '', '50CM': '', '60CM': '' });
        setSizeConsumptions({ '30CM': '', '40CM': '', '50CM': '', '60CM': '' });
        break;
      case 'CUSTOM':
        setSizes({});
        setSizeConsumptions({});
        break;
    }
  };

  const removeSizeField = (label: string) => {
    setSizes(prev => {
      const next = { ...prev };
      delete next[label];
      return next;
    });
    setSizeConsumptions(prev => {
      const next = { ...prev };
      delete next[label];
      return next;
    });
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingOrder) return;

    const hasEditPermission = user.roles?.includes('MERCHANDISER') || user.roles?.includes('ADMIN');
    if (!hasEditPermission) {
      alert("Permission Denied: You do not have permission to create/edit orders.");
      return;
    }

    const isConsumption = sampleType === 'Consumption';
    const totalQty = calculateTotalFromSizes();
    if (!buyer || !kam.trim() || !styleCode) {
      alert("MISSING DATA: Please ensure Buyer, KAM, and Style Code are filled.");
      return;
    }

    if (!isConsumption && totalQty <= 0) {
      alert("MISSING DATA: Please ensure at least one Size Quantity (Pieces) is filled for this requisition.");
      return;
    }

    if (!sampleType) {
      alert("MISSING DATA: Please select a Sample / Request Type.");
      return;
    }

    if (sampleType === 'Custom' && !customSampleType.trim()) {
      alert("MISSING DATA: Please enter a Custom Sample / Request Name.");
      return;
    }

    let finalRef = referenceNumber.trim();
    if (!finalRef) {
      const { refNo } = calculateNextRequisitionDetails(styleCode, orders);
      finalRef = refNo;
    }

    const duplicate = orders.find(
      o => o.id !== editingOrder?.id && (o.referenceNumber?.toLowerCase() === finalRef.toLowerCase() || o.poNumber?.toLowerCase() === finalRef.toLowerCase())
    );
    if (duplicate) {
      alert(`DUPLICATE REFERENCE NUMBER: "${finalRef}" is already assigned to Style ${duplicate.styleCode}. Please adjust.`);
      return;
    }

    const sizeBreakdown: Record<string, number> = {};
    Object.entries(sizes).forEach(([size, qty]) => {
      if (qty) sizeBreakdown[size] = Number(qty);
    });

    const finalSampleType = sampleType === 'Custom' ? customSampleType.trim() : sampleType;
    const isConsSubmitted = consumptionSubmitted || Boolean(consumptionYdsPerDzn.trim());
    const ydsDznVal = consumptionYdsPerDzn.trim() ? Number(consumptionYdsPerDzn) : undefined;
    const totYdsVal = consumptionTotalYards.trim() ? Number(consumptionTotalYards) : undefined;
    const cleanMaster = allocatedMaster.trim();
    const previousMaster = editingOrder?.allocatedMaster || null;

    setIsSubmittingOrder(true);
    setAttachmentFormError(null);

    try {
      const masterUid = cleanMaster ? await lookupMasterUid(cleanMaster, user) : null;
      const nowIso = new Date().toISOString();

      const orderData: Partial<Order> = {
        referenceNumber: finalRef,
        poNumber: finalRef,
        requestType: finalSampleType,
        requestSequence: requestSequence || 1,
        requestLabel: requestLabel || `Request ${String(requestSequence || 1).padStart(3, '0')}`,
        linkedReferenceNumbers: linkedReferenceNumbers || [],
        notes: notes.trim(),
        buyer,
        kam: kam.trim(),
        styleCode,
        fabricType,
        washType,
        sizeCategory,
        targetQty: totalQty,
        sizeBreakdown,
        deliveryDate,
        sampleType: finalSampleType,
        allocatedMaster: cleanMaster || undefined,
        allocatedMasterUid: masterUid,
        ...(ydsDznVal !== undefined && { consumptionYdsPerDzn: ydsDznVal }),
        ...(totYdsVal !== undefined && { consumptionTotalYards: totYdsVal }),
        ...(consumptionRemarks.trim() && { consumptionRemarks: consumptionRemarks.trim() }),
        consumptionSubmitted: isConsSubmitted,
        ...(isConsSubmitted && {
          consumptionSubmittedAt: editingOrder?.consumptionSubmittedAt || nowIso
        })
      };

      let savedOrderId = editingOrder?.id || '';
      let savedOrderCreatedBy = editingOrder?.createdBy || user.uid;
      let queuedOffline = false;

      if (editingOrder) {
        const writeRes = await commitQueuedWrite(
          updateDoc(doc(db, 'orders', editingOrder.id), {
            ...orderData,
            allocatedMaster: cleanMaster || null,
            allocatedMasterUid: masterUid,
            updatedAt: nowIso,
            updatedBy: user.displayName || user.email
          })
        );
        queuedOffline = writeRes.queuedOffline;
      } else {
        const createdRef = createAutoDocRef('orders');
        const writeRes = await commitQueuedWrite(
          setDoc(createdRef, {
            ...orderData,
            allocatedMaster: cleanMaster || null,
            allocatedMasterUid: masterUid,
            attachmentCount: 0,
            attachments: [],
            masterWorkStatus: 'NOT_STARTED',
            createdAt: nowIso,
            createdBy: user.uid
          })
        );
        savedOrderId = createdRef.id;
        savedOrderCreatedBy = user.uid;
        queuedOffline = writeRes.queuedOffline;
      }

      const persistedOrder: Order = {
        ...(editingOrder || {}),
        ...(orderData as Order),
        id: savedOrderId,
        createdBy: savedOrderCreatedBy,
        createdAt: editingOrder?.createdAt || nowIso,
        updatedAt: nowIso
      };

      const pendingUploads = queuedFiles.filter(q => q.status === 'QUEUED' || q.status === 'ERROR');
      const uploadErrors: string[] = [];
      let latestAttachments = existingAttachments;

      if (!queuedOffline && isOnline()) {
        for (const item of pendingUploads) {
          setQueuedFiles(prev =>
            prev.map(q => (q.localId === item.localId ? { ...q, status: 'UPLOADING', progress: 5, error: undefined } : q))
          );
          try {
            await uploadOrderAttachment(persistedOrder, item.file, user, (pct) => {
              setQueuedFiles(prev =>
                prev.map(q => (q.localId === item.localId ? { ...q, progress: pct } : q))
              );
            });
            setQueuedFiles(prev =>
              prev.map(q => (q.localId === item.localId ? { ...q, status: 'UPLOADED', progress: 100 } : q))
            );
          } catch (upErr: any) {
            const msg = upErr?.message || String(upErr);
            uploadErrors.push(`${item.file.name}: ${msg}`);
            setQueuedFiles(prev =>
              prev.map(q => (q.localId === item.localId ? { ...q, status: 'ERROR', error: msg } : q))
            );
          }
        }

        // Sync attachment summary + metadata + Master notification
        latestAttachments = await syncOrderAttachmentSummary(savedOrderId).catch(() => existingAttachments);
        setExistingAttachments(latestAttachments);
        await syncAttachmentOrderMetadata(persistedOrder).catch(console.warn);
      }

      await removeMasterNotificationIfReassigned(savedOrderId, previousMaster, cleanMaster).catch(console.warn);

      if (cleanMaster) {
        await upsertMasterRequisitionNotification({
          order: persistedOrder,
          documentCount: latestAttachments.length,
          actorUser: user,
          type: editingOrder && latestAttachments.length > existingAttachments.length ? 'TECH_PACK_UPDATED' : 'REQUISITION_ASSIGNED'
        }).catch(console.warn);
      }

      if (uploadErrors.length > 0) {
        setEditingOrder(persistedOrder);
        setAttachmentFormError(
          `Requisition "${finalRef}" was saved, but ${uploadErrors.length} file upload(s) failed: ${uploadErrors.join(' | ')}`
        );
        return;
      }

      if (queuedOffline || !isOnline()) {
        const offlineNote = pendingUploads.length > 0
          ? ` (${pendingUploads.length} file attachment(s) require internet to upload later)`
          : '';
        alert(
          `OFFLINE SAVED: Requisition "${finalRef}" has been stored locally as Pending Sync and will upload automatically when your connection returns.${offlineNote}`
        );
      } else {
        alert(
          editingOrder
            ? `Requisition "${finalRef}" updated successfully (${latestAttachments.length} document${latestAttachments.length === 1 ? '' : 's'}).`
            : `New Requisition "${finalRef}" registered successfully${latestAttachments.length ? ` with ${latestAttachments.length} document(s)` : ''}!`
        );
      }
      resetForm();
    } catch (error: any) {
      console.error("Order submission failed:", error);
      handleFirestoreError(error, editingOrder ? OperationType.UPDATE : OperationType.CREATE, 'orders');
    } finally {
      setIsSubmittingOrder(false);
    }
  };

  // Open Quick Consumption Submission Modal
  const openQuickConsumptionModal = (order: Order) => {
    const hasEditPermission = user.roles?.includes('MERCHANDISER') || user.roles?.includes('ADMIN');
    if (!hasEditPermission) {
      alert("Permission Denied: You do not have permission to submit consumption.");
      return;
    }
    setQuickConsOrder(order);
    setQuickYdsPerDzn(order.consumptionYdsPerDzn !== undefined ? String(order.consumptionYdsPerDzn) : '');
    setQuickTotalYards(order.consumptionTotalYards !== undefined ? String(order.consumptionTotalYards) : '');
    setQuickRemarks(order.consumptionRemarks || '');
  };

  // Submit Quick Consumption
  const handleQuickSubmitConsumption = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickConsOrder) return;
    const ydsDzn = Number(quickYdsPerDzn);
    if (isNaN(ydsDzn) || ydsDzn <= 0) {
      alert("Please enter a valid Fabric Consumption (Yards / Dozen).");
      return;
    }

    try {
      const writeRes = await commitQueuedWrite(
        updateDoc(doc(db, 'orders', quickConsOrder.id), {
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
          ? `Offline Saved: Fabric Consumption for ${quickConsOrder.styleCode} (${quickConsOrder.referenceNumber || quickConsOrder.poNumber}) queued locally and will sync automatically when online.`
          : `Fabric Consumption for ${quickConsOrder.styleCode} (${quickConsOrder.referenceNumber || quickConsOrder.poNumber}) submitted successfully!`
      );
      setQuickConsOrder(null);
    } catch (error: any) {
      console.error("Quick consumption submission failed:", error);
      handleFirestoreError(error, OperationType.UPDATE, `orders/${quickConsOrder.id}`);
    }
  };

  // Download High-Resolution PDF Requisition Slip
  const handleDownloadPdfSlip = async (order: Order) => {
    const refNo = order.referenceNumber || order.poNumber;
    let qrDataUrl = '';
    try {
      qrDataUrl = await QRCode.toDataURL(refNo, { margin: 1, width: 220 });
    } catch (e) {
      console.error("QR Code generation error for PDF:", e);
    }

    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4'
    });

    const pageWidth = doc.internal.pageSize.getWidth(); // ~210mm
    let yPos = 14;

    // Eco B&W Header Box (Clean white box with crisp dark border - Zero ink waste)
    doc.setDrawColor(15, 23, 42); // slate-900 border
    doc.setLineWidth(0.6);
    doc.rect(14, yPos, pageWidth - 28, 18, 'S');

    // Title text inside header
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12.5);
    doc.text('SAMPLE REQUISITION SLIP', 19, yPos + 7.5);

    // Reference Number badge inside header
    doc.setFont('courier', 'bold');
    doc.setFontSize(12.5);
    doc.setTextColor(15, 23, 42);
    doc.text(refNo, pageWidth - 19, yPos + 7.5, { align: 'right' });

    // Stage & Ex-Factory Sub-line inside the header box
    const stageLabel = `${order.requestLabel || 'Request 001'}  ➔  ${order.sampleType || 'Consumption'}`.toUpperCase();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    doc.text(stageLabel, 19, yPos + 13.5);

    const dateStr = `Date: ${new Date(order.createdAt).toLocaleDateString()} | Target Ex-Fac: ${order.deliveryDate || 'TBD'}`;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(dateStr, pageWidth - 19, yPos + 13.5, { align: 'right' });

    yPos += 24;

    // Development & Reference History
    const linked = order.linkedReferenceNumbers && order.linkedReferenceNumbers.length > 0;
    if (linked) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(51, 65, 85);
      doc.text('Development & Reference history:', 14, yPos);
      yPos += 5;

      doc.setFont('courier', 'bold');
      doc.setFontSize(8.5);
      const lineageText = [...order.linkedReferenceNumbers!, `${refNo} (Current)`].join('  ➔  ');
      doc.setTextColor(15, 23, 42);
      doc.text(lineageText, 14, yPos);
      yPos += 8;
    }

    // Specifications Table (B&W Eco-friendly, no dark fills)
    const specData: any[] = [
      [
        { content: 'Buyer', styles: { fontStyle: 'bold', fillColor: [250, 250, 250] } },
        { content: order.buyer || 'N/A' },
        { content: 'Style Code', styles: { fontStyle: 'bold', fillColor: [250, 250, 250] } },
        { content: order.styleCode || 'N/A', styles: { font: 'courier', fontStyle: 'bold' } }
      ],
      [
        { content: 'Fabric / Material', styles: { fontStyle: 'bold', fillColor: [250, 250, 250] } },
        { content: order.fabricType || 'Standard Fabric' },
        { content: 'Wash Type', styles: { fontStyle: 'bold', fillColor: [250, 250, 250] } },
        { content: order.washType || 'NON-WASH' }
      ],
      [
        { content: 'Target Qty', styles: { fontStyle: 'bold', fillColor: [250, 250, 250] } },
        { 
          content: order.sampleType === 'Consumption' && (!order.targetQty || order.targetQty === 0) 
            ? 'N/A (Consumption Stage)' 
            : `${(order.targetQty || 0).toLocaleString()} PCS`, 
          styles: { fontStyle: 'bold', textColor: [15, 23, 42] } 
        },
        { content: 'Ex-Factory Date', styles: { fontStyle: 'bold', fillColor: [250, 250, 250] } },
        { content: order.deliveryDate || 'TBD' }
      ],
      ...(order.kam ? [[
        { content: 'KAM', styles: { fontStyle: 'bold', fillColor: [250, 250, 250] } },
        { content: order.kam, colSpan: 3 }
      ]] : [])
    ];

    if (order.notes) {
      specData.push([
        { content: 'Instructions', styles: { fontStyle: 'bold', fillColor: [250, 250, 250] } },
        { content: order.notes, colSpan: 3 }
      ]);
    }

    autoTable(doc, {
      startY: yPos,
      body: specData,
      theme: 'grid',
      styles: { fontSize: 8.5, cellPadding: 3, lineColor: [180, 180, 180], lineWidth: 0.2, textColor: [15, 23, 42] },
      columnStyles: {
        0: { cellWidth: 32 },
        1: { cellWidth: 59 },
        2: { cellWidth: 32 },
        3: { cellWidth: 59 }
      }
    });

    yPos = (doc as any).lastAutoTable.finalY + 8;

    // Size Breakdown Table (B&W Eco-friendly, light header with dark text)
    const hasSizeBreakdown = order.sizeBreakdown && Object.values(order.sizeBreakdown).some(q => Number(q) > 0);
    if (hasSizeBreakdown) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(51, 65, 85);
      doc.text('SIZE BREAKDOWN (PCS):', 14, yPos);
      yPos += 4;

      const sizeEntries = Object.entries(order.sizeBreakdown);
      const sizeHeaders = sizeEntries.map(([sz]) => sz);
      sizeHeaders.push('TOTAL');

      const sizeValues = sizeEntries.map(([_, qty]) => qty.toString());
      const totalQty = sizeEntries.reduce((sum, [_, qty]) => sum + qty, 0);
      sizeValues.push(totalQty.toString());

      autoTable(doc, {
        startY: yPos,
        head: [sizeHeaders],
        body: [sizeValues],
        theme: 'grid',
        headStyles: { fillColor: [240, 240, 240], textColor: [15, 23, 42], fontStyle: 'bold', halign: 'center', fontSize: 8.5 },
        bodyStyles: { font: 'courier', fontStyle: 'bold', halign: 'center', fontSize: 9, textColor: [15, 23, 42] },
        styles: { cellPadding: 2.5, lineColor: [180, 180, 180], lineWidth: 0.2 }
      });

      yPos = (doc as any).lastAutoTable.finalY + 8;
    }

    // QR Code Section (B&W Outline Box)
    if (qrDataUrl) {
      const qrBoxWidth = 84;
      const qrBoxX = (pageWidth - qrBoxWidth) / 2;
      doc.setDrawColor(180, 180, 180);
      doc.setLineWidth(0.3);
      doc.roundedRect(qrBoxX, yPos, qrBoxWidth, 48, 2, 2, 'S');

      // Add QR Image
      doc.addImage(qrDataUrl, 'PNG', qrBoxX + 24.5, yPos + 3, 35, 35);

      // Reference text below QR
      doc.setFont('courier', 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(15, 23, 42);
      doc.text(refNo, pageWidth / 2, yPos + 43, { align: 'center' });

      yPos += 54;
    } else {
      yPos += 10;
    }

    // Signatures
    const sigY = Math.max(yPos + 4, 258);
    doc.setDrawColor(148, 163, 184);
    doc.line(20, sigY, 85, sigY);
    doc.line(pageWidth - 85, sigY, pageWidth - 20, sigY);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text('PREPARED BY (MERCHANDISER)', 52.5, sigY + 5, { align: 'center' });
    doc.text('RECEIVED BY (STORE / FLOOR SUPERVISOR)', pageWidth - 52.5, sigY + 5, { align: 'center' });

    // Save PDF
    doc.save(`CUTMAN_Requisition_${refNo}.pdf`);
  };

  // Printing Requisition Slip (Direct Print + Automatic Download Fallback)
  const handlePrintSlip = async (order: Order) => {
    // Ensure the slip modal is open for this order so the printable element exists
    if (!viewingSlipOrder || (viewingSlipOrder.id !== order.id && viewingSlipOrder.referenceNumber !== order.referenceNumber)) {
      setViewingSlipOrder(order);
    }

    const isIframe = window.self !== window.top;

    try {
      if (isIframe) {
        // Sandboxed iframes block modal print dialogs; automatically download the PDF slip
        await handleDownloadPdfSlip(order);
      }
      window.print();
    } catch (err) {
      console.warn("Direct browser print unavailable, downloading PDF requisition slip:", err);
      await handleDownloadPdfSlip(order);
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedRef(text);
    setTimeout(() => setCopiedRef(null), 2000);
  };

  const filteredOrders = orders.filter(order => {
    if (masterOnlyMode && !isOrderAssignedToMaster(order, user, dynamicMasters)) {
      return false;
    }
    const term = searchTerm.toLowerCase();
    const style = (order.styleCode || '').toLowerCase();
    const ref = (order.referenceNumber || '').toLowerCase();
    const po = (order.poNumber || '').toLowerCase();
    const buy = (order.buyer || '').toLowerCase();
    const kamName = (order.kam || '').toLowerCase();
    const stage = (order.sampleType || '').toLowerCase();
    const label = (order.requestLabel || '').toLowerCase();
    const master = (order.allocatedMaster || '').toLowerCase();
    return (
      style.includes(term) ||
      ref.includes(term) ||
      po.includes(term) ||
      buy.includes(term) ||
      kamName.includes(term) ||
      stage.includes(term) ||
      label.includes(term) ||
      master.includes(term)
    );
  });

  const hasEditPermission = user.roles?.includes('MERCHANDISER') || user.roles?.includes('ADMIN');

  // Candidate previous reference numbers for currently entered style
  const availableStylePreviousOrders = orders.filter(
    o => o.styleCode.trim().toLowerCase() === styleCode.trim().toLowerCase() && (!editingOrder || o.id !== editingOrder.id)
  );

  return (
    <div className="space-y-8">
      {deleteStatusMessage && (
        <div className={`p-4 rounded-2xl text-xs font-bold flex items-center justify-between gap-3 shadow-sm transition-all ${
          deleteStatusMessage.type === 'error' ? 'bg-rose-50 text-rose-800 border border-rose-300' : 'bg-emerald-50 text-emerald-800 border border-emerald-300'
        }`}>
          <div className="flex items-center gap-2.5">
            <AlertTriangle size={18} className={`shrink-0 ${deleteStatusMessage.type === 'error' ? 'text-rose-600' : 'text-emerald-600'}`} />
            <span>{deleteStatusMessage.text}</span>
          </div>
          <button 
            type="button"
            onClick={() => setDeleteStatusMessage(null)}
            className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* Top Header */}
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-2xl font-black text-slate-900 tracking-tight uppercase">
              {masterOnlyMode ? 'Assigned Style Requisitions & Tech Packs' : 'Merchandiser Work Orders'}
            </h2>
            {!hasEditPermission && (
              <span className="px-2 py-0.5 bg-rose-50 border border-rose-200 rounded text-[9px] font-black uppercase tracking-wider text-rose-600 font-mono flex items-center gap-1">
                <Lock size={10} /> {masterOnlyMode ? 'Master Workspace' : 'View Only'}
              </span>
            )}
          </div>

        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="relative group">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-indigo-600 transition-colors" size={16} />
            <input 
              type="text"
              placeholder="Search Style / Ref / Buyer / KAM / Stage..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold focus:ring-2 focus:ring-indigo-600 outline-none w-full sm:w-[320px] shadow-sm transition-all"
            />
          </div>
          <button 
            type="button"
            onClick={() => { 
              if (!hasEditPermission) {
                alert("Permission Denied: You do not have permission to create sample requests.");
                return;
              }
              resetForm(); 
              setShowAddForm(true); 
            }}
            disabled={!hasEditPermission}
            className={`px-5 py-2.5 rounded-xl font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2 transition-all shadow-md active:scale-95 ${
              hasEditPermission 
                ? 'bg-indigo-600 hover:bg-slate-900 text-white cursor-pointer shadow-indigo-100'
                : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed shadow-none'
            }`}
          >
            {hasEditPermission ? <Plus size={16} /> : <Lock size={14} />}
            <span>New Requisition</span>
          </button>
        </div>
      </div>

      {/* Creation & Edit Requisition Modal */}
      <AnimatePresence>
        {showAddForm && (
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs z-50 flex items-center justify-center p-2.5 sm:p-4">
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="bg-white rounded-2xl sm:rounded-3xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[92dvh] flex flex-col overflow-hidden"
            >
              {/* Modal Header */}
              <div className="flex justify-between items-center p-4 sm:p-6 border-b border-slate-150 bg-slate-50/70 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-xl shrink-0">
                    <QrCode size={20} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm sm:text-base font-black uppercase tracking-tight text-slate-950 truncate">
                      {editingOrder ? `Edit Requisition: ${editingOrder.referenceNumber || editingOrder.styleCode}` : 'Create Style Requisition'}
                    </h3>
                    <p className="text-xs text-slate-500 font-medium hidden sm:block">
                      Assigns unique Reference Number, QR Code, and connects previous stage history.
                    </p>
                  </div>
                </div>
                <button 
                  type="button" 
                  onClick={resetForm} 
                  className="p-2 hover:bg-slate-200 text-slate-500 rounded-xl transition-all cursor-pointer shrink-0"
                  title="Discard and Close"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Form Content */}
              <form onSubmit={handleSubmitOrder} className="flex-1 flex flex-col overflow-hidden">
                <div className="flex-1 overflow-y-auto p-4 sm:p-8 space-y-6">
                  
                  {/* Requisition Identification Card */}
                  <div className="bg-indigo-50/50 border border-indigo-100 rounded-2xl p-5 space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-black uppercase tracking-widest text-indigo-900 flex items-center gap-1.5">
                        <Tag size={14} className="text-indigo-600" />
                        Requisition Reference &amp; Stage Identification
                      </span>
                      <span className="text-[10px] font-mono font-black text-indigo-600 bg-white px-2.5 py-1 rounded-lg border border-indigo-200 shadow-2xs">
                        {requestLabel} (Sequence #{requestSequence})
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {/* Style Reference Input */}
                      <div className="space-y-1.5">
                        <label className="text-[10px] font-black uppercase tracking-widest text-slate-600 block">
                          Buyer Style Code *
                        </label>
                        <input 
                          required
                          value={styleCode}
                          onChange={e => handleStyleCodeChange(e.target.value)}
                          className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs font-mono font-bold text-slate-900 focus:ring-2 focus:ring-indigo-600 outline-none shadow-xs"
                          placeholder="e.g. 4441/858 or ZR-8821"
                        />
                      </div>

                      {/* Unique Reference Number (Strictly System-Generated - Non-Editable) */}
                      <div className="space-y-1.5">
                        <div className="flex justify-between items-center">
                          <label className="text-[10px] font-black uppercase tracking-widest text-slate-600 flex items-center gap-1.5">
                            <Lock size={10} className="text-slate-400" />
                            Unique Reference No. *
                          </label>
                          <span className="text-[9px] font-bold font-mono text-slate-400 uppercase tracking-wider">
                            Auto Assigned
                          </span>
                        </div>
                        <div className="relative">
                          <input 
                            readOnly
                            tabIndex={-1}
                            required
                            value={referenceNumber}
                            className="w-full bg-slate-100 border border-slate-200 rounded-xl px-4 py-2.5 text-xs font-mono font-black text-slate-700 outline-none select-all cursor-not-allowed shadow-2xs"
                            placeholder="Auto-assigned upon Style entry"
                          />
                          <div className="absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400">
                            <Lock size={13} />
                          </div>
                        </div>
                      </div>

                      {/* Request Stage / Sample Type */}
                      <div className="space-y-1.5">
                        <label className="text-[10px] font-black uppercase tracking-widest text-slate-600 block">
                          Request Purpose / Stage *
                        </label>
                        <select
                          required
                          value={sampleType}
                          onChange={e => setSampleType(e.target.value)}
                          className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs font-bold text-slate-900 focus:ring-2 focus:ring-indigo-600 outline-none cursor-pointer shadow-xs"
                        >
                          {PRESET_SAMPLE_TYPES.map(opt => (
                            <option key={opt} value={opt}>{opt}</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {sampleType === 'Custom' && (
                      <div className="space-y-1.5 animate-in fade-in duration-200">
                        <label className="text-[10px] font-black uppercase tracking-widest text-indigo-600">Custom Stage Name *</label>
                        <input 
                          required
                          value={customSampleType}
                          onChange={e => setCustomSampleType(e.target.value)}
                          className="w-full bg-white border border-indigo-200 rounded-xl px-4 py-2 text-xs font-bold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-600"
                          placeholder="e.g. 2nd Fit Sample or Special Wash Test"
                        />
                      </div>
                    )}

                    {/* Requisition QR Code Live Preview */}
                    {referenceNumber && (
                      <div className="pt-3 border-t border-indigo-100 flex items-center justify-between gap-4 bg-white/80 p-3.5 rounded-2xl border border-indigo-100/60 shadow-2xs">
                        <div className="flex items-center gap-3">
                          <RequisitionQRCode value={referenceNumber} size={68} />
                          <div>
                            <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 block">
                              Assigned Requisition QR Code
                            </span>
                            <span className="font-mono text-sm font-black text-slate-900 block">
                              {referenceNumber}
                            </span>
                            <span className="text-[10px] font-bold text-indigo-600 block mt-0.5">
                              {requestLabel} ➔ {sampleType === 'Custom' ? (customSampleType || 'Custom') : sampleType}
                            </span>
                          </div>
                        </div>

                        <div className="text-right">
                          <span className="text-[9px] font-bold text-slate-400 uppercase tracking-widest block">Scannable On Floor</span>
                          <span className="text-[10px] font-mono font-bold text-emerald-600 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-lg inline-block mt-1">
                            QR Ready
                          </span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* History Linking Section - Only appears when previous reference numbers exist */}
                  {availableStylePreviousOrders.length > 0 && (
                    <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Link2 size={16} className="text-indigo-600" />
                          <h4 className="text-xs font-black uppercase tracking-wider text-slate-900">
                            Link with Previous Reference Numbers (Complete History)
                          </h4>
                        </div>
                        <span className="text-[10px] font-bold text-slate-400">
                          {linkedReferenceNumbers.length} Reference(s) Linked
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 leading-relaxed">
                        Connect this request to prior stages for Style <strong>{styleCode || '(Enter style code)'}</strong> to preserve the complete development audit trail.
                      </p>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
                        {availableStylePreviousOrders.map(prev => {
                          const ref = prev.referenceNumber || prev.poNumber;
                          const isChecked = linkedReferenceNumbers.includes(ref);
                          return (
                            <label 
                              key={prev.id} 
                              className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer select-none transition-all ${
                                isChecked 
                                  ? 'bg-indigo-50/80 border-indigo-300 text-indigo-950 shadow-2xs' 
                                  : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                              }`}
                            >
                              <input 
                                type="checkbox"
                                checked={isChecked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setLinkedReferenceNumbers(prevList => [...prevList, ref]);
                                  } else {
                                    setLinkedReferenceNumbers(prevList => prevList.filter(r => r !== ref));
                                  }
                                }}
                                className="mt-0.5 rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                              />
                              <div className="text-xs min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-1">
                                  <strong className="font-mono font-black text-slate-900">{ref}</strong>
                                  <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 bg-slate-100 rounded text-slate-600">
                                    {prev.sampleType || 'Sample'}
                                  </span>
                                </div>
                                <div className="text-[10px] text-slate-500 mt-0.5 flex items-center justify-between">
                                  <span>{prev.requestLabel || 'Prior Request'}</span>
                                  <span>{prev.targetQty} PCS</span>
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Production & Buyer Specs Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                    {/* Buyer Selection */}
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-black uppercase tracking-widest text-slate-600 block">Buyer Entity *</label>
                      <select
                        required
                        value={buyerType}
                        onChange={e => setBuyerType(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs font-bold text-slate-900 focus:ring-2 focus:ring-indigo-600 outline-none cursor-pointer shadow-xs"
                      >
                        <option value="">-- Choose Buyer --</option>
                        {BUYER_OPTIONS.map(opt => (
                          <option key={opt} value={opt}>{opt}</option>
                        ))}
                      </select>
                    </div>

                    {buyerType === 'Custom' && (
                      <div className="space-y-1.5">
                        <label className="text-[10px] font-black uppercase tracking-widest text-indigo-600 block">Custom Buyer Name *</label>
                        <input 
                          required
                          value={customBuyer}
                          onChange={e => setCustomBuyer(e.target.value)}
                          className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs font-bold text-slate-900 focus:ring-2 focus:ring-indigo-600 outline-none shadow-xs"
                          placeholder="Type buyer name..."
                        />
                      </div>
                    )}

                    {/* KAM Selection */}
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-black uppercase tracking-widest text-slate-600 block">
                        KAM (Key Account Manager) *
                      </label>
                      <select
                        required
                        value={kam}
                        onChange={e => setKam(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs font-bold text-slate-900 focus:ring-2 focus:ring-indigo-600 outline-none cursor-pointer shadow-xs"
                      >
                        <option value="">-- Choose KAM --</option>
                        {KAM_LIST.map(k => (
                          <option key={k} value={k}>{k}</option>
                        ))}
                        {kam && !KAM_LIST.includes(kam as any) && (
                          <option value={kam}>{kam}</option>
                        )}
                      </select>
                    </div>

                    {/* Fabric Spec */}
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-black uppercase tracking-widest text-slate-600 block">Material / Fabric Spec</label>
                      <input 
                        value={fabricType}
                        onChange={e => setFabricType(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs font-bold text-slate-900 focus:ring-2 focus:ring-indigo-600 outline-none shadow-xs"
                        placeholder="e.g. 100% Cotton Twill 12oz"
                      />
                    </div>

                    {/* Fabric (Yds) */}
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-black uppercase tracking-widest text-indigo-900 block">Fabric (Yds) *</label>
                      <div className="relative">
                        <input 
                          type="number"
                          step="0.1"
                          min="0"
                          required
                          value={consumptionTotalYards}
                          onChange={e => setConsumptionTotalYards(e.target.value)}
                          className="w-full bg-white border-2 border-indigo-200 rounded-xl px-4 py-2.5 text-xs font-mono font-bold text-slate-900 focus:ring-2 focus:ring-indigo-600 outline-none shadow-xs pr-12"
                          placeholder="e.g. 250.0"
                        />
                        <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[10px] font-black uppercase text-indigo-500 pointer-events-none">
                          YDS
                        </span>
                      </div>
                    </div>

                    {/* Wash Type */}
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-black uppercase tracking-widest text-slate-600 block">Wash Requirement</label>
                      <div className="flex bg-white p-1 rounded-xl border border-slate-200 h-[42px] items-center">
                        {(['NON-WASH', 'WASH'] as const).map(type => (
                          <button
                            key={type}
                            type="button"
                            onClick={() => setWashType(type)}
                            className={`flex-1 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all cursor-pointer ${
                              washType === type ? 'bg-slate-900 text-white shadow-xs' : 'text-slate-400 hover:text-slate-700'
                            }`}
                          >
                            {type}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Delivery Date */}
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-black uppercase tracking-widest text-slate-600 block">Expected Ex-Factory Date</label>
                      <input 
                        type="date"
                        value={deliveryDate}
                        onChange={e => setDeliveryDate(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs font-bold text-slate-900 focus:ring-2 focus:ring-indigo-600 outline-none shadow-xs"
                      />
                    </div>



                    {/* Notes / Instructions */}
                    <div className="space-y-1.5 md:col-span-3">
                      <label className="text-[10px] font-black uppercase tracking-widest text-slate-600 block">Merchandiser Remarks / Instructions</label>
                      <input 
                        value={notes}
                        onChange={e => setNotes(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs text-slate-800 focus:ring-2 focus:ring-indigo-600 outline-none shadow-xs"
                        placeholder="e.g. Fit sample for buyer review; check shrink test results before laying"
                      />
                    </div>
                  </div>



                  {/* Size Breakdown Grid */}
                  <div className="space-y-4 pt-2">
                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                      <div>
                        <h4 className="text-xs font-black uppercase tracking-wider text-slate-900">
                          Order Size Breakdown &amp; Target Volume
                        </h4>
                        <p className="text-[11px] text-slate-500">
                          Specify piece requirements per size for this requisition.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                        <div className="flex flex-wrap bg-slate-100 p-1 rounded-xl gap-0.5">
                          {['ALPHA', 'NUMERIC', 'AGE-BASED', 'INCHES/CM', 'CUSTOM'].map(cat => (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => handleCategoryChange(cat)}
                              className={`px-2.5 py-1 rounded-lg text-[9px] font-black uppercase tracking-wider transition-all cursor-pointer ${
                                sizeCategory === cat ? 'bg-slate-900 text-white shadow-xs' : 'text-slate-500 hover:text-slate-800'
                              }`}
                            >
                              {cat}
                            </button>
                          ))}
                        </div>

                        <div className="flex items-center gap-1">
                          <input 
                            type="text"
                            value={newSizeLabel}
                            onChange={e => setNewSizeLabel(e.target.value)}
                            placeholder="Add Size"
                            className="text-[10px] uppercase font-bold border border-slate-200 rounded-xl px-2.5 py-1.5 outline-none focus:ring-1 focus:ring-indigo-600 w-24"
                            onKeyDown={e => e.key === 'Enter' && (e.preventDefault(), addNewSizeField())}
                          />
                          <button 
                            type="button"
                            onClick={addNewSizeField}
                            className="p-1.5 bg-slate-900 text-white rounded-xl hover:bg-indigo-600 transition-colors cursor-pointer"
                            title="Add Custom Size"
                          >
                            <Plus size={14} />
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3">
                      {Object.keys(sizes).map(size => (
                        <div key={size} className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2 relative group shadow-2xs hover:border-indigo-300 transition-all">
                          <div className="flex justify-between items-center">
                            <span className="text-[10px] font-black text-slate-900 uppercase tracking-widest bg-slate-100 px-2 py-0.5 rounded-lg">{size}</span>
                            <button 
                              type="button"
                              onClick={() => removeSizeField(size)}
                              className="text-slate-300 hover:text-rose-500 opacity-0 group-hover:opacity-100 transition-all cursor-pointer"
                              title="Remove size"
                            >
                              <X size={12} />
                            </button>
                          </div>
                          <div>
                            <input 
                              type="number"
                              min="0"
                              value={sizes[size] || ''}
                              onChange={e => setSizes(prev => ({ ...prev, [size]: e.target.value }))}
                              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-mono font-black text-slate-900 focus:ring-2 focus:ring-indigo-600 outline-none"
                              placeholder="0"
                            />
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="p-4 bg-slate-900 text-white rounded-2xl flex justify-between items-center shadow-md">
                      <div>
                        <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">Total Requisition Pieces</span>
                        <span className="text-xs text-indigo-300 font-medium">
                          {sampleType === 'Consumption' && calculateTotalFromSizes() === 0
                            ? 'Not required for Consumption stage'
                            : 'Sum of all entered size quantities'}
                        </span>
                      </div>
                      <span className="text-2xl font-black font-mono text-white tracking-tight">
                        {sampleType === 'Consumption' && calculateTotalFromSizes() === 0
                          ? 'N/A'
                          : `${calculateTotalFromSizes().toLocaleString()} PCS`}
                      </span>
                    </div>
                  </div>

                  {/* Tech Pack & Supporting Documents Section */}
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div className="p-2 bg-indigo-100 text-indigo-700 rounded-xl">
                          <Paperclip size={16} />
                        </div>
                        <div>
                          <h4 className="text-xs font-black uppercase tracking-wider text-slate-900">
                            Tech Pack &amp; Supporting Documents
                          </h4>
                          <p className="text-[11px] text-slate-500">
                            Upload PDF tech packs, Excel measurement charts (.xlsx/.xls), Word specs (.doc/.docx), or garment photos (.jpg/.png). Max 25 MB/file.
                          </p>
                        </div>
                      </div>
                      <span className="text-[10px] font-mono font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2.5 py-1 rounded-lg self-start sm:self-center">
                        {existingAttachments.length + queuedFiles.length} File(s)
                      </span>
                    </div>

                    {driveConfigStatus && !driveConfigStatus.configured && (
                      <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-900 flex items-start justify-between gap-2.5">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            {driveConfigStatus.missingVars.length > 0 ? (
                              <>
                                <strong className="font-black uppercase text-[10px] tracking-wider block">
                                  Google Drive Credentials Required on Server
                                </strong>
                                <span className="text-[11px] leading-relaxed">
                                  Missing env vars: <code className="font-mono font-bold">{driveConfigStatus.missingVars.join(', ')}</code>. You can still save requisition details, and upload files once configured.
                                </span>
                              </>
                            ) : (
                              <>
                                <strong className="font-black uppercase text-[10px] tracking-wider block">
                                  Google Drive Upload Endpoint Check Failed{driveConfigStatus.httpStatus ? ` (HTTP ${driveConfigStatus.httpStatus})` : ''}
                                </strong>
                                <span className="text-[11px] leading-relaxed break-words">
                                  {driveConfigStatus.error || 'Could not verify /api/drive/upload-session.'} You can still save requisition details while this is resolved.
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => checkDriveStorageStatus().then(setDriveConfigStatus).catch(() => {})}
                          className="px-2.5 py-1 bg-white hover:bg-amber-100 border border-amber-300 rounded-lg text-[10px] font-bold text-amber-900 shrink-0 cursor-pointer transition-colors"
                        >
                          Retry Check
                        </button>
                      </div>
                    )}

                    {/* Drag-and-Drop Zone + Browse Button */}
                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDraggingFiles(true);
                      }}
                      onDragLeave={(e) => {
                        e.preventDefault();
                        setIsDraggingFiles(false);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDraggingFiles(false);
                        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                          handleFilesAddedToQueue(e.dataTransfer.files);
                        }
                      }}
                      className={`border-2 border-dashed rounded-2xl p-6 text-center transition-all ${
                        isDraggingFiles
                          ? 'border-indigo-500 bg-indigo-50/70'
                          : 'border-slate-300 bg-white hover:border-indigo-400'
                      }`}
                    >
                      <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        accept=".pdf,.xlsx,.xls,.doc,.docx,.jpg,.jpeg,.png,.webp,.csv,.txt,.dxf"
                        onChange={(e) => {
                          if (e.target.files && e.target.files.length > 0) {
                            handleFilesAddedToQueue(e.target.files);
                            e.target.value = '';
                          }
                        }}
                        className="hidden"
                      />
                      <UploadCloud size={28} className="mx-auto text-indigo-500 mb-2" />
                      <p className="text-xs font-bold text-slate-800">
                        Drag &amp; drop Tech Pack files here
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5 mb-3">
                        PDF, Excel (.xlsx, .xls), Word (.doc, .docx), Images (.jpg, .png), CSV, TXT, DXF
                      </p>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="px-4 py-2 bg-slate-900 hover:bg-indigo-600 text-white rounded-xl text-[11px] font-black uppercase tracking-wider transition-all cursor-pointer shadow-xs"
                      >
                        Browse Files
                      </button>
                    </div>

                    {attachmentFormError && (
                      <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-start gap-2">
                        <AlertTriangle size={15} className="text-rose-600 shrink-0 mt-0.5" />
                        <span className="flex-1 font-medium">{attachmentFormError}</span>
                      </div>
                    )}

                    {attachmentFormSuccess && (
                      <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center gap-2">
                        <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                        <span className="font-medium">{attachmentFormSuccess}</span>
                      </div>
                    )}

                    {/* Queued Files Pending Upload */}
                    {queuedFiles.length > 0 && (
                      <div className="space-y-2">
                        <span className="text-[10px] font-black uppercase tracking-widest text-indigo-700 block">
                          Queued for Upload ({queuedFiles.length})
                        </span>
                        <div className="space-y-2">
                          {queuedFiles.map(item => {
                            const cat = getFileCategory(item.file.name, item.file.type);
                            return (
                              <div
                                key={item.localId}
                                className={`bg-white border rounded-xl p-3 space-y-2 ${
                                  item.status === 'ERROR' ? 'border-rose-300 bg-rose-50/30' : 'border-slate-200'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-3">
                                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                    <span className="px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 font-mono text-[10px] font-black shrink-0">
                                      {cat}
                                    </span>
                                    <div className="min-w-0 flex-1">
                                      <p className="text-xs font-bold text-slate-900 truncate" title={item.file.name}>
                                        {item.file.name}
                                      </p>
                                      <p className="text-[10px] font-mono text-slate-500">
                                        {formatFileSize(item.file.size)} •{' '}
                                        {item.status === 'QUEUED' && 'Ready to upload on submit'}
                                        {item.status === 'UPLOADING' && `Uploading to Drive... ${item.progress}%`}
                                        {item.status === 'UPLOADED' && 'Uploaded ✓'}
                                        {item.status === 'ERROR' && 'Upload Failed'}
                                      </p>
                                    </div>
                                  </div>

                                  {item.status !== 'UPLOADING' && (
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveQueuedFile(item.localId)}
                                      className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg cursor-pointer"
                                      title="Remove attachment before submission"
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  )}
                                </div>

                                {item.status === 'UPLOADING' && (
                                  <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                                    <div
                                      className="h-full bg-indigo-600 transition-all duration-200"
                                      style={{ width: `${item.progress}%` }}
                                    />
                                  </div>
                                )}

                                {item.error && (
                                  <p className="text-[11px] text-rose-700 font-medium">{item.error}</p>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Previously Uploaded Documents (in Edit mode) */}
                    {editingOrder && (
                      <div className="space-y-2 pt-1">
                        <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 block">
                          Previously Uploaded Documents
                        </span>
                        {loadingExistingAttachments ? (
                          <div className="flex items-center gap-2 text-xs text-slate-500 py-2">
                            <Loader2 size={14} className="animate-spin" />
                            <span>Loading existing documents...</span>
                          </div>
                        ) : existingAttachments.length === 0 ? (
                          <p className="text-xs text-slate-400 italic">No documents uploaded yet for this requisition.</p>
                        ) : (
                          <div className="space-y-2">
                            {existingAttachments.map(att => {
                              const cat = getFileCategory(att.fileName, att.fileType);
                              const previewable = isPreviewableAttachment(att.fileName, att.fileType);
                              return (
                                <div
                                  key={att.id}
                                  className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3"
                                >
                                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                    <span className="px-2 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-mono text-[10px] font-black shrink-0">
                                      {cat}
                                    </span>
                                    <div className="min-w-0 flex-1">
                                      <p className="text-xs font-bold text-slate-900 truncate" title={att.fileName}>
                                        {att.fileName}
                                      </p>
                                      <p className="text-[10px] font-mono text-slate-500">
                                        {formatFileSize(att.fileSize)} • Uploaded {new Date(att.uploadedAt).toLocaleDateString()}
                                      </p>
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-1.5 shrink-0">
                                    {previewable && (
                                      <button
                                        type="button"
                                        disabled={previewLoadingId === att.id}
                                        onClick={() => handleOpenPreview(att)}
                                        className="px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-lg text-[10px] font-black uppercase tracking-wider cursor-pointer flex items-center gap-1"
                                      >
                                        {previewLoadingId === att.id ? <Loader2 size={12} className="animate-spin" /> : <Eye size={12} />}
                                        <span>Preview</span>
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      disabled={downloadingAttId === att.id}
                                      onClick={() => handleDownloadDocument(att)}
                                      className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[10px] font-black uppercase tracking-wider cursor-pointer flex items-center gap-1"
                                    >
                                      {downloadingAttId === att.id ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
                                      <span>Download</span>
                                    </button>
                                    {canUserModifyOrderAttachments(user, editingOrder) && (
                                      <button
                                        type="button"
                                        disabled={deletingAttachmentId === att.id}
                                        onClick={() => handleDeleteExistingAttachment(att)}
                                        className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg cursor-pointer"
                                        title="Delete attachment"
                                      >
                                        {deletingAttachmentId === att.id ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                </div>

                {/* Modal Footer */}
                <div className="flex flex-col-reverse sm:flex-row sm:justify-between sm:items-center gap-3 p-4 sm:p-6 bg-slate-50 border-t border-slate-200 shrink-0">
                  <div>
                    {editingOrder && (
                      isAdminUser ? (
                        confirmingDelete === editingOrder.id ? (
                          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2 bg-rose-50 p-2 rounded-2xl border border-rose-300 shadow-xs max-w-xl">
                            <div className="text-[10px] text-rose-800 px-1 font-bold">
                              {checkActiveOrCompletedPlans(editingOrder.id).blocked ? (
                                <span className="flex items-center gap-1.5 text-rose-700">
                                  <AlertTriangle size={14} className="shrink-0 text-rose-600" />
                                  <span>
                                    <strong>Cutting job exists</strong> ({checkActiveOrCompletedPlans(editingOrder.id).sampleInfo}). Force delete will remove this requisition and cascade delete cut plan(s).
                                  </span>
                                </span>
                              ) : (
                                <span className="text-rose-600 uppercase font-black">Permanently delete requisition?</span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                              <button 
                                type="button"
                                disabled={isDeletingOrder === editingOrder.id}
                                onClick={() => handleDeleteOrder(editingOrder.id, true)}
                                className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-700 disabled:bg-rose-400 text-white rounded-xl text-[10px] font-black uppercase tracking-wider shadow-xs cursor-pointer flex items-center gap-1.5"
                              >
                                {isDeletingOrder === editingOrder.id ? (
                                  <>
                                    <Loader2 size={12} className="animate-spin" />
                                    <span>Deleting...</span>
                                  </>
                                ) : (
                                  <>
                                    <Trash2 size={12} />
                                    <span>{checkActiveOrCompletedPlans(editingOrder.id).blocked ? 'Force Delete (Admin)' : 'Confirm Delete'}</span>
                                  </>
                                )}
                              </button>
                              <button 
                                type="button"
                                disabled={isDeletingOrder === editingOrder.id}
                                onClick={() => setConfirmingDelete(null)}
                                className="px-3 py-1.5 bg-slate-200 text-slate-700 rounded-xl text-[10px] font-bold uppercase tracking-wider hover:bg-slate-300 cursor-pointer disabled:opacity-50"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button 
                            type="button"
                            onClick={() => setConfirmingDelete(editingOrder.id)}
                            className="px-4 py-2 text-rose-600 hover:bg-rose-50 rounded-xl text-xs font-black uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer"
                          >
                            <Trash2 size={14} />
                            <span>Delete Requisition</span>
                          </button>
                        )
                      ) : (
                        editingOrder.status === 'CANCELLED' ? (
                          <span className="px-3 py-1.5 bg-rose-100 text-rose-700 font-black text-[10px] uppercase tracking-wider rounded-xl border border-rose-200 flex items-center gap-1">
                            <X size={12} /> Requisition Cancelled
                          </span>
                        ) : confirmingDelete === editingOrder.id ? (
                          <div className="flex items-center gap-2 bg-amber-50 p-1.5 rounded-xl border border-amber-200">
                            <span className="text-[10px] font-black text-amber-700 uppercase px-2">Cancel requisition?</span>
                            <button 
                              type="button"
                              onClick={() => handleCancelOrder(editingOrder.id)}
                              className="px-4 py-2 bg-amber-600 text-white rounded-xl text-[10px] font-black uppercase tracking-wider shadow-sm hover:bg-amber-700 cursor-pointer"
                            >
                              Confirm Cancel
                            </button>
                            <button 
                              type="button"
                              onClick={() => setConfirmingDelete(null)}
                              className="px-4 py-2 bg-slate-200 text-slate-700 rounded-xl text-[10px] font-bold uppercase tracking-wider hover:bg-slate-300 cursor-pointer"
                            >
                              Back
                            </button>
                          </div>
                        ) : (
                          <button 
                            type="button"
                            onClick={() => setConfirmingDelete(editingOrder.id)}
                            className="px-4 py-2 text-amber-600 hover:bg-amber-50 rounded-xl text-xs font-black uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer"
                          >
                            <X size={14} />
                            <span>Cancel Requisition</span>
                          </button>
                        )
                      )
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    <button 
                      type="button"
                      disabled={isSubmittingOrder}
                      onClick={resetForm}
                      className="px-5 py-2.5 text-xs font-bold uppercase tracking-wider text-slate-500 hover:text-slate-800 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button 
                      type="submit"
                      disabled={isSubmittingOrder}
                      className={`px-7 py-2.5 rounded-xl text-xs font-black uppercase tracking-widest transition-all shadow-md cursor-pointer flex items-center gap-2 disabled:opacity-60 ${
                        editingOrder ? 'bg-amber-600 hover:bg-amber-700 text-white shadow-amber-100' : 'bg-indigo-600 hover:bg-slate-900 text-white shadow-indigo-100'
                      }`}
                    >
                      {isSubmittingOrder && <Loader2 size={14} className="animate-spin" />}
                      <span>
                        {isSubmittingOrder
                          ? 'Saving & Uploading...'
                          : editingOrder
                            ? 'Update Requisition'
                            : 'Commit Requisition'}
                      </span>
                    </button>
                  </div>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Printable Requisition Slip Modal */}
      <AnimatePresence>
        {viewingSlipOrder && (
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs z-50 flex items-center justify-center p-2.5 sm:p-4 print-modal-container">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl sm:rounded-3xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden print-card-wrapper"
            >
              <div className="flex justify-between items-center p-6 border-b border-slate-100 bg-slate-50 shrink-0 no-print">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-xl">
                    <FileText size={20} />
                  </div>
                  <div>
                    <h3 className="text-base font-black uppercase tracking-tight text-slate-900">
                      Requisition Slip &amp; QR Code
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setViewingSlipOrder(null)}
                  className="p-2 text-slate-400 hover:text-slate-600 rounded-xl cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              <div id="printable-requisition-slip" className="flex-1 overflow-y-auto p-6 sm:p-8 space-y-6">
                {/* Header Ticket Banner (B&W Eco-friendly, white background, crisp dark border) */}
                <div className="bg-white border-2 border-slate-900 text-slate-900 p-5 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-600 block mb-1">
                      {viewingSlipOrder.requestLabel || 'Requisition'} ➔ {viewingSlipOrder.sampleType || 'Sample'}
                    </span>
                    <h2 className="text-2xl font-black font-mono tracking-tight text-slate-900 flex items-center gap-2">
                      {viewingSlipOrder.referenceNumber || viewingSlipOrder.poNumber}
                      <button
                        type="button"
                        onClick={() => copyToClipboard(viewingSlipOrder.referenceNumber || viewingSlipOrder.poNumber)}
                        className="text-slate-400 hover:text-slate-800 transition-colors cursor-pointer no-print"
                        title="Copy Reference Number"
                      >
                        {copiedRef === (viewingSlipOrder.referenceNumber || viewingSlipOrder.poNumber) ? <Check size={16} className="text-emerald-600" /> : <Copy size={16} />}
                      </button>
                    </h2>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 block">Total Volume</span>
                    <span className="text-2xl font-black font-mono text-slate-900">
                      {viewingSlipOrder.sampleType === 'Consumption' && (!viewingSlipOrder.targetQty || viewingSlipOrder.targetQty === 0)
                        ? 'N/A'
                        : `${(viewingSlipOrder.targetQty || 0).toLocaleString()} PCS`}
                    </span>
                  </div>
                </div>

                {/* Development & Reference History */}
                {viewingSlipOrder.linkedReferenceNumbers && viewingSlipOrder.linkedReferenceNumbers.length > 0 && (
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                      <GitBranch size={13} className="text-slate-600" />
                      Development &amp; Reference history
                    </span>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {viewingSlipOrder.linkedReferenceNumbers.map((ref) => (
                        <React.Fragment key={ref}>
                          <span className="px-2.5 py-1 bg-white border border-slate-300 rounded-lg text-xs font-mono font-black text-slate-800 shadow-2xs">
                            {ref}
                          </span>
                          <ArrowRight size={12} className="text-slate-400 shrink-0" />
                        </React.Fragment>
                      ))}
                      <span className="px-2.5 py-1 bg-slate-900 text-white print:bg-white print:text-black print:border print:border-black rounded-lg text-xs font-mono font-black shadow-2xs">
                        {viewingSlipOrder.referenceNumber || viewingSlipOrder.poNumber} (Current)
                      </span>
                    </div>
                  </div>
                )}

                {/* Requisition QR Code Section */}
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-6 flex flex-col items-center justify-center gap-3 text-center">
                  <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 block">
                    Official Requisition QR Code
                  </span>
                  <div className="p-3 bg-white border border-slate-200 rounded-2xl shadow-xs">
                    <RequisitionQRCode value={viewingSlipOrder.referenceNumber || viewingSlipOrder.poNumber} size={140} />
                  </div>
                  <div>
                    <span className="font-mono text-sm font-black text-slate-900 block">
                      {viewingSlipOrder.referenceNumber || viewingSlipOrder.poNumber}
                    </span>
                  </div>
                </div>

                {/* Details Table */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 text-xs">
                  <div className="bg-slate-50 p-3 rounded-xl border border-slate-100">
                    <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider block">Buyer</span>
                    <strong className="text-slate-900 font-bold mt-0.5 block">{viewingSlipOrder.buyer}</strong>
                  </div>
                  <div className="bg-slate-50 p-3 rounded-xl border border-slate-100">
                    <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider block">KAM</span>
                    <strong className="text-slate-900 font-bold mt-0.5 block">{viewingSlipOrder.kam || 'Unassigned'}</strong>
                  </div>
                  <div className="bg-slate-50 p-3 rounded-xl border border-slate-100">
                    <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider block">Style Code</span>
                    <strong className="text-slate-900 font-mono font-bold mt-0.5 block">{viewingSlipOrder.styleCode}</strong>
                  </div>
                  <div className="bg-slate-50 p-3 rounded-xl border border-slate-100">
                    <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider block">Material</span>
                    <strong className="text-slate-900 font-bold mt-0.5 block truncate">{viewingSlipOrder.fabricType || 'N/A'}</strong>
                  </div>
                  <div className="bg-slate-50 p-3 rounded-xl border border-slate-100">
                    <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider block">Wash Type</span>
                    <strong className="text-slate-900 font-bold mt-0.5 block">{viewingSlipOrder.washType || 'NON-WASH'}</strong>
                  </div>
                </div>

                {/* Size Breakdown Grid */}
                {viewingSlipOrder.sizeBreakdown && Object.values(viewingSlipOrder.sizeBreakdown).some(q => Number(q) > 0) && (
                  <div className="space-y-2">
                    <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider block">Size Breakdown</span>
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                      {Object.entries(viewingSlipOrder.sizeBreakdown).map(([size, qty]) => (
                        <div key={size} className="bg-white border border-slate-200 rounded-xl p-2.5 text-center shadow-2xs">
                          <span className="text-[9px] font-black text-slate-500 uppercase block">{size}</span>
                          <span className="text-sm font-black font-mono text-slate-900 block mt-0.5">{qty}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {viewingSlipOrder.notes && (
                  <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3 text-xs text-amber-900">
                    <strong>Instructions:</strong> {viewingSlipOrder.notes}
                  </div>
                )}

                {/* Verification Signatures (Visible on printed slip) */}
                <div className="hidden print:flex justify-between pt-8 mt-6 border-t border-slate-300">
                  <div className="w-[45%] border-t border-slate-500 pt-1 text-center">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600 block">Prepared By (Merchandiser)</span>
                  </div>
                  <div className="w-[45%] border-t border-slate-500 pt-1 text-center">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600 block">Received By (Floor / Store Supervisor)</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 p-4 sm:p-6 bg-slate-50 border-t border-slate-100 shrink-0 no-print">
                <button
                  type="button"
                  onClick={() => setViewingSlipOrder(null)}
                  className="px-4 py-2 text-xs font-bold uppercase tracking-wider text-slate-500 hover:text-slate-800 cursor-pointer self-start sm:self-auto"
                >
                  Close
                </button>
                <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                  <button
                    type="button"
                    onClick={() => handleDownloadPdfSlip(viewingSlipOrder)}
                    className="flex-1 sm:flex-initial px-4 sm:px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer"
                    title="Download A4 PDF slip with embedded QR Code"
                  >
                    <Download size={15} />
                    <span>Download PDF Slip</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePrintSlip(viewingSlipOrder)}
                    className="flex-1 sm:flex-initial px-4 sm:px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer"
                    title="Print via browser dialog"
                  >
                    <Printer size={15} />
                    <span>Print Slip</span>
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Quick Consumption Submission Modal */}
      <AnimatePresence>
        {quickConsOrder && (
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden flex flex-col"
            >
              <div className="flex justify-between items-center p-6 border-b border-slate-100 bg-emerald-50/60 shrink-0">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-emerald-100 text-emerald-700 rounded-xl">
                    <Ruler size={20} />
                  </div>
                  <div>
                    <h3 className="text-base font-black uppercase tracking-tight text-slate-900">
                      Submit Fabric Consumption
                    </h3>
                    <p className="text-xs text-slate-500 font-medium">
                      Style {quickConsOrder.styleCode} ({quickConsOrder.referenceNumber || quickConsOrder.poNumber})
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setQuickConsOrder(null)}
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
                      const pcs = quickConsOrder.targetQty || 0;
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
                    placeholder="e.g. Marker efficiency 86.2%, 57'' cuttable width"
                  />
                </div>

                <div className="flex justify-end gap-3 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setQuickConsOrder(null)}
                    className="px-4 py-2 text-xs font-bold uppercase tracking-wider text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all shadow-md cursor-pointer flex items-center gap-2"
                  >
                    <CheckCircle2 size={15} />
                    <span>Confirm &amp; Submit</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Requisitions Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {loading ? (
          <div className="col-span-full py-20 text-center text-slate-400 font-mono text-xs uppercase animate-pulse">
            Connecting to Live Database...
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="col-span-full py-24 text-center bg-white border-2 border-dashed border-slate-200 rounded-3xl">
            <ShoppingCart size={48} className="mx-auto mb-4 text-slate-200" />
            <h4 className="text-sm font-bold text-slate-700">No Matching Requisitions</h4>
            <p className="text-slate-400 text-xs mt-1">Try adjusting your search criteria or create a new style requisition above.</p>
          </div>
        ) : (
          filteredOrders.map(order => {
            const refNo = order.referenceNumber || order.poNumber;
            const plannedForOrder = plans
              .filter(p => p.orderId === order.id && p.status !== 'CANCELLED')
              .reduce((sum, p) => sum + p.totalPlannedPcs, 0);
            const isConsumption = order.sampleType === 'Consumption';
            const hasTargetQty = (order.targetQty || 0) > 0;
            const balance = hasTargetQty ? Math.max(0, order.targetQty - plannedForOrder) : 0;
            const progress = hasTargetQty ? (plannedForOrder / order.targetQty) * 100 : 100;
            const styleRolls = rolls.filter(r => r.styleCode === order.styleCode && r.status === 'AVAILABLE');
            const totalAvailableYds = styleRolls.reduce((sum, r) => sum + r.currentYards, 0);
            const docCount = typeof order.attachmentCount === 'number' ? order.attachmentCount : (order.attachments?.length || 0);

            return (
              <motion.div 
                key={order.id}
                className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200 hover:border-indigo-400 p-4 sm:p-7 shadow-xs hover:shadow-md transition-all space-y-5 sm:space-y-6 group min-w-0 overflow-hidden"
              >
                {/* Clean Two-Row Requisition Card Header (prevents horizontal overflow) */}
                <div className="space-y-3 pb-5 border-b border-slate-100">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-black text-indigo-700 bg-indigo-50 border border-indigo-200 px-2.5 py-1 rounded-xl flex items-center gap-1.5 shadow-2xs">
                          <QrCode size={13} className="text-indigo-600" />
                          {refNo}
                        </span>
                        {isConsumption ? (
                          <span className="px-2.5 py-1 bg-cyan-100 text-cyan-950 border border-cyan-300 rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center gap-1 shadow-2xs">
                            📊 CAD Consumption
                          </span>
                        ) : (
                          <span className="px-2.5 py-1 bg-purple-100 text-purple-950 border border-purple-300 rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center gap-1 shadow-2xs">
                            👕 Physical Sample ({order.sampleType || 'Sewing'})
                          </span>
                        )}
                        {order.allocatedMaster && (
                          <span className="px-2.5 py-1 bg-slate-900 text-amber-300 border border-slate-700 rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center gap-1">
                            👑 {order.allocatedMaster}
                          </span>
                        )}
                        {docCount > 0 && (
                          <span className="px-2.5 py-1 bg-indigo-600 text-white rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center gap-1">
                            <Paperclip size={11} />
                            {docCount} Doc{docCount === 1 ? '' : 's'}
                          </span>
                        )}
                        {order.masterWorkStatus === 'IN_PROGRESS' && (
                          <span className="px-2.5 py-1 bg-emerald-100 text-emerald-900 border border-emerald-300 rounded-xl text-[10px] font-black uppercase tracking-wider">
                            Work In Progress
                          </span>
                        )}
                        {order.consumptionSubmitted || order.consumptionYdsPerDzn ? (
                          <span className="px-2.5 py-1 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center gap-1">
                            <CheckCircle2 size={12} className="text-emerald-600" />
                            Cons: {order.consumptionYdsPerDzn} Yds/Dzn
                          </span>
                        ) : isConsumption ? (
                          <span className="px-2.5 py-1 bg-amber-50 text-amber-800 border border-amber-200 rounded-xl text-[10px] font-black uppercase tracking-wider">
                            Cons Pending
                          </span>
                        ) : null}
                        {order.status === 'CANCELLED' && (
                          <span className="px-2.5 py-1 bg-rose-100 text-rose-800 border border-rose-300 rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center gap-1 shadow-2xs">
                            🚫 Cancelled
                          </span>
                        )}
                        {pendingOrderIds.has(order.id) && (
                          <span className="px-2.5 py-1 bg-amber-100 text-amber-900 border border-amber-300 rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center gap-1 shadow-2xs">
                            Pending Sync
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <span className="text-xs font-bold text-slate-900">Buyer: {order.buyer}</span>
                        <span className="text-slate-300">•</span>
                        <span className="text-xs font-mono font-bold text-slate-600">Style: {order.styleCode}</span>
                        {order.kam && (
                          <>
                            <span className="text-slate-300">•</span>
                            <span className="text-xs font-semibold text-indigo-700">KAM: {order.kam}</span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Row 1 Compact Utility Icons */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setViewingSlipOrder(order)}
                        className="p-2 bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl transition-all cursor-pointer shadow-2xs"
                        title="View Requisition Slip & QR Code"
                      >
                        <Printer size={14} />
                      </button>

                      {hasEditPermission && (
                        <button 
                          type="button"
                          onClick={() => handleEditClick(order)}
                          className="p-2 bg-amber-50 text-amber-700 hover:bg-amber-600 hover:text-white border border-amber-200 rounded-xl transition-all shadow-2xs cursor-pointer"
                          title="Edit Requisition & Tech Pack Documents"
                        >
                          <Pencil size={14} />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Row 2: Wrapped Workflow Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openRequisitionDetails(order)}
                      className="px-3.5 py-1.5 bg-slate-900 hover:bg-indigo-600 text-white rounded-xl transition-all shadow-2xs text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
                    >
                      <Eye size={13} />
                      <span>Details &amp; Docs {docCount > 0 ? `(${docCount})` : ''}</span>
                    </button>



                    {hasEditPermission && (
                      <button
                        type="button"
                        onClick={() => handleCreateFollowUpRequest(order)}
                        className="px-3 py-1.5 rounded-xl transition-all shadow-2xs text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 bg-indigo-50 text-indigo-700 hover:bg-indigo-600 hover:text-white border border-indigo-200 cursor-pointer"
                        title="Create next request in sequence (e.g. Proto, Fit, or PP Sample) linked to this reference"
                      >
                        <Plus size={13} />
                        <span>Follow-up</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* History Chain Lineage Banner */}
                {order.linkedReferenceNumbers && order.linkedReferenceNumbers.length > 0 && (
                  <div className="bg-slate-50 border border-slate-150 rounded-2xl p-3 flex items-center gap-2 text-xs">
                    <Link2 size={14} className="text-indigo-600 shrink-0" />
                    <div className="flex-1 min-w-0 flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="font-bold text-slate-500 uppercase tracking-wider text-[9px]">Development &amp; Reference history:</span>
                      {order.linkedReferenceNumbers.map(prevRef => (
                        <span key={prevRef} className="font-mono font-bold text-indigo-700 bg-white border border-indigo-150 px-1.5 py-0.5 rounded text-[10px]">
                          {prevRef}
                        </span>
                      ))}
                      <ArrowRight size={10} className="text-slate-400" />
                      <span className="font-mono font-black text-slate-900 bg-indigo-100 px-1.5 py-0.5 rounded text-[10px]">
                        {refNo}
                      </span>
                    </div>
                  </div>
                )}

                {/* Specs and QR Code Row */}
                <div className="flex flex-col sm:flex-row items-center justify-between gap-4 bg-slate-50/60 p-4 rounded-2xl border border-slate-100">
                  <div className="space-y-1 text-left w-full sm:w-auto">
                    <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest block">Fabric Spec &amp; Wash</span>
                    <span className="text-xs font-bold text-slate-800 block">{order.fabricType || 'Standard Fabric'}</span>
                    <span className="inline-block px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-wider bg-slate-200/70 text-slate-700">
                      {order.washType || 'NON-WASH'}
                    </span>
                  </div>

                  <div 
                    onClick={() => setViewingSlipOrder(order)}
                    className="flex items-center gap-2.5 bg-white border border-slate-200 px-3 py-1.5 rounded-xl shadow-2xs hover:border-indigo-300 transition-all cursor-pointer group/qr"
                    title="Click to view & print full Requisition QR Slip"
                  >
                    <RequisitionQRCode value={refNo} size={48} />
                    <div className="text-left hidden sm:block">
                      <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 group-hover/qr:text-indigo-600 transition-colors block">
                        Requisition QR
                      </span>
                      <span className="text-[10px] font-mono font-bold text-slate-700 block">
                        {refNo}
                      </span>
                    </div>
                  </div>

                  <div className="text-right w-full sm:w-auto">
                    <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest block">Target Volume</span>
                    <span className="text-xl font-black font-mono text-slate-900">
                      {isConsumption && !hasTargetQty ? 'N/A' : (order.targetQty || 0).toLocaleString()}
                    </span>
                    <span className="text-[9px] font-black uppercase text-indigo-600 block">
                      {isConsumption && !hasTargetQty
                        ? 'Consumption Stage'
                        : (balance <= 0 ? 'Fully Planned' : `Bal: ${balance} PCS`)}
                    </span>
                  </div>
                </div>

                {/* Progress bar */}
                <div className="space-y-2">
                  <div className="flex justify-between items-center text-[9px] font-black uppercase tracking-widest">
                    <span className="text-slate-400">{isConsumption && !hasTargetQty ? 'Stage Mode' : 'Cutting Plan Coverage'}</span>
                    <span className="text-indigo-600 font-mono">
                      {isConsumption && !hasTargetQty
                        ? 'Yield & Marker Estimation (No Pcs Required)'
                        : `${plannedForOrder} / ${order.targetQty} (${progress.toFixed(1)}%)`}
                    </span>
                  </div>
                  {(!isConsumption || hasTargetQty) && (
                    <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                      <motion.div 
                        initial={{ width: 0 }}
                        animate={{ width: `${Math.min(100, progress)}%` }}
                        className={`h-full rounded-full ${progress >= 100 ? 'bg-emerald-500' : 'bg-indigo-600'}`}
                      />
                    </div>
                  )}
                </div>

                {/* Store Inventory Availability */}
                <div className="flex items-center justify-between p-3 bg-white border border-slate-200 rounded-2xl text-xs">
                  <div className="flex items-center gap-2">
                    <Warehouse size={15} className="text-slate-400" />
                    <div>
                      <span className="text-[8px] font-black uppercase tracking-widest text-slate-400 block">Fabric In Store</span>
                      <strong className="text-slate-900 font-mono">{totalAvailableYds.toFixed(1)} YDS Available</strong>
                    </div>
                  </div>
                  <span className="text-[10px] font-black font-mono text-slate-600 bg-slate-100 px-2.5 py-1 rounded-xl">
                    {styleRolls.length} Rolls Available
                  </span>
                </div>

                {/* Size breakdown badges */}
                {order.sizeBreakdown && Object.values(order.sizeBreakdown).some(q => Number(q) > 0) && (
                  <div className="pt-2 border-t border-slate-100">
                    <div className="flex justify-between items-center mb-2.5">
                      <span className="text-[9px] font-black uppercase tracking-widest text-slate-400">Breakdown by Size</span>
                      <span className="text-[9px] font-bold text-slate-400">Target Ex-Fac: {order.deliveryDate || 'TBD'}</span>
                    </div>
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                      {Object.entries(order.sizeBreakdown).map(([sz, qty]) => (
                        <div key={sz} className="bg-slate-50 border border-slate-100 rounded-xl p-2 text-center">
                          <span className="text-[8px] font-black uppercase text-slate-400 block">{sz}</span>
                          <span className="text-xs font-black font-mono text-slate-800 block mt-0.5">{qty}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Card Footer */}
                <div className="pt-4 border-t border-slate-100 flex justify-between items-center text-[10px] text-slate-400 font-mono font-medium">
                  <span>Registered: {new Date(order.createdAt).toLocaleDateString()}</span>
                  {order.notes && (
                    <span className="truncate max-w-[200px] text-slate-500" title={order.notes}>
                      Note: {order.notes}
                    </span>
                  )}
                </div>
              </motion.div>
            );
          })
        )}
      </div>

      {/* Requisition Details & Tech Pack Documents Modal (Smart Navigation Target & Master Start Work) */}
      <AnimatePresence>
        {viewingDetailsOrder && (
          <div className="fixed inset-0 bg-slate-950/65 backdrop-blur-xs z-50 flex items-center justify-center p-2.5 sm:p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="bg-white rounded-2xl sm:rounded-3xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[92dvh] flex flex-col overflow-hidden"
            >
              {/* Modal Header */}
              <div className="p-6 border-b border-slate-200 bg-slate-900 text-white flex items-start justify-between gap-4 shrink-0">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-black px-2.5 py-1 rounded-lg bg-indigo-500/20 text-indigo-200 border border-indigo-400/30">
                      {viewingDetailsOrder.referenceNumber || viewingDetailsOrder.poNumber}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-white/10 text-white text-[10px] font-black uppercase tracking-wider">
                      {viewingDetailsOrder.sampleType || 'Sample'}
                    </span>
                    {viewingDetailsOrder.allocatedMaster && (
                      <span className="px-2.5 py-1 rounded-lg bg-amber-400/20 text-amber-300 border border-amber-400/30 text-[10px] font-black uppercase tracking-wider">
                        👑 {viewingDetailsOrder.allocatedMaster}
                      </span>
                    )}
                  </div>
                  <h3 className="text-xl font-black tracking-tight uppercase pt-1">
                    Style {viewingDetailsOrder.styleCode} — {viewingDetailsOrder.buyer}
                  </h3>
                  <p className="text-xs text-slate-300">
                    Review order specifications, inspect Tech Pack &amp; supporting documents, and initiate production work.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setViewingDetailsOrder(null);
                    onClearContext?.();
                  }}
                  className="p-2 text-slate-400 hover:text-white rounded-xl transition-colors cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              {/* Scrollable Content */}
              <div className="flex-1 overflow-y-auto p-6 space-y-6 custom-scrollbar">
                {/* Order Summary Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3">
                    <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 block">KAM</span>
                    <strong className="text-slate-900 mt-0.5 block">{viewingDetailsOrder.kam || 'Unassigned'}</strong>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3">
                    <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 block">Fabric Spec</span>
                    <strong className="text-slate-900 mt-0.5 block">{viewingDetailsOrder.fabricType || 'Standard Fabric'}</strong>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3">
                    <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 block">Wash Type</span>
                    <strong className="text-slate-900 mt-0.5 block">{viewingDetailsOrder.washType || 'NON-WASH'}</strong>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3">
                    <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 block">Target Volume</span>
                    <strong className="text-slate-900 font-mono mt-0.5 block">
                      {(viewingDetailsOrder.targetQty || 0) > 0
                        ? `${viewingDetailsOrder.targetQty.toLocaleString()} PCS`
                        : 'Consumption Stage'}
                    </strong>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3">
                    <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 block">Ex-Factory Date</span>
                    <strong className="text-slate-900 font-mono mt-0.5 block">{viewingDetailsOrder.deliveryDate || 'TBD'}</strong>
                  </div>
                </div>

                {viewingDetailsOrder.notes && (
                  <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-3.5 text-xs text-amber-950">
                    <strong className="uppercase tracking-wider text-[10px] block text-amber-800 mb-0.5">
                      Merchandiser Instructions
                    </strong>
                    {viewingDetailsOrder.notes}
                  </div>
                )}

                {/* Master Work Initiation Card */}
                <div className="bg-indigo-50/60 border border-indigo-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <span className="text-[10px] font-black uppercase tracking-widest text-indigo-800 block">
                      Master Production Status
                    </span>
                    {viewingDetailsOrder.masterWorkStatus === 'IN_PROGRESS' ? (
                      <div className="flex items-center gap-2 text-xs font-bold text-emerald-800">
                        <CheckCircle2 size={16} className="text-emerald-600" />
                        <span>
                          Work Started by {viewingDetailsOrder.masterWorkStartedBy || viewingDetailsOrder.allocatedMaster}
                          {viewingDetailsOrder.masterWorkStartedAt
                            ? ` on ${new Date(viewingDetailsOrder.masterWorkStartedAt).toLocaleString()}`
                            : ''}
                        </span>
                      </div>
                    ) : viewingDetailsOrder.masterWorkStatus === 'COMPLETED' ? (
                      <div className="flex items-center gap-2 text-xs font-bold text-emerald-800">
                        <CheckCircle2 size={16} className="text-emerald-600" />
                        <span>Master Work Completed</span>
                      </div>
                    ) : (
                      <p className="text-xs font-medium text-slate-600">
                        {viewingDetailsOrder.allocatedMaster
                          ? `Assigned to ${viewingDetailsOrder.allocatedMaster}. Review Tech Pack documents and start work when ready.`
                          : 'No Pattern Master allocated yet.'}
                      </p>
                    )}
                    {startingWorkError && (
                      <p className="text-xs text-rose-700 font-bold">{startingWorkError}</p>
                    )}
                  </div>

                  {(isOrderAssignedToMaster(viewingDetailsOrder, user, dynamicMasters) || isTechAdminUser(user)) &&
                    viewingDetailsOrder.masterWorkStatus !== 'IN_PROGRESS' &&
                    viewingDetailsOrder.masterWorkStatus !== 'COMPLETED' && (
                      <button
                        type="button"
                        disabled={startingWork}
                        onClick={async () => {
                          setStartingWork(true);
                          setStartingWorkError(null);
                          try {
                            await startMasterWorkOnOrder(viewingDetailsOrder, user);
                          } catch (err: any) {
                            setStartingWorkError(err?.message || 'Failed to start work.');
                          } finally {
                            setStartingWork(false);
                          }
                        }}
                        className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all shadow-md flex items-center gap-2 cursor-pointer shrink-0"
                      >
                        {startingWork ? <Loader2 size={15} className="animate-spin" /> : <PlayCircle size={15} />}
                        <span>{startingWork ? 'Starting...' : 'Start Work'}</span>
                      </button>
                    )}
                </div>

                {/* Tech Pack & Supporting Documents List */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-black uppercase tracking-wider text-slate-900 flex items-center gap-2">
                      <Paperclip size={15} className="text-indigo-600" />
                      <span>Tech Pack &amp; Supporting Documents ({detailsAttachments.length})</span>
                    </h4>
                    {hasEditPermission && canUserModifyOrderAttachments(user, viewingDetailsOrder) && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = viewingDetailsOrder;
                          setViewingDetailsOrder(null);
                          onClearContext?.();
                          handleEditClick(target);
                        }}
                        className="text-[11px] font-black uppercase tracking-wider text-indigo-600 hover:text-indigo-800 cursor-pointer flex items-center gap-1"
                      >
                        <Plus size={13} />
                        <span>Add / Manage Docs</span>
                      </button>
                    )}
                  </div>

                  {detailsLoading ? (
                    <div className="p-8 text-center text-xs text-slate-500 flex items-center justify-center gap-2 bg-slate-50 rounded-2xl border border-slate-200">
                      <Loader2 size={16} className="animate-spin text-indigo-600" />
                      <span>Loading Tech Pack documents...</span>
                    </div>
                  ) : detailsError ? (
                    <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl text-xs text-rose-800 flex items-center gap-2">
                      <Lock size={15} className="shrink-0" />
                      <span>{detailsError}</span>
                    </div>
                  ) : detailsAttachments.length === 0 ? (
                    <div className="p-8 text-center bg-slate-50 border border-dashed border-slate-300 rounded-2xl text-xs text-slate-500">
                      No Tech Pack or supporting documents have been attached to this requisition yet.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {detailsAttachments.map(att => {
                        const cat = getFileCategory(att.fileName, att.fileType);
                        const previewable = isPreviewableAttachment(att.fileName, att.fileType);
                        return (
                          <div
                            key={att.id}
                            className="bg-slate-50/70 hover:bg-white border border-slate-200 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3 transition-all"
                          >
                            <div className="flex items-center gap-3 min-w-0 flex-1">
                              <div className="p-2.5 bg-indigo-50 text-indigo-700 rounded-xl shrink-0">
                                {cat === 'EXCEL' ? (
                                  <FileSpreadsheet size={18} />
                                ) : cat === 'IMAGE' ? (
                                  <ImageIcon size={18} />
                                ) : (
                                  <FileIcon size={18} />
                                )}
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-bold text-slate-900 truncate" title={att.fileName}>
                                  {att.fileName}
                                </p>
                                <p className="text-[10px] font-mono text-slate-500 mt-0.5">
                                  {cat} • {formatFileSize(att.fileSize)} • Uploaded by {att.uploadedBy} ({new Date(att.uploadedAt).toLocaleString()})
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {previewable && (
                                <button
                                  type="button"
                                  disabled={previewLoadingId === att.id}
                                  onClick={() => handleOpenPreview(att)}
                                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs"
                                >
                                  {previewLoadingId === att.id ? <Loader2 size={12} className="animate-spin" /> : <Eye size={12} />}
                                  <span>Preview</span>
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={downloadingAttId === att.id}
                                onClick={() => handleDownloadDocument(att)}
                                className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs"
                              >
                                {downloadingAttId === att.id ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
                                <span>Download</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Modal Footer */}
              <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-between items-center shrink-0">
                <button
                  type="button"
                  onClick={() => setViewingSlipOrder(viewingDetailsOrder)}
                  className="px-4 py-2 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer size={14} />
                  <span>Print Slip / QR</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setViewingDetailsOrder(null);
                    onClearContext?.();
                  }}
                  className="px-5 py-2 bg-slate-900 text-white rounded-xl text-xs font-black uppercase tracking-wider hover:bg-slate-800 cursor-pointer"
                >
                  Close
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Authenticated Document Preview Lightbox */}
      <AnimatePresence>
        {previewState && (
          <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-xs z-[60] flex items-center justify-center p-2.5 sm:p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="bg-white rounded-2xl sm:rounded-3xl shadow-2xl border border-slate-200 w-full max-w-5xl h-[90dvh] flex flex-col overflow-hidden"
            >
              <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between gap-4 shrink-0">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-black uppercase tracking-wider truncate">
                    {previewState.attachment.fileName}
                  </p>
                  <p className="text-[10px] font-mono text-slate-400">
                    {formatFileSize(previewState.attachment.fileSize)} • Protected Preview
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleDownloadDocument(previewState.attachment)}
                    className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download size={12} />
                    <span>Download</span>
                  </button>
                  <button
                    type="button"
                    onClick={closePreviewLightbox}
                    className="p-2 text-slate-400 hover:text-white rounded-xl cursor-pointer"
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>

              <div className="flex-1 bg-slate-100 overflow-auto flex items-center justify-center p-4">
                {getFileCategory(previewState.attachment.fileName, previewState.attachment.fileType) === 'IMAGE' ? (
                  <img
                    src={previewState.url}
                    alt={previewState.attachment.fileName}
                    className="max-w-full max-h-full object-contain rounded-xl shadow-lg bg-white"
                  />
                ) : (
                  <iframe
                    src={previewState.url}
                    title={previewState.attachment.fileName}
                    className="w-full h-full rounded-xl border border-slate-200 bg-white"
                  />
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
