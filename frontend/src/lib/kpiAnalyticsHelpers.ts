import {
  CutPlan,
  KAM_LIST,
  MASTER_ACCOUNTS_MAP,
  MASTER_CREDENTIALS,
  Order,
  StyleFeedback
} from '../types';
import { calculatePlanSewingTimeStats } from './sewingTimeHelpers';

export type DatePreset = 'ALL' | '7D' | '30D' | '90D' | 'THIS_MONTH' | 'CUSTOM';

export interface KpiFilterState {
  datePreset: DatePreset;
  customStartDate?: string;
  customEndDate?: string;
  buyer?: string;
  kam?: string;
  master?: string;
  search?: string;
}

export type OrderStageLabel =
  | 'Finished'
  | 'Finishing'
  | 'Wash House'
  | 'Sewing Line'
  | 'Cutting Floor'
  | 'Pattern & Store'
  | 'Cancelled';

export interface OrderKpiDetail {
  order: Order;
  masterName: string;
  kamName: string;
  feedbackStatus: 'APPROVED' | 'REJECTED' | 'REVISION' | 'PENDING';
  isCancelled: boolean;
  isFinished: boolean;
  finishingCompletedAt: string | null;
  latestFinishTime: number | null;
  isOnTime: boolean | null;
  actualLeadTimeDays: number | null;
  plannedLeadTimeDays: number | null;
  efficiencyPct: number | null;
  activePlanCount: number;
  totalPlannedPcs: number;
  cutCompletedPcs: number;
  sewingCompletedPcs: number;
  washCompletedPcs: number;
  finishingCompletedPcs: number;
  currentStageLabel: OrderStageLabel;
}

export interface PersonKpiMetrics {
  name: string;
  role: 'MASTER' | 'KAM';
  isRosterMember: boolean;
  totalOrders: number;
  activeOrders: number;
  cancelledOrders: number;
  totalTargetPcs: number;
  totalPlannedCutPcs: number;
  finishedOrders: number;
  inProgressOrders: number;
  notStartedOrders: number;
  onTimeCount: number;
  delayedCount: number;
  onTimeRate: number | null;
  approvedCount: number;
  rejectedCount: number;
  revisionCount: number;
  pendingFeedbackCount: number;
  approvalRate: number | null;
  avgActualLeadTimeDays: number | null;
  avgPlannedLeadTimeDays: number | null;
  avgEfficiencyPct: number | null;
  efficiencySampleCount: number;
  totalFabricYards: number;
  consumptionSubmittedCount: number;
  consumptionSubmitRate: number | null;
  washOrders: number;
  nonWashOrders: number;
  buyerCounts: { buyer: string; count: number; pcs: number }[];
  counterpartCounts: { name: string; count: number; pcs: number }[];
  stageCounts: Record<OrderStageLabel, number>;
  orders: OrderKpiDetail[];
  performanceScore: number | null;
}

export interface ExecutiveKpiReport {
  orderDetails: OrderKpiDetail[];
  leadTimeStats: {
    actualAvg: string | null;
    plannedAvg: string | null;
    finishedCount: number;
    plannedCount: number;
  };
  onTimeDeliveryStats: {
    completedCount: number;
    onTimeCount: number;
    delayedCount: number;
    percentage: string;
    finishedDetails: {
      order: Order;
      masterName: string;
      kamName: string;
      finishingCompletedAt: string;
      latestFinishTime: number;
      deliveryDate: string;
      isOnTime: boolean;
      actualLeadTimeDays: number;
      plannedLeadTimeDays: number | null;
    }[];
  };
  averageStageTimes: {
    store: string | number;
    cutting: string | number;
    sewing: string | number;
    wash: string | number;
    finishing: string | number;
  };
  approvalStats: {
    decidedCount: number;
    approved: number;
    rejected: number;
    revision: number;
    pending: number;
    approvalRate: string;
    buyerBreakdown: Record<
      string,
      { approved: number; rejected: number; revision: number; pending: number; total: number }
    >;
  };
  pipelineStageCounts: Record<OrderStageLabel, number>;
  masterMetrics: PersonKpiMetrics[];
  kamMetrics: PersonKpiMetrics[];
  totalTargetPcs: number;
  totalFabricYards: number;
  avgEfficiencyPct: number | null;
}

