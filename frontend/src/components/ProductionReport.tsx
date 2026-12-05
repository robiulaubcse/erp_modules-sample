import React, { useState, useEffect, useMemo } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  User,
  Order,
  CutPlan,
  Roll,
  OrderTrims,
  StyleFeedback,
  KAM_LIST
} from '../types';
import {
  buildFabricUsageByStyleSummary,
  buildProductionReportCsv,
  buildProductionReportRows,
  buildSharedRollRegister,
  formatStageDuration,
  ProductionReportRow
} from '../lib/productionReportHelpers';
import { useDynamicMasters } from '../lib/masterSync';
import {
  FileSpreadsheet,
  Download,
  Search,
  Calendar,
  ChevronRight,
  ChevronDown,
  AlertCircle,
  ChevronsUpDown
} from 'lucide-react';

type StageFilter =
  | 'ALL'
  | 'UNPLANNED'
  | 'CUTTING_PENDING'
  | 'SEWING_ACTIVE'
  | 'WASH_ACTIVE'
  | 'FINISHING_ACTIVE'
  | 'COMPLETED'
  | 'OVERDUE';

const formatShortDate = (iso?: string) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: '2-digit' });
};

const formatStamp = (iso?: string) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return (
    d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) +
    ' ' +
    d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  );
};

const formatDurationMs = (ms: number) => {
  if (!ms || ms <= 0) return '0m';
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
};

const STATUS_TEXT_MAP: Record<string, string> = {
  COMPLETED: 'Completed',
  IN_PROGRESS: 'Running',
  PAUSED: 'Paused',
  PLANNED: 'Planned',
  NOT_STARTED: 'Pending',
  CANCELLED: 'Cancelled'
};

const statusColorClass = (status: string) => {
  switch (status) {
    case 'COMPLETED':
      return 'text-emerald-700 font-semibold';
    case 'IN_PROGRESS':
      return 'text-amber-700 font-semibold';
    case 'PAUSED':
      return 'text-amber-800 font-semibold';
    case 'CANCELLED':
      return 'text-rose-700 font-semibold';
    default:
      return 'text-slate-500';
  }
};

