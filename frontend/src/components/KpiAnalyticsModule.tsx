import React, { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, orderBy, query } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { CutPlan, Order, StyleFeedback, User } from '../types';
import {
  computeExecutiveKpiReport,
  DatePreset,
  filterOrdersForKpi,
  KpiFilterState,
  PersonKpiMetrics
} from '../lib/kpiAnalyticsHelpers';
import { useDynamicMasters } from '../lib/masterSync';
import {
  Activity,
  ArrowUpDown,
  Award,
  BarChart3,
  Briefcase,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Filter,
  Gauge,
  RotateCcw,
  Scissors,
  Search,
  ShieldCheck,
  X,
  XCircle
} from 'lucide-react';

interface KpiAnalyticsModuleProps {
  user: User;
}

type AnalyticsTab = 'OVERVIEW' | 'MASTERS' | 'KAMS' | 'DELIVERY';
type ChartMetricKey = 'SCORE' | 'APPROVAL' | 'ONTIME' | 'VOLUME' | 'EFFICIENCY';
type SortMode = 'RANK' | 'ORDERS' | 'QTY' | 'ALPHA';

function formatNumber(n: number): string {
  return n.toLocaleString();
}

function getScoreTone(score: number | null): {
  text: string;
  bar: string;
  bg: string;
  ring: string;
} {
  if (score === null) {
    return {
      text: 'text-slate-400',
      bar: 'bg-slate-300',
      bg: 'bg-slate-100',
      ring: '#cbd5e1'
    };
  }
  if (score >= 85) {
    return {
      text: 'text-emerald-700',
      bar: 'bg-emerald-500',
      bg: 'bg-emerald-50',
      ring: '#10b981'
    };
  }
  if (score >= 65) {
    return {
      text: 'text-indigo-700',
      bar: 'bg-indigo-500',
      bg: 'bg-indigo-50',
      ring: '#6366f1'
    };
  }
  if (score >= 45) {
    return {
      text: 'text-amber-700',
      bar: 'bg-amber-500',
      bg: 'bg-amber-50',
      ring: '#f59e0b'
    };
  }
  return {
    text: 'text-rose-700',
    bar: 'bg-rose-500',
    bg: 'bg-rose-50',
    ring: '#ef4444'
  };
}