const ROSTER_MASTER_SET = new Set(MASTER_CREDENTIALS.map((m) => m.name));
const ROSTER_KAM_LOOKUP = new Map<string, string>(
  KAM_LIST.map((k) => [k.trim().toLowerCase(), k])
);

export function resolveMasterName(rawMaster?: string | null): string {
  const cleaned = (rawMaster || '').trim();
  if (!cleaned) return 'Unassigned';
  const mapped = MASTER_ACCOUNTS_MAP[cleaned.toLowerCase()];
  if (mapped) return mapped;
  return cleaned.toUpperCase();
}

export function resolveKamName(rawKam?: string | null): string {
  const cleaned = (rawKam || '').trim();
  if (!cleaned) return 'Unassigned';
  const mapped = ROSTER_KAM_LOOKUP.get(cleaned.toLowerCase());
  if (mapped) return mapped;
  return cleaned;
}

/**
 * Helper to parse target delivery deadline (handles YYYY-MM-DD end of day).
 */
export function parseDeliveryDeadline(dateStr: string): number {
  if (!dateStr) return 0;
  const trimmed = dateStr.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const endOfDay = new Date(`${trimmed}T23:59:59.999`);
    return isNaN(endOfDay.getTime()) ? new Date(trimmed).getTime() : endOfDay.getTime();
  }
  return new Date(trimmed).getTime();
}

/**
 * Helper to get finishing completion info for an order.
 * Counts ONLY styles where all active (non-cancelled) cut plans have completed finishing.
 */
export function getFinishedStyleInfo(orderId: string, cutPlans: CutPlan[]) {
  const plans = cutPlans.filter((p) => p.orderId === orderId && p.status !== 'CANCELLED');
  if (plans.length === 0) return null;
  const isFinished = plans.every(
    (p) => p.finishingStatus === 'COMPLETED' && Boolean(p.finishingCompletedAt)
  );
  if (!isFinished) return null;
  const latestFinishingTime = Math.max(
    ...plans.map((p) => new Date(p.finishingCompletedAt!).getTime())
  );
  return {
    plans,
    latestFinishingTime,
    finishingCompletedAt: new Date(latestFinishingTime).toISOString()
  };
}

/**
 * Computes sewing line efficiency percentage for a given order, using active sewing time
 * (excluding the 1:00 PM - 2:00 PM break via calculatePlanSewingTimeStats).
 */
export function calculateOrderEfficiency(order: Order, cutPlans: CutPlan[]): number | null {
  const smv = Number(order.smv) || 0;
  const pcs = Number(order.targetQty) || 0;
  const manpower = Number(order.manpower) || 0;

  const plansForOrder = cutPlans.filter((p) => p.orderId === order.id && p.status !== 'CANCELLED');
  let sewingHours = 0;

  const completedPlanWithSewing = plansForOrder.find(
    (p) => p.sewingStartedAt && p.sewingCompletedAt
  );
  if (completedPlanWithSewing) {
    const { netDurationMs } = calculatePlanSewingTimeStats(completedPlanWithSewing);
    sewingHours = Math.max(0.1, netDurationMs / (1000 * 60 * 60));
  } else {
    const startStr = order.sewingStartDate;
    const endStr = order.sewingEndDate;
    if (!startStr || !endStr) return null;
    const startDate = new Date(startStr);
    const endDate = new Date(endStr);
    const diffMs = endDate.getTime() - startDate.getTime();
    if (!Number.isFinite(diffMs) || diffMs <= 0) return 0;
    const diffHours = diffMs / (1000 * 60 * 60);
    sewingHours = diffHours < 24 ? Math.max(1, diffHours) : Math.max(8, diffHours);
  }

  if (smv <= 0 || pcs <= 0 || manpower <= 0 || sewingHours <= 0) {
    return null;
  }

  const totalMinutes = manpower * sewingHours * 60;
  const totalEarnedMinutes = smv * pcs;
  const efficiency = (totalEarnedMinutes / totalMinutes) * 100;
  return Number(efficiency.toFixed(1));
}