export default function ProductionReport({ user }: { user: User }) {
  const { masterNames: dynamicMasterNames } = useDynamicMasters(user);
  const [orders, setOrders] = useState<Order[]>([]);
  const [cutPlans, setCutPlans] = useState<CutPlan[]>([]);
  const [rolls, setRolls] = useState<Roll[]>([]);
  const [trims, setTrims] = useState<OrderTrims[]>([]);
  const [styleFeedbacks, setStyleFeedbacks] = useState<StyleFeedback[]>([]);
  const [loading, setLoading] = useState(true);

  const [reportSearch, setReportSearch] = useState('');
  const [selectedBuyer, setSelectedBuyer] = useState('');
  const [selectedKam, setSelectedKam] = useState('');
  const [selectedMaster, setSelectedMaster] = useState('');
  const [stageFilter, setStageFilter] = useState<StageFilter>('ALL');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let ordersReady = false;
    let plansReady = false;
    const markReadyIfCoreLoaded = () => {
      if (ordersReady && plansReady) setLoading(false);
    };

    const unsubOrders = onSnapshot(
      collection(db, 'orders'),
      (snapshot) => {
        setOrders(snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Order)));
        ordersReady = true;
        markReadyIfCoreLoaded();
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'orders');
        ordersReady = true;
        markReadyIfCoreLoaded();
      }
    );

    const unsubPlans = onSnapshot(
      collection(db, 'cutPlans'),
      (snapshot) => {
        setCutPlans(snapshot.docs.map(d => ({ id: d.id, ...d.data() } as CutPlan)));
        plansReady = true;
        markReadyIfCoreLoaded();
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'cutPlans');
        plansReady = true;
        markReadyIfCoreLoaded();
      }
    );

    const unsubRolls = onSnapshot(
      collection(db, 'rolls'),
      (snapshot) => {
        setRolls(snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Roll)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'rolls')
    );

    const unsubTrims = onSnapshot(
      collection(db, 'trims'),
      (snapshot) => {
        setTrims(snapshot.docs.map(d => ({ id: d.id, ...d.data() } as OrderTrims)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'trims')
    );

    const unsubFeedbacks = onSnapshot(
      collection(db, 'styleFeedbacks'),
      (snapshot) => {
        setStyleFeedbacks(snapshot.docs.map(d => ({ id: d.id, ...d.data() } as StyleFeedback)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'styleFeedbacks')
    );

    return () => {
      unsubOrders();
      unsubPlans();
      unsubRolls();
      unsubTrims();
      unsubFeedbacks();
    };
  }, []);

  const masterReportRows = useMemo(
    () =>
      buildProductionReportRows({
        orders,
        cutPlans,
        rolls,
        trims,
        styleFeedbacks
      }),
    [orders, cutPlans, rolls, trims, styleFeedbacks]
  );

  // Dropdown options (clean labels without prefixes)
  const buyerOptions = useMemo(() => {
    const set = new Set<string>();
    orders.forEach(o => {
      if (o.buyer?.trim()) set.add(o.buyer.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [orders]);

  const kamOptions = useMemo(() => {
    const set = new Set<string>(KAM_LIST as readonly string[]);
    orders.forEach(o => {
      if (o.kam?.trim()) set.add(o.kam.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [orders]);

  const masterOptions = useMemo(() => {
    const set = new Set<string>(dynamicMasterNames);
    orders.forEach(o => {
      if (o.allocatedMaster?.trim()) set.add(o.allocatedMaster.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [orders, dynamicMasterNames]);

  const filteredRows = useMemo(() => {
    return masterReportRows.filter(row => {
      const rowDate = row.createdAt
        ? row.createdAt.slice(0, 10)
        : (row.deliveryDate || '').slice(0, 10);
      if (startDate && rowDate && rowDate < startDate) return false;
      if (endDate && rowDate && rowDate > endDate) return false;

      if (selectedBuyer && row.order.buyer.trim() !== selectedBuyer) return false;
      if (selectedKam && (row.order.kam || '').trim() !== selectedKam) return false;
      if (selectedMaster === '__UNALLOCATED__') {
        if (row.masterName) return false;
      } else if (selectedMaster && row.masterName !== selectedMaster) {
        return false;
      }

      if (stageFilter === 'UNPLANNED' && row.type !== 'UNPLANNED') return false;
      if (
        stageFilter === 'CUTTING_PENDING' &&
        (row.type === 'UNPLANNED' || row.cuttingStatus === 'COMPLETED' || row.isCancelled)
      ) {
        return false;
      }
      if (
        stageFilter === 'SEWING_ACTIVE' &&
        row.sewingStatus !== 'IN_PROGRESS' &&
        row.sewingStatus !== 'PAUSED'
      ) {
        return false;
      }
      if (
        stageFilter === 'WASH_ACTIVE' &&
        (!row.hasWash || row.washingStatus !== 'IN_PROGRESS')
      ) {
        return false;
      }
      if (stageFilter === 'FINISHING_ACTIVE' && row.finishingStatus !== 'IN_PROGRESS') {
        return false;
      }
      if (stageFilter === 'COMPLETED' && row.finishingStatus !== 'COMPLETED') {
        return false;
      }
      if (stageFilter === 'OVERDUE' && row.deliveryHealth !== 'OVERDUE') {
        return false;
      }

      const s = reportSearch.toLowerCase().trim();
      if (!s) return true;

      return (
        row.order.styleCode.toLowerCase().includes(s) ||
        (row.order.referenceNumber || '').toLowerCase().includes(s) ||
        row.order.buyer.toLowerCase().includes(s) ||
        (row.order.kam || '').toLowerCase().includes(s) ||
        row.order.poNumber.toLowerCase().includes(s) ||
        (row.order.fabricType || '').toLowerCase().includes(s) ||
        (row.order.sampleType || '').toLowerCase().includes(s) ||
        row.masterName.toLowerCase().includes(s) ||
        row.mrnNo.toLowerCase().includes(s) ||
        row.orderRolls.rollNumbers.some(rn => rn.toLowerCase().includes(s)) ||
        row.cuttingStatus.toLowerCase().includes(s) ||
        row.sewingStatus.toLowerCase().includes(s) ||
        row.washingStatus.toLowerCase().includes(s) ||
        row.finishingStatus.toLowerCase().includes(s)
      );
    });
  }, [
    masterReportRows,
    reportSearch,
    selectedBuyer,
    selectedKam,
    selectedMaster,
    stageFilter,
    startDate,
    endDate
  ]);

  // Deduplicated order-level metrics for filtered scope (excluding cancelled orders/plans from active totals)
  const activeFilteredRows = useMemo(
    () => filteredRows.filter(r => !r.isCancelled),
    [filteredRows]
  );

  const uniqueActiveOrders = useMemo(() => {
    const seen = new Set<string>();
    return activeFilteredRows
      .map(r => r.order)
      .filter(o => {
        if (seen.has(o.id)) return false;
        seen.add(o.id);
        return true;
      });
  }, [activeFilteredRows]);

  const uniqueOrdersCount = uniqueActiveOrders.length;

  const totalTargetQty = useMemo(
    () => uniqueActiveOrders.reduce((acc, o) => acc + (o.targetQty || 0), 0),
    [uniqueActiveOrders]
  );

  const totalPlannedQty = useMemo(
    () => activeFilteredRows.reduce((acc, r) => acc + r.plannedQty, 0),
    [activeFilteredRows]
  );

  const totalCutQty = useMemo(
    () =>
      activeFilteredRows
        .filter(r => r.cuttingStatus === 'COMPLETED')
        .reduce((acc, r) => acc + r.plannedQty, 0),
    [activeFilteredRows]
  );

  const totalSewnQty = useMemo(
    () =>
      activeFilteredRows
        .filter(r => r.sewingStatus === 'COMPLETED')
        .reduce((acc, r) => acc + r.plannedQty, 0),
    [activeFilteredRows]
  );

  const totalWashedQty = useMemo(
    () =>
      activeFilteredRows
        .filter(r => r.hasWash && r.washingStatus === 'COMPLETED')
        .reduce((acc, r) => acc + r.plannedQty, 0),
    [activeFilteredRows]
  );

  const totalFinishedQty = useMemo(
    () =>
      activeFilteredRows
        .filter(r => r.finishingStatus === 'COMPLETED')
        .reduce((acc, r) => acc + r.plannedQty, 0),
    [activeFilteredRows]
  );

  const overallBalance = Math.max(0, totalTargetQty - totalFinishedQty);
  const overallCompletionPct =
    totalTargetQty > 0
      ? Math.min(100, Math.round((totalFinishedQty / totalTargetQty) * 100))
      : 0;

  // CAD & Store fabric summary
  const submittedConsumptionOrders = useMemo(
    () =>
      uniqueActiveOrders.filter(
        o => o.consumptionSubmitted || o.consumptionYdsPerDzn !== undefined
      ),
    [uniqueActiveOrders]
  );

  const totalFabricYardsRequired = useMemo(
    () =>
      Number(
        uniqueActiveOrders
          .reduce((acc, o) => acc + (o.consumptionTotalYards || 0), 0)
          .toFixed(1)
      ),
    [uniqueActiveOrders]
  );

  const avgYdsPerDzn = useMemo(() => {
    if (submittedConsumptionOrders.length === 0) return '0.00';
    const sum = submittedConsumptionOrders.reduce(
      (acc, o) => acc + (o.consumptionYdsPerDzn || 0),
      0
    );
    return (sum / submittedConsumptionOrders.length).toFixed(2);
  }, [submittedConsumptionOrders]);

  const storeFabricTotals = useMemo(() => {
    const seen = new Set<string>();
    let original = 0;
    let current = 0;
    for (const r of activeFilteredRows) {
      if (seen.has(r.order.id)) continue;
      seen.add(r.order.id);
      original += r.orderRolls.originalYards;
      current += r.orderRolls.currentYards;
    }
    return {
      original: Number(original.toFixed(1)),
      current: Number(current.toFixed(1))
    };
  }, [activeFilteredRows]);

  const trimsReadyStylesCount = useMemo(() => {
    const seen = new Set<string>();
    let count = 0;
    for (const r of activeFilteredRows) {
      if (seen.has(r.order.id)) continue;
      seen.add(r.order.id);
      if (r.trimsSummary.isAllReady) count++;
    }
    return count;
  }, [activeFilteredRows]);

  const avgEfficiencyPct = useMemo(() => {
    const valid = activeFilteredRows
      .map(r => r.efficiencyPct)
      .filter((v): v is number => v !== null);
    if (valid.length === 0) return null;
    const sum = valid.reduce((a, b) => a + b, 0);
    return Number((sum / valid.length).toFixed(1));
  }, [activeFilteredRows]);

  const overdueStylesCount = useMemo(() => {
    const overdueOrderIds = new Set<string>();
    for (const r of activeFilteredRows) {
      if (r.deliveryHealth === 'OVERDUE') overdueOrderIds.add(r.order.id);
    }
    return overdueOrderIds.size;
  }, [activeFilteredRows]);

  const activeBatchCount = useMemo(
    () => activeFilteredRows.filter(r => r.type === 'BATCH').length,
    [activeFilteredRows]
  );

  const hasAnyFilter =
    Boolean(reportSearch) ||
    Boolean(selectedBuyer) ||
    Boolean(selectedKam) ||
    Boolean(selectedMaster) ||
    stageFilter !== 'ALL' ||
    Boolean(startDate) ||
    Boolean(endDate);

  const styleFabricUsage = useMemo(() => {
    const scopedOrderIds = new Set(uniqueActiveOrders.map(o => o.id));
    const scopedPlans = hasAnyFilter
      ? cutPlans.filter(p => scopedOrderIds.has(p.orderId))
      : cutPlans;
    return buildFabricUsageByStyleSummary({
      orders: uniqueActiveOrders,
      cutPlans: scopedPlans,
      rolls
    });
  }, [uniqueActiveOrders, cutPlans, rolls, hasAnyFilter]);

  const sharedRollRegister = useMemo(() => {
    const searchLower = reportSearch.toLowerCase().trim();
    const scopedRolls = hasAnyFilter
      ? rolls.filter(r => {
          if (!r.isShared) return false;
          if (searchLower) {
            const matchRoll =
              (r.factoryRollNo || '').toLowerCase().includes(searchLower) ||
              (r.supplierRollNo || '').toLowerCase().includes(searchLower) ||
              (r.styleCode || '').toLowerCase().includes(searchLower) ||
              (r.pattern || '').toLowerCase().includes(searchLower) ||
              (r.issueLines || []).some(l => (l.styleCode || '').toLowerCase().includes(searchLower));
            if (matchRoll) return true;
          }
          return uniqueActiveOrders.some(
            o =>
              o.styleCode.trim().toUpperCase() === (r.styleCode || '').trim().toUpperCase() ||
              (r.issueLines || []).some(
                l => l.styleCode.trim().toUpperCase() === o.styleCode.trim().toUpperCase()
              )
          );
        })
      : rolls;
    return buildSharedRollRegister({
      rolls: scopedRolls,
      cutPlans,
      orders
    });
  }, [rolls, cutPlans, orders, uniqueActiveOrders, hasAnyFilter, reportSearch]);

  const clearAllFilters = () => {
    setReportSearch('');
    setSelectedBuyer('');
    setSelectedKam('');
    setSelectedMaster('');
    setStageFilter('ALL');
    setStartDate('');
    setEndDate('');
  };

  const allExpanded =
    filteredRows.length > 0 && filteredRows.every(r => Boolean(expandedIds[r.id]));

  const toggleExpandAll = () => {
    if (allExpanded) {
      setExpandedIds({});
    } else {
      const next: Record<string, boolean> = {};
      filteredRows.forEach(r => {
        next[r.id] = true;
      });
      setExpandedIds(next);
    }
  };

  const toggleRow = (id: string) => {
    setExpandedIds(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const exportToExcel = () => {
    const csvContent = buildProductionReportCsv(filteredRows);
    const blob = new Blob([new Uint8Array([0xef, 0xbb, 0xbf]), csvContent], {
      type: 'text/csv;charset=utf-8;'
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute(
      'download',
      `Unified_Production_Operations_Report_${new Date().toISOString().slice(0, 10)}.csv`
    );
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <div className="bg-white p-6 rounded-xl border border-slate-200 space-y-4">
        <div className="h-8 w-64 bg-slate-100 rounded animate-pulse" />
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="h-20 bg-slate-50 border border-slate-200 rounded-lg animate-pulse" />
          ))}
        </div>
        <div className="h-64 bg-slate-50 border border-slate-200 rounded-lg animate-pulse" />
      </div>
    );
  }

  return (
    <div id="production-report" className="bg-white p-4 sm:p-6 rounded-xl border border-slate-200 space-y-6">
      {/* Header Zone */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 pb-5 border-b border-slate-200">
        <div className="flex items-start gap-3">
          <div className="p-2.5 bg-slate-100 text-slate-800 rounded-lg border border-slate-200 shrink-0">
            <FileSpreadsheet size={20} />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
              Master Production &amp; Operations Report
            </h2>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0 w-full sm:w-auto">
          <button
            type="button"
            onClick={toggleExpandAll}
            disabled={filteredRows.length === 0}
            className="flex-1 sm:flex-initial justify-center px-4 py-2 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 border border-slate-200 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <ChevronsUpDown size={14} />
            <span>{allExpanded ? 'Collapse Details' : 'Expand All Details'}</span>
          </button>
          <button
            type="button"
            onClick={exportToExcel}
            className="flex-1 sm:flex-initial justify-center px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download size={14} />
            <span>Export Master CSV</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Strip (single-elevation flat surfaces, tabular figures) */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/60">
          <p className="text-[11px] font-semibold text-slate-500">Order Target</p>
          <p className="text-xl font-mono tabular-nums font-bold text-slate-900 mt-1">
            {totalTargetQty.toLocaleString()}
          </p>
          <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-1">
            {uniqueOrdersCount} styles · {activeBatchCount} batches
          </p>
        </div>

        <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/60">
          <p className="text-[11px] font-semibold text-slate-500">Fabric &amp; CAD</p>
          <p className="text-xl font-mono tabular-nums font-bold text-slate-900 mt-1">
            {storeFabricTotals.original > 0
              ? `${storeFabricTotals.original.toLocaleString()} Yds`
              : totalFabricYardsRequired > 0
                ? `${totalFabricYardsRequired.toLocaleString()} Yds`
                : '—'}
          </p>
          <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-1">
            {submittedConsumptionOrders.length} CAD · {totalFabricYardsRequired} req · {avgYdsPerDzn} /dzn
          </p>
        </div>

        <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/60">
          <p className="text-[11px] font-semibold text-slate-500">Planned &amp; Cut</p>
          <p className="text-xl font-mono tabular-nums font-bold text-slate-900 mt-1">
            {totalCutQty.toLocaleString()}
          </p>
          <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-1">
            Planned: {totalPlannedQty.toLocaleString()} pcs
          </p>
        </div>

        <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/60">
          <p className="text-[11px] font-semibold text-slate-500">Sewn &amp; Avg Eff.</p>
          <p className="text-xl font-mono tabular-nums font-bold text-slate-900 mt-1">
            {totalSewnQty.toLocaleString()}
          </p>
          <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-1">
            {avgEfficiencyPct !== null ? `${avgEfficiencyPct}% avg eff.` : 'No IE eff. logged'}
          </p>
        </div>

        <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/60">
          <p className="text-[11px] font-semibold text-slate-500">Finished &amp; Trims</p>
          <p className="text-xl font-mono tabular-nums font-bold text-emerald-700 mt-1">
            {totalFinishedQty.toLocaleString()}
          </p>
          <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-1">
            Wash: {totalWashedQty.toLocaleString()} · Trims: {trimsReadyStylesCount}/{uniqueOrdersCount}
          </p>
        </div>

        <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/60">
          <p className="text-[11px] font-semibold text-slate-500">Completion &amp; Risk</p>
          <p className="text-xl font-mono tabular-nums font-bold text-slate-900 mt-1">
            {overallCompletionPct}%
          </p>
          <p
            className={`text-[11px] font-mono tabular-nums mt-1 ${
              overdueStylesCount > 0 ? 'text-rose-700 font-semibold' : 'text-slate-500'
            }`}
          >
            {overallBalance.toLocaleString()} bal · {overdueStylesCount} overdue
          </p>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-slate-50 p-4 rounded-lg border border-slate-200 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-6 gap-2.5">
          {/* Search */}
          <div className="relative xl:col-span-2">
            <Search
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              size={14}
            />
            <input
              type="text"
              placeholder="Search Style, Ref #, Buyer, KAM, PO, Master, MRN, or Roll..."
              value={reportSearch}
              onChange={(e) => setReportSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 outline-none focus:border-indigo-600"
            />
          </div>

          {/* Buyer Filter */}
          <select
            value={selectedBuyer}
            onChange={(e) => setSelectedBuyer(e.target.value)}
            aria-label="Filter by Buyer"
            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 outline-none focus:border-indigo-600 cursor-pointer"
          >
            <option value="">All Buyers</option>
            {buyerOptions.map(buyer => (
              <option key={buyer} value={buyer}>
                {buyer}
              </option>
            ))}
          </select>

          {/* KAM Filter */}
          <select
            value={selectedKam}
            onChange={(e) => setSelectedKam(e.target.value)}
            aria-label="Filter by KAM"
            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 outline-none focus:border-indigo-600 cursor-pointer"
          >
            <option value="">All KAMs</option>
            {kamOptions.map(kam => (
              <option key={kam} value={kam}>
                {kam}
              </option>
            ))}
          </select>

          {/* Master Filter */}
          <select
            value={selectedMaster}
            onChange={(e) => setSelectedMaster(e.target.value)}
            aria-label="Filter by Pattern Master"
            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 outline-none focus:border-indigo-600 cursor-pointer"
          >
            <option value="">All Masters</option>
            <option value="__UNALLOCATED__">Unallocated</option>
            {masterOptions.map(m => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          {/* Stage / Status Filter */}
          <select
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value as StageFilter)}
            aria-label="Filter by Stage or Status"
            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 outline-none focus:border-indigo-600 cursor-pointer"
          >
            <option value="ALL">All Stages &amp; Statuses</option>
            <option value="UNPLANNED">Unplanned Styles</option>
            <option value="CUTTING_PENDING">Cutting Pending</option>
            <option value="SEWING_ACTIVE">Sewing Active / Paused</option>
            <option value="WASH_ACTIVE">Wash Active</option>
            <option value="FINISHING_ACTIVE">Finishing Active</option>
            <option value="COMPLETED">Finished</option>
            <option value="OVERDUE">Overdue Delivery</option>
          </select>
        </div>

        {/* Date Range & Summary Count */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
              <Calendar size={12} />
              Date Range:
            </span>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 font-mono outline-none focus:border-indigo-600"
            />
            <span className="text-slate-400">to</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 font-mono outline-none focus:border-indigo-600"
            />
            {hasAnyFilter && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="px-3 py-1.5 text-xs font-semibold text-rose-700 bg-white hover:bg-rose-50 border border-rose-200 rounded-lg transition-colors cursor-pointer"
              >
                Reset Filters
              </button>
            )}
          </div>

          <p className="text-xs text-slate-500 font-mono tabular-nums">
            Showing {filteredRows.length} of {masterReportRows.length} records · Click any row for full specs &amp; operators
          </p>
        </div>
      </div>

      {/* Unified Master Operations Ledger */}
      <div className="overflow-x-auto border border-slate-200 rounded-lg custom-scrollbar">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
              <th className="py-3 pl-3 pr-1 w-8" aria-label="Expand" />
              <th className="py-3 px-3">Style / Buyer / KAM</th>
              <th className="py-3 px-3">Master &amp; Readiness</th>
              <th className="py-3 px-3">Fabric, CAD &amp; Store</th>
              <th className="py-3 px-3">Batch &amp; Marker</th>
              <th className="py-3 px-3 text-right">Qty (Ord / Bdl)</th>
              <th className="py-3 px-3 text-right">IE &amp; Eff.</th>
              <th className="py-3 px-3">Cutting</th>
              <th className="py-3 px-3">Sewing (Excl. 1–2 PM)</th>
              <th className="py-3 px-3">Wash</th>
              <th className="py-3 px-3">Finishing</th>
              <th className="py-3 pl-3 pr-4 text-right">Delivery</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-200 text-xs text-slate-700">
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={12} className="py-16 text-center text-slate-500">
                  <div className="flex flex-col items-center justify-center gap-2">
                    <AlertCircle size={20} className="text-slate-400" />
                    <p className="font-medium">No production records match your current filters.</p>
                    {hasAnyFilter && (
                      <button
                        type="button"
                        onClick={clearAllFilters}
                        className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                      >
                        Reset Filters
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              <>
                {filteredRows.map(row => {
                  const isExpanded = Boolean(expandedIds[row.id]);
                  const masterDuration = formatStageDuration(
                    row.order.masterWorkStartedAt,
                    row.order.masterWorkCompletedAt
                  );

                  return (
                    <React.Fragment key={row.id}>
                      <tr
                        onClick={() => toggleRow(row.id)}
                        className={`hover:bg-slate-50/80 transition-colors cursor-pointer align-top ${
                          row.isCancelled ? 'opacity-60 bg-slate-50/40' : ''
                        }`}
                      >
                        {/* Expand affordance */}
                        <td className="py-3 pl-3 pr-1 text-slate-400">
                          {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                        </td>

                        {/* Style / Buyer / KAM */}
                        <td className="py-3 px-3 min-w-[180px]">
                          <div className="font-mono font-bold text-slate-900">
                            {row.order.styleCode}
                            {row.order.referenceNumber ? (
                              <span className="text-[11px] font-normal text-slate-500">
                                {' '}
                                · {row.order.referenceNumber}
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[11px] text-slate-600 mt-0.5">
                            {row.order.buyer}
                            {row.order.kam ? ` · ${row.order.kam}` : ''}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                            PO {row.order.poNumber} · {row.order.sampleType || 'N/A'} ·{' '}
                            {row.hasWash ? 'Wash' : 'Non-Wash'}
                          </div>
                        </td>

                        {/* Master & Readiness */}
                        <td className="py-3 px-3 min-w-[165px]">
                          <div
                            className={`font-semibold ${
                              row.masterName ? 'text-slate-900' : 'text-amber-700'
                            }`}
                          >
                            {row.masterName || 'Unallocated'}
                            {row.masterName && (
                              <span className="font-normal text-[11px] text-slate-500">
                                {' '}
                                · {STATUS_TEXT_MAP[row.masterWorkStatus] || 'Pending'}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] mt-0.5">
                            <span
                              className={
                                row.trimsSummary.isAllReady
                                  ? 'text-emerald-700 font-semibold'
                                  : 'text-amber-700'
                              }
                            >
                              Trims {row.trimsSummary.readyCount}/4
                            </span>
                            <span className="text-slate-400"> · </span>
                            <span
                              className={
                                row.feedbackStatus === 'APPROVED'
                                  ? 'text-emerald-700 font-semibold'
                                  : row.feedbackStatus === 'REJECTED' ||
                                      row.feedbackStatus === 'REVISION'
                                    ? 'text-rose-700 font-semibold'
                                    : 'text-slate-500'
                              }
                            >
                              Buyer: {row.feedbackStatus.charAt(0) + row.feedbackStatus.slice(1).toLowerCase()}
                            </span>
                          </div>
                        </td>

                        {/* Fabric, CAD & Store */}
                        <td className="py-3 px-3 min-w-[175px]">
                          <div className="font-mono tabular-nums text-slate-900">
                            {row.cadYdsPerDzn !== null ? (
                              <>
                                {row.cadYdsPerDzn} Yds/dzn
                                {row.cadTotalYards !== null ? ` · ${row.cadTotalYards} req` : ''}
                              </>
                            ) : (
                              <span className="text-slate-400 font-sans">CAD pending</span>
                            )}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                            {row.orderRolls.rollCount > 0 ? (
                              <>
                                Store: {row.orderRolls.currentYards}/{row.orderRolls.originalYards} Yds ({row.orderRolls.rollCount}r)
                              </>
                            ) : (
                              <span className="font-sans">No store rolls</span>
                            )}
                          </div>
                        </td>

                        {/* Batch & Marker */}
                        <td className="py-3 px-3 min-w-[155px]">
                          {row.type === 'UNPLANNED' ? (
                            <span className="text-slate-400 italic">Not planned yet</span>
                          ) : (
                            <>
                              <div className="font-mono font-bold text-indigo-700">
                                {row.mrnNo}
                                {row.plan?.status === 'CANCELLED' ? ' (Cancelled)' : ''}
                              </div>
                              <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                                {row.layCount ?? 0} lays · {row.totalPlies ?? 0} plies
                                {row.markerLength ? ` · ${row.markerLength}y` : ''}
                              </div>
                            </>
                          )}
                        </td>

                        {/* Quantities */}
                        <td className="py-3 px-3 text-right font-mono tabular-nums min-w-[105px]">
                          <div className="font-bold text-slate-900">
                            {row.targetQty.toLocaleString()}
                          </div>
                          <div className="text-[11px] text-indigo-700 mt-0.5">
                            {row.type === 'UNPLANNED' ? '—' : `${row.plannedQty.toLocaleString()} bdl`}
                          </div>
                        </td>

                        {/* IE & Efficiency */}
                        <td className="py-3 px-3 text-right font-mono tabular-nums min-w-[115px]">
                          <div className="text-slate-800">
                            {row.smv ? `SMV ${row.smv}` : '—'}
                            {row.manpower ? ` · ${row.manpower}p` : ''}
                          </div>
                          <div
                            className={`text-[11px] mt-0.5 ${
                              row.efficiencyPct !== null
                                ? row.efficiencyPct >= 65
                                  ? 'text-emerald-700 font-bold'
                                  : row.efficiencyPct >= 45
                                    ? 'text-amber-700 font-bold'
                                    : 'text-rose-700 font-bold'
                                : 'text-slate-400'
                            }`}
                          >
                            {row.efficiencyPct !== null ? `${row.efficiencyPct}% eff` : 'Eff —'}
                          </div>
                        </td>

                        {/* Cutting */}
                        <td className="py-3 px-3 min-w-[105px]">
                          {row.type === 'UNPLANNED' ? (
                            <span className="text-slate-400">—</span>
                          ) : (
                            <>
                              <div className={statusColorClass(row.cuttingStatus)}>
                                {STATUS_TEXT_MAP[row.cuttingStatus] || row.cuttingStatus}
                              </div>
                              <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                                {row.cuttingDate ? formatShortDate(row.cuttingDate) : '—'}
                              </div>
                            </>
                          )}
                        </td>

                        {/* Sewing */}
                        <td className="py-3 px-3 min-w-[140px]">
                          {row.type === 'UNPLANNED' ? (
                            <span className="text-slate-400">—</span>
                          ) : (
                            <>
                              <div className={statusColorClass(row.sewingStatus)}>
                                {STATUS_TEXT_MAP[row.sewingStatus] || row.sewingStatus}
                                {row.sewingDurationLabel ? (
                                  <span className="font-mono tabular-nums text-slate-700 font-normal">
                                    {' '}
                                    · {row.sewingDurationLabel}
                                  </span>
                                ) : null}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate max-w-[130px] mt-0.5">
                                {row.sewingOperator ||
                                  (row.sewingStartDate ? formatStamp(row.sewingStartDate) : '—')}
                              </div>
                            </>
                          )}
                        </td>

                        {/* Wash */}
                        <td className="py-3 px-3 min-w-[115px]">
                          {row.type === 'UNPLANNED' ? (
                            <span className="text-slate-400">—</span>
                          ) : !row.hasWash ? (
                            <span className="text-slate-400">Skip</span>
                          ) : (
                            <>
                              <div className={statusColorClass(row.washingStatus)}>
                                {STATUS_TEXT_MAP[row.washingStatus] || row.washingStatus}
                                {row.washingDurationLabel ? (
                                  <span className="font-mono tabular-nums text-slate-700 font-normal">
                                    {' '}
                                    · {row.washingDurationLabel}
                                  </span>
                                ) : null}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate max-w-[110px] mt-0.5">
                                {row.washingOperator ||
                                  (row.washingStartDate ? formatStamp(row.washingStartDate) : '—')}
                              </div>
                            </>
                          )}
                        </td>

                        {/* Finishing */}
                        <td className="py-3 px-3 min-w-[125px]">
                          {row.type === 'UNPLANNED' ? (
                            <span className="text-slate-400">—</span>
                          ) : (
                            <>
                              <div className={statusColorClass(row.finishingStatus)}>
                                {STATUS_TEXT_MAP[row.finishingStatus] || row.finishingStatus}
                                {row.finishingDurationLabel ? (
                                  <span className="font-mono tabular-nums text-slate-700 font-normal">
                                    {' '}
                                    · {row.finishingDurationLabel}
                                  </span>
                                ) : null}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate max-w-[120px] mt-0.5">
                                {row.finishingOperator ||
                                  (row.finishingStartDate
                                    ? formatStamp(row.finishingStartDate)
                                    : '—')}
                              </div>
                            </>
                          )}
                        </td>

                        {/* Delivery */}
                        <td className="py-3 pl-3 pr-4 text-right font-mono tabular-nums min-w-[110px]">
                          <div className="text-slate-800">{formatShortDate(row.deliveryDate)}</div>
                          <div
                            className={`text-[11px] font-sans mt-0.5 ${
                              row.deliveryHealth === 'OVERDUE'
                                ? 'text-rose-700 font-semibold'
                                : row.deliveryHealth === 'DUE_SOON'
                                  ? 'text-amber-700 font-semibold'
                                  : row.deliveryHealth === 'COMPLETED'
                                    ? 'text-emerald-700 font-semibold'
                                    : 'text-slate-500'
                            }`}
                          >
                            {row.deliveryHealth === 'COMPLETED'
                              ? 'Delivered / Done'
                              : row.deliveryHealth === 'CANCELLED'
                                ? 'Cancelled'
                                : row.deliveryHealth === 'OVERDUE' && row.daysToDelivery !== null
                                  ? `${Math.abs(row.daysToDelivery)}d overdue`
                                  : row.deliveryHealth === 'DUE_SOON' && row.daysToDelivery !== null
                                    ? row.daysToDelivery === 0
                                      ? 'Due today'
                                      : `Due in ${row.daysToDelivery}d`
                                    : row.daysToDelivery !== null
                                      ? `${row.daysToDelivery}d left`
                                      : 'Scheduled'}
                          </div>
                        </td>
                      </tr>

                      {/* Expanded Operational Detail Drawer */}
                      {isExpanded && (
                        <tr className="bg-slate-50/70">
                          <td colSpan={12} className="px-6 py-4 border-t border-slate-200">
                            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6 text-xs">
                              {/* 1. Merchandising & Size Breakdown */}
                              <div className="space-y-2">
                                <p className="text-[11px] font-bold text-slate-900 pb-1 border-b border-slate-200">
                                  Merchandising &amp; Sizes
                                </p>
                                <div className="space-y-1 text-[11px]">
                                  <p>
                                    <span className="text-slate-500">Fabric:</span>{' '}
                                    <span className="text-slate-800 font-medium">
                                      {row.order.fabricType || 'N/A'}
                                    </span>
                                  </p>
                                  <p>
                                    <span className="text-slate-500">Size Category:</span>{' '}
                                    <span className="text-slate-800 font-medium">
                                      {row.order.sizeCategory || 'Standard'}
                                    </span>
                                  </p>
                                  <p>
                                    <span className="text-slate-500">Created:</span>{' '}
                                    <span className="font-mono text-slate-800">
                                      {formatShortDate(row.order.createdAt)}
                                    </span>
                                  </p>
                                  {row.order.notes && (
                                    <p className="text-slate-600 pt-1">
                                      <span className="text-slate-500">Notes:</span> {row.order.notes}
                                    </p>
                                  )}
                                  {row.order.sizeBreakdown &&
                                    Object.keys(row.order.sizeBreakdown).length > 0 && (
                                      <div className="pt-1.5">
                                        <span className="text-slate-500 block mb-1">
                                          Size Breakdown:
                                        </span>
                                        <div className="font-mono tabular-nums text-slate-800 leading-relaxed">
                                          {Object.entries(row.order.sizeBreakdown)
                                            .filter(([, qty]) => Number(qty) > 0)
                                            .map(([sz, qty]) => `${sz}: ${qty}`)
                                            .join(' · ') || '—'}
                                        </div>
                                      </div>
                                    )}
                                </div>
                              </div>

                              {/* 2. Fabric Store, CAD & Marker */}
                              <div className="space-y-2">
                                <p className="text-[11px] font-bold text-slate-900 pb-1 border-b border-slate-200">
                                  Fabric Store, CAD &amp; Marker
                                </p>
                                <div className="space-y-1 text-[11px]">
                                  <p>
                                    <span className="text-slate-500">CAD Consumption:</span>{' '}
                                    <span className="font-mono tabular-nums text-slate-800">
                                      {row.cadYdsPerDzn !== null
                                        ? `${row.cadYdsPerDzn} Yds/dzn (${row.cadTotalYards ?? 0} Yds total)`
                                        : 'Pending'}
                                    </span>
                                  </p>
                                  <p>
                                    <span className="text-slate-500">Store Fabric:</span>{' '}
                                    <span className="font-mono tabular-nums text-slate-800">
                                      {row.orderRolls.rollCount > 0
                                        ? `${row.orderRolls.originalYards} Yds recv · ${row.orderRolls.usedYards} used · ${row.orderRolls.currentYards} left`
                                        : 'No rolls received'}
                                    </span>
                                  </p>
                                  {row.fabricVarianceYards !== null && (
                                    <p>
                                      <span className="text-slate-500">Store vs CAD Variance:</span>{' '}
                                      <span
                                        className={`font-mono tabular-nums font-semibold ${
                                          row.fabricVarianceYards >= 0
                                            ? 'text-emerald-700'
                                            : 'text-rose-700'
                                        }`}
                                      >
                                        {row.fabricVarianceYards >= 0 ? '+' : ''}
                                        {row.fabricVarianceYards} Yds
                                      </span>
                                    </p>
                                  )}
                                  {row.batchRolls.rollCount > 0 && (
                                    <p>
                                      <span className="text-slate-500">Batch Rolls:</span>{' '}
                                      <span className="font-mono text-slate-800">
                                        {row.batchRolls.rollNumbers.join(', ')}
                                      </span>
                                    </p>
                                  )}
                                  {row.batchConsumptionYds !== null && (
                                    <p>
                                      <span className="text-slate-500">Batch Marker Cons.:</span>{' '}
                                      <span className="font-mono tabular-nums text-slate-800">
                                        {row.batchConsumptionYds} Yds
                                      </span>
                                    </p>
                                  )}
                                  {row.order.consumptionRemarks && (
                                    <p className="text-slate-600 pt-0.5">
                                      <span className="text-slate-500">CAD Remarks:</span>{' '}
                                      {row.order.consumptionRemarks}
                                    </p>
                                  )}
                                </div>
                              </div>

                              {/* 3. Trims, Buyer Feedback & IE */}
                              <div className="space-y-2">
                                <p className="text-[11px] font-bold text-slate-900 pb-1 border-b border-slate-200">
                                  Trims, Buyer Feedback &amp; IE
                                </p>
                                <div className="space-y-1 text-[11px]">
                                  <p>
                                    <span className="text-slate-500">Trims Checklist:</span>{' '}
                                    <span className="text-slate-800">
                                      Thread ({row.trimsSummary.items.thread ? 'OK' : 'No'}) · Zipper (
                                      {row.trimsSummary.items.zipper ? 'OK' : 'No'}) · Poly (
                                      {row.trimsSummary.items.poly ? 'OK' : 'No'}) · Button (
                                      {row.trimsSummary.items.button ? 'OK' : 'No'})
                                    </span>
                                  </p>
                                  <p>
                                    <span className="text-slate-500">Sample Feedback:</span>{' '}
                                    <span className="font-semibold text-slate-800">
                                      {row.feedbackStatus}
                                    </span>
                                    {row.feedbackNotes ? ` — ${row.feedbackNotes}` : ''}
                                  </p>
                                  <p>
                                    <span className="text-slate-500">IE Parameters:</span>{' '}
                                    <span className="font-mono tabular-nums text-slate-800">
                                      SMV {row.smv ?? '—'} · Manpower {row.manpower ?? '—'} · Eff{' '}
                                      {row.efficiencyPct !== null ? `${row.efficiencyPct}%` : '—'}
                                    </span>
                                  </p>
                                  {row.sewingBreakExcludedMs > 0 && (
                                    <p>
                                      <span className="text-slate-500">1–2 PM Break Deducted:</span>{' '}
                                      <span className="font-mono tabular-nums text-slate-800">
                                        {formatDurationMs(row.sewingBreakExcludedMs)}
                                      </span>
                                    </p>
                                  )}
                                </div>
                              </div>

                              {/* 4. Stage Timestamps & Operators */}
                              <div className="space-y-2">
                                <p className="text-[11px] font-bold text-slate-900 pb-1 border-b border-slate-200">
                                  Stage Timeline &amp; Operators
                                </p>
                                <div className="space-y-1 text-[11px]">
                                  <p>
                                    <span className="text-slate-500">Pattern Master:</span>{' '}
                                    <span className="text-slate-800">
                                      {row.masterName || 'Unallocated'}
                                      {masterDuration ? ` (${masterDuration})` : ''}
                                    </span>
                                  </p>
                                  <p>
                                    <span className="text-slate-500">Cutting:</span>{' '}
                                    <span className="font-mono text-slate-800">
                                      {STATUS_TEXT_MAP[row.cuttingStatus] || row.cuttingStatus}
                                      {row.cuttingDate ? ` · ${formatStamp(row.cuttingDate)}` : ''}
                                    </span>
                                  </p>
                                  <p>
                                    <span className="text-slate-500">Sewing:</span>{' '}
                                    <span className="font-mono text-slate-800">
                                      {formatStamp(row.sewingStartDate)} →{' '}
                                      {formatStamp(row.sewingEndDate)}
                                      {row.sewingOperator ? ` · ${row.sewingOperator}` : ''}
                                    </span>
                                  </p>
                                  <p>
                                    <span className="text-slate-500">Wash:</span>{' '}
                                    <span className="font-mono text-slate-800">
                                      {!row.hasWash
                                        ? 'Non-Wash (Skipped)'
                                        : `${formatStamp(row.washingStartDate)} → ${formatStamp(row.washingEndDate)}${row.washingOperator ? ` · ${row.washingOperator}` : ''}`}
                                    </span>
                                  </p>
                                  <p>
                                    <span className="text-slate-500">Finishing:</span>{' '}
                                    <span className="font-mono text-slate-800">
                                      {formatStamp(row.finishingStartDate)} →{' '}
                                      {formatStamp(row.finishingEndDate)}
                                      {row.finishingOperator ? ` · ${row.finishingOperator}` : ''}
                                    </span>
                                  </p>
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}

                {/* Grand Unified Totals Footer */}
                <tr className="bg-slate-100 font-bold text-slate-900 border-t-2 border-slate-300 text-xs">
                  <td colSpan={3} className="py-3.5 pl-4 pr-3 font-bold text-slate-700">
                    Grand Totals ({uniqueOrdersCount} Active Styles · {activeBatchCount} Batches)
                  </td>
                  <td className="py-3.5 px-3 font-mono tabular-nums text-slate-800">
                    {avgYdsPerDzn} avg/dzn · {storeFabricTotals.original}y recv
                  </td>
                  <td className="py-3.5 px-3 font-mono text-slate-500">—</td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums">
                    <div>{totalTargetQty.toLocaleString()}</div>
                    <div className="text-[11px] text-indigo-700">
                      {totalPlannedQty.toLocaleString()} bdl
                    </div>
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-800">
                    {avgEfficiencyPct !== null ? `${avgEfficiencyPct}% avg` : '—'}
                  </td>
                  <td className="py-3.5 px-3 font-mono tabular-nums text-slate-800">
                    {totalCutQty.toLocaleString()} pcs
                  </td>
                  <td className="py-3.5 px-3 font-mono tabular-nums text-slate-800">
                    {totalSewnQty.toLocaleString()} pcs
                  </td>
                  <td className="py-3.5 px-3 font-mono tabular-nums text-slate-800">
                    {totalWashedQty.toLocaleString()} pcs
                  </td>
                  <td className="py-3.5 px-3 font-mono tabular-nums text-emerald-700">
                    {totalFinishedQty.toLocaleString()} pcs
                  </td>
                  <td className="py-3.5 pl-3 pr-4 text-right font-mono tabular-nums text-rose-700">
                    Bal: {overallBalance.toLocaleString()}
                  </td>
                </tr>
              </>
            )}
          </tbody>
        </table>
      </div>

      {/* Fabric Usage by Style (Derived from cutPlans) */}
      <div className="space-y-3 pt-2">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 tracking-tight">
              Fabric Usage by Style
            </h3>
            <p className="text-xs text-slate-500">
              Calculated from cut plans · CAD submitted: {submittedConsumptionOrders.length} styles · Total CAD required: {totalFabricYardsRequired.toLocaleString()} Yds · Avg: {avgYdsPerDzn} Yds/Dzn
            </p>
          </div>
          <span className="text-[11px] font-mono text-slate-500">
            {styleFabricUsage.length} styles
          </span>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-lg custom-scrollbar">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <th className="py-2.5 px-3">Style Code</th>
                <th className="py-2.5 px-3 text-right">Rolls Used</th>
                <th className="py-2.5 px-3 text-right">Shared Rolls</th>
                <th className="py-2.5 px-3 text-right">Total Yards Issued</th>
                <th className="py-2.5 px-3 text-right">Total Yards Cut (Actual)</th>
                <th className="py-2.5 px-3 text-right">CAD Total Fabric</th>
                <th className="py-2.5 px-3 text-right">Diff (Actual − CAD)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs text-slate-700">
              {styleFabricUsage.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400">
                    No cut plan fabric usage recorded yet.
                  </td>
                </tr>
              ) : (
                styleFabricUsage.map(item => (
                  <tr key={item.styleCode} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-900">
                      {item.styleCode}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {item.rollsUsedCount}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {item.sharedRollsUsedCount > 0 ? (
                        <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold">
                          {item.sharedRollsUsedCount}
                        </span>
                      ) : (
                        '0'
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {item.totalYardsIssued.toFixed(2)} Yds
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                      {item.totalYardsCut.toFixed(2)} Yds
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                      {item.cadTotalYards !== null ? `${item.cadTotalYards.toFixed(2)} Yds` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {item.cadActualDifference !== null ? (
                        <span
                          className={`font-bold ${
                            item.cadActualDifference > 0
                              ? 'text-rose-700'
                              : item.cadActualDifference < 0
                                ? 'text-emerald-700'
                                : 'text-slate-700'
                          }`}
                        >
                          {item.cadActualDifference > 0 ? '+' : ''}
                          {item.cadActualDifference.toFixed(2)} Yds
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Shared Roll Register */}
      <div className="space-y-3 pt-2">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 tracking-tight">
              Shared Roll Register
            </h3>
            <p className="text-xs text-slate-500">
              Multi-style fabric rolls with derived cut consumption per style and remaining balance
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="p-3.5 rounded-lg border border-indigo-200 bg-indigo-50/40">
            <p className="text-[11px] font-semibold text-indigo-700">Shared Rolls</p>
            <p className="text-lg font-mono tabular-nums font-bold text-slate-900 mt-0.5">
              {sharedRollRegister.sharedRollsCount}
            </p>
          </div>
          <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/60">
            <p className="text-[11px] font-semibold text-slate-500">Total Yards on Shared Rolls</p>
            <p className="text-lg font-mono tabular-nums font-bold text-slate-900 mt-0.5">
              {sharedRollRegister.totalOriginalYards.toLocaleString()} Yds
            </p>
          </div>
          <div className="p-3.5 rounded-lg border border-emerald-200 bg-emerald-50/40">
            <p className="text-[11px] font-semibold text-emerald-700">Shared Yards Remaining</p>
            <p className="text-lg font-mono tabular-nums font-bold text-emerald-800 mt-0.5">
              {sharedRollRegister.totalRemainingYards.toLocaleString()} Yds
            </p>
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-lg custom-scrollbar">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <th className="py-2.5 px-3">Factory Roll No</th>
                <th className="py-2.5 px-3">Supplier Roll No</th>
                <th className="py-2.5 px-3">Pattern</th>
                <th className="py-2.5 px-3 text-right">Original Yards</th>
                <th className="py-2.5 px-3">Yards Used Per Style</th>
                <th className="py-2.5 px-3 text-right">Remaining Yards</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs text-slate-700">
              {sharedRollRegister.rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400">
                    No shared fabric rolls recorded.
                  </td>
                </tr>
              ) : (
                sharedRollRegister.rows.map(row => (
                  <tr key={row.roll.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-900">
                      {row.factoryRollNo}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600">
                      {row.supplierRollNo}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700">
                      {row.pattern}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {row.originalYards.toFixed(2)} Yds
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-indigo-700">
                      {row.usedByCompactText}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-emerald-700">
                      {row.remainingYards.toFixed(2)} Yds
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