function SvgApprovalDonut({
  approved,
  revision,
  rejected,
  pending,
  approvalRate
}: {
  approved: number;
  revision: number;
  rejected: number;
  pending: number;
  approvalRate: string;
}) {
  const [hoveredSegment, setHoveredSegment] = useState<string | null>(null);
  const total = approved + revision + rejected + pending;

  const segments = [
    { key: 'Approved', value: approved, color: '#10b981', textColor: 'text-emerald-700' },
    { key: 'Revision', value: revision, color: '#f59e0b', textColor: 'text-amber-700' },
    { key: 'Rejected', value: rejected, color: '#ef4444', textColor: 'text-rose-700' },
    { key: 'Pending', value: pending, color: '#cbd5e1', textColor: 'text-slate-600' }
  ];

  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  let cumulativeRatio = 0;

  return (
    <div className="flex flex-col sm:flex-row items-center gap-6">
      <div className="relative w-40 h-40 shrink-0 flex items-center justify-center">
        <svg viewBox="0 0 144 144" className="w-full h-full -rotate-90">
          <circle
            cx="72"
            cy="72"
            r={radius}
            fill="none"
            stroke="#f1f5f9"
            strokeWidth="16"
          />
          {total > 0 &&
            segments.map((seg) => {
              if (seg.value === 0) return null;
              const ratio = seg.value / total;
              const dashLength = ratio * circumference;
              const dashOffset = -cumulativeRatio * circumference;
              cumulativeRatio += ratio;
              const isHovered = hoveredSegment === seg.key;

              return (
                <circle
                  key={seg.key}
                  cx="72"
                  cy="72"
                  r={radius}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth={isHovered ? 20 : 16}
                  strokeDasharray={`${dashLength} ${circumference}`}
                  strokeDashoffset={dashOffset}
                  className="transition-all duration-200 cursor-pointer"
                  onMouseEnter={() => setHoveredSegment(seg.key)}
                  onMouseLeave={() => setHoveredSegment(null)}
                />
              );
            })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            {hoveredSegment || 'Approval'}
          </span>
          <span className="text-2xl font-black text-slate-900 tabular-nums leading-tight mt-0.5">
            {hoveredSegment
              ? segments.find((s) => s.key === hoveredSegment)?.value ?? 0
              : approvalRate !== '—'
              ? `${approvalRate}%`
              : '—'}
          </span>
          <span className="text-[10px] font-medium text-slate-500 tabular-nums">
            {hoveredSegment
              ? total > 0
                ? `${Math.round(((segments.find((s) => s.key === hoveredSegment)?.value ?? 0) / total) * 100)}% of total`
                : '0%'
              : `${approved}/${approved + rejected} decided`}
          </span>
        </div>
      </div>

      <div className="flex-1 w-full grid grid-cols-2 gap-2.5">
        {segments.map((seg) => {
          const pct = total > 0 ? Math.round((seg.value / total) * 100) : 0;
          const isHovered = hoveredSegment === seg.key;
          return (
            <div
              key={seg.key}
              onMouseEnter={() => setHoveredSegment(seg.key)}
              onMouseLeave={() => setHoveredSegment(null)}
              className={`p-3 rounded-xl border transition-colors cursor-default ${
                isHovered
                  ? 'bg-slate-50 border-slate-300'
                  : 'bg-white border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span
                    className="w-2.5 h-2.5 rounded-sm shrink-0"
                    style={{ backgroundColor: seg.color }}
                  />
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    {seg.key}
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-slate-400 tabular-nums">
                  {pct}%
                </span>
              </div>
              <p className={`text-xl font-black tabular-nums mt-1 ${seg.textColor}`}>
                {seg.value}
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function SvgScoreRing({ score, size = 64 }: { score: number | null; size?: number }) {
  const tone = getScoreTone(score);
  const strokeWidth = 6;
  const r = (size - strokeWidth) / 2;
  const circ = 2 * Math.PI * r;
  const pct = score !== null ? Math.max(0, Math.min(100, score)) / 100 : 0;

  return (
    <div
      className="relative inline-flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="#e2e8f0"
          strokeWidth={strokeWidth}
        />
        {score !== null && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={tone.ring}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={`${pct * circ} ${circ}`}
          />
        )}
      </svg>
      <span className={`absolute text-sm font-black tabular-nums ${tone.text}`}>
        {score !== null ? score : '—'}
      </span>
    </div>
  );
}

function InteractiveComparisonChart({
  title,
  subtitle,
  items,
  metricKey,
  onMetricChange,
  selectedPerson,
  onSelectPerson
}: {
  title: string;
  subtitle: string;
  items: PersonKpiMetrics[];
  metricKey: ChartMetricKey;
  onMetricChange: (m: ChartMetricKey) => void;
  selectedPerson: PersonKpiMetrics | null;
  onSelectPerson: (p: PersonKpiMetrics) => void;
}) {
  const [hoveredName, setHoveredName] = useState<string | null>(null);

  const metricMeta: Record<
    ChartMetricKey,
    { label: string; unit: string; color: string; maxFixed?: number }
  > = {
    SCORE: { label: 'Performance Index', unit: 'pts', color: '#4f46e5', maxFixed: 100 },
    APPROVAL: { label: 'Buyer Approval %', unit: '%', color: '#7c3aed', maxFixed: 100 },
    ONTIME: { label: 'On-Time Delivery %', unit: '%', color: '#10b981', maxFixed: 100 },
    VOLUME: { label: 'Allocated Styles', unit: 'styles', color: '#0284c7' },
    EFFICIENCY: { label: 'Floor Efficiency %', unit: '%', color: '#d97706', maxFixed: 120 }
  };

  const getMetricValue = (p: PersonKpiMetrics): number | null => {
    switch (metricKey) {
      case 'SCORE':
        return p.performanceScore;
      case 'APPROVAL':
        return p.approvalRate;
      case 'ONTIME':
        return p.onTimeRate;
      case 'VOLUME':
        return p.activeOrders;
      case 'EFFICIENCY':
        return p.avgEfficiencyPct;
    }
  };

  const visibleItems = items.slice(0, 12);
  const numericValues = visibleItems
    .map((p) => getMetricValue(p))
    .filter((v): v is number => v !== null);
  const dynamicMax =
    metricMeta[metricKey].maxFixed ||
    Math.max(5, ...(numericValues.length > 0 ? numericValues : [5]));

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 pb-4">
        <div>
          <h3 className="text-base font-bold text-slate-900 tracking-tight">{title}</h3>
          <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
        </div>

        <div className="flex flex-wrap gap-1.5 bg-slate-100 p-1 rounded-xl">
          {(Object.keys(metricMeta) as ChartMetricKey[]).map((key) => {
            const active = metricKey === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => onMetricChange(key)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {metricMeta[key].label}
              </button>
            );
          })}
        </div>
      </div>

      {visibleItems.length === 0 ? (
        <div className="py-12 text-center text-xs text-slate-500">
          No records match the current filter criteria.
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleItems.map((person) => {
            const val = getMetricValue(person);
            const pct = val !== null ? Math.min(100, Math.max(0, (val / dynamicMax) * 100)) : 0;
            const isSelected =
              selectedPerson?.name === person.name && selectedPerson?.role === person.role;
            const isHovered = hoveredName === person.name;

            return (
              <button
                key={`${person.role}-${person.name}`}
                type="button"
                onClick={() => onSelectPerson(person)}
                onMouseEnter={() => setHoveredName(person.name)}
                onMouseLeave={() => setHoveredName(null)}
                className={`w-full text-left p-2.5 rounded-xl border transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-indigo-50/70 border-indigo-300'
                    : isHovered
                    ? 'bg-slate-50 border-slate-300'
                    : 'bg-white border-slate-100 hover:border-slate-200'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-xs font-bold text-slate-900 truncate">
                      {person.name}
                    </span>
                    <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                      {person.activeOrders} styles · {formatNumber(person.totalTargetPcs)} pcs
                    </span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 text-xs tabular-nums">
                    <span className="text-[11px] text-slate-500 hidden sm:inline">
                      Appr {person.approvalRate !== null ? `${person.approvalRate}%` : '—'} · OTD{' '}
                      {person.onTimeRate !== null ? `${person.onTimeRate}%` : '—'}
                    </span>
                    <span className="font-bold text-slate-900 min-w-[54px] text-right">
                      {val !== null ? `${val} ${metricMeta[metricKey].unit}` : 'No data'}
                    </span>
                  </div>
                </div>

                <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${val !== null ? Math.max(2, pct) : 0}%`,
                      backgroundColor: isSelected ? '#4338ca' : metricMeta[metricKey].color
                    }}
                  />
                </div>
              </button>
            );
          })}
          {items.length > 12 && (
            <p className="text-[11px] text-slate-400 text-right pt-1">
              Showing top 12 of {items.length} entries. Use the table below to inspect all records.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function EntityInspectorDrawer({
  person,
  onClose,
  onApplyPersonFilter
}: {
  person: PersonKpiMetrics;
  onClose: () => void;
  onApplyPersonFilter: (person: PersonKpiMetrics) => void;
}) {
  const isMaster = person.role === 'MASTER';
  const stageEntries = [
    { label: 'Pattern & Store', count: person.stageCounts['Pattern & Store'], color: 'bg-slate-500' },
    { label: 'Cutting Floor', count: person.stageCounts['Cutting Floor'], color: 'bg-blue-500' },
    { label: 'Sewing Line', count: person.stageCounts['Sewing Line'], color: 'bg-indigo-500' },
    { label: 'Wash House', count: person.stageCounts['Wash House'], color: 'bg-cyan-500' },
    { label: 'Finishing', count: person.stageCounts['Finishing'], color: 'bg-purple-500' },
    { label: 'Finished', count: person.stageCounts['Finished'], color: 'bg-emerald-500' }
  ];

  return (
    <div className="bg-white rounded-2xl border border-indigo-200 shadow-sm overflow-hidden">
      {/* Inspector Header */}
      <div className="bg-slate-900 text-white p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="bg-white rounded-2xl p-1.5">
            <SvgScoreRing score={person.performanceScore} size={56} />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-widest text-indigo-300">
              {isMaster ? 'Pattern Master Profile' : 'Key Account Manager Profile'}
            </p>
            <h3 className="text-lg sm:text-xl font-black tracking-tight truncate">
              {person.name}
            </h3>
            <p className="text-xs text-slate-300 tabular-nums mt-0.5">
              {person.activeOrders} active styles · {person.finishedOrders} finished ·{' '}
              {formatNumber(person.totalTargetPcs)} pcs
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onApplyPersonFilter(person)}
            className="px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer"
          >
            Focus Dashboard on {isMaster ? 'Master' : 'KAM'}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close inspector"
            className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl transition-colors cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="p-5 sm:p-6 space-y-6">
        {/* Micro KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Buyer Approval
            </p>
            <p className="text-xl font-black text-purple-700 tabular-nums mt-1">
              {person.approvalRate !== null ? `${person.approvalRate}%` : '—'}
            </p>
            <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
              {person.approvedCount} Appr · {person.rejectedCount} Rej · {person.revisionCount} Rev
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              On-Time Delivery
            </p>
            <p className="text-xl font-black text-emerald-700 tabular-nums mt-1">
              {person.onTimeRate !== null ? `${person.onTimeRate}%` : '—'}
            </p>
            <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
              {person.onTimeCount} On-Time · {person.delayedCount} Delayed
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Floor Efficiency
            </p>
            <p className="text-xl font-black text-indigo-700 tabular-nums mt-1">
              {person.avgEfficiencyPct !== null ? `${person.avgEfficiencyPct}%` : '—'}
            </p>
            <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
              {person.efficiencySampleCount} styles w/ SMV
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Avg Lead Time
            </p>
            <p className="text-xl font-black text-slate-900 tabular-nums mt-1">
              {person.avgActualLeadTimeDays !== null ? `${person.avgActualLeadTimeDays}d` : '—'}
            </p>
            <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
              Planned:{' '}
              {person.avgPlannedLeadTimeDays !== null ? `${person.avgPlannedLeadTimeDays}d` : '—'}
            </p>
          </div>
        </div>

        {/* Breakdown Row: Stage Flow + Buyers + Counterparts */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Stage Distribution */}
          <div className="p-4 rounded-xl border border-slate-200 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
              Pipeline Stage Mix
            </h4>
            <div className="space-y-2">
              {stageEntries.map((st) => {
                const widthPct =
                  person.activeOrders > 0 ? (st.count / person.activeOrders) * 100 : 0;
                return (
                  <div key={st.label} className="space-y-1">
                    <div className="flex justify-between text-[11px] tabular-nums">
                      <span className="font-medium text-slate-600">{st.label}</span>
                      <span className="font-bold text-slate-900">{st.count}</span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${st.color}`}
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Buyer Portfolio */}
          <div className="p-4 rounded-xl border border-slate-200 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
              Buyer Mix ({person.buyerCounts.length})
            </h4>
            {person.buyerCounts.length === 0 ? (
              <p className="text-xs text-slate-400">No styles assigned.</p>
            ) : (
              <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                {person.buyerCounts.map((b) => (
                  <div
                    key={b.buyer}
                    className="flex items-center justify-between text-xs py-1 border-b border-slate-100 last:border-0"
                  >
                    <span className="font-semibold text-slate-800 truncate pr-2">{b.buyer}</span>
                    <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                      {b.count} styles · {formatNumber(b.pcs)} pcs
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Counterparts & Fabric Metrics */}
          <div className="p-4 rounded-xl border border-slate-200 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
              {isMaster ? 'Assigned From KAMs' : 'Allocated Pattern Masters'}
            </h4>
            {person.counterpartCounts.length === 0 ? (
              <p className="text-xs text-slate-400">No pairings yet.</p>
            ) : (
              <div className="space-y-2 max-h-32 overflow-y-auto pr-1">
                {person.counterpartCounts.map((c) => (
                  <div
                    key={c.name}
                    className="flex items-center justify-between text-xs py-1 border-b border-slate-100 last:border-0"
                  >
                    <span className="font-semibold text-slate-800 truncate pr-2">{c.name}</span>
                    <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                      {c.count} styles
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-2 text-[11px] tabular-nums">
              <div>
                <span className="text-slate-400 block">Fabric Consumption</span>
                <span className="font-bold text-slate-800">
                  {formatNumber(person.totalFabricYards)} yds
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Wash / Non-Wash</span>
                <span className="font-bold text-slate-800">
                  {person.washOrders}W / {person.nonWashOrders}NW
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Style Ledger for this Person */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
              Style Ledger ({person.orders.length})
            </h4>
            <span className="text-[11px] text-slate-400 tabular-nums">
              Consumption submitted: {person.consumptionSubmittedCount}/{person.activeOrders}
            </span>
          </div>
          {person.orders.length === 0 ? (
            <div className="p-6 text-center bg-slate-50 rounded-xl border border-slate-200 text-xs text-slate-500">
              No styles found for this {isMaster ? 'Pattern Master' : 'KAM'} in the selected window.
            </div>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 px-3">Ref / Style</th>
                    <th className="py-2.5 px-3">Buyer</th>
                    <th className="py-2.5 px-3">{isMaster ? 'KAM' : 'Pattern Master'}</th>
                    <th className="py-2.5 px-3 text-right">Qty</th>
                    <th className="py-2.5 px-3">Stage</th>
                    <th className="py-2.5 px-3">Approval</th>
                    <th className="py-2.5 px-3 text-right">Delivery / Eff</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {person.orders.slice(0, 20).map((d) => (
                    <tr key={d.order.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-900">{d.order.styleCode}</div>
                        <div className="text-[11px] text-slate-400 tabular-nums">
                          {d.order.referenceNumber || d.order.poNumber || '—'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 font-medium">{d.order.buyer}</td>
                      <td className="py-2.5 px-3 text-slate-600">
                        {isMaster ? d.kamName : d.masterName}
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold text-slate-800 tabular-nums">
                        {d.order.targetQty}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="text-[11px] font-semibold text-slate-700">
                          {d.currentStageLabel}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`text-[11px] font-bold ${
                            d.feedbackStatus === 'APPROVED'
                              ? 'text-emerald-700'
                              : d.feedbackStatus === 'REJECTED'
                              ? 'text-rose-700'
                              : d.feedbackStatus === 'REVISION'
                              ? 'text-amber-700'
                              : 'text-slate-400'
                          }`}
                        >
                          {d.feedbackStatus}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums">
                        {d.isFinished ? (
                          <span
                            className={`text-[11px] font-bold ${
                              d.isOnTime ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {d.isOnTime ? 'On-Time' : 'Delayed'} ({d.actualLeadTimeDays}d)
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-500">
                            {d.efficiencyPct !== null ? `${d.efficiencyPct}% eff` : 'In Pipeline'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function PersonLeaderboardTable({
  title,
  role,
  rows,
  sortMode,
  onSortChange,
  showAllRoster,
  onToggleShowAllRoster,
  selectedPerson,
  onSelectPerson
}: {
  title: string;
  role: 'MASTER' | 'KAM';
  rows: PersonKpiMetrics[];
  sortMode: SortMode;
  onSortChange: (mode: SortMode) => void;
  showAllRoster: boolean;
  onToggleShowAllRoster: () => void;
  selectedPerson: PersonKpiMetrics | null;
  onSelectPerson: (p: PersonKpiMetrics) => void;
}) {
  return (
    <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
      <div className="p-5 sm:p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900 tracking-tight">{title}</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Click any {role === 'MASTER' ? 'Pattern Master' : 'KAM'} row to open their live style
            breakdown &amp; buyer portfolio
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleShowAllRoster}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
              showAllRoster
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            {showAllRoster ? 'Showing Full Roster' : 'Active Only'}
          </button>

          <div className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5">
            <ArrowUpDown size={13} className="text-slate-400" />
            <select
              value={sortMode}
              onChange={(e) => onSortChange(e.target.value as SortMode)}
              className="bg-transparent text-xs font-semibold text-slate-700 focus:outline-none cursor-pointer"
            >
              <option value="RANK">Sort: Score</option>
              <option value="ORDERS">Sort: Styles</option>
              <option value="QTY">Sort: Qty (pcs)</option>
              <option value="ALPHA">Sort: Name</option>
            </select>
          </div>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="py-12 text-center text-xs text-slate-500">
          No active records for this view under the current filter.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/80 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">{role === 'MASTER' ? 'Pattern Master' : 'KAM'}</th>
                <th className="py-3 px-3 text-center">Styles (Fin / Act)</th>
                <th className="py-3 px-3 text-right">Target Qty</th>
                <th className="py-3 px-3 text-center">Buyer Approval</th>
                <th className="py-3 px-3 text-center">On-Time Delivery</th>
                <th className="py-3 px-3 text-center">Avg Lead</th>
                <th className="py-3 px-3 text-center">Efficiency</th>
                <th className="py-3 px-4 text-right">Index</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {rows.map((p) => {
                const isSelected =
                  selectedPerson?.name === p.name && selectedPerson?.role === p.role;
                const scoreTone = getScoreTone(p.performanceScore);

                return (
                  <tr
                    key={`${p.role}-${p.name}`}
                    onClick={() => onSelectPerson(p)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            p.activeOrders > 0 ? scoreTone.bar : 'bg-slate-300'
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 flex items-center gap-1.5">
                            <span className="truncate">{p.name}</span>
                            <ChevronRight size={13} className="text-slate-300 shrink-0" />
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {p.buyerCounts.length}{' '}
                            {p.buyerCounts.length === 1 ? 'buyer' : 'buyers'} ·{' '}
                            {formatNumber(p.totalFabricYards)} yds
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="py-3.5 px-3 text-center tabular-nums">
                      <span className="font-bold text-slate-900">{p.activeOrders}</span>
                      <span className="text-slate-400 text-[11px] ml-1">
                        ({p.finishedOrders} fin)
                      </span>
                    </td>

                    <td className="py-3.5 px-3 text-right font-semibold text-slate-800 tabular-nums">
                      {formatNumber(p.totalTargetPcs)} <span className="text-slate-400 text-[10px]">pcs</span>
                    </td>

                    <td className="py-3.5 px-3 text-center tabular-nums">
                      {p.approvalRate !== null ? (
                        <div>
                          <span className="font-bold text-purple-700">{p.approvalRate}%</span>
                          <span className="block text-[10px] text-slate-400">
                            {p.approvedCount}A / {p.rejectedCount}R / {p.revisionCount}Rev
                          </span>
                        </div>
                      ) : (
                        <span className="text-slate-400">
                          {p.revisionCount > 0 ? `${p.revisionCount} Rev` : '—'}
                        </span>
                      )}
                    </td>

                    <td className="py-3.5 px-3 text-center tabular-nums">
                      {p.onTimeRate !== null ? (
                        <div>
                          <span
                            className={`font-bold ${
                              p.onTimeRate >= 85
                                ? 'text-emerald-700'
                                : p.onTimeRate >= 60
                                ? 'text-amber-700'
                                : 'text-rose-700'
                            }`}
                          >
                            {p.onTimeRate}%
                          </span>
                          <span className="block text-[10px] text-slate-400">
                            {p.onTimeCount}/{p.finishedOrders} on-time
                          </span>
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>

                    <td className="py-3.5 px-3 text-center tabular-nums font-semibold text-slate-700">
                      {p.avgActualLeadTimeDays !== null ? `${p.avgActualLeadTimeDays}d` : '—'}
                    </td>

                    <td className="py-3.5 px-3 text-center tabular-nums font-semibold text-indigo-700">
                      {p.avgEfficiencyPct !== null ? `${p.avgEfficiencyPct}%` : '—'}
                    </td>

                    <td className="py-3.5 px-4 text-right tabular-nums">
                      {p.performanceScore !== null ? (
                        <div className="inline-flex items-center gap-2 justify-end">
                          <div className="w-14 h-1.5 bg-slate-100 rounded-full overflow-hidden hidden sm:block">
                            <div
                              className={`h-full rounded-full ${scoreTone.bar}`}
                              style={{ width: `${Math.min(100, p.performanceScore)}%` }}
                            />
                          </div>
                          <span className={`font-black ${scoreTone.text}`}>
                            {p.performanceScore}
                          </span>
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function KpiAnalyticsModule({ user }: KpiAnalyticsModuleProps) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [cutPlans, setCutPlans] = useState<CutPlan[]>([]);
  const [feedbacks, setFeedbacks] = useState<Record<string, StyleFeedback>>({});
  const [loading, setLoading] = useState(true);

  const [activeTab, setActiveTab] = useState<AnalyticsTab>('OVERVIEW');
  const [filters, setFilters] = useState<KpiFilterState>({
    datePreset: 'ALL',
    customStartDate: '',
    customEndDate: '',
    buyer: 'ALL',
    kam: 'ALL',
    master: 'ALL',
    search: ''
  });

  const [masterMetricKey, setMasterMetricKey] = useState<ChartMetricKey>('SCORE');
  const [kamMetricKey, setKamMetricKey] = useState<ChartMetricKey>('SCORE');
  const [masterSort, setMasterSort] = useState<SortMode>('RANK');
  const [kamSort, setKamSort] = useState<SortMode>('RANK');
  const [showAllMasters, setShowAllMasters] = useState(false);
  const [showAllKams, setShowAllKams] = useState(true);
  const [selectedPersonKey, setSelectedPersonKey] = useState<{
    role: 'MASTER' | 'KAM';
    name: string;
  } | null>(null);

  useEffect(() => {
    const unsubOrders = onSnapshot(
      query(collection(db, 'orders'), orderBy('createdAt', 'desc')),
      (snapshot) => {
        setOrders(snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() } as Order)));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
    );

    const unsubPlans = onSnapshot(
      collection(db, 'cutPlans'),
      (snapshot) => {
        setCutPlans(snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() } as CutPlan)));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'cutPlans')
    );

    const unsubFeedbacks = onSnapshot(
      collection(db, 'styleFeedbacks'),
      (snapshot) => {
        const map: Record<string, StyleFeedback> = {};
        snapshot.docs.forEach((doc) => {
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

  const { masterNames: dynamicMasterNames } = useDynamicMasters(user);

  // Baseline unfiltered report for dropdown options
  const baselineReport = useMemo(
    () => computeExecutiveKpiReport(orders, cutPlans, feedbacks, dynamicMasterNames),
    [orders, cutPlans, feedbacks, dynamicMasterNames]
  );

  const buyerOptions = useMemo(() => {
    const set = new Set<string>();
    orders.forEach((o) => {
      if (o.buyer) set.add(o.buyer.trim());
    });
    return Array.from(set).sort();
  }, [orders]);

  const masterOptions = useMemo(
    () => baselineReport.masterMetrics.map((m) => m.name),
    [baselineReport.masterMetrics]
  );

  const kamOptions = useMemo(
    () => baselineReport.kamMetrics.map((k) => k.name),
    [baselineReport.kamMetrics]
  );

  const filteredOrders = useMemo(
    () => filterOrdersForKpi(orders, filters),
    [orders, filters]
  );

  const report = useMemo(
    () => computeExecutiveKpiReport(filteredOrders, cutPlans, feedbacks, dynamicMasterNames),
    [filteredOrders, cutPlans, feedbacks, dynamicMasterNames]
  );

  const sortPeople = (list: PersonKpiMetrics[], mode: SortMode, showAll: boolean) => {
    const filtered = showAll ? list : list.filter((p) => p.totalOrders > 0);
    return [...filtered].sort((a, b) => {
      if (mode === 'ALPHA') return a.name.localeCompare(b.name);
      if (mode === 'ORDERS') {
        return b.activeOrders - a.activeOrders || b.totalTargetPcs - a.totalTargetPcs;
      }
      if (mode === 'QTY') {
        return b.totalTargetPcs - a.totalTargetPcs || b.activeOrders - a.activeOrders;
      }
      // RANK
      const scoreA = a.performanceScore ?? -1;
      const scoreB = b.performanceScore ?? -1;
      if (scoreB !== scoreA) return scoreB - scoreA;
      return b.activeOrders - a.activeOrders || a.name.localeCompare(b.name);
    });
  };

  const sortedMasters = useMemo(
    () => sortPeople(report.masterMetrics, masterSort, showAllMasters),
    [report.masterMetrics, masterSort, showAllMasters]
  );

  const sortedKams = useMemo(
    () => sortPeople(report.kamMetrics, kamSort, showAllKams),
    [report.kamMetrics, kamSort, showAllKams]
  );

  const selectedPerson = useMemo(() => {
    if (!selectedPersonKey) return null;
    const pool =
      selectedPersonKey.role === 'MASTER' ? report.masterMetrics : report.kamMetrics;
    return pool.find((p) => p.name === selectedPersonKey.name) || null;
  }, [selectedPersonKey, report]);

  const hasActiveFilters =
    filters.datePreset !== 'ALL' ||
    filters.buyer !== 'ALL' ||
    filters.kam !== 'ALL' ||
    filters.master !== 'ALL' ||
    Boolean(filters.search?.trim());

  const resetFilters = () => {
    setFilters({
      datePreset: 'ALL',
      customStartDate: '',
      customEndDate: '',
      buyer: 'ALL',
      kam: 'ALL',
      master: 'ALL',
      search: ''
    });
  };

  const handleSelectPerson = (p: PersonKpiMetrics) => {
    setSelectedPersonKey((prev) =>
      prev && prev.name === p.name && prev.role === p.role
        ? null
        : { role: p.role, name: p.name }
    );
  };

  const handleFocusPersonFilter = (p: PersonKpiMetrics) => {
    if (p.role === 'MASTER') {
      setFilters((f) => ({ ...f, master: p.name }));
    } else {
      setFilters((f) => ({ ...f, kam: p.name }));
    }
  };

  // Access check: Visible to ADMIN, MERCHANDISER and PLANNER only
  const canViewKpi =
    Boolean(user.roles?.some((r) => ['ADMIN', 'MERCHANDISER', 'PLANNER'].includes(r))) ||
    Boolean(user.viewOnlyRoles?.some((r) => ['ADMIN', 'MERCHANDISER', 'PLANNER'].includes(r)));

  if (!canViewKpi) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center py-20 text-center p-6 bg-slate-50">
        <div className="w-16 h-16 bg-rose-50 text-rose-600 rounded-2xl flex items-center justify-center mb-4 border border-rose-200">
          <ShieldCheck size={32} />
        </div>
        <h2 className="text-xl font-black text-slate-900 uppercase tracking-tight">
          Access Restricted
        </h2>
        <p className="text-xs text-slate-500 max-w-sm mt-1">
          The KPI &amp; Analytics dashboard is accessible exclusively to ADMIN, MERCHANDISER, and
          PLANNER roles.
        </p>
      </div>
    );
  }

  const stageCards = [
    {
      label: 'Store Room',
      days: report.averageStageTimes.store,
      desc: 'Inward & Fabric Audit',
      color: 'bg-blue-500'
    },
    {
      label: 'Cutting Floor',
      days: report.averageStageTimes.cutting,
      desc: 'Marker & Lay Cutting',
      color: 'bg-indigo-500'
    },
    {
      label: 'Sewing Line',
      days: report.averageStageTimes.sewing,
      desc: 'Garment Assembly',
      color: 'bg-purple-500'
    },
    {
      label: 'Wash House',
      days: report.averageStageTimes.wash,
      desc: 'Wet/Dry Process',
      color: 'bg-cyan-500'
    },
    {
      label: 'Finishing',
      days: report.averageStageTimes.finishing,
      desc: 'Pressing & Packing',
      color: 'bg-emerald-500'
    }
  ];

  const maxStageDays = Math.max(
    1,
    ...stageCards.map((s) => (typeof s.days === 'number' ? s.days : 0))
  );

  const activeMasterCount = report.masterMetrics.filter((m) => m.activeOrders > 0).length;
  const activeKamCount = report.kamMetrics.filter((k) => k.activeOrders > 0).length;

  return (
    <div className="space-y-6">
      {/* Executive Header & View Lens Switcher */}
      <div className="bg-slate-900 rounded-2xl p-5 sm:p-7 text-white border border-slate-800 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-indigo-400">
              Pattern Master &amp; KAM Performance Intelligence
            </p>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight mt-1">
              KPI &amp; Analytics
            </h1>
            <p className="text-xs text-slate-400 tabular-nums mt-1">
              {filteredOrders.length} styles · {formatNumber(report.totalTargetPcs)} pcs ·{' '}
              {activeMasterCount} active Masters · {activeKamCount} active KAMs
            </p>
          </div>

          <div className="flex flex-wrap gap-1.5 bg-slate-800/80 p-1 rounded-xl border border-slate-700/70">
            {[
              { id: 'OVERVIEW' as AnalyticsTab, label: 'Executive Overview', icon: BarChart3 },
              { id: 'MASTERS' as AnalyticsTab, label: 'Pattern Masters', icon: Scissors },
              { id: 'KAMS' as AnalyticsTab, label: 'KAM Portfolio', icon: Briefcase },
              { id: 'DELIVERY' as AnalyticsTab, label: 'Delivery & Stages', icon: Activity }
            ].map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-300 hover:text-white hover:bg-slate-700/60'
                  }`}
                >
                  <Icon size={14} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Interactive Global Filter Bar */}
        <div className="pt-4 border-t border-slate-800 flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400 mr-1">
              <Filter size={12} /> Window
            </span>
            {(
              [
                { id: 'ALL', label: 'All Time' },
                { id: '7D', label: '7D' },
                { id: '30D', label: '30D' },
                { id: '90D', label: '90D' },
                { id: 'THIS_MONTH', label: 'This Month' },
                { id: 'CUSTOM', label: 'Custom' }
              ] as { id: DatePreset; label: string }[]
            ).map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => setFilters((f) => ({ ...f, datePreset: preset.id }))}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  filters.datePreset === preset.id
                    ? 'bg-white text-slate-900'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {preset.label}
              </button>
            ))}

            {filters.datePreset === 'CUSTOM' && (
              <div className="flex flex-wrap items-center gap-2 ml-1">
                <input
                  type="date"
                  value={filters.customStartDate || ''}
                  onChange={(e) =>
                    setFilters((f) => ({ ...f, customStartDate: e.target.value }))
                  }
                  className="bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-white"
                />
                <span className="text-slate-500 text-xs">to</span>
                <input
                  type="date"
                  value={filters.customEndDate || ''}
                  onChange={(e) =>
                    setFilters((f) => ({ ...f, customEndDate: e.target.value }))
                  }
                  className="bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-white"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            <div className="relative">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="text"
                value={filters.search || ''}
                onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
                placeholder="Search style, ref #, PO..."
                className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-8 pr-3 py-2 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <select
              value={filters.master || 'ALL'}
              onChange={(e) => setFilters((f) => ({ ...f, master: e.target.value }))}
              className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">All Pattern Masters</option>
              {masterOptions.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            <select
              value={filters.kam || 'ALL'}
              onChange={(e) => setFilters((f) => ({ ...f, kam: e.target.value }))}
              className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">All KAMs</option>
              {kamOptions.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>

            <select
              value={filters.buyer || 'ALL'}
              onChange={(e) => setFilters((f) => ({ ...f, buyer: e.target.value }))}
              className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">All Buyers ({buyerOptions.length})</option>
              {buyerOptions.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={!hasActiveFilters}
              onClick={resetFilters}
              className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold border transition-colors ${
                hasActiveFilters
                  ? 'bg-slate-800 border-slate-600 text-white hover:bg-slate-700 cursor-pointer'
                  : 'bg-slate-900 border-slate-800 text-slate-600 cursor-not-allowed'
              }`}
            >
              <RotateCcw size={13} />
              <span>Reset Filters</span>
            </button>
          </div>
        </div>
      </div>

      {/* Top Executive KPI Ledger */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Sample Lead Time */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Sample Lead Time
              </p>
              <div className="flex items-baseline gap-2 mt-2">
                <p className="text-3xl font-black text-slate-900 tabular-nums leading-none">
                  {report.leadTimeStats.actualAvg !== null
                    ? report.leadTimeStats.actualAvg
                    : '—'}
                </p>
                <span className="text-xs font-semibold text-slate-500">Days avg (Actual)</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1.5">
                Finishing completion minus order created ({report.leadTimeStats.finishedCount}{' '}
                finished)
              </p>
            </div>
            <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-xl shrink-0">
              <Clock size={18} />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs tabular-nums">
            <span className="font-semibold text-slate-500">Planned Ex-Factory</span>
            <span className="font-bold text-indigo-700">
              {report.leadTimeStats.plannedAvg !== null
                ? `${report.leadTimeStats.plannedAvg} Days avg`
                : '—'}
            </span>
          </div>
        </div>

        {/* On-Time Delivery */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                On-Time Delivery
              </p>
              <p className="text-3xl font-black text-emerald-600 tabular-nums leading-none mt-2">
                {report.onTimeDeliveryStats.percentage}%
              </p>
              <p className="text-[11px] text-slate-500 mt-1.5">
                {report.onTimeDeliveryStats.onTimeCount} of{' '}
                {report.onTimeDeliveryStats.completedCount} finished on/before Ex-Factory
              </p>
            </div>
            <div className="p-2.5 bg-emerald-50 text-emerald-600 rounded-xl shrink-0">
              <ShieldCheck size={18} />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs tabular-nums">
            <span className="font-semibold text-slate-500">Delayed Styles</span>
            <span
              className={`font-bold ${
                report.onTimeDeliveryStats.delayedCount > 0 ? 'text-rose-600' : 'text-slate-700'
              }`}
            >
              {report.onTimeDeliveryStats.delayedCount}{' '}
              {report.onTimeDeliveryStats.delayedCount === 1 ? 'style' : 'styles'}
            </span>
          </div>
        </div>

        {/* Buyer Approval Rate */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Buyer Approval Rate
              </p>
              <div className="flex items-baseline gap-2 mt-2">
                <p className="text-3xl font-black text-purple-600 tabular-nums leading-none">
                  {report.approvalStats.approvalRate !== '—'
                    ? `${report.approvalStats.approvalRate}%`
                    : '—'}
                </p>
                <span className="text-[11px] font-semibold text-slate-500">Appr / (Appr+Rej)</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1.5 tabular-nums">
                {report.approvalStats.approved} Approved · {report.approvalStats.rejected} Rejected
              </p>
            </div>
            <div className="p-2.5 bg-purple-50 text-purple-600 rounded-xl shrink-0">
              <Award size={18} />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs tabular-nums">
            <span className="font-semibold text-amber-700">Revision (Separate)</span>
            <span className="font-bold text-slate-800">
              {report.approvalStats.revision}{' '}
              {report.approvalStats.revision === 1 ? 'style' : 'styles'}
            </span>
          </div>
        </div>

        {/* Floor Throughput & Efficiency */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Styles &amp; Floor Efficiency
              </p>
              <div className="flex items-baseline gap-2.5 mt-2">
                <p className="text-3xl font-black text-slate-900 tabular-nums leading-none">
                  {filteredOrders.length}
                </p>
                <span className="text-xs font-bold text-indigo-600 tabular-nums">
                  {report.avgEfficiencyPct !== null ? `${report.avgEfficiencyPct}% Avg Eff` : 'Styles'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1.5 tabular-nums">
                {formatNumber(report.totalTargetPcs)} pcs ·{' '}
                {formatNumber(report.totalFabricYards)} fabric yds
              </p>
            </div>
            <div className="p-2.5 bg-amber-50 text-amber-600 rounded-xl shrink-0">
              <Gauge size={18} />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs tabular-nums">
            <span className="font-semibold text-slate-500">Finished Styles</span>
            <span className="font-bold text-slate-900">
              {report.onTimeDeliveryStats.completedCount}
            </span>
          </div>
        </div>
      </div>

      {/* Live Selected Master or KAM Drill-Down Inspector */}
      {selectedPerson && (
        <EntityInspectorDrawer
          person={selectedPerson}
          onClose={() => setSelectedPersonKey(null)}
          onApplyPersonFilter={handleFocusPersonFilter}
        />
      )}

      {/* TAB: OVERVIEW */}
      {activeTab === 'OVERVIEW' && (
        <div className="space-y-6">
          {/* Interactive Master vs KAM Visual Comparison */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <InteractiveComparisonChart
              title="Pattern Master Performance"
              subtitle="Click any Master bar to inspect buyer portfolio, efficiency & style ledger"
              items={sortedMasters}
              metricKey={masterMetricKey}
              onMetricChange={setMasterMetricKey}
              selectedPerson={selectedPerson}
              onSelectPerson={handleSelectPerson}
            />

            <InteractiveComparisonChart
              title="KAM Portfolio Performance"
              subtitle="Click any Key Account Manager bar to inspect buyer mix, consumption & approvals"
              items={sortedKams}
              metricKey={kamMetricKey}
              onMetricChange={setKamMetricKey}
              selectedPerson={selectedPerson}
              onSelectPerson={handleSelectPerson}
            />
          </div>

          {/* Buyer Approval Donut + Pipeline Stage Durations */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
              <div className="border-b border-slate-100 pb-4">
                <h3 className="text-base font-bold text-slate-900 tracking-tight">
                  Buyer Feedback Distribution
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Hover segments to inspect counts · Approval rate = Approved / (Approved +
                  Rejected)
                </p>
              </div>
              <SvgApprovalDonut
                approved={report.approvalStats.approved}
                revision={report.approvalStats.revision}
                rejected={report.approvalStats.rejected}
                pending={report.approvalStats.pending}
                approvalRate={report.approvalStats.approvalRate}
              />
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
              <div className="border-b border-slate-100 pb-4 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-slate-900 tracking-tight">
                    Stage Bottleneck &amp; Lead Time Flow
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Average department cycle days (1:00–2:00 PM sewing break excluded)
                  </p>
                </div>
                <span className="text-xs font-bold text-slate-500 tabular-nums">
                  {report.pipelineStageCounts.Finished} finished
                </span>
              </div>

              <div className="space-y-3">
                {stageCards.map((stage, idx) => {
                  const numDays = typeof stage.days === 'number' ? stage.days : 0;
                  const pct = typeof stage.days === 'number' ? (numDays / maxStageDays) * 100 : 0;
                  return (
                    <div key={stage.label} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-bold text-slate-400 tabular-nums">
                            0{idx + 1}
                          </span>
                          <span className="font-bold text-slate-900">{stage.label}</span>
                          <span className="text-[11px] text-slate-400 hidden sm:inline">
                            {stage.desc}
                          </span>
                        </div>
                        <span className="font-bold text-slate-900 tabular-nums">
                          {typeof stage.days === 'number' ? `${stage.days} Days` : 'No data'}
                        </span>
                      </div>
                      <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${stage.color}`}
                          style={{ width: `${typeof stage.days === 'number' ? Math.max(4, pct) : 0}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Both Leaderboards in Overview for instant viewer clarity */}
          <PersonLeaderboardTable
            title="Pattern Master Scorecard"
            role="MASTER"
            rows={sortedMasters}
            sortMode={masterSort}
            onSortChange={setMasterSort}
            showAllRoster={showAllMasters}
            onToggleShowAllRoster={() => setShowAllMasters((v) => !v)}
            selectedPerson={selectedPerson}
            onSelectPerson={handleSelectPerson}
          />

          <PersonLeaderboardTable
            title="KAM (Key Account Manager) Scorecard"
            role="KAM"
            rows={sortedKams}
            sortMode={kamSort}
            onSortChange={setKamSort}
            showAllRoster={showAllKams}
            onToggleShowAllRoster={() => setShowAllKams((v) => !v)}
            selectedPerson={selectedPerson}
            onSelectPerson={handleSelectPerson}
          />
        </div>
      )}

      {/* TAB: PATTERN MASTERS */}
      {activeTab === 'MASTERS' && (
        <div className="space-y-6">
          <InteractiveComparisonChart
            title="Pattern Master Benchmark Comparison"
            subtitle="Switch metrics above or click any bar to view assigned styles, buyers & efficiency"
            items={sortedMasters}
            metricKey={masterMetricKey}
            onMetricChange={setMasterMetricKey}
            selectedPerson={selectedPerson}
            onSelectPerson={handleSelectPerson}
          />

          <PersonLeaderboardTable
            title="All Pattern Masters — Detailed Performance Ledger"
            role="MASTER"
            rows={sortedMasters}
            sortMode={masterSort}
            onSortChange={setMasterSort}
            showAllRoster={showAllMasters}
            onToggleShowAllRoster={() => setShowAllMasters((v) => !v)}
            selectedPerson={selectedPerson}
            onSelectPerson={handleSelectPerson}
          />
        </div>
      )}

      {/* TAB: KAM PORTFOLIO */}
      {activeTab === 'KAMS' && (
        <div className="space-y-6">
          <InteractiveComparisonChart
            title="KAM Portfolio Benchmark Comparison"
            subtitle="Compare requisition volume, approval rates, delivery reliability & floor efficiency"
            items={sortedKams}
            metricKey={kamMetricKey}
            onMetricChange={setKamMetricKey}
            selectedPerson={selectedPerson}
            onSelectPerson={handleSelectPerson}
          />

          <PersonLeaderboardTable
            title="All KAMs — Account Portfolio & Delivery Ledger"
            role="KAM"
            rows={sortedKams}
            sortMode={kamSort}
            onSortChange={setKamSort}
            showAllRoster={showAllKams}
            onToggleShowAllRoster={() => setShowAllKams((v) => !v)}
            selectedPerson={selectedPerson}
            onSelectPerson={handleSelectPerson}
          />
        </div>
      )}

      {/* TAB: DELIVERY & STAGES */}
      {activeTab === 'DELIVERY' && (
        <div className="space-y-6">
          {/* Average Stage Time Breakdown */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-xl">
                  <Activity size={18} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 tracking-tight">
                    Average Stage Time Breakdown
                  </h3>
                  <p className="text-xs text-slate-500">
                    Average cycle time taken across each production department
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
              {stageCards.map((stage, idx) => (
                <div
                  key={stage.label}
                  className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-400 tabular-nums">
                      0{idx + 1}
                    </span>
                    <span className={`w-2.5 h-2.5 rounded-full ${stage.color}`} />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">{stage.label}</h4>
                    <p className="text-[11px] text-slate-500 mt-0.5">{stage.desc}</p>
                  </div>
                  <div className="pt-2 border-t border-slate-200/70">
                    <p className="text-2xl font-black text-slate-900 tabular-nums">
                      {typeof stage.days === 'number' ? (
                        <>
                          {stage.days}{' '}
                          <span className="text-xs font-semibold text-slate-500">Days</span>
                        </>
                      ) : (
                        <span className="text-slate-400 text-sm font-bold">{stage.days}</span>
                      )}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Buyer Approval Summary & On-Time Delivery Performance */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
              <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
                <div className="p-2.5 bg-purple-50 text-purple-600 rounded-xl">
                  <Award size={18} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 tracking-tight">
                    Buyer Approval Summary
                  </h3>
                  <p className="text-xs text-slate-500">
                    Approved / (Approved + Rejected); Revisions tracked separately
                  </p>
                </div>
              </div>

              <SvgApprovalDonut
                approved={report.approvalStats.approved}
                revision={report.approvalStats.revision}
                rejected={report.approvalStats.rejected}
                pending={report.approvalStats.pending}
                approvalRate={report.approvalStats.approvalRate}
              />

              <div className="space-y-2.5 pt-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Buyer-wise Breakdown
                </h4>
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {Object.entries(report.approvalStats.buyerBreakdown).map(([buyer, stats]) => {
                    const buyerDecided = stats.approved + stats.rejected;
                    const buyerRate =
                      buyerDecided > 0
                        ? ((stats.approved / buyerDecided) * 100).toFixed(1)
                        : '—';
                    return (
                      <div
                        key={buyer}
                        className="flex flex-wrap items-center justify-between gap-2 p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                      >
                        <span className="font-bold text-slate-900">{buyer}</span>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums font-semibold">
                          <span className="text-emerald-700">Appr: {stats.approved}</span>
                          <span className="text-rose-700">Rej: {stats.rejected}</span>
                          <span className="text-amber-700">Rev: {stats.revision}</span>
                          <span className="text-purple-700 font-bold">Rate: {buyerRate}%</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
              <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
                <div className="p-2.5 bg-emerald-50 text-emerald-600 rounded-xl">
                  <ShieldCheck size={18} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 tracking-tight">
                    On-Time Delivery Performance
                  </h3>
                  <p className="text-xs text-slate-500">
                    Evaluation based on finishing completed timestamp vs delivery date
                  </p>
                </div>
              </div>

              <div className="space-y-3.5">
                <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-900">
                      On-Time Deliveries
                    </h4>
                    <p className="text-xs text-emerald-700 mt-0.5">
                      Finishing completed on or before ex-factory deadline
                    </p>
                  </div>
                  <span className="text-xl sm:text-2xl font-black text-emerald-700 tabular-nums shrink-0">
                    {report.onTimeDeliveryStats.onTimeCount} Styles
                  </span>
                </div>

                <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-rose-900">
                      Delayed Deliveries
                    </h4>
                    <p className="text-xs text-rose-700 mt-0.5">
                      Finishing completed after ex-factory deadline
                    </p>
                  </div>
                  <span className="text-xl sm:text-2xl font-black text-rose-700 tabular-nums shrink-0">
                    {report.onTimeDeliveryStats.delayedCount} Styles
                  </span>
                </div>

                <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-2">
                  <div className="flex justify-between text-xs font-bold text-slate-700">
                    <span>Finished Styles On-Time Rate</span>
                    <span className="tabular-nums text-indigo-600">
                      {report.onTimeDeliveryStats.completedCount > 0
                        ? `${report.onTimeDeliveryStats.percentage}% (${report.onTimeDeliveryStats.completedCount} finished)`
                        : '100.0% (0 finished)'}
                    </span>
                  </div>
                  <div className="w-full bg-slate-200 h-3 rounded-full overflow-hidden">
                    <div
                      className="bg-emerald-500 h-full rounded-full transition-all duration-500"
                      style={{
                        width: `${
                          report.onTimeDeliveryStats.completedCount > 0
                            ? report.onTimeDeliveryStats.percentage
                            : '100'
                        }%`
                      }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-400 text-right">
                    Evaluates only finished styles using finishingCompletedAt
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Completed Styles Performance Log */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-xl shrink-0">
                  <Calendar size={18} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 tracking-tight">
                    Completed Styles Performance Log
                  </h3>
                  <p className="text-xs text-slate-500">
                    Detailed actual lead time (finishing completion - created) vs planned target
                  </p>
                </div>
              </div>
              <span className="px-3 py-1 bg-slate-100 text-slate-700 font-bold tabular-nums text-xs rounded-lg shrink-0">
                {report.onTimeDeliveryStats.finishedDetails.length} Finished
              </span>
            </div>

            {report.onTimeDeliveryStats.finishedDetails.length === 0 ? (
              <div className="py-10 text-center max-w-sm mx-auto space-y-2">
                <div className="w-11 h-11 bg-slate-100 rounded-2xl flex items-center justify-center mx-auto text-slate-400">
                  <Clock size={18} />
                </div>
                <p className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                  No finished styles yet
                </p>
                <p className="text-[11px] text-slate-500">
                  When batches complete the Finishing stage, actual lead times and Master/KAM
                  delivery records will appear here automatically.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50/70 border-b border-slate-100 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                      <th className="py-3 px-4">Style Code</th>
                      <th className="py-3 px-4">Buyer</th>
                      <th className="py-3 px-4">Master / KAM</th>
                      <th className="py-3 px-4">Target Ex-Factory</th>
                      <th className="py-3 px-4">Finishing Completed</th>
                      <th className="py-3 px-4 text-center">Planned</th>
                      <th className="py-3 px-4 text-center">Actual</th>
                      <th className="py-3 px-4 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {report.onTimeDeliveryStats.finishedDetails.map((item) => (
                      <tr key={item.order.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="py-3 px-4 font-bold text-slate-900">
                          {item.order.styleCode}
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-700">{item.order.buyer}</td>
                        <td className="py-3 px-4 text-slate-600">
                          <div className="font-semibold text-slate-800">{item.masterName}</div>
                          <div className="text-[11px] text-slate-400">{item.kamName}</div>
                        </td>
                        <td className="py-3 px-4 tabular-nums text-slate-600">
                          {item.deliveryDate
                            ? new Date(item.deliveryDate).toLocaleDateString()
                            : 'N/A'}
                        </td>
                        <td className="py-3 px-4 tabular-nums text-slate-600">
                          {new Date(item.finishingCompletedAt).toLocaleString()}
                        </td>
                        <td className="py-3 px-4 text-center tabular-nums text-slate-600">
                          {item.plannedLeadTimeDays !== null
                            ? `${item.plannedLeadTimeDays}d`
                            : '—'}
                        </td>
                        <td className="py-3 px-4 text-center tabular-nums font-bold text-slate-900">
                          {item.actualLeadTimeDays}d
                        </td>
                        <td className="py-3 px-4 text-right">
                          {item.isOnTime ? (
                            <span className="inline-flex items-center gap-1 px-2 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg text-[10px] font-bold uppercase tracking-wider">
                              <CheckCircle2 size={12} />
                              On-Time
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-1 bg-rose-50 text-rose-700 border border-rose-200 rounded-lg text-[10px] font-bold uppercase tracking-wider">
                              <XCircle size={12} />
                              Delayed
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {loading && (
        <div className="text-center py-4 text-xs text-slate-400">
          Syncing live sample room telemetry...
        </div>
      )}
    </div>
  );
}