export function getDatePresetBounds(
  preset: DatePreset,
  customStartDate?: string,
  customEndDate?: string,
  now: Date = new Date()
): { startMs: number | null; endMs: number | null } {
  if (preset === 'ALL') return { startMs: null, endMs: null };

  if (preset === 'CUSTOM') {
    const startMs = customStartDate ? new Date(`${customStartDate}T00:00:00.000`).getTime() : null;
    const endMs = customEndDate ? new Date(`${customEndDate}T23:59:59.999`).getTime() : null;
    return {
      startMs: startMs && Number.isFinite(startMs) ? startMs : null,
      endMs: endMs && Number.isFinite(endMs) ? endMs : null
    };
  }

  const endMs = now.getTime();
  if (preset === 'THIS_MONTH') {
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    return { startMs: monthStart.getTime(), endMs };
  }

  const daysBack = preset === '7D' ? 7 : preset === '30D' ? 30 : 90;
  const start = new Date(now.getTime() - daysBack * 24 * 60 * 60 * 1000);
  start.setHours(0, 0, 0, 0);
  return { startMs: start.getTime(), endMs };
}

export function filterOrdersForKpi(
  orders: Order[],
  filters: KpiFilterState,
  now: Date = new Date()
): Order[] {
  const { startMs, endMs } = getDatePresetBounds(
    filters.datePreset,
    filters.customStartDate,
    filters.customEndDate,
    now
  );
  const searchLower = (filters.search || '').trim().toLowerCase();

  return orders.filter((order) => {
    if (startMs !== null || endMs !== null) {
      const createdTime = order.createdAt ? new Date(order.createdAt).getTime() : 0;
      if (!createdTime) return false;
      if (startMs !== null && createdTime < startMs) return false;
      if (endMs !== null && createdTime > endMs) return false;
    }

    if (filters.buyer && filters.buyer !== 'ALL') {
      const buyer = (order.buyer || 'General Buyer').trim();
      if (buyer !== filters.buyer) return false;
    }

    if (filters.kam && filters.kam !== 'ALL') {
      if (resolveKamName(order.kam) !== filters.kam) return false;
    }

    if (filters.master && filters.master !== 'ALL') {
      if (resolveMasterName(order.allocatedMaster) !== filters.master) return false;
    }

    if (searchLower) {
      const hay = [
        order.styleCode,
        order.poNumber,
        order.referenceNumber,
        order.buyer,
        order.allocatedMaster,
        order.kam,
        order.fabricType
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }

    return true;
  });
}

function determineStageLabel(order: Order, activePlans: CutPlan[], isFinished: boolean): OrderStageLabel {
  if (order.status === 'CANCELLED') return 'Cancelled';
  if (isFinished) return 'Finished';

  if (activePlans.length === 0) return 'Pattern & Store';

  const hasFinishing = activePlans.some(
    (p) => p.finishingStatus === 'IN_PROGRESS' || p.finishingStatus === 'COMPLETED'
  );
  if (hasFinishing) return 'Finishing';

  const hasWash = activePlans.some(
    (p) => p.washStatus === 'IN_PROGRESS' || p.washStatus === 'COMPLETED'
  );
  if (hasWash) return 'Wash House';

  const hasSewing = activePlans.some(
    (p) =>
      p.sewingStatus === 'IN_PROGRESS' ||
      p.sewingStatus === 'PAUSED' ||
      p.sewingStatus === 'COMPLETED'
  );
  if (hasSewing) return 'Sewing Line';

  return 'Cutting Floor';
}

function buildPersonMetrics(
  name: string,
  role: 'MASTER' | 'KAM',
  isRosterMember: boolean,
  details: OrderKpiDetail[]
): PersonKpiMetrics {
  const emptyStages: Record<OrderStageLabel, number> = {
    Finished: 0,
    Finishing: 0,
    'Wash House': 0,
    'Sewing Line': 0,
    'Cutting Floor': 0,
    'Pattern & Store': 0,
    Cancelled: 0
  };

  let activeOrders = 0;
  let cancelledOrders = 0;
  let totalTargetPcs = 0;
  let totalPlannedCutPcs = 0;
  let finishedOrders = 0;
  let inProgressOrders = 0;
  let notStartedOrders = 0;
  let onTimeCount = 0;
  let delayedCount = 0;
  let approvedCount = 0;
  let rejectedCount = 0;
  let revisionCount = 0;
  let pendingFeedbackCount = 0;
  let totalFabricYards = 0;
  let consumptionSubmittedCount = 0;
  let washOrders = 0;
  let nonWashOrders = 0;

  let actualLeadSum = 0;
  let actualLeadCount = 0;
  let plannedLeadSum = 0;
  let plannedLeadCount = 0;
  let effSum = 0;
  let effCount = 0;

  const buyerMap = new Map<string, { count: number; pcs: number }>();
  const counterpartMap = new Map<string, { count: number; pcs: number }>();

  details.forEach((d) => {
    emptyStages[d.currentStageLabel]++;
    if (d.isCancelled) {
      cancelledOrders++;
      return;
    }

    activeOrders++;
    const qty = Number(d.order.targetQty) || 0;
    totalTargetPcs += qty;
    totalPlannedCutPcs += d.totalPlannedPcs;
    totalFabricYards += Number(d.order.consumptionTotalYards) || 0;
    if (d.order.consumptionSubmitted) consumptionSubmittedCount++;

    if (d.order.washType === 'WASH') washOrders++;
    else nonWashOrders++;

    if (d.isFinished) {
      finishedOrders++;
      if (d.isOnTime === true) onTimeCount++;
      else if (d.isOnTime === false) delayedCount++;
    } else if (role === 'MASTER') {
      if (d.order.masterWorkStatus === 'COMPLETED' || d.order.masterWorkStatus === 'IN_PROGRESS' || d.activePlanCount > 0) {
        inProgressOrders++;
      } else {
        notStartedOrders++;
      }
    } else {
      if (d.activePlanCount > 0 || d.order.masterWorkStatus === 'IN_PROGRESS' || d.order.masterWorkStatus === 'COMPLETED') {
        inProgressOrders++;
      } else {
        notStartedOrders++;
      }
    }

    if (d.feedbackStatus === 'APPROVED') approvedCount++;
    else if (d.feedbackStatus === 'REJECTED') rejectedCount++;
    else if (d.feedbackStatus === 'REVISION') revisionCount++;
    else pendingFeedbackCount++;

    if (d.actualLeadTimeDays !== null) {
      actualLeadSum += d.actualLeadTimeDays;
      actualLeadCount++;
    }
    if (d.plannedLeadTimeDays !== null) {
      plannedLeadSum += d.plannedLeadTimeDays;
      plannedLeadCount++;
    }
    if (d.efficiencyPct !== null) {
      effSum += d.efficiencyPct;
      effCount++;
    }

    const buyerKey = (d.order.buyer || 'General Buyer').trim();
    const prevBuyer = buyerMap.get(buyerKey) || { count: 0, pcs: 0 };
    buyerMap.set(buyerKey, { count: prevBuyer.count + 1, pcs: prevBuyer.pcs + qty });

    const counterpartKey = role === 'MASTER' ? d.kamName : d.masterName;
    const prevCounter = counterpartMap.get(counterpartKey) || { count: 0, pcs: 0 };
    counterpartMap.set(counterpartKey, { count: prevCounter.count + 1, pcs: prevCounter.pcs + qty });
  });

  const decidedFeedback = approvedCount + rejectedCount;
  const approvalRate = decidedFeedback > 0 ? Number(((approvedCount / decidedFeedback) * 100).toFixed(1)) : null;
  const onTimeRate = finishedOrders > 0 ? Number(((onTimeCount / finishedOrders) * 100).toFixed(1)) : null;
  const avgActualLeadTimeDays = actualLeadCount > 0 ? Number((actualLeadSum / actualLeadCount).toFixed(1)) : null;
  const avgPlannedLeadTimeDays = plannedLeadCount > 0 ? Number((plannedLeadSum / plannedLeadCount).toFixed(1)) : null;
  const avgEfficiencyPct = effCount > 0 ? Number((effSum / effCount).toFixed(1)) : null;
  const consumptionSubmitRate =
    activeOrders > 0 ? Number(((consumptionSubmittedCount / activeOrders) * 100).toFixed(1)) : null;

  // Transparent composite score across available signals (On-Time 35%, Approval 35%, Efficiency/Completion 30%)
  const weightedComponents: { value: number; weight: number }[] = [];
  if (onTimeRate !== null) weightedComponents.push({ value: onTimeRate, weight: 0.35 });
  if (approvalRate !== null) weightedComponents.push({ value: approvalRate, weight: 0.35 });
  if (avgEfficiencyPct !== null) {
    weightedComponents.push({ value: Math.min(100, avgEfficiencyPct), weight: 0.3 });
  } else if (activeOrders > 0) {
    const completionPct = ((finishedOrders + inProgressOrders * 0.5) / activeOrders) * 100;
    weightedComponents.push({ value: Math.min(100, completionPct), weight: 0.2 });
  }

  let performanceScore: number | null = null;
  if (weightedComponents.length > 0) {
    const totalWeight = weightedComponents.reduce((acc, w) => acc + w.weight, 0);
    const weightedSum = weightedComponents.reduce((acc, w) => acc + w.value * w.weight, 0);
    performanceScore = Number((weightedSum / totalWeight).toFixed(0));
  }

  const buyerCounts = Array.from(buyerMap.entries())
    .map(([buyer, stats]) => ({ buyer, count: stats.count, pcs: stats.pcs }))
    .sort((a, b) => b.count - a.count || b.pcs - a.pcs);

  const counterpartCounts = Array.from(counterpartMap.entries())
    .map(([counterName, stats]) => ({ name: counterName, count: stats.count, pcs: stats.pcs }))
    .sort((a, b) => b.count - a.count || b.pcs - a.pcs);

  return {
    name,
    role,
    isRosterMember,
    totalOrders: details.length,
    activeOrders,
    cancelledOrders,
    totalTargetPcs,
    totalPlannedCutPcs,
    finishedOrders,
    inProgressOrders,
    notStartedOrders,
    onTimeCount,
    delayedCount,
    onTimeRate,
    approvedCount,
    rejectedCount,
    revisionCount,
    pendingFeedbackCount,
    approvalRate,
    avgActualLeadTimeDays,
    avgPlannedLeadTimeDays,
    avgEfficiencyPct,
    efficiencySampleCount: effCount,
    totalFabricYards: Number(totalFabricYards.toFixed(1)),
    consumptionSubmittedCount,
    consumptionSubmitRate,
    washOrders,
    nonWashOrders,
    buyerCounts,
    counterpartCounts,
    stageCounts: emptyStages,
    orders: details,
    performanceScore
  };
}

export function computeExecutiveKpiReport(
  orders: Order[],
  cutPlans: CutPlan[],
  feedbacks: Record<string, StyleFeedback>,
  extraMasterNames: string[] = []
): ExecutiveKpiReport {
  const plansByOrder = new Map<string, CutPlan[]>();
  cutPlans.forEach((plan) => {
    const arr = plansByOrder.get(plan.orderId) || [];
    arr.push(plan);
    plansByOrder.set(plan.orderId, arr);
  });

  let totalActualDays = 0;
  let actualCount = 0;
  let totalPlannedDays = 0;
  let plannedCount = 0;

  let completedCount = 0;
  let onTimeCount = 0;
  let delayedCount = 0;
  const finishedDetails: ExecutiveKpiReport['onTimeDeliveryStats']['finishedDetails'] = [];

  let approved = 0;
  let rejected = 0;
  let revision = 0;
  let pending = 0;
  const buyerBreakdown: ExecutiveKpiReport['approvalStats']['buyerBreakdown'] = {};

  const pipelineStageCounts: Record<OrderStageLabel, number> = {
    Finished: 0,
    Finishing: 0,
    'Wash House': 0,
    'Sewing Line': 0,
    'Cutting Floor': 0,
    'Pattern & Store': 0,
    Cancelled: 0
  };

  let totalTargetPcs = 0;
  let totalFabricYards = 0;
  let effSum = 0;
  let effCount = 0;

  const orderDetails: OrderKpiDetail[] = [];

  orders.forEach((order) => {
    const orderPlans = plansByOrder.get(order.id) || [];
    const activePlans = orderPlans.filter((p) => p.status !== 'CANCELLED');
    const finishedInfo = getFinishedStyleInfo(order.id, orderPlans);
    const isFinished = Boolean(finishedInfo);
    const isCancelled = order.status === 'CANCELLED';

    const masterName = resolveMasterName(order.allocatedMaster);
    const kamName = resolveKamName(order.kam);

    const createdTime = order.createdAt ? new Date(order.createdAt).getTime() : 0;
    const deliveryDeadline = order.deliveryDate ? parseDeliveryDeadline(order.deliveryDate) : 0;

    let plannedLeadTimeDays: number | null = null;
    if (createdTime && deliveryDeadline > createdTime) {
      const pDays = Math.max(0, (deliveryDeadline - createdTime) / (1000 * 60 * 60 * 24));
      plannedLeadTimeDays = Number(pDays.toFixed(1));
      totalPlannedDays += pDays;
      plannedCount++;
    }

    let actualLeadTimeDays: number | null = null;
    let isOnTime: boolean | null = null;

    if (finishedInfo) {
      completedCount++;
      if (createdTime && finishedInfo.latestFinishingTime > createdTime) {
        const aDays = Math.max(0, (finishedInfo.latestFinishingTime - createdTime) / (1000 * 60 * 60 * 24));
        actualLeadTimeDays = Number(aDays.toFixed(1));
        totalActualDays += aDays;
        actualCount++;
      } else if (createdTime) {
        actualLeadTimeDays = 0;
      }

      if (deliveryDeadline) {
        if (finishedInfo.latestFinishingTime <= deliveryDeadline) {
          onTimeCount++;
          isOnTime = true;
        } else {
          delayedCount++;
          isOnTime = false;
        }
      } else {
        onTimeCount++;
        isOnTime = true;
      }

      finishedDetails.push({
        order,
        masterName,
        kamName,
        finishingCompletedAt: finishedInfo.finishingCompletedAt,
        latestFinishTime: finishedInfo.latestFinishingTime,
        deliveryDate: order.deliveryDate,
        isOnTime,
        actualLeadTimeDays: actualLeadTimeDays ?? 0,
        plannedLeadTimeDays
      });
    }

    // Buyer approval accounting
    const fb = feedbacks[order.id];
    const feedbackStatus: OrderKpiDetail['feedbackStatus'] = fb ? fb.status : 'PENDING';
    const buyer = (order.buyer || 'General Buyer').trim();
    if (!buyerBreakdown[buyer]) {
      buyerBreakdown[buyer] = { approved: 0, rejected: 0, revision: 0, pending: 0, total: 0 };
    }
    buyerBreakdown[buyer].total++;

    if (feedbackStatus === 'APPROVED') {
      approved++;
      buyerBreakdown[buyer].approved++;
    } else if (feedbackStatus === 'REJECTED') {
      rejected++;
      buyerBreakdown[buyer].rejected++;
    } else if (feedbackStatus === 'REVISION') {
      revision++;
      buyerBreakdown[buyer].revision++;
    } else {
      pending++;
      buyerBreakdown[buyer].pending++;
    }

    const totalPlannedPcs = activePlans.reduce((sum, p) => sum + (Number(p.totalPlannedPcs) || 0), 0);
    const cutCompletedPcs = activePlans
      .filter((p) => p.status === 'COMPLETED')
      .reduce((sum, p) => sum + (Number(p.totalPlannedPcs) || 0), 0);
    const sewingCompletedPcs = activePlans
      .filter((p) => p.sewingStatus === 'COMPLETED')
      .reduce((sum, p) => sum + (Number(p.totalPlannedPcs) || 0), 0);
    const washCompletedPcs = activePlans
      .filter((p) => p.washStatus === 'COMPLETED')
      .reduce((sum, p) => sum + (Number(p.totalPlannedPcs) || 0), 0);
    const finishingCompletedPcs = activePlans
      .filter((p) => p.finishingStatus === 'COMPLETED')
      .reduce((sum, p) => sum + (Number(p.totalPlannedPcs) || 0), 0);

    const efficiencyPct = calculateOrderEfficiency(order, orderPlans);
    if (efficiencyPct !== null) {
      effSum += efficiencyPct;
      effCount++;
    }

    if (!isCancelled) {
      totalTargetPcs += Number(order.targetQty) || 0;
      totalFabricYards += Number(order.consumptionTotalYards) || 0;
    }

    const currentStageLabel = determineStageLabel(order, activePlans, isFinished);
    pipelineStageCounts[currentStageLabel]++;

    orderDetails.push({
      order,
      masterName,
      kamName,
      feedbackStatus,
      isCancelled,
      isFinished,
      finishingCompletedAt: finishedInfo ? finishedInfo.finishingCompletedAt : null,
      latestFinishTime: finishedInfo ? finishedInfo.latestFinishingTime : null,
      isOnTime,
      actualLeadTimeDays,
      plannedLeadTimeDays,
      efficiencyPct,
      activePlanCount: activePlans.length,
      totalPlannedPcs,
      cutCompletedPcs,
      sewingCompletedPcs,
      washCompletedPcs,
      finishingCompletedPcs,
      currentStageLabel
    });
  });

  // Average Stage Times across filtered orders' plans
  const orderMap = new Map<string, Order>();
  orders.forEach((o) => orderMap.set(o.id, o));

  let storeTotalMs = 0,
    storeCount = 0;
  let cuttingTotalMs = 0,
    cuttingCount = 0;
  let sewingTotalMs = 0,
    sewingCount = 0;
  let washTotalMs = 0,
    washCount = 0;
  let finishingTotalMs = 0,
    finishingCount = 0;

  cutPlans.forEach((p) => {
    if (p.status === 'CANCELLED') return;
    const order = orderMap.get(p.orderId);
    if (!order) return;

    if (order.createdAt && p.createdAt) {
      const diff = new Date(p.createdAt).getTime() - new Date(order.createdAt).getTime();
      if (diff > 0 && diff < 365 * 24 * 60 * 60 * 1000) {
        storeTotalMs += diff;
        storeCount++;
      }
    }

    if (p.createdAt && p.completedAt) {
      const diff = new Date(p.completedAt).getTime() - new Date(p.createdAt).getTime();
      if (diff > 0 && diff < 365 * 24 * 60 * 60 * 1000) {
        cuttingTotalMs += diff;
        cuttingCount++;
      }
    }

    if (p.sewingStartedAt && p.sewingCompletedAt) {
      const { netDurationMs } = calculatePlanSewingTimeStats(p);
      if (netDurationMs > 0 && netDurationMs < 365 * 24 * 60 * 60 * 1000) {
        sewingTotalMs += netDurationMs;
        sewingCount++;
      }
    }

    if (p.washStartedAt && p.washCompletedAt) {
      const diff = new Date(p.washCompletedAt).getTime() - new Date(p.washStartedAt).getTime();
      if (diff > 0 && diff < 365 * 24 * 60 * 60 * 1000) {
        washTotalMs += diff;
        washCount++;
      }
    }

    if (p.finishingStartedAt && p.finishingCompletedAt) {
      const diff =
        new Date(p.finishingCompletedAt).getTime() - new Date(p.finishingStartedAt).getTime();
      if (diff > 0 && diff < 365 * 24 * 60 * 60 * 1000) {
        finishingTotalMs += diff;
        finishingCount++;
      }
    }
  });

  const formatDays = (totalMs: number, count: number): string | number => {
    if (count === 0) return 'No data';
    const days = totalMs / count / (1000 * 60 * 60 * 24);
    return Number(days.toFixed(1));
  };

  // Group by Pattern Master (include full roster + any dynamic/historical/unassigned entries)
  const dynamicMasterRosterSet = new Set<string>(ROSTER_MASTER_SET);
  extraMasterNames.forEach((name) => {
    const clean = (name || '').trim().toUpperCase();
    if (clean) dynamicMasterRosterSet.add(clean);
  });

  const masterGroups = new Map<string, OrderKpiDetail[]>();
  dynamicMasterRosterSet.forEach((name) => masterGroups.set(name, []));
  orderDetails.forEach((d) => {
    const arr = masterGroups.get(d.masterName) || [];
    arr.push(d);
    masterGroups.set(d.masterName, arr);
  });

  const masterMetrics: PersonKpiMetrics[] = Array.from(masterGroups.entries()).map(([name, list]) =>
    buildPersonMetrics(name, 'MASTER', dynamicMasterRosterSet.has(name), list)
  );

  // Group by KAM (include full KAM_LIST + any custom/unassigned entries)
  const kamGroups = new Map<string, OrderKpiDetail[]>();
  KAM_LIST.forEach((k) => kamGroups.set(k, []));
  orderDetails.forEach((d) => {
    const arr = kamGroups.get(d.kamName) || [];
    arr.push(d);
    kamGroups.set(d.kamName, arr);
  });

  const kamRosterSet = new Set<string>(KAM_LIST);
  const kamMetrics: PersonKpiMetrics[] = Array.from(kamGroups.entries()).map(([name, list]) =>
    buildPersonMetrics(name, 'KAM', kamRosterSet.has(name), list)
  );

  const decidedCount = approved + rejected;
  const approvalRate = decidedCount > 0 ? ((approved / decidedCount) * 100).toFixed(1) : '—';
  const onTimePct = completedCount > 0 ? ((onTimeCount / completedCount) * 100).toFixed(1) : '100.0';

  return {
    orderDetails,
    leadTimeStats: {
      actualAvg: actualCount > 0 ? (totalActualDays / actualCount).toFixed(1) : null,
      plannedAvg: plannedCount > 0 ? (totalPlannedDays / plannedCount).toFixed(1) : null,
      finishedCount: actualCount,
      plannedCount
    },
    onTimeDeliveryStats: {
      completedCount,
      onTimeCount,
      delayedCount,
      percentage: onTimePct,
      finishedDetails
    },
    averageStageTimes: {
      store: formatDays(storeTotalMs, storeCount),
      cutting: formatDays(cuttingTotalMs, cuttingCount),
      sewing: formatDays(sewingTotalMs, sewingCount),
      wash: formatDays(washTotalMs, washCount),
      finishing: formatDays(finishingTotalMs, finishingCount)
    },
    approvalStats: {
      decidedCount,
      approved,
      rejected,
      revision,
      pending,
      approvalRate,
      buyerBreakdown
    },
    pipelineStageCounts,
    masterMetrics,
    kamMetrics,
    totalTargetPcs,
    totalFabricYards: Number(totalFabricYards.toFixed(1)),
    avgEfficiencyPct: effCount > 0 ? Number((effSum / effCount).toFixed(1)) : null
  };
}
