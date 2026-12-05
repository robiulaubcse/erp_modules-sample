import React, { useState, useEffect, useRef } from 'react';
import { collection, query, onSnapshot, orderBy, updateDoc, setDoc, deleteDoc, writeBatch, doc } from 'firebase/firestore';
import { db, OperationType, handleFirestoreError } from '../lib/firebase';
import { commitQueuedWrite, createAutoDocRef, isOnline } from '../lib/offlineSync';
import { User, Roll, Order, CutPlan, OrderTrims } from '../types';
import { Plus, Package, Ruler, MoveRight, Search, Filter, Warehouse, CheckCircle2, ChevronDown, RefreshCcw, Scissors, LayoutDashboard, Edit2, Trash2, Lock, ShieldAlert, X, Check, FileSpreadsheet, FileText, QrCode, Printer, Camera, CameraOff, ScanLine } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import QRCode from 'qrcode';
import QRCodeCameraScanner from './QRCodeCameraScanner';
import {
  computeStoreRequisitionSnapshot,
  findRequisitionByScanCode,
  getSuggestedFabricYardsForOrder,
  RequisitionMatchResult
} from '../lib/storeRequisitionLookup';
import {
  findLegacyTargetRollsToDelete,
  findOrphanedRolls
} from '../lib/inventoryCleanupHelpers';
import {
  computeDerivedRollUsage,
  isPartlyIssuedSharedRoll
} from '../lib/sharedRollHelpers';

function QRCodeValue({ value, size = 120 }: { value: string; size?: number }) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  useEffect(() => {
    if (value) {
      QRCode.toDataURL(value, { margin: 1, width: size })
        .then(url => setQrDataUrl(url))
        .catch(err => console.error("QR Code generation failed:", err));
    }
  }, [value, size]);

  if (!qrDataUrl) return <div style={{ width: size, height: size }} className="animate-pulse bg-slate-100 rounded-lg mx-auto border border-slate-200" />;
  return <img src={qrDataUrl} alt="QR Code" width={size} height={size} className="mx-auto" referrerPolicy="no-referrer" />;
}

const printQRCodeLabel = async (roll: any) => {
  let qrUrl = '';
  try {
    qrUrl = await QRCode.toDataURL(roll.factoryRollNo, { margin: 1, width: 140 });
  } catch (err) {
    console.error("QR Code generation failed for printing:", err);
    alert("Could not generate QR code for print. Please try again.");
    return;
  }

  // Create a hidden iframe for printing to bypass popup blockers
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const iframeDoc = iframe.contentWindow?.document || iframe.contentDocument;
  if (!iframeDoc) {
    alert("Could not initialize printing. Please try again.");
    return;
  }

  iframeDoc.write(`
    <html>
      <head>
        <title>Print QR Code - ${roll.factoryRollNo}</title>
        <style>
          @page {
            size: auto;
            margin: 0mm;
          }
          body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            text-align: center;
            margin: 0;
            padding: 20px;
            background: #fff;
            color: #000;
          }
          .label-container {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            border: 2px solid #000;
            padding: 15px;
            max-width: 350px;
            margin: 0 auto;
            border-radius: 4px;
          }
          .title {
            font-size: 16px;
            font-weight: 800;
            margin-bottom: 5px;
            text-transform: uppercase;
            letter-spacing: 1px;
            border-bottom: 2px solid #000;
            width: 100%;
            padding-bottom: 5px;
          }
          .qr-wrapper {
            margin: 15px 0 10px 0;
            display: flex;
            justify-content: center;
            width: 100%;
          }
          .qr-wrapper img {
            max-width: 100%;
            display: block;
          }
          .details {
            font-size: 11px;
            text-align: left;
            width: 100%;
            margin-top: 10px;
            border-top: 2px dashed #000;
            padding-top: 10px;
          }
          .detail-row {
            display: flex;
            justify-content: space-between;
            margin: 4px 0;
          }
          .detail-row strong {
            font-weight: 700;
            text-transform: uppercase;
          }
          .qr-code-text {
            font-family: monospace;
            font-size: 12px;
            font-weight: bold;
            margin-top: 4px;
            letter-spacing: 0.5px;
          }
          .shared-badge {
            margin-top: 4px;
            padding: 2px 10px;
            border: 2px solid #000;
            font-size: 12px;
            font-weight: 900;
            letter-spacing: 2px;
            text-transform: uppercase;
            display: inline-block;
          }
          @media print {
            body {
              padding: 0;
            }
            .label-container {
              border: none;
            }
          }
        </style>
      </head>
      <body>
        <div class="label-container">
          <div class="title">FABRIC ROLL LABEL</div>
          ${roll.isShared ? '<div class="shared-badge">SHARED</div>' : ''}
          <div class="qr-wrapper">
            <img src="${qrUrl}" width="140" height="140" />
          </div>
          <div class="qr-code-text">${roll.factoryRollNo}</div>
          <div class="details">
            <div class="detail-row"><strong>Style:</strong> <span>${roll.styleCode || 'N/A'}</span></div>
            <div class="detail-row"><strong>Sample:</strong> <span>${roll.sampleType || 'N/A'}</span></div>
            <div class="detail-row"><strong>Yards:</strong> <span>${Number(roll.currentYards || 0).toFixed(2)} Yds</span></div>
            <div class="detail-row"><strong>Width:</strong> <span>${roll.width || 'N/A'}"</span></div>
            <div class="detail-row"><strong>Date:</strong> <span>${new Date(roll.receivedAt || Date.now()).toLocaleDateString()}</span></div>
          </div>
        </div>
      </body>
    </html>
  `);

  iframeDoc.close();

  // Focus and trigger printing on the hidden iframe
  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch (e) {
      console.error("Iframe print failed", e);
    }
    // Clean up and remove the iframe after printing is initiated
    setTimeout(() => {
      if (document.body.contains(iframe)) {
        document.body.removeChild(iframe);
      }
    }, 1500);
  }, 250);
};

const PRESET_SAMPLE_TYPES = [
  "Development Sample",
  "Proto Sample",
  "Develop/Proto Sample",
  "Fit Sample",
  "White Seal Sample",
  "Size-Set Sample",
  "Black Seal Sample",
  "Marketing Sample",
  "Color Sample",
  "Test Sample",
  "Salesman Sample (SMS)",
  "Pre-Production (PP) Sample",
  "Counter Sample",
  "Buying Seal",
  "Free for Production (FPP)",
  "Top of Production (TOP)",
  "Shipment/Gold Seal Sample",
  "Custom"
];

const getShortSampleType = (type: string): string => {
  if (!type) return '';
  const normalized = type.trim().toLowerCase();
  
  if (normalized.includes('develop') || normalized.includes('proto')) return 'DEV';
  if (normalized.includes('fit')) return 'FIT';
  if (normalized.includes('white seal')) return 'WSS';
  if (normalized.includes('size-set') || normalized.includes('sizeset')) return 'SSS';
  if (normalized.includes('black seal')) return 'BSS';
  if (normalized.includes('marketing')) return 'MKT';
  if (normalized.includes('color')) return 'CLR';
  if (normalized.includes('test')) return 'TST';
  if (normalized.includes('salesman') || normalized.includes('sms')) return 'SMS';
  if (normalized.includes('pre-production') || normalized.includes('pp')) return 'PPS';
  if (normalized.includes('counter')) return 'CNT';
  if (normalized.includes('buying')) return 'BYSL';
  if (normalized.includes('free for') || normalized.includes('fpp')) return 'FPP';
  if (normalized.includes('top of') || normalized.includes('top')) return 'TOP';
  if (normalized.includes('shipment') || normalized.includes('gold seal') || normalized.includes('gss')) return 'GSS';
  
  // For anything else, simplify by taking the first 4 characters, removing non-alphanumeric, and making uppercase
  const cleaned = type.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return cleaned.substring(0, 4) || 'SMP';
};

const generateUniqueFactoryRollNo = (
  styleCode: string,
  width: string,
  existingRolls: Roll[],
  excludeId?: string
): string => {
  const stylePart = styleCode.toUpperCase().replace(/\s+/g, '');
  const widthPart = width.trim();

  const baseParts = [stylePart, widthPart].filter(Boolean);
  if (baseParts.length === 0) return '';
  const basePrefix = baseParts.join('-');
  
  // Find all active rolls' factoryRollNo values (excluding the one being edited, if applicable)
  const activeRolls = excludeId ? existingRolls.filter(r => r.id !== excludeId) : existingRolls;
  const existingIds = new Set(activeRolls.map(r => (r.factoryRollNo || '').toUpperCase().trim()));

  // Find rolls matching the exact style and width to determine the sequence number
  const matching = activeRolls.filter(r => 
    (r.styleCode || '').toUpperCase().replace(/\s+/g, '') === stylePart &&
    String(r.width || '').trim() === widthPart
  );

  // Parse existing sequence numbers for this combination to find the maximum
  let maxSeq = 0;
  matching.forEach(r => {
    const id = r.factoryRollNo || '';
    const lastDashIndex = id.lastIndexOf('-');
    if (lastDashIndex !== -1) {
      const lastPart = id.substring(lastDashIndex + 1);
      const num = parseInt(lastPart, 10);
      if (!isNaN(num) && num > maxSeq) {
        maxSeq = num;
      }
    }
  });

  let nextNum = Math.max(matching.length + 1, maxSeq + 1);
  
  // Guarantee 100% uniqueness by checking against existing IDs in a safe incremental loop
  let candidate = '';
  while (true) {
    const seq = nextNum < 10 ? `0${nextNum}` : `${nextNum}`;
    candidate = `${basePrefix}-${seq}`.toUpperCase();
    if (!existingIds.has(candidate)) {
      break;
    }
    nextNum++;
  }
  
  return candidate;
};

export default function StoreModule({ user }: { user: User }) {
  const [rolls, setRolls] = useState<Roll[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [plans, setPlans] = useState<CutPlan[]>([]);
  const [trimsList, setTrimsList] = useState<OrderTrims[]>([]);
  const [showAddForm, setShowAddForm] = useState(false);
  const [loading, setLoading] = useState(true);

  // Requisition Scanner Modal state (Barcode gun + Live Camera QR)
  const [showReqScannerModal, setShowReqScannerModal] = useState(false);
  const [reqScanInput, setReqScanInput] = useState('');
  const [showReqCameraScanner, setShowReqCameraScanner] = useState(false);
  const [scannedReqResult, setScannedReqResult] = useState<RequisitionMatchResult | null>(null);
  const [reqScanNotice, setReqScanNotice] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [selectedOrderIdForInward, setSelectedOrderIdForInward] = useState<string>('');
  const [quickYards, setQuickYards] = useState('');
  const [quickWidth, setQuickWidth] = useState('');
  const [quickSupplierRollNo, setQuickSupplierRollNo] = useState('');
  const [quickRackLocation, setQuickRackLocation] = useState('');
  const [quickIsShared, setQuickIsShared] = useState(false);
  const [isSavingQuickRoll, setIsSavingQuickRoll] = useState(false);
  const [lastQuickAddedRoll, setLastQuickAddedRoll] = useState<Roll | null>(null);
  const reqScanInputRef = useRef<HTMLInputElement>(null);

  // Form state
  const [styleCode, setStyleCode] = useState('');
  const [rollSampleType, setRollSampleType] = useState('');
  const [customRollSampleType, setCustomRollSampleType] = useState('');
  const [supplierRollNo, setSupplierRollNo] = useState('');
  const [factoryRollNo, setFactoryRollNo] = useState('');
  const [yards, setYards] = useState('');
  const [width, setWidth] = useState('');
  const [rackLocation, setRackLocation] = useState('');
  const [isSharedRoll, setIsSharedRoll] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState<'ALL' | 'AVAILABLE' | 'ISSUED' | 'UNPLANNED' | 'PLANNED' | 'ACTIVE' | 'PLANNED_ACTIVE' | 'REMNANT' | 'CUT'>('ALL');

  // Edit State & Fields
  const [editingRoll, setEditingRoll] = useState<Roll | null>(null);
  const [deletingRoll, setDeletingRoll] = useState<Roll | null>(null);
  const [isDeletingRoll, setIsDeletingRoll] = useState(false);
  const [confirmCleanOrphans, setConfirmCleanOrphans] = useState(false);
  const [isCleaningOrphans, setIsCleaningOrphans] = useState(false);
  const [inventoryNotice, setInventoryNotice] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const legacyPurgedIdsRef = useRef<Set<string>>(new Set());
  const [editStyleCode, setEditStyleCode] = useState('');
  const [editSampleType, setEditSampleType] = useState('');
  const [editCustomSampleType, setEditCustomSampleType] = useState('');
  const [editSupplierRollNo, setEditSupplierRollNo] = useState('');
  const [editYards, setEditYards] = useState('');
  const [editOriginalYards, setEditOriginalYards] = useState('');
  const [editWidth, setEditWidth] = useState('');
  const [editFactoryRollNo, setEditFactoryRollNo] = useState('');
  const [editRackLocation, setEditRackLocation] = useState('');
  const [editIsShared, setEditIsShared] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Permission warning feedback state
  const [permissionAlertOpen, setPermissionAlertOpen] = useState(false);
  
  // QR Code print popup state
  const [qrCodePrintRoll, setQrCodePrintRoll] = useState<Roll | null>(null);

  // Close any open roll forms or modals when ESC is pressed
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Esc') {
        if (deletingRoll) {
          setDeletingRoll(null);
          return;
        }
        if (confirmCleanOrphans) {
          setConfirmCleanOrphans(false);
          return;
        }
        if (editingRoll) {
          setEditingRoll(null);
          return;
        }
        if (qrCodePrintRoll) {
          setQrCodePrintRoll(null);
          return;
        }
        if (permissionAlertOpen) {
          setPermissionAlertOpen(false);
          return;
        }
        if (showReqScannerModal) {
          setShowReqCameraScanner(false);
          setShowReqScannerModal(false);
          return;
        }
        if (showAddForm) {
          setShowAddForm(false);
          return;
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [deletingRoll, confirmCleanOrphans, editingRoll, qrCodePrintRoll, permissionAlertOpen, showReqScannerModal, showAddForm]);

  // Auto-generate Factory Roll Number for inward form
  useEffect(() => {
    if (styleCode || width) {
      const uniqueId = generateUniqueFactoryRollNo(styleCode, width, rolls);
      setFactoryRollNo(uniqueId);
    }
  }, [styleCode, width, rolls]);

  // Auto-generate Factory Roll Number for editing roll
  useEffect(() => {
    if (editingRoll) {
      const stylePart = editStyleCode.toUpperCase().replace(/\s+/g, '');
      const widthPart = editWidth.trim();

      const originalStylePart = (editingRoll.styleCode || '').toUpperCase().replace(/\s+/g, '');
      const originalWidthPart = String(editingRoll.width || '').trim();

      // If style and width are unchanged from original, preserve existing ID
      if (
        stylePart === originalStylePart &&
        widthPart === originalWidthPart
      ) {
        setEditFactoryRollNo(editingRoll.factoryRollNo);
      } else if (stylePart || widthPart) {
        const uniqueId = generateUniqueFactoryRollNo(editStyleCode, editWidth, rolls, editingRoll.id);
        setEditFactoryRollNo(uniqueId);
      }
    }
  }, [editStyleCode, editWidth, editingRoll, rolls]);

  useEffect(() => {
    // Rolls
    const qRolls = query(collection(db, 'rolls'), orderBy('receivedAt', 'desc'));
    const unsubscribeRolls = onSnapshot(qRolls, (snapshot) => {
      setRolls(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Roll)));
      setLoading(false);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'rolls');
    });

    // Orders (for Style Reference Dropdown)
    const qOrders = query(collection(db, 'orders'), orderBy('createdAt', 'desc'));
    const unsubscribeOrders = onSnapshot(qOrders, (snapshot) => {
      setOrders(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order)));
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'orders');
    });

    // Plans (to check which rolls are planned)
    const unsubscribePlans = onSnapshot(collection(db, 'cutPlans'), (snapshot) => {
      setPlans(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as CutPlan)));
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'cutPlans'));

    // Trims (to show readiness on scanned requisitions)
    const unsubscribeTrims = onSnapshot(collection(db, 'trims'), (snapshot) => {
      setTrimsList(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as OrderTrims)));
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'trims'));

    return () => {
      unsubscribeRolls();
      unsubscribeOrders();
      unsubscribePlans();
      unsubscribeTrims();
    };
  }, []);

  // Automatically remove specified legacy styles from Store Inventory once loaded
  useEffect(() => {
    const canModifyRolls = user.roles?.includes('STORE') || user.roles?.includes('ADMIN');
    if (!canModifyRolls || rolls.length === 0) return;

    const toPurge = findLegacyTargetRollsToDelete(rolls).filter(
      (r) => r.id && !legacyPurgedIdsRef.current.has(r.id)
    );
    if (toPurge.length === 0) return;

    toPurge.forEach((r) => legacyPurgedIdsRef.current.add(r.id));

    (async () => {
      try {
        for (let i = 0; i < toPurge.length; i += 400) {
          const chunk = toPurge.slice(i, i + 400);
          const batch = writeBatch(db);
          chunk.forEach((r) => batch.delete(doc(db, 'rolls', r.id)));
          await commitQueuedWrite(batch.commit());
        }
        setInventoryNotice({
          type: 'success',
          text: `Removed ${toPurge.length} deprecated style roll(s) from Store Inventory.`
        });
      } catch (err) {
        console.warn('Legacy roll cleanup skipped or failed:', err);
      }
    })();
  }, [rolls, user.roles]);

  const applyScannedOrderDefaults = (order: Order) => {
    const snap = computeStoreRequisitionSnapshot(order, rolls, plans, trimsList);
    setQuickYards(getSuggestedFabricYardsForOrder(snap));
    setQuickSupplierRollNo('');
    setLastQuickAddedRoll(null);
  };

  const resolveRequisitionScan = (rawValue: string, closeCamera = false) => {
    const clean = rawValue.trim();
    if (!clean) return;

    const match = findRequisitionByScanCode(clean, orders, rolls, plans);
    if (match) {
      setScannedReqResult(match);
      applyScannedOrderDefaults(match.order);
      setReqScanInput('');
      setReqScanNotice({
        text: `Matched ${match.order.referenceNumber || match.order.poNumber} (${match.order.styleCode}) via ${match.matchedBy}`,
        type: 'success'
      });
      if (closeCamera) setShowReqCameraScanner(false);
      setTimeout(() => setReqScanNotice(null), 4000);
    } else {
      setReqScanNotice({
        text: `No requisition, PO, style, MRN, or roll matched "${clean}".`,
        type: 'error'
      });
      setTimeout(() => setReqScanNotice(null), 4500);
    }
  };

  const handleOpenInwardForRequisition = (order: Order) => {
    if (!user.roles?.includes('STORE') && !user.roles?.includes('ADMIN')) {
      setPermissionAlertOpen(true);
      return;
    }
    const snap = computeStoreRequisitionSnapshot(order, rolls, plans, trimsList);
    const suggestedYards = quickYards.trim() || getSuggestedFabricYardsForOrder(snap);

    setShowReqCameraScanner(false);
    setShowReqScannerModal(false);
    setSelectedOrderIdForInward(order.id);
    setStyleCode(order.styleCode);
    setRollSampleType(order.sampleType || '');
    setCustomRollSampleType('');
    setYards(suggestedYards);
    if (quickWidth.trim()) setWidth(quickWidth.trim());
    if (quickSupplierRollNo.trim()) setSupplierRollNo(quickSupplierRollNo.trim());
    if (quickRackLocation.trim()) setRackLocation(quickRackLocation.trim());
    setShowAddForm(true);
  };

  const handleQuickAddRollFromScan = async (e: React.FormEvent, order: Order) => {
    e.preventDefault();
    if (!user.roles?.includes('STORE') && !user.roles?.includes('ADMIN')) {
      setPermissionAlertOpen(true);
      return;
    }
    const hasActiveRequisition = orders.some(
      o => o.styleCode.trim().toLowerCase() === order.styleCode.trim().toLowerCase() && o.status !== 'CANCELLED'
    );
    if (!hasActiveRequisition) {
      setReqScanNotice({
        text: `Cannot receive roll: No active Merchandiser requisition exists for main style "${order.styleCode}".`,
        type: 'error'
      });
      return;
    }
    const parsedYards = Number(quickYards);
    const parsedWidth = Number(quickWidth);
    if (!Number.isFinite(parsedYards) || parsedYards <= 0 || !Number.isFinite(parsedWidth) || parsedWidth <= 0) {
      setReqScanNotice({
        text: 'Please enter valid Fabric Yards and Web Width (Inches).',
        type: 'error'
      });
      return;
    }

    const generatedFactoryId = generateUniqueFactoryRollNo(order.styleCode, String(parsedWidth), rolls);
    const newRollPayload = {
      styleCode: order.styleCode,
      orderId: order.id,
      sampleType: order.sampleType || 'Standard Sample',
      supplierRollNo: quickSupplierRollNo.trim(),
      factoryRollNo: generatedFactoryId,
      rackLocation: quickRackLocation.trim(),
      currentYards: parsedYards,
      originalYards: parsedYards,
      width: parsedWidth,
      status: 'AVAILABLE' as const,
      isShared: Boolean(quickIsShared),
      receivedAt: new Date().toISOString(),
    };

    setIsSavingQuickRoll(true);
    try {
      const docRef = createAutoDocRef('rolls');
      const writeRes = await commitQueuedWrite(setDoc(docRef, newRollPayload));
      const createdRoll = { id: docRef.id, ...newRollPayload } as Roll;
      setLastQuickAddedRoll(createdRoll);
      setQuickSupplierRollNo('');
      setQuickIsShared(false);
      const updatedSnap = computeStoreRequisitionSnapshot(order, [createdRoll, ...rolls], plans, trimsList);
      setQuickYards(
        updatedSnap.shortfallYards !== null && updatedSnap.shortfallYards > 0
          ? String(updatedSnap.shortfallYards)
          : ''
      );
      setReqScanNotice({
        text: `Saved ${generatedFactoryId} (${parsedYards.toFixed(2)} Yds) for ${order.styleCode}.${writeRes.queuedOffline ? ' (Offline — Pending Sync)' : ''}`,
        type: 'success'
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'rolls');
    } finally {
      setIsSavingQuickRoll(false);
    }
  };

  const handleExportCSV = () => {
    const filteredRollsList = rolls.filter(r => {
      const matchesSearch = r.factoryRollNo.toLowerCase().includes(searchTerm.toLowerCase()) ||
                            (r.styleCode || '').toLowerCase().includes(searchTerm.toLowerCase());
      let matchesFilter = filterType === 'ALL';
      if (filterType === 'AVAILABLE') matchesFilter = r.status === 'AVAILABLE';
      if (filterType === 'UNPLANNED') matchesFilter = r.status === 'ISSUED' && !plans.some(p => p.rollIds.includes(r.id));
      if (filterType === 'PLANNED') matchesFilter = r.status === 'ISSUED' && plans.some(p => p.rollIds.includes(r.id) && p.status === 'PLANNED');
      if (filterType === 'ACTIVE') matchesFilter = r.status === 'ISSUED' && plans.some(p => p.rollIds.includes(r.id) && p.status === 'IN_PROGRESS');
      if (filterType === 'REMNANT') matchesFilter = r.status === 'REMNANT' || !!r.parentRollId;
      if (filterType === 'CUT') matchesFilter = r.status === 'CUT';
      
      return matchesSearch && matchesFilter;
    });

    const headers = [
      'Sl',
      'Status',
      'Factory Roll ID',
      'Style Code',
      'Sample Type',
      'Supplier Roll No',
      'Current Yards',
      'Original Yards',
      'Width (Inches)',
      'Inward Date'
    ];

    const rows = filteredRollsList.map((roll, index) => [
      index + 1,
      roll.status,
      roll.factoryRollNo,
      roll.styleCode || 'N/A',
      roll.sampleType || 'N/A',
      roll.supplierRollNo || 'N/A',
      roll.currentYards.toFixed(2),
      (roll.originalYards || roll.currentYards).toFixed(2),
      `${roll.width}"`,
      roll.receivedAt ? new Date(roll.receivedAt).toLocaleString() : 'N/A'
    ]);

    const csvContent = "\uFEFF" + [
      headers.join(','),
      ...rows.map(e => e.map(val => `"${String(val).replace(/"/g, '""')}"`).join(","))
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Fabric_Inventory_${filterType}_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleExportPDF = () => {
    const filteredRollsList = rolls.filter(r => {
      const matchesSearch = r.factoryRollNo.toLowerCase().includes(searchTerm.toLowerCase()) ||
                            (r.styleCode || '').toLowerCase().includes(searchTerm.toLowerCase());
      let matchesFilter = filterType === 'ALL';
      if (filterType === 'AVAILABLE') matchesFilter = r.status === 'AVAILABLE';
      if (filterType === 'UNPLANNED') matchesFilter = r.status === 'ISSUED' && !plans.some(p => p.rollIds.includes(r.id));
      if (filterType === 'PLANNED') matchesFilter = r.status === 'ISSUED' && plans.some(p => p.rollIds.includes(r.id) && p.status === 'PLANNED');
      if (filterType === 'ACTIVE') matchesFilter = r.status === 'ISSUED' && plans.some(p => p.rollIds.includes(r.id) && p.status === 'IN_PROGRESS');
      if (filterType === 'REMNANT') matchesFilter = r.status === 'REMNANT' || !!r.parentRollId;
      if (filterType === 'CUT') matchesFilter = r.status === 'CUT';
      
      return matchesSearch && matchesFilter;
    });

    const doc = new jsPDF({ orientation: 'landscape' });

    doc.setFontSize(16);
    doc.setTextColor(15, 23, 42); 
    doc.text('FABRIC INVENTORY REPORT', 14, 20);

    doc.setFontSize(10);
    doc.setTextColor(100, 116, 139);
    doc.text(`Filter Mode: ${filterType} | Created Date: ${new Date().toLocaleString()}`, 14, 27);
    doc.text(`Matched Inventory Items: ${filteredRollsList.length}`, 14, 32);

    const tableHeaders = [[
      'Sl',
      'Status',
      'Factory Roll ID',
      'Style Code',
      'Sample Type',
      'Supplier Roll No',
      'Current Yds',
      'Original Yds',
      'Width',
      'Inward Date/Time'
    ]];

    const tableRows = filteredRollsList.map((roll, index) => [
      index + 1,
      roll.status.toUpperCase(),
      roll.factoryRollNo,
      roll.styleCode || 'N/A',
      roll.sampleType || 'N/A',
      roll.supplierRollNo || 'N/A',
      roll.currentYards.toFixed(2),
      (roll.originalYards || roll.currentYards).toFixed(2),
      `${roll.width}"`,
      roll.receivedAt 
        ? new Date(roll.receivedAt).toLocaleDateString([], { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' }) 
        : 'N/A'
    ]);

    autoTable(doc, {
      startY: 38,
      head: tableHeaders,
      body: tableRows,
      theme: 'striped',
      headStyles: { fillColor: [15, 23, 42], fontStyle: 'bold', fontSize: 9 },
      bodyStyles: { fontSize: 8, textColor: [30, 41, 59] },
      columnStyles: {
        0: { cellWidth: 10 },
        1: { cellWidth: 20 },
        2: { cellWidth: 50 },
        3: { cellWidth: 30 },
        4: { cellWidth: 40 },
        5: { cellWidth: 30 },
        6: { cellWidth: 25 },
        7: { cellWidth: 25 },
        8: { cellWidth: 20 },
        9: { cellWidth: 35 },
      },
      didDrawPage: (data) => {
        const pageCount = data.pageNumber;
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();
        doc.setFontSize(8);
        doc.setTextColor(148, 163, 184);
        doc.text(`Page ${pageCount}`, pageWidth - 25, pageHeight - 10);
      }
    });

    const fileSuffix = `${filterType.toLowerCase()}_${new Date().toISOString().split('T')[0]}`;
    doc.save(`Fabric_Inventory_${fileSuffix}.pdf`);
  };

  const handleAddRoll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!factoryRollNo || !yards || !width) return;

    if (!rollSampleType) {
      alert("Missing Selection: Please choose a Sample Type aligned with the style.");
      return;
    }

    if (rollSampleType === 'Custom' && !customRollSampleType.trim()) {
      alert("Missing Value: Please specify the custom sample name.");
      return;
    }

    const hasEditPermission = user.roles?.includes('STORE') || user.roles?.includes('ADMIN');
    if (!hasEditPermission) {
      alert("Permission Denied: You do not have permission to add fabric rolls.");
      return;
    }

    // Merchandiser-request rule: main style must have an existing active requisition
    const hasMainStyleRequisition = orders.some(
      o => (o.styleCode || '').trim().toLowerCase() === styleCode.trim().toLowerCase() && o.status !== 'CANCELLED'
    );
    if (!hasMainStyleRequisition) {
      alert(`Requisition Required: A roll cannot be received without an existing Merchandiser requisition for main style "${styleCode}".`);
      return;
    }

    // Check for uniqueness
    const isDuplicate = rolls.some(r => r.factoryRollNo === factoryRollNo.trim());
    if (isDuplicate) {
      alert(`Duplicate ID Error: A roll with Factory ID "${factoryRollNo}" already exists in the system.`);
      return;
    }

    const matchedOrderForSave =
      (selectedOrderIdForInward && orders.find(o => o.id === selectedOrderIdForInward && o.styleCode === styleCode)) ||
      orders.find(
        o =>
          o.styleCode === styleCode &&
          (!rollSampleType || (o.sampleType || '').toLowerCase() === rollSampleType.toLowerCase())
      );

    const newRoll = {
      styleCode,
      ...(matchedOrderForSave ? { orderId: matchedOrderForSave.id } : {}),
      sampleType: rollSampleType === 'Custom' ? customRollSampleType.trim() : rollSampleType,
      supplierRollNo,
      factoryRollNo,
      rackLocation: rackLocation.trim(),
      currentYards: Number(yards),
      originalYards: Number(yards),
      width: Number(width),
      status: 'AVAILABLE',
      isShared: Boolean(isSharedRoll),
      receivedAt: new Date().toISOString(),
    };

    try {
      const docRef = createAutoDocRef('rolls');
      const writeRes = await commitQueuedWrite(setDoc(docRef, newRoll));
      setShowAddForm(false);
      // Reset form
      setSelectedOrderIdForInward('');
      setStyleCode('');
      setRollSampleType('');
      setCustomRollSampleType('');
      setSupplierRollNo('');
      setFactoryRollNo('');
      setRackLocation('');
      setYards('');
      setWidth('');
      setIsSharedRoll(false);

      if (writeRes.queuedOffline || !isOnline()) {
        setInventoryNotice({
          type: 'success',
          text: `Saved roll ${newRoll.factoryRollNo} locally (Pending Sync). It will sync automatically when reconnected.`
        });
      }
      
      // Auto open QR code print modal for the newly added roll!
      setQrCodePrintRoll({ id: docRef.id, ...newRoll } as unknown as Roll);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'rolls');
    }
  };

  const isJustEntered = (receivedAt: string) => {
    if (!receivedAt) return false;
    const receivedTime = new Date(receivedAt).getTime();
    const now = new Date().getTime();
    return now - receivedTime < 15 * 60 * 1000; // 15 mins (900000 ms)
  };

  const handleEditClick = (roll: Roll) => {
    const hasEditPermission = user.roles?.includes('STORE') || user.roles?.includes('ADMIN');
    if (!hasEditPermission) {
      setPermissionAlertOpen(true);
      return;
    }
    
    setEditingRoll(roll);
    setEditStyleCode(roll.styleCode || '');
    if (roll.sampleType) {
      if (PRESET_SAMPLE_TYPES.filter(t => t !== 'Custom').includes(roll.sampleType)) {
        setEditSampleType(roll.sampleType);
        setEditCustomSampleType('');
      } else {
        setEditSampleType('Custom');
        setEditCustomSampleType(roll.sampleType);
      }
    } else {
      setEditSampleType('');
      setEditCustomSampleType('');
    }
    setEditSupplierRollNo(roll.supplierRollNo || '');
    setEditYards(String(roll.currentYards));
    setEditOriginalYards(String(roll.originalYards || roll.currentYards));
    setEditWidth(String(roll.width));
    setEditFactoryRollNo(roll.factoryRollNo);
    setEditRackLocation(roll.rackLocation || '');
    setEditIsShared(Boolean(roll.isShared));
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRoll) return;

    const hasEditPermission = user.roles?.includes('STORE') || user.roles?.includes('ADMIN');
    if (!hasEditPermission) {
      alert("Permission Denied: You do not have permission to edit fabric rolls.");
      return;
    }

    if (!editFactoryRollNo || !editYards || !editWidth) {
      alert("Please fill in all required fields.");
      return;
    }

    if (!editSampleType) {
      alert("Missing Selection: Please choose a Sample Type.");
      return;
    }

    if (editSampleType === 'Custom' && !editCustomSampleType.trim()) {
      alert("Missing Value: Please specify the custom sample name.");
      return;
    }

    // Check for uniqueness
    if (editFactoryRollNo.trim() !== editingRoll.factoryRollNo) {
      const isDuplicate = rolls.some(r => r.id !== editingRoll.id && r.factoryRollNo === editFactoryRollNo.trim());
      if (isDuplicate) {
        alert(`Duplicate ID Error: A roll with Factory ID "${editFactoryRollNo}" already exists in the system.`);
        return;
      }
    }

    setIsSavingEdit(true);
    try {
      await commitQueuedWrite(
        updateDoc(doc(db, 'rolls', editingRoll.id), {
          styleCode: editStyleCode,
          sampleType: editSampleType === 'Custom' ? editCustomSampleType.trim() : editSampleType,
          supplierRollNo: editSupplierRollNo,
          factoryRollNo: editFactoryRollNo,
          rackLocation: editRackLocation.trim(),
          currentYards: Number(editYards),
          originalYards: Number(editOriginalYards),
          width: Number(editWidth),
          isShared: Boolean(editIsShared),
        })
      );
      setEditingRoll(null);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `rolls/${editingRoll.id}`);
    } finally {
      setIsSavingEdit(false);
    }
  };

  const issueRoll = async (rollId: string) => {
    try {
      await commitQueuedWrite(updateDoc(doc(db, 'rolls', rollId), { status: 'ISSUED' }));
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `rolls/${rollId}`);
    }
  };

  const handleConfirmDeleteRoll = async () => {
    if (!deletingRoll) return;
    if (!hasEditPermission) {
      setDeletingRoll(null);
      setPermissionAlertOpen(true);
      return;
    }

    setIsDeletingRoll(true);
    try {
      await commitQueuedWrite(deleteDoc(doc(db, 'rolls', deletingRoll.id)));
      setInventoryNotice({
        type: 'success',
        text: `Deleted roll ${deletingRoll.factoryRollNo} (${deletingRoll.styleCode || 'N/A'}) from Store Inventory.`
      });
      setDeletingRoll(null);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `rolls/${deletingRoll.id}`);
    } finally {
      setIsDeletingRoll(false);
    }
  };

  const orphanedRolls = React.useMemo(
    () => (loading ? [] : findOrphanedRolls(orders, plans, rolls)),
    [loading, orders, plans, rolls]
  );

  const handleCleanOrphanedRolls = async () => {
    if (!hasEditPermission || orphanedRolls.length === 0) return;
    setIsCleaningOrphans(true);
    try {
      for (let i = 0; i < orphanedRolls.length; i += 400) {
        const chunk = orphanedRolls.slice(i, i + 400);
        const batch = writeBatch(db);
        chunk.forEach((r) => batch.delete(doc(db, 'rolls', r.id)));
        await commitQueuedWrite(batch.commit());
      }
      setInventoryNotice({
        type: 'success',
        text: `Removed ${orphanedRolls.length} orphaned roll(s) from Store Inventory.`
      });
      setConfirmCleanOrphans(false);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, 'rolls');
    } finally {
      setIsCleaningOrphans(false);
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'AVAILABLE': return 'bg-emerald-100 text-emerald-700 border-emerald-200';
      case 'ISSUED': return 'bg-blue-100 text-blue-700 border-blue-200';
      case 'CUT': return 'bg-slate-100 text-slate-700 border-slate-200';
      case 'REMNANT': return 'bg-amber-100 text-amber-700 border-amber-200';
      default: return 'bg-slate-100 text-slate-700';
    }
  };

  const stats = [
    { id: 'ALL', label: 'Total Inventory', value: rolls.length, icon: Package },
    { id: 'AVAILABLE', label: 'Pure Available', value: rolls.filter(r => r.status === 'AVAILABLE').length, icon: Package, color: 'text-emerald-500' },
    { 
      id: 'UNPLANNED',
      label: 'Unplanned/Issued', 
      value: rolls.filter(r => r.status === 'ISSUED' && !plans.some(p => p.rollIds.includes(r.id))).length, 
      icon: RefreshCcw, 
      color: 'text-rose-500' 
    },
    { 
      id: 'PLANNED',
      label: 'Planned', 
      value: rolls.filter(r => r.status === 'ISSUED' && plans.some(p => p.rollIds.includes(r.id) && p.status === 'PLANNED')).length, 
      icon: LayoutDashboard, 
      color: 'text-amber-500' 
    },
    { 
      id: 'ACTIVE',
      label: 'Active (On Floor)', 
      value: rolls.filter(r => r.status === 'ISSUED' && plans.some(p => p.rollIds.includes(r.id) && p.status === 'IN_PROGRESS')).length, 
      icon: Scissors, 
      color: 'text-blue-500' 
    },
    { id: 'CUT', label: 'Total Cut/Comp', value: rolls.filter(r => r.status === 'CUT').length, icon: CheckCircle2, color: 'text-slate-400' },
  ];

  const hasEditPermission = user.roles?.includes('STORE') || user.roles?.includes('ADMIN');

  return (
    <div className="space-y-6 sm:space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">Material Inventory</h2>
            {!hasEditPermission && (
              <span className="px-2 py-0.5 bg-rose-50 border border-rose-200 rounded text-[9px] font-black uppercase tracking-wider text-rose-600 font-mono flex items-center gap-1">
                <Lock size={10} /> View Only
              </span>
            )}
          </div>
          <p className="text-slate-500 text-xs sm:text-sm">Real-time tracking of physical fabric rolls and storage logistics.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => {
              setShowReqScannerModal(true);
              setShowReqCameraScanner(true);
              setTimeout(() => reqScanInputRef.current?.focus(), 120);
            }}
            className="flex-1 sm:flex-initial justify-center px-4 py-2.5 rounded-lg font-bold text-xs uppercase tracking-widest flex items-center gap-2 border bg-white hover:bg-slate-50 text-slate-800 border-slate-300 transition-all cursor-pointer whitespace-nowrap shrink-0"
          >
            <ScanLine size={15} />
            <span>Scan Requisition</span>
          </button>

          <button 
            onClick={() => {
              if (!hasEditPermission) {
                setPermissionAlertOpen(true);
                return;
              }
              setSelectedOrderIdForInward('');
              setShowAddForm(true);
            }}
            disabled={!hasEditPermission}
            className={`flex-1 sm:flex-initial justify-center px-5 py-2.5 rounded-lg font-bold text-xs uppercase tracking-widest flex items-center gap-2 transition-all shadow-md active:scale-95 whitespace-nowrap shrink-0 ${
              hasEditPermission 
                ? 'bg-brand-accent hover:bg-slate-900 text-white cursor-pointer'
                : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed shadow-none'
            }`}
          >
            {hasEditPermission ? <Plus size={16} /> : <Lock size={14} />}
            Inward Bulk Rolls
          </button>
        </div>
      </div>

      {inventoryNotice && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-semibold ${
            inventoryNotice.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{inventoryNotice.text}</span>
          <button
            type="button"
            onClick={() => setInventoryNotice(null)}
            className="p-1 rounded-lg hover:bg-black/5 cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {hasEditPermission && orphanedRolls.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-xs">
          <div>
            <span className="font-bold">
              {orphanedRolls.length} roll{orphanedRolls.length === 1 ? '' : 's'}
            </span>{' '}
            belong to deleted or unlisted styles with no active Merchandiser order.
          </div>
          <button
            type="button"
            onClick={() => setConfirmCleanOrphans(true)}
            className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <Trash2 size={13} />
            <span>Remove Orphaned Inventory</span>
          </button>
        </div>
      )}

      {/* Requisition Scanner & Store Snapshot Modal (opened only via Scan Requisition button) */}
      <AnimatePresence>
        {showReqScannerModal && (
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs z-50 flex items-start justify-center p-2.5 sm:p-4 overflow-y-auto">
            <motion.div
              initial={{ scale: 0.97, opacity: 0, y: 8 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.97, opacity: 0, y: 8 }}
              className="bg-white rounded-xl p-4 sm:p-6 max-w-4xl w-full border border-slate-200 shadow-2xl space-y-5 my-2 sm:my-8 max-h-[92dvh] overflow-y-auto"
            >
              <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200">
                <div>
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <QrCode size={18} className="text-brand-accent" />
                    Scan Requisition
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Scan QR/barcode or enter Ref #, PO #, Style Code, Batch MRN, or Roll ID.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowReqCameraScanner(false);
                    setShowReqScannerModal(false);
                  }}
                  className="text-slate-400 hover:text-slate-700 p-1.5 hover:bg-slate-100 rounded-lg cursor-pointer"
                  aria-label="Close Requisition Scanner"
                >
                  <X size={18} />
                </button>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  resolveRequisitionScan(reqScanInput, false);
                }}
                className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
              >
                <div className="relative flex-1">
                  <ScanLine className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                  <input
                    ref={reqScanInputRef}
                    type="text"
                    value={reqScanInput}
                    onChange={(e) => setReqScanInput(e.target.value)}
                    placeholder="Scan or type Ref #, PO #, Style, MRN, or Roll ID..."
                    className="w-full pl-9 pr-3 py-2.5 bg-slate-50 focus:bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-900 outline-none focus:border-brand-accent"
                  />
                </div>
                <button
                  type="submit"
                  className="px-4 py-2.5 bg-slate-900 hover:bg-brand-accent text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  Lookup
                </button>
                <button
                  type="button"
                  onClick={() => setShowReqCameraScanner(prev => !prev)}
                  className="px-3.5 py-2.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {showReqCameraScanner ? <CameraOff size={14} /> : <Camera size={14} />}
                  <span>{showReqCameraScanner ? 'Stop Camera' : 'Camera Scan'}</span>
                </button>
              </form>

              {reqScanNotice && (
                <div
                  className={`px-3.5 py-2.5 rounded-lg border text-xs font-medium flex items-center justify-between ${
                    reqScanNotice.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  <span>{reqScanNotice.text}</span>
                  <button
                    type="button"
                    onClick={() => setReqScanNotice(null)}
                    className="text-current opacity-70 hover:opacity-100 cursor-pointer"
                  >
                    <X size={14} />
                  </button>
                </div>
              )}

              {showReqCameraScanner && (
                <div className="max-w-md mx-auto p-2 bg-slate-50 rounded-xl border border-slate-200">
                  <QRCodeCameraScanner
                    active={showReqScannerModal && showReqCameraScanner}
                    onScanSuccess={(decoded) => resolveRequisitionScan(decoded, true)}
                    onScanError={() => {}}
                  />
                </div>
              )}

              {scannedReqResult && (() => {
                const snapshot = computeStoreRequisitionSnapshot(
                  scannedReqResult.order,
                  rolls,
                  plans,
                  trimsList
                );
                const ord = snapshot.order;
                const sizeText = ord.sizeBreakdown
                  ? Object.entries(ord.sizeBreakdown)
                      .filter(([, q]) => Number(q) > 0)
                      .map(([s, q]) => `${s}: ${q}`)
                      .join(' · ')
                  : '';

                return (
                  <div className="border-t border-slate-200 pt-4 space-y-4">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-900">
                          <span className="font-mono">{ord.styleCode}</span>
                          {ord.referenceNumber && (
                            <>
                              <span className="text-slate-300">·</span>
                              <span className="font-mono text-indigo-700">{ord.referenceNumber}</span>
                            </>
                          )}
                          <span className="text-slate-300">·</span>
                          <span>{ord.sampleType || 'Standard Sample'}</span>
                          {ord.status === 'CANCELLED' && (
                            <span className="text-rose-700 text-xs font-semibold">(Cancelled)</span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5">
                          Buyer: <span className="font-semibold text-slate-800">{ord.buyer}</span>
                          {ord.kam ? ` · KAM: ${ord.kam}` : ''}
                          {` · PO: ${ord.poNumber}`}
                          {` · Master: ${ord.allocatedMaster || 'Unallocated'}`}
                          {ord.deliveryDate ? ` · Delivery: ${new Date(ord.deliveryDate).toLocaleDateString()}` : ''}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setSearchTerm(ord.styleCode);
                            setShowReqCameraScanner(false);
                            setShowReqScannerModal(false);
                          }}
                          className="px-3 py-1.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap"
                        >
                          Filter Table to Style
                        </button>
                        {hasEditPermission && (
                          <button
                            type="button"
                            onClick={() => handleOpenInwardForRequisition(ord)}
                            className="px-3.5 py-1.5 bg-brand-accent hover:bg-slate-900 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Plus size={14} />
                            <span>Inward Roll for This Requisition</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {scannedReqResult.relatedOrdersForStyle.length > 1 && (
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                        <span className="font-semibold text-slate-500">Requisitions for {ord.styleCode}:</span>
                        {scannedReqResult.relatedOrdersForStyle.map(rel => (
                          <button
                            key={rel.id}
                            type="button"
                            onClick={() => {
                              setScannedReqResult({
                                order: rel,
                                matchedBy: scannedReqResult.matchedBy,
                                relatedOrdersForStyle: scannedReqResult.relatedOrdersForStyle
                              });
                              applyScannedOrderDefaults(rel);
                            }}
                            className={`px-2.5 py-1 rounded-md border text-xs font-mono cursor-pointer transition-colors ${
                              rel.id === ord.id
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {rel.referenceNumber || rel.poNumber} ({rel.sampleType || 'Sample'})
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70">
                        <p className="text-[11px] font-semibold text-slate-500">Fabric Spec &amp; Order Qty</p>
                        <p className="text-sm font-bold text-slate-900 mt-1">
                          {ord.fabricType || 'N/A'}
                        </p>
                        <p className="text-xs font-mono tabular-nums text-slate-600 mt-1">
                          Target: {ord.targetQty.toLocaleString()} PCS · {ord.washType === 'NON-WASH' ? 'Non-Wash' : 'Wash'}
                        </p>
                        {sizeText && (
                          <p className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
                            {sizeText}
                          </p>
                        )}
                      </div>

                      <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70">
                        <p className="text-[11px] font-semibold text-slate-500">CAD Fabric Required</p>
                        <p className="text-lg font-mono tabular-nums font-bold text-slate-900 mt-1">
                          {snapshot.cadTotalYards !== null ? `${snapshot.cadTotalYards} Yds` : 'CAD Pending'}
                        </p>
                        <p className="text-xs font-mono tabular-nums text-slate-600 mt-1">
                          {snapshot.cadYdsPerDzn !== null
                            ? `${snapshot.cadYdsPerDzn} Yds/Dzn`
                            : 'Awaiting CAD submission'}
                        </p>
                        {ord.consumptionRemarks && (
                          <p className="text-[11px] text-slate-500 mt-1 truncate" title={ord.consumptionRemarks}>
                            {ord.consumptionRemarks}
                          </p>
                        )}
                      </div>

                      <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70">
                        <p className="text-[11px] font-semibold text-slate-500">Store Stock Balance</p>
                        <p className="text-lg font-mono tabular-nums font-bold text-slate-900 mt-1">
                          {snapshot.totalAvailableYards} Yds Avail
                        </p>
                        <p className="text-xs font-mono tabular-nums text-slate-600 mt-1">
                          Recv: {snapshot.totalReceivedYards} Yds · Bal: {snapshot.totalCurrentBalanceYards} Yds
                        </p>
                        <p className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
                          {snapshot.rollCounts.total} rolls ({snapshot.rollCounts.available} avail · {snapshot.rollCounts.issued} issued · {snapshot.rollCounts.cut} cut)
                        </p>
                      </div>

                      <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70">
                        <p className="text-[11px] font-semibold text-slate-500">Fabric Shortfall &amp; Trims</p>
                        <p
                          className={`text-lg font-mono tabular-nums font-bold mt-1 ${
                            snapshot.shortfallYards === null
                              ? 'text-slate-500'
                              : snapshot.shortfallYards > 0
                                ? 'text-rose-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          {snapshot.shortfallYards === null
                            ? '—'
                            : snapshot.shortfallYards > 0
                              ? `Need ${snapshot.shortfallYards} Yds`
                              : `Covered (+${Math.abs(snapshot.shortfallYards)} Yds)`}
                        </p>
                        <p className="text-xs text-slate-600 mt-1">
                          Trims:{' '}
                          <span className="font-semibold text-slate-800">
                            {snapshot.trimsReadyCount !== null
                              ? `${snapshot.trimsReadyCount}/4 Ready`
                              : 'Not logged'}
                          </span>
                          {snapshot.missingTrims.length > 0 && snapshot.trimsReadyCount !== null
                            ? ` (Need: ${snapshot.missingTrims.join(', ')})`
                            : ''}
                        </p>
                        <p className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
                          Cut Plans: {snapshot.activeBatchesCount} ({snapshot.totalPlannedPcs} pcs)
                        </p>
                      </div>
                    </div>

                    {ord.notes && (
                      <p className="text-xs text-slate-600 bg-slate-50 px-3.5 py-2 rounded-lg border border-slate-200">
                        <span className="font-semibold text-slate-800">Requisition Notes:</span> {ord.notes}
                      </p>
                    )}

                    {/* Quick Inward Fabric Yards Form right after scanning */}
                    {hasEditPermission && (
                      <form
                        onSubmit={(e) => handleQuickAddRollFromScan(e, ord)}
                        className="p-4 rounded-lg border border-slate-200 bg-slate-50 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-xs font-bold text-slate-900">
                              Fill Fabric Yards for {ord.styleCode} ({ord.referenceNumber || ord.poNumber})
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {snapshot.shortfallYards !== null && snapshot.shortfallYards > 0
                                ? `Pre-filled with remaining CAD requirement (${snapshot.shortfallYards} Yds) — adjust to actual roll yardage.`
                                : 'Enter received roll Fabric Yards and Web Width to add directly to Store.'}
                            </p>
                          </div>
                          {lastQuickAddedRoll && (
                            <button
                              type="button"
                              onClick={() => setQrCodePrintRoll(lastQuickAddedRoll)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 rounded-lg text-xs font-semibold cursor-pointer"
                            >
                              <Printer size={13} />
                              <span>Print QR: {lastQuickAddedRoll.factoryRollNo}</span>
                            </button>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Fabric Yards *
                            </label>
                            <input
                              required
                              type="number"
                              step="0.01"
                              min="0.01"
                              value={quickYards}
                              onChange={(e) => setQuickYards(e.target.value)}
                              placeholder="e.g. 120.00"
                              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono font-bold text-slate-900 outline-none focus:border-brand-accent"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Web Width (In) *
                            </label>
                            <input
                              required
                              type="number"
                              step="0.1"
                              min="1"
                              value={quickWidth}
                              onChange={(e) => setQuickWidth(e.target.value)}
                              placeholder="e.g. 58"
                              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-900 outline-none focus:border-brand-accent"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Supplier Roll No
                            </label>
                            <input
                              type="text"
                              value={quickSupplierRollNo}
                              onChange={(e) => setQuickSupplierRollNo(e.target.value)}
                              placeholder="SUP-001"
                              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-900 outline-none focus:border-brand-accent"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Rack Location
                            </label>
                            <input
                              type="text"
                              value={quickRackLocation}
                              onChange={(e) => setQuickRackLocation(e.target.value)}
                              placeholder="Rack A-1"
                              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-900 outline-none focus:border-brand-accent"
                            />
                          </div>
                          <button
                            type="submit"
                            disabled={isSavingQuickRoll}
                            className="px-4 py-2 bg-slate-900 hover:bg-brand-accent disabled:opacity-50 text-white rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Plus size={14} />
                            <span>{isSavingQuickRoll ? 'Saving...' : 'Save Fabric Roll'}</span>
                          </button>
                        </div>
                        <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none pt-1">
                          <input
                            type="checkbox"
                            checked={quickIsShared}
                            onChange={(e) => setQuickIsShared(e.target.checked)}
                            className="w-4 h-4 rounded border-slate-300 text-brand-accent focus:ring-brand-accent cursor-pointer"
                          />
                          <span>Shared roll (usable across multiple styles)</span>
                        </label>
                      </form>
                    )}

                    <div className="overflow-x-auto border border-slate-200 rounded-lg">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                            <th className="py-2.5 px-3">Factory Roll ID</th>
                            <th className="py-2.5 px-3">Supplier Roll No</th>
                            <th className="py-2.5 px-3">Status</th>
                            <th className="py-2.5 px-3 text-right">Current / Original</th>
                            <th className="py-2.5 px-3 text-center">Width</th>
                            <th className="py-2.5 px-3">Rack Location</th>
                            <th className="py-2.5 px-3 text-right">QR Label</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 bg-white">
                          {snapshot.matchedRolls.length === 0 ? (
                            <tr>
                              <td colSpan={7} className="py-5 px-3 text-center text-slate-500">
                                No physical rolls received yet for {ord.styleCode} ({ord.sampleType || 'this requisition'}).
                                {snapshot.otherSampleRolls.length > 0
                                  ? ` (${snapshot.otherSampleRolls.length} roll(s) exist on other sample types for ${ord.styleCode}.)`
                                  : ''}
                              </td>
                            </tr>
                          ) : (
                            snapshot.matchedRolls.map(r => (
                              <tr key={r.id} className="hover:bg-slate-50">
                                <td className="py-2 px-3 font-mono font-bold text-slate-900">
                                  {r.factoryRollNo}
                                </td>
                                <td className="py-2 px-3 font-mono text-slate-600">
                                  {r.supplierRollNo || '—'}
                                </td>
                                <td className="py-2 px-3 font-semibold text-slate-700">{r.status}</td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900">
                                  {Number(r.currentYards || 0).toFixed(2)} /{' '}
                                  {Number(r.originalYards || r.currentYards || 0).toFixed(2)} Yds
                                </td>
                                <td className="py-2 px-3 text-center font-mono text-slate-700">
                                  {r.width}&quot;
                                </td>
                                <td className="py-2 px-3 font-mono text-slate-600">
                                  {r.rackLocation || '—'}
                                </td>
                                <td className="py-2 px-3 text-right">
                                  <button
                                    type="button"
                                    onClick={() => setQrCodePrintRoll(r)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-[11px] font-semibold cursor-pointer"
                                  >
                                    <QrCode size={12} />
                                    <span>Print</span>
                                  </button>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showAddForm && (
          <motion.div 
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98 }}
            className="professional-card border-brand-accent/20 bg-slate-50/50"
          >
            <h3 className="text-[10px] font-bold text-brand-accent uppercase tracking-widest mb-6 flex items-center gap-2">
              <Warehouse size={14} /> Roll Specification Entry
            </h3>
             <form onSubmit={handleAddRoll} className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="space-y-1.5">
                <label className="data-label">Style Reference</label>
                <div className="relative">
                  <select 
                    required
                    value={styleCode}
                    onChange={e => {
                      setStyleCode(e.target.value);
                      // Clear sample selection to let user choose by their own
                      setRollSampleType('');
                      setCustomRollSampleType('');
                    }}
                    className="w-full bg-white border border-slate-200 rounded-lg px-4 py-2.5 text-sm font-bold focus:ring-2 focus:ring-brand-accent outline-none appearance-none"
                  >
                    <option value="">Select Reference</option>
                    {[...new Set(orders.map(o => o.styleCode))].map(style => (
                      <option key={style} value={style}>{style}</option>
                    ))}
                  </select>
                  <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={14} />
                </div>
                {styleCode && (
                  <p className="text-[9px] text-slate-400 font-bold uppercase mt-1">
                    Matched Vendor Docs Required
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="data-label">Sample Type</label>
                <div className="relative">
                  <select 
                    required
                    value={rollSampleType}
                    onChange={e => {
                      setRollSampleType(e.target.value);
                      setCustomRollSampleType('');
                    }}
                    className="w-full bg-white border border-slate-200 rounded-lg px-4 py-2.5 text-sm font-bold focus:ring-2 focus:ring-brand-accent outline-none appearance-none cursor-pointer pr-10"
                  >
                    <option value="">
                      {!styleCode 
                        ? "-- Select Style First --" 
                        : "-- Choose Sample Type --"}
                    </option>
                    {styleCode && (() => {
                      const matchingTypes = [...new Set(orders.filter(o => o.styleCode === styleCode).map(o => o.sampleType).filter(Boolean))];
                      const options = matchingTypes.length > 0 ? matchingTypes : PRESET_SAMPLE_TYPES;
                      return options.map(type => (
                        <option key={`match-${type}`} value={type}>{type}</option>
                      ));
                    })()}
                  </select>
                  <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={14} />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="data-label">Supplier ID (Roll No)</label>
                <input 
                  value={supplierRollNo}
                  onChange={e => setSupplierRollNo(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-lg px-4 py-2.5 text-sm font-mono focus:ring-2 focus:ring-brand-accent outline-none"
                  placeholder="SUP-001"
                />
              </div>

              <div className="space-y-1.5">
                <label className="data-label">Auto-Generated Factory ID</label>
                <input 
                  required
                  readOnly
                  value={factoryRollNo}
                  className="w-full bg-slate-100 border border-slate-200 rounded-lg px-4 py-2.5 text-[10px] font-mono font-bold text-slate-500 cursor-not-allowed outline-none"
                  placeholder="System Generated..."
                />
              </div>
              <div className="space-y-1.5">
                <label className="data-label">Certified Yardage</label>
                <input 
                  required
                  type="number"
                  step="0.01"
                  value={yards}
                  onChange={e => setYards(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-lg px-4 py-2.5 text-sm font-mono focus:ring-2 focus:ring-brand-accent outline-none font-bold"
                  placeholder="100.00"
                />
              </div>
              <div className="space-y-1.5">
                <label className="data-label">Web Width (In)</label>
                <input 
                  required
                  type="number"
                  value={width}
                  onChange={e => setWidth(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-lg px-4 py-2.5 text-sm font-mono focus:ring-2 focus:ring-brand-accent outline-none"
                  placeholder="58"
                />
              </div>
              <div className="space-y-1.5">
                <label className="data-label">Rack Location Space</label>
                <input 
                  value={rackLocation}
                  onChange={e => setRackLocation(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-lg px-4 py-2.5 text-sm font-mono focus:ring-2 focus:ring-brand-accent outline-none font-bold"
                  placeholder="e.g. Rack A-1, Bay 3"
                />
              </div>
              <div className="md:col-span-3 flex items-center">
                <label className="inline-flex items-center gap-2.5 px-3.5 py-2.5 bg-white border border-slate-200 rounded-lg cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={isSharedRoll}
                    onChange={e => setIsSharedRoll(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-brand-accent focus:ring-brand-accent cursor-pointer"
                  />
                  <span className="text-xs font-bold text-slate-800">Shared roll</span>
                  <span className="text-[11px] text-slate-500">(allow issuing this roll to more than one style)</span>
                </label>
              </div>
              <div className="md:col-span-3 flex justify-end gap-3 pt-6 border-t border-slate-200">
                <button 
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="px-4 py-2 text-xs font-bold font-mono text-slate-400 hover:text-slate-600 transition-colors uppercase tracking-widest"
                >
                  Cancel
                </button>
                <button 
                  type="submit"
                  className="px-6 py-2 bg-slate-900 text-white rounded-lg text-xs font-bold uppercase tracking-widest hover:bg-brand-accent transition-all shadow-lg"
                >
                  Add to Inventory
                </button>
              </div>
            </form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-4">
        {stats.map((stat) => (
          <button 
            key={stat.id} 
            onClick={() => setFilterType(stat.id as any)}
            className={`professional-card p-4 sm:p-6 relative overflow-hidden group transition-all text-left active:scale-95 ${filterType === stat.id ? 'ring-2 ring-brand-accent shadow-xl bg-slate-50' : 'bg-white hover:border-slate-300'}`}
          >
            <div className={`absolute top-0 left-0 w-1 h-full ${stat.color?.replace('text-', 'bg-') || 'bg-slate-200'}`} />
            <div className="flex items-center justify-between mb-2">
              <p className="data-label truncate pr-2">{stat.label}</p>
              <stat.icon size={14} className={`shrink-0 ${filterType === stat.id ? 'text-brand-accent' : 'text-slate-200'}`} />
            </div>
            <p className={`text-2xl sm:text-3xl font-mono font-bold ${stat.color || 'text-slate-900'}`}>{stat.value}</p>
            {filterType === stat.id && (
              <div className="absolute top-2 right-2 text-[8px] font-black text-brand-accent uppercase tracking-tighter animate-pulse">
                Active Filter
              </div>
            )}
          </button>
        ))}
      </div>

      {/* Rolls List */}
      <div className="professional-card !p-0">
        <div className="p-4 sm:p-6 border-b border-slate-100 flex flex-col xl:flex-row xl:items-center justify-between gap-4 bg-slate-50/30">
          <div className="flex flex-col lg:flex-row lg:items-center gap-4 flex-1">
            <div className="relative flex-1 max-w-sm">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
              <input 
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                placeholder="Search by Factory ID or Style Code..." 
                className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-mono focus:ring-2 focus:ring-brand-accent outline-none"
              />
            </div>
            <div className="flex bg-white p-1 rounded-xl border border-slate-200 overflow-x-auto scrollbar-none max-w-full">
              {(['ALL', 'AVAILABLE', 'UNPLANNED', 'PLANNED', 'ACTIVE', 'REMNANT', 'CUT'] as const).map(type => (
                <button
                  key={type}
                  type="button"
                  onClick={() => setFilterType(type)}
                  className={`px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-widest transition-all whitespace-nowrap ${filterType === type ? 'bg-slate-900 text-white shadow-md' : 'text-slate-400 hover:text-slate-600'}`}
                >
                  {type === 'REMNANT' ? 'RESIDUE' : type}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-4 xl:justify-end">
            <p className="text-[10px] font-bold text-slate-400 uppercase font-mono tracking-widest hidden sm:block">
              Showing {rolls.filter(r => {
                const matchesSearch = r.factoryRollNo.toLowerCase().includes(searchTerm.toLowerCase()) ||
                                      (r.styleCode || '').toLowerCase().includes(searchTerm.toLowerCase());
                let matchesFilter = filterType === 'ALL';
                if (filterType === 'AVAILABLE') matchesFilter = r.status === 'AVAILABLE';
                if (filterType === 'UNPLANNED') matchesFilter = r.status === 'ISSUED' && !plans.some(p => p.rollIds.includes(r.id));
                if (filterType === 'PLANNED') matchesFilter = r.status === 'ISSUED' && plans.some(p => p.rollIds.includes(r.id) && p.status === 'PLANNED');
                if (filterType === 'ACTIVE') matchesFilter = r.status === 'ISSUED' && plans.some(p => p.rollIds.includes(r.id) && p.status === 'IN_PROGRESS');
                if (filterType === 'REMNANT') matchesFilter = r.status === 'REMNANT' || !!r.parentRollId;
                if (filterType === 'CUT') matchesFilter = r.status === 'CUT';
                
                return matchesSearch && matchesFilter;
              }).length} Records
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportCSV}
                className="flex items-center gap-1.5 px-3 py-2 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-xl font-bold text-[10px] uppercase tracking-widest transition-all min-h-[38px] shadow-xs cursor-pointer"
                title="Export list to Excel CSV"
              >
                <FileSpreadsheet size={13} className="text-emerald-600" />
                <span>Export Excel</span>
              </button>
              <button
                type="button"
                onClick={handleExportPDF}
                className="flex items-center gap-1.5 px-3 py-2 text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-xl font-bold text-[10px] uppercase tracking-widest transition-all min-h-[38px] shadow-xs cursor-pointer"
                title="Export list to PDF report"
              >
                <FileText size={13} className="text-rose-600" />
                <span>Export PDF</span>
              </button>
            </div>
          </div>
        </div>
        
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/80 border-b border-slate-100">
                <th className="px-4 py-4 data-label w-12 text-center">Sl</th>
                <th className="px-4 py-4 data-label">Tracking / Status</th>
                <th className="px-4 py-4 data-label">Factory Roll ID</th>
                <th className="px-4 py-4 data-label">Style Code</th>
                <th className="px-4 py-4 data-label">Sample Type</th>
                <th className="px-4 py-4 data-label text-center">QR Code</th>
                <th className="px-4 py-4 data-label">Supplier Roll No</th>
                <th className="px-4 py-4 data-label">Roll Yards (Balance / Total)</th>
                <th className="px-4 py-4 data-label">Used by</th>
                <th className="px-4 py-4 data-label text-center">Width</th>
                <th className="px-4 py-4 data-label">Inward Timestamp</th>
                <th className="px-4 py-4 data-label text-right">Operations</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {(() => {
                const filteredRolls = rolls.filter(r => {
                  const matchesSearch = r.factoryRollNo.toLowerCase().includes(searchTerm.toLowerCase()) ||
                                        (r.styleCode || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
                                        (r.issueLines || []).some(l => (l.styleCode || '').toLowerCase().includes(searchTerm.toLowerCase()));
                  let matchesFilter = filterType === 'ALL';
                  if (filterType === 'AVAILABLE') matchesFilter = r.status === 'AVAILABLE';
                  if (filterType === 'UNPLANNED') matchesFilter = r.status === 'ISSUED' && !plans.some(p => p.rollIds.includes(r.id));
                  if (filterType === 'PLANNED') matchesFilter = r.status === 'ISSUED' && plans.some(p => p.rollIds.includes(r.id) && p.status === 'PLANNED');
                  if (filterType === 'ACTIVE') matchesFilter = r.status === 'ISSUED' && plans.some(p => p.rollIds.includes(r.id) && p.status === 'IN_PROGRESS');
                  if (filterType === 'REMNANT') matchesFilter = r.status === 'REMNANT' || !!r.parentRollId;
                  if (filterType === 'CUT') matchesFilter = r.status === 'CUT';
                  
                  return matchesSearch && matchesFilter;
                });

                if (filteredRolls.length === 0) {
                  return (
                    <tr>
                      <td colSpan={12} className="px-6 py-12 text-center text-slate-400 text-xs font-mono font-bold uppercase tracking-widest bg-slate-50/30">
                        No fabric entries matching selected filters found
                      </td>
                    </tr>
                  );
                }

                return filteredRolls.map((roll, idx) => {
                  const recentlyEntered = isJustEntered(roll.receivedAt);
                  const derivedUsage = computeDerivedRollUsage(roll, plans, orders, rolls);
                  const partlyIssued = isPartlyIssuedSharedRoll(roll);
                  return (
                    <tr 
                      key={roll.id} 
                      className={`hover:bg-indigo-50/20 transition-all ${
                        recentlyEntered 
                          ? 'bg-emerald-50/20 border-l-[3px] border-l-emerald-500' 
                          : 'even:bg-slate-50/30'
                      }`}
                    >
                      <td className="px-4 py-4 font-mono text-[10px] text-slate-400 font-bold text-center">
                        {idx + 1}
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex flex-col gap-1 items-start">
                          {recentlyEntered && (
                            <span className="text-[7px] font-black text-emerald-700 bg-emerald-100 border border-emerald-200 px-1.5 py-0.5 rounded-full select-none tracking-wider animate-pulse flex items-center gap-0.5 uppercase">
                              ● Just Inwarded
                            </span>
                          )}
                          <span className={`px-2 py-0.5 rounded text-[8px] font-extrabold border uppercase tracking-wider ${getStatusColor(roll.status)}`}>
                            {roll.status}
                          </span>
                          {roll.isShared && (
                            <span className="px-1.5 py-0.5 rounded text-[8px] font-black bg-indigo-100 text-indigo-800 border border-indigo-200 uppercase tracking-wider">
                              SHARED{partlyIssued ? ' · PARTLY ISSUED' : ''}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-4 font-mono text-[11px] font-black text-slate-900">
                        <div>{roll.factoryRollNo}</div>
                      </td>
                      <td className="px-4 py-4">
                        <span className="text-[10px] font-black text-brand-accent bg-indigo-50 border border-indigo-100 px-2.5 py-1 rounded-md uppercase tracking-tight">
                          {roll.styleCode || 'N/A'}
                        </span>
                      </td>
                      <td className="px-4 py-4">
                        {roll.sampleType ? (
                          <span className="text-[10px] font-extrabold text-slate-700 bg-slate-100 border border-slate-200 px-2.5 py-1 rounded-md uppercase tracking-tight">
                            {roll.sampleType}
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-400 font-bold">-</span>
                        )}
                      </td>
                      <td className="px-4 py-4 text-center">
                        <button
                          onClick={() => setQrCodePrintRoll(roll)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 hover:text-indigo-600 hover:border-indigo-300 rounded-lg text-[9px] font-black uppercase tracking-wider transition-all cursor-pointer active:scale-95 shadow-xs"
                          title="Click to view and print QR code label"
                        >
                          <QrCode size={13} className="text-indigo-500" />
                          <span>Print</span>
                        </button>
                      </td>
                      <td className="px-4 py-4 font-mono text-[11px] text-slate-500">
                        {roll.supplierRollNo || 'N/A'}
                      </td>
                      <td className="px-4 py-4 font-mono text-[11px] text-slate-800">
                        <span className="font-extrabold text-slate-900">{roll.currentYards.toFixed(2)}</span>
                        <span className="text-slate-400 font-semibold text-[10px]"> / {roll.originalYards ? roll.originalYards.toFixed(2) : roll.currentYards.toFixed(2)} Yds</span>
                      </td>
                      <td className="px-4 py-4 font-mono text-[10px] text-slate-700 min-w-[165px]">
                        {derivedUsage.byStyle.length > 0 ? (
                          <div className="space-y-0.5">
                            {derivedUsage.byStyle.map(u => (
                              <div key={u.styleCode} className="text-slate-800">
                                <span className="font-bold">{u.styleCode}:</span> {u.yardsUsed.toFixed(2)} yds
                              </div>
                            ))}
                            <div className="text-emerald-700 font-bold">
                              Remaining: {derivedUsage.remainingYards.toFixed(2)} yds
                            </div>
                          </div>
                        ) : (
                          <div className="text-slate-400">
                            Unused · Remaining: <span className="text-slate-700 font-semibold">{derivedUsage.remainingYards.toFixed(2)} yds</span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-4 font-mono text-[11px] text-slate-600 text-center font-bold">
                        {roll.width}"
                      </td>
                      <td className="px-4 py-4 font-mono text-[10px] text-slate-400">
                        {roll.receivedAt 
                          ? new Date(roll.receivedAt).toLocaleString([], {
                              month: 'short', 
                              day: '2-digit', 
                              hour: '2-digit', 
                              minute: '2-digit',
                              hour12: true
                            }) 
                          : 'N/A'
                        }
                      </td>
                      <td className="px-4 py-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button 
                            onClick={() => {
                              if (!hasEditPermission) {
                                setPermissionAlertOpen(true);
                                return;
                              }
                              handleEditClick(roll);
                            }}
                            disabled={!hasEditPermission}
                            className={`p-2 rounded-xl border transition-all shadow-xs inline-flex items-center gap-1.5 ${
                              hasEditPermission
                                ? 'text-indigo-600 hover:text-indigo-900 hover:bg-indigo-50 border-slate-150 bg-white hover:border-indigo-250 cursor-pointer'
                                : 'text-slate-300 border-slate-100 bg-slate-50 cursor-not-allowed'
                            }`}
                            title={hasEditPermission ? "Modify Specifications" : "View Only Mode"}
                          >
                            {hasEditPermission ? <Edit2 size={12} /> : <Lock size={12} />}
                            <span className="text-[9px] font-black uppercase tracking-wider font-sans">Edit</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              if (!hasEditPermission) {
                                setPermissionAlertOpen(true);
                                return;
                              }
                              setDeletingRoll(roll);
                            }}
                            disabled={!hasEditPermission}
                            className={`p-2 rounded-xl border transition-all shadow-xs inline-flex items-center gap-1 ${
                              hasEditPermission
                                ? 'text-rose-600 hover:text-rose-800 hover:bg-rose-50 border-slate-150 bg-white hover:border-rose-250 cursor-pointer'
                                : 'text-slate-300 border-slate-100 bg-slate-50 cursor-not-allowed'
                            }`}
                            title={hasEditPermission ? "Delete Roll from Store Inventory" : "View Only Mode"}
                          >
                            <Trash2 size={12} />
                            <span className="text-[9px] font-black uppercase tracking-wider font-sans">Delete</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                });
              })()}
            </tbody>
          </table>
        </div>
      </div>

      {/* Permission Refused Warnings block */}
      <AnimatePresence>
        {permissionAlertOpen && (
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
            <motion.div 
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-2xl p-6 max-w-sm w-full border border-slate-200 shadow-2xl relative"
            >
              <div className="flex items-center gap-3 text-amber-600 mb-4 bg-amber-50 p-3 rounded-xl border border-amber-200">
                <ShieldAlert size={28} />
                <div>
                  <h4 className="text-xs font-black uppercase tracking-tight text-slate-900">Permission Required</h4>
                  <p className="text-[8px] text-slate-500 font-bold uppercase tracking-wider">Restricted Action</p>
                </div>
              </div>
              
              <p className="text-slate-600 text-xs leading-relaxed font-semibold mb-6">
                You do not have administration credentials to edit registered fabric rolls. Please login with an authorized **Admin** account to modify inventory specifications.
              </p>
              
              <button
                onClick={() => setPermissionAlertOpen(false)}
                className="w-full bg-slate-900 hover:bg-slate-850 text-white font-black text-xs uppercase tracking-widest py-3 rounded-xl transition-all shadow-md active:scale-95 cursor-pointer"
              >
                Dismiss
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Interactive Overwrites Editor Modal */}
      <AnimatePresence>
        {editingRoll && (
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs z-50 flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto">
            <motion.div 
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-2xl p-4 sm:p-6 max-w-xl w-full max-h-[92dvh] overflow-y-auto border border-slate-200 shadow-2xl space-y-6"
            >
              <div className="flex justify-between items-center pb-4 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <Edit2 size={18} className="text-brand-accent animate-pulse" />
                  <div>
                    <h3 className="text-base font-black text-slate-900 uppercase tracking-tight">Edit Roll Specifications</h3>
                    <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest font-mono">Roll Ref: {editingRoll.id.slice(-6).toUpperCase()}</p>
                  </div>
                </div>
                <button 
                  type="button" 
                  onClick={() => setEditingRoll(null)}
                  className="text-slate-400 hover:text-slate-600 p-1.5 hover:bg-slate-50 rounded-lg transition-all"
                >
                  <X size={16} />
                </button>
              </div>               <form onSubmit={handleSaveEdit} className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5 md:col-span-2">
                  <label className="data-label text-slate-500">Style Reference Code</label>
                  <div className="relative">
                    <select 
                      required
                      value={editStyleCode}
                      onChange={e => {
                        setEditStyleCode(e.target.value);
                        setEditSampleType('');
                        setEditCustomSampleType('');
                      }}
                      className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-xs font-bold focus:ring-1 focus:ring-brand-accent outline-none appearance-none"
                    >
                      <option value="">Select Reference</option>
                      {[...new Set(orders.map(o => o.styleCode))].map(style => (
                        <option key={style} value={style}>{style}</option>
                      ))}
                    </select>
                    <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={12} />
                  </div>
                </div>

                <div className="space-y-1.5 md:col-span-2">
                  <label className="data-label text-slate-500">Sample Type</label>
                  <div className="relative">
                    <select 
                      required
                      value={editSampleType}
                      onChange={e => {
                        setEditSampleType(e.target.value);
                        setEditCustomSampleType('');
                      }}
                      className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-xs font-bold focus:ring-1 focus:ring-brand-accent outline-none appearance-none cursor-pointer pr-10"
                    >
                      <option value="">
                        {!editStyleCode 
                          ? "-- Select Style First --" 
                          : "-- Choose Sample Type --"}
                      </option>
                      {editStyleCode && (() => {
                        const matchingTypes = [...new Set(orders.filter(o => o.styleCode === editStyleCode).map(o => o.sampleType).filter(Boolean))];
                        return matchingTypes.map(type => (
                          <option key={`edit-match-${type}`} value={type}>{type}</option>
                        ));
                      })()}
                    </select>
                    <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={12} />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="data-label text-slate-500">Supplier Roll ID</label>
                  <input 
                    value={editSupplierRollNo}
                    onChange={e => setEditSupplierRollNo(e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-xs font-mono focus:ring-1 focus:ring-brand-accent outline-none font-bold"
                    placeholder="SUP-001"
                  />
                </div>



                <div className="space-y-1.5">
                  <label className="data-label text-slate-500">Draft Factory ID Preview</label>
                  <input 
                    readOnly
                    value={editFactoryRollNo}
                    className="w-full bg-slate-50 border border-slate-250 text-slate-500 rounded-lg px-3 py-2.5 text-[10px] font-mono font-black select-all outline-none"
                    placeholder="Generated..."
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="data-label text-slate-500">Certified Original Yards</label>
                  <input 
                    required
                    type="number"
                    step="0.01"
                    value={editOriginalYards}
                    onChange={e => setEditOriginalYards(e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-xs font-mono focus:ring-1 focus:ring-brand-accent outline-none font-bold"
                    placeholder="100.00"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="data-label text-slate-500">Current Balance Yards</label>
                  <input 
                    required
                    type="number"
                    step="0.01"
                    value={editYards}
                    onChange={e => setEditYards(e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-xs font-mono focus:ring-1 focus:ring-brand-accent outline-none font-bold animate-pulse text-indigo-600"
                    placeholder="100.00"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="data-label text-slate-500">Web Width (Inches)</label>
                  <input 
                    required
                    type="number"
                    value={editWidth}
                    onChange={e => setEditWidth(e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-xs font-mono focus:ring-1 focus:ring-brand-accent outline-none font-bold"
                    placeholder="58"
                  />
                </div>

                <div className="space-y-1.5 md:col-span-2">
                  <label className="data-label text-slate-500">Rack Location Space</label>
                  <input 
                    value={editRackLocation}
                    onChange={e => setEditRackLocation(e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-xs font-mono focus:ring-1 focus:ring-brand-accent outline-none font-bold"
                    placeholder="e.g. Rack A-1, Bay 3"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={editIsShared}
                      onChange={e => setEditIsShared(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-brand-accent focus:ring-brand-accent cursor-pointer"
                    />
                    <span>Shared roll (multi-style roll)</span>
                  </label>
                </div>

                <div className="md:col-span-2 flex justify-end gap-3 pt-4 border-t border-slate-100">
                  <button 
                    type="button" 
                    onClick={() => setEditingRoll(null)}
                    className="px-4 py-2 text-[10px] font-black uppercase tracking-wider text-slate-400 hover:text-slate-600 font-mono"
                  >
                    Cancel
                  </button>
                  <button 
                    type="submit" 
                    disabled={isSavingEdit}
                    className="bg-brand-accent hover:bg-slate-900 text-white px-5 py-2.5 rounded-lg text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 transition-all shadow-md cursor-pointer"
                  >
                    <Check size={14} />
                    {isSavingEdit ? 'Saving...' : 'Apply Overwrites'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* QR Code Print Modal */}
      <AnimatePresence>
        {qrCodePrintRoll && (
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-2xl p-6 max-w-sm w-full border border-slate-200 shadow-2xl space-y-6"
            >
              <div className="flex justify-between items-center pb-4 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <QrCode className="text-brand-accent animate-pulse" size={18} />
                  <div>
                    <h3 className="text-base font-black text-slate-900 uppercase tracking-tight">Print QR Code Label</h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setQrCodePrintRoll(null)}
                  className="text-slate-400 hover:text-slate-600 p-1.5 hover:bg-slate-50 rounded-lg transition-all cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              {/* QR Code Render & Label Preview */}
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 text-center space-y-4">
                <div className="bg-white p-3 rounded-lg border border-slate-200 inline-block shadow-sm">
                  <div className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider mb-1">FABRIC ROLL LABEL</div>
                  {qrCodePrintRoll.isShared && (
                    <div className="inline-block mb-2 px-2 py-0.5 border-2 border-slate-900 text-[10px] font-black tracking-widest uppercase text-slate-900">
                      SHARED
                    </div>
                  )}
                  <QRCodeValue value={qrCodePrintRoll.factoryRollNo} size={140} />
                </div>

                <div className="text-left text-xs space-y-1.5 border-t border-slate-200 pt-3 font-mono">
                  <div className="flex justify-between">
                    <span className="text-slate-400">STYLE:</span>
                    <span className="font-bold text-slate-900">{qrCodePrintRoll.styleCode || 'N/A'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">SAMPLE TYPE:</span>
                    <span className="font-bold text-slate-900">{qrCodePrintRoll.sampleType || 'N/A'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">WIDTH:</span>
                    <span className="font-bold text-slate-900">{qrCodePrintRoll.width || 'N/A'}"</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">CURRENT YARDS:</span>
                    <span className="font-bold text-indigo-600">{(qrCodePrintRoll.currentYards || 0).toFixed(2)} Yds</span>
                  </div>
                </div>
              </div>

              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setQrCodePrintRoll(null)}
                  className="flex-1 py-3 text-[10px] font-black uppercase tracking-wider text-slate-500 hover:text-slate-700 font-mono bg-slate-100 hover:bg-slate-200 rounded-xl transition-all cursor-pointer text-center"
                >
                  Dismiss
                </button>
                <button
                  type="button"
                  onClick={() => printQRCodeLabel(qrCodePrintRoll)}
                  className="flex-2 bg-brand-accent hover:bg-slate-900 text-white py-3 rounded-xl text-[10px] font-black uppercase tracking-widest flex items-center justify-center gap-2 transition-all shadow-md cursor-pointer active:scale-95"
                >
                  <Printer size={14} />
                  <span>Print QR Code</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {/* Delete Single Roll Confirmation Modal */}
        {deletingRoll && (
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-2xl p-6 max-w-md w-full border border-slate-200 shadow-2xl space-y-5"
            >
              <div className="flex items-start gap-3">
                <div className="p-2.5 bg-rose-50 text-rose-600 rounded-xl border border-rose-200 shrink-0">
                  <Trash2 size={20} />
                </div>
                <div>
                  <h4 className="text-sm font-black uppercase tracking-tight text-slate-900">
                    Delete Fabric Roll
                  </h4>
                  <p className="text-xs text-slate-500 mt-1">
                    Permanently remove <strong className="text-slate-900">{deletingRoll.factoryRollNo}</strong> ({deletingRoll.styleCode || 'N/A'}, {deletingRoll.currentYards.toFixed(2)} Yds) from Store Inventory?
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isDeletingRoll}
                  onClick={() => setDeletingRoll(null)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isDeletingRoll}
                  onClick={handleConfirmDeleteRoll}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {isDeletingRoll ? 'Deleting...' : 'Confirm Delete'}
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {/* Clean Orphaned Rolls Confirmation Modal */}
        {confirmCleanOrphans && (
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-2xl p-6 max-w-lg w-full border border-slate-200 shadow-2xl space-y-4"
            >
              <div className="flex items-start gap-3">
                <div className="p-2.5 bg-amber-50 text-amber-600 rounded-xl border border-amber-200 shrink-0">
                  <Trash2 size={20} />
                </div>
                <div>
                  <h4 className="text-sm font-black uppercase tracking-tight text-slate-900">
                    Remove Orphaned Style Inventory
                  </h4>
                  <p className="text-xs text-slate-500 mt-1">
                    The following {orphanedRolls.length} roll(s) have no matching active style requisition in Merchandiser and will be permanently deleted from Store Inventory:
                  </p>
                </div>
              </div>

              <div className="max-h-52 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100 text-xs">
                {orphanedRolls.map((r) => (
                  <div key={r.id} className="px-3 py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-bold text-slate-900 font-mono">{r.factoryRollNo}</span>
                      <span className="text-slate-400 ml-2">{r.styleCode || 'N/A'}</span>
                    </div>
                    <span className="font-mono text-slate-600 shrink-0">
                      {r.currentYards.toFixed(2)} Yds
                    </span>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={isCleaningOrphans}
                  onClick={() => setConfirmCleanOrphans(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isCleaningOrphans}
                  onClick={handleCleanOrphanedRolls}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {isCleaningOrphans ? 'Removing...' : `Delete ${orphanedRolls.length} Roll(s)`}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
