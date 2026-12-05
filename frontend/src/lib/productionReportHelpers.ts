import { CutPlan, Order, OrderTrims, Roll, StyleFeedback } from '../types';
import {
  calculatePlanSewingTimeStats,
  formatCompactSewingDuration
} from './sewingTimeHelpers';
import {
  computeDerivedRollUsage,
  getRollIssueLines,
  normalizeStyleKey,
  resolveCutPlanActualRollUsage
} from './sharedRollHelpers';

export interface TrimsReadinessSummary {
  readyCount: number;
  totalCount: number;
  isAllReady: boolean;
  hasRecord: boolean;
  missingItems: string[];
  items: {
    thread: boolean;
    zipper: boolean;
    poly: boolean;
    button: boolean;
  };
}

export interface RollFabricSummary {
  rollCount: number;
  originalYards: number;
  currentYards: number;
  usedYards: number;
  rollNumbers: string[];
}

export interface StyleFabricUsageSummary {
  styleCode: string;
  totalYardsIssued: number;
  totalYardsCut: number;
  rollsUsedCount: number;
  sharedRollsUsedCount: number;
  cadTotalYards: number | null;
  cadActualDifference: number | null;
}

export interface SharedRollRegisterRow {
  roll: Roll;
  factoryRollNo: string;
  supplierRollNo: string;
  pattern: string;
  originalYards: number;
  usedByStyles: Array<{ styleCode: string; yardsUsed: number }>;
  usedByCompactText: string;
  remainingYards: number;
}

export interface SharedRollRegisterSummary {
  sharedRollsCount: number;
  totalOriginalYards: number;
  totalRemainingYards: number;
  rows: SharedRollRegisterRow[];
}

export type DeliveryHealth = 'COMPLETED' | 'CANCELLED' | 'OVERDUE' | 'DUE_SOON' | 'ON_TRACK';

export interface ProductionReportRow {
  id: string;
  order: Order;
  plan?: CutPlan;
  type: 'BATCH' | 'UNPLANNED';
  isCancelled: boolean;
  mrnNo: string;
  plannedQty: number;
  targetQty: number;
  deliveryDate: string;
  createdAt: string;

  // Master & Readiness
  masterName: string;
  masterWorkStatus: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
  trimsSummary: TrimsReadinessSummary;
  feedbackStatus: 'PENDING' | 'APPROVED' | 'REJECTED' | 'REVISION';
  feedbackNotes: string;

  // Fabric, Rolls & Marker
  orderRolls: RollFabricSummary;
  batchRolls: RollFabricSummary;
  cadYdsPerDzn: number | null;
  cadTotalYards: number | null;
  fabricVarianceYards: number | null;
  layCount: number | null;
  totalPlies: number | null;
  markerLength: number | null;
  batchConsumptionYds: number | null;

  // Shared roll CSV metrics
  rowIsShared: boolean;
  rowRollNumbers: string;
  rowYardsIssued: number;
  rowYardsCut: number;
  rowRemainingYards: number;

  // Stage execution
  cuttingStatus: string;
  cuttingDate: string;

  sewingStatus: 'NOT_STARTED' | 'IN_PROGRESS' | 'PAUSED' | 'COMPLETED';
  sewingStartDate: string;
  sewingEndDate: string;
  sewingNetDurationMs: number;
  sewingBreakExcludedMs: number;
  sewingDurationLabel: string | null;
  sewingOperator: string;

  hasWash: boolean;
  washingStatus: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
  washingStartDate: string;
  washingEndDate: string;
  washingDurationLabel: string | null;
  washingOperator: string;

  finishingStatus: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
  finishingStartDate: string;
  finishingEndDate: string;
  finishingDurationLabel: string | null;
  finishingOperator: string;

  // IE & Efficiency
  smv: number | null;
  manpower: number | null;
  efficiencyPct: number | null;

  // Delivery schedule
  daysToDelivery: number | null;
  deliveryHealth: DeliveryHealth;
}

export function formatStageDuration(startIso?: string, endIso?: string): string | null {
  if (!startIso || !endIso) return null;
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  const diffMinutes = Math.round((end - start) / 60000);
  if (diffMinutes < 60) return `${diffMinutes}m`;
  const hrs = Math.floor(diffMinutes / 60);
  const mins = diffMinutes % 60;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

export function summarizeOrderTrims(trimDoc?: OrderTrims): TrimsReadinessSummary {
  if (!trimDoc) {
    return {
      readyCount: 0,
      totalCount: 4,
      isAllReady: false,
      hasRecord: false,
      missingItems: ['Thread', 'Zipper', 'Poly', 'Button'],
      items: { thread: false, zipper: false, poly: false, button: false }
    };
  }

  const items = {
    thread: Boolean(trimDoc.thread?.received),
    zipper: Boolean(trimDoc.zipper?.received),
    poly: Boolean(trimDoc.poly?.received),
    button: Boolean(trimDoc.button?.received)
  };

  const missingItems: string[] = [];
  if (!items.thread) missingItems.push('Thread');
  if (!items.zipper) missingItems.push('Zipper');
  if (!items.poly) missingItems.push('Poly');
  if (!items.button) missingItems.push('Button');

  const readyCount = 4 - missingItems.length;
  return {
    readyCount,
    totalCount: 4,
    isAllReady: readyCount === 4,
    hasRecord: true,
    missingItems,
    items
  };
}

export function summarizeRolls(matchedRolls: Roll[]): RollFabricSummary {
  let originalYards = 0;
  let currentYards = 0;
  const rollNumbers: string[] = [];

  for (const r of matchedRolls) {
    const orig = Number(r.originalYards ?? r.currentYards ?? 0) || 0;
    const curr = Number(r.currentYards ?? 0) || 0;
    originalYards += orig;
    currentYards += curr;
    const label = r.factoryRollNo || r.supplierRollNo;
    if (label) rollNumbers.push(label);
  }

  return {
    rollCount: matchedRolls.length,
    originalYards: Number(originalYards.toFixed(2)),
    currentYards: Number(currentYards.toFixed(2)),
    usedYards: Number(Math.max(0, originalYards - currentYards).toFixed(2)),
    rollNumbers
  };
}

export function computeDeliveryHealth(
  deliveryDate: string,
  isCompleted: boolean,
  isCancelled: boolean,
  referenceDate: Date = new Date()
): { daysToDelivery: number | null; deliveryHealth: DeliveryHealth } {
  if (isCancelled) return { daysToDelivery: null, deliveryHealth: 'CANCELLED' };
  if (isCompleted) return { daysToDelivery: 0, deliveryHealth: 'COMPLETED' };
  if (!deliveryDate) return { daysToDelivery: null, deliveryHealth: 'ON_TRACK' };

  const target = new Date(deliveryDate);
  if (isNaN(target.getTime())) return { daysToDelivery: null, deliveryHealth: 'ON_TRACK' };

  const refMidnight = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  ).getTime();
  const targetMidnight = new Date(
    target.getFullYear(),
    target.getMonth(),
    target.getDate()
  ).getTime();

  const daysToDelivery = Math.round((targetMidnight - refMidnight) / (1000 * 60 * 60 * 24));
  if (daysToDelivery < 0) return { daysToDelivery, deliveryHealth: 'OVERDUE' };
  if (daysToDelivery <= 3) return { daysToDelivery, deliveryHealth: 'DUE_SOON' };
  return { daysToDelivery, deliveryHealth: 'ON_TRACK' };
}

export function buildProductionReportRows({
  orders,
  cutPlans,
  rolls,
  trims,
  styleFeedbacks,
  referenceDate = new Date()
}: {
  orders: Order[];
  cutPlans: CutPlan[];
  rolls: Roll[];
  trims: OrderTrims[];
  styleFeedbacks: StyleFeedback[];
  referenceDate?: Date;
}): ProductionReportRow[] {
  const rows: ProductionReportRow[] = [];
  const refNowMs = referenceDate.getTime();

  const computeIssuedForRollsStyle = (targetRolls: Roll[], targetStyleCode: string): number => {
    const targetKey = normalizeStyleKey(targetStyleCode);
    let issued = 0;
    for (const r of targetRolls) {
      if (r.isShared) {
        for (const line of getRollIssueLines(r)) {
          if (normalizeStyleKey(line.styleCode) === targetKey) {
            issued += Number(line.plannedYards) || 0;
          }
        }
      } else if (r.status === 'ISSUED' || r.status === 'CUT' || Boolean(r.reservedByPlan)) {
        issued += Number(r.originalYards ?? r.currentYards ?? 0) || 0;
      }
    }
    return Number(issued.toFixed(2));
  };

  for (const order of orders) {
    const stylePlans = cutPlans.filter(p => p.orderId === order.id);
    const hasWash = order.washType !== 'NON-WASH';
    const orderCancelled = order.status === 'CANCELLED';

    const trimDoc = trims.find(
      t => t.orderId === order.id || (t.styleCode && t.styleCode === order.styleCode)
    );
    const trimsSummary = summarizeOrderTrims(trimDoc);

    const feedbackDoc = styleFeedbacks.find(
      f => f.orderId === order.id || (f.styleCode && f.styleCode === order.styleCode)
    );
    const feedbackStatus = feedbackDoc?.status || 'PENDING';
    const feedbackNotes = feedbackDoc?.buyerComments || feedbackDoc?.feedbackNotes || '';

    const matchedOrderRolls = rolls.filter(
      r => r.orderId === order.id || (!r.orderId && r.styleCode === order.styleCode)
    );
    const orderRolls = summarizeRolls(matchedOrderRolls);

    const orderKey = normalizeStyleKey(order.styleCode);
    const rollsAssociatedWithOrderStyle = rolls.filter(
      r =>
        r.orderId === order.id ||
        (!r.orderId && normalizeStyleKey(r.styleCode) === orderKey) ||
        (r.isShared && getRollIssueLines(r).some(l => normalizeStyleKey(l.styleCode) === orderKey))
    );

    const cadYdsPerDzn =
      order.consumptionYdsPerDzn !== undefined ? Number(order.consumptionYdsPerDzn) : null;
    const cadTotalYards =
      order.consumptionTotalYards !== undefined ? Number(order.consumptionTotalYards) : null;
    const fabricVarianceYards =
      cadTotalYards !== null && orderRolls.rollCount > 0
        ? Number((orderRolls.originalYards - cadTotalYards).toFixed(2))
        : null;

    const smv = order.smv ? Number(order.smv) : null;
    const manpower = order.manpower ? Number(order.manpower) : null;
    const masterName = order.allocatedMaster || '';
    const masterWorkStatus = order.masterWorkStatus || 'NOT_STARTED';

    if (stylePlans.length === 0) {
      const { daysToDelivery, deliveryHealth } = computeDeliveryHealth(
        order.deliveryDate,
        false,
        orderCancelled,
        referenceDate
      );

      const unplannedSummary = summarizeRolls(rollsAssociatedWithOrderStyle);

      rows.push({
        id: `${order.id}-unplanned`,
        order,
        type: 'UNPLANNED',
        isCancelled: orderCancelled,
        mrnNo: '—',
        plannedQty: 0,
        targetQty: order.targetQty || 0,
        deliveryDate: order.deliveryDate,
        createdAt: order.createdAt || '',
        masterName,
        masterWorkStatus,
        trimsSummary,
        feedbackStatus,
        feedbackNotes,
        orderRolls,
        batchRolls: summarizeRolls([]),
        cadYdsPerDzn,
        cadTotalYards,
        fabricVarianceYards,
        layCount: null,
        totalPlies: null,
        markerLength: null,
        batchConsumptionYds: null,
        rowIsShared: rollsAssociatedWithOrderStyle.some(r => Boolean(r.isShared)),
        rowRollNumbers: unplannedSummary.rollNumbers.join('; '),
        rowYardsIssued: computeIssuedForRollsStyle(rollsAssociatedWithOrderStyle, order.styleCode),
        rowYardsCut: 0,
        rowRemainingYards: unplannedSummary.currentYards,
        cuttingStatus: 'NOT_STARTED',
        cuttingDate: '',
        sewingStatus: 'NOT_STARTED',
        sewingStartDate: '',
        sewingEndDate: '',
        sewingNetDurationMs: 0,
        sewingBreakExcludedMs: 0,
        sewingDurationLabel: null,
        sewingOperator: '',
        hasWash,
        washingStatus: 'NOT_STARTED',
        washingStartDate: '',
        washingEndDate: '',
        washingDurationLabel: null,
        washingOperator: '',
        finishingStatus: 'NOT_STARTED',
        finishingStartDate: '',
        finishingEndDate: '',
        finishingDurationLabel: null,
        finishingOperator: '',
        smv,
        manpower,
        efficiencyPct: null,
        daysToDelivery,
        deliveryHealth
      });
    } else {
      for (const plan of stylePlans) {
        const planCancelled = orderCancelled || plan.status === 'CANCELLED';
        const batchRollsList = rolls.filter(r => plan.rollIds?.includes(r.id));
        const batchRolls = summarizeRolls(batchRollsList);
        const batchActualCut =
          plan.status === 'COMPLETED'
            ? Number(
                resolveCutPlanActualRollUsage(plan, rolls, orders)
                  .reduce((sum, entry) => sum + entry.yardsUsed, 0)
                  .toFixed(2)
              )
            : 0;

        const sewingStatus = plan.sewingStatus || 'NOT_STARTED';
        const sewingStats = plan.sewingStartedAt
          ? calculatePlanSewingTimeStats(plan, refNowMs)
          : { netDurationMs: 0, breakExcludedMs: 0 };

        const sewingDurationLabel =
          plan.sewingStartedAt && plan.sewingCompletedAt
            ? formatCompactSewingDuration(plan)
            : plan.sewingStartedAt
              ? (() => {
                  const mins = Math.round(sewingStats.netDurationMs / 60000);
                  if (mins < 60) return `${mins}m`;
                  const h = Math.floor(mins / 60);
                  const m = mins % 60;
                  return m > 0 ? `${h}h ${m}m` : `${h}h`;
                })()
              : null;

        let efficiencyPct: number | null = null;
        if (
          !planCancelled &&
          plan.sewingStartedAt &&
          plan.sewingCompletedAt &&
          smv &&
          smv > 0 &&
          manpower &&
          manpower > 0
        ) {
          const qtyForEff = plan.totalPlannedPcs || order.targetQty || 0;
          const sewingHours = Math.max(0.1, sewingStats.netDurationMs / (1000 * 60 * 60));
          if (qtyForEff > 0 && sewingHours > 0) {
            const eff = ((smv * qtyForEff) / (manpower * sewingHours * 60)) * 100;
            efficiencyPct = Number(eff.toFixed(1));
          }
        }

        const finishingStatus = plan.finishingStatus || 'NOT_STARTED';
        const { daysToDelivery, deliveryHealth } = computeDeliveryHealth(
          order.deliveryDate,
          finishingStatus === 'COMPLETED',
          planCancelled,
          referenceDate
        );

        rows.push({
          id: plan.id,
          order,
          plan,
          type: 'BATCH',
          isCancelled: planCancelled,
          mrnNo: plan.mrnNo,
          plannedQty: plan.totalPlannedPcs || 0,
          targetQty: order.targetQty || 0,
          deliveryDate: order.deliveryDate,
          createdAt: plan.createdAt || '',
          masterName,
          masterWorkStatus,
          trimsSummary,
          feedbackStatus,
          feedbackNotes,
          orderRolls,
          batchRolls,
          cadYdsPerDzn,
          cadTotalYards,
          fabricVarianceYards,
          layCount: plan.layCount ?? null,
          totalPlies: plan.totalPlies ?? null,
          markerLength: plan.markerLength ?? null,
          batchConsumptionYds: plan.consumption ?? null,
          rowIsShared: batchRollsList.some(r => Boolean(r.isShared)),
          rowRollNumbers: batchRolls.rollNumbers.join('; '),
          rowYardsIssued: computeIssuedForRollsStyle(batchRollsList, order.styleCode),
          rowYardsCut: batchActualCut,
          rowRemainingYards: batchRolls.currentYards,
          cuttingStatus: plan.status || 'NOT_STARTED',
          cuttingDate: plan.completedAt || '',
          sewingStatus,
          sewingStartDate: plan.sewingStartedAt || '',
          sewingEndDate: plan.sewingCompletedAt || '',
          sewingNetDurationMs: sewingStats.netDurationMs,
          sewingBreakExcludedMs: sewingStats.breakExcludedMs,
          sewingDurationLabel,
          sewingOperator: plan.sewingCompletedBy || plan.sewingStartedBy || '',
          hasWash,
          washingStatus: plan.washStatus || 'NOT_STARTED',
          washingStartDate: plan.washStartedAt || '',
          washingEndDate: plan.washCompletedAt || '',
          washingDurationLabel: formatStageDuration(plan.washStartedAt, plan.washCompletedAt),
          washingOperator: plan.washCompletedBy || plan.washStartedBy || '',
          finishingStatus,
          finishingStartDate: plan.finishingStartedAt || '',
          finishingEndDate: plan.finishingCompletedAt || '',
          finishingDurationLabel: formatStageDuration(
            plan.finishingStartedAt,
            plan.finishingCompletedAt
          ),
          finishingOperator: plan.finishingCompletedBy || plan.finishingStartedBy || '',
          smv,
          manpower,
          efficiencyPct,
          daysToDelivery,
          deliveryHealth
        });
      }
    }
  }

  return rows.sort(
    (a, b) =>
      b.deliveryDate.localeCompare(a.deliveryDate) ||
      a.order.styleCode.localeCompare(b.order.styleCode)
  );
}

/**
 * Calculates "Fabric Usage by Style" strictly from cutPlans (plus issued totals & CAD comparison).
 */
export function buildFabricUsageByStyleSummary({
  orders,
  cutPlans,
  rolls
}: {
  orders: Order[];
  cutPlans: CutPlan[];
  rolls: Roll[];
}): StyleFabricUsageSummary[] {
  const styleBuckets = new Map<
    string,
    {
      displayStyle: string;
      totalYardsIssued: number;
      totalYardsCut: number;
      rollsUsedIds: Set<string>;
      sharedRollsUsedIds: Set<string>;
    }
  >();

  const ensureBucket = (rawStyle: string) => {
    const key = normalizeStyleKey(rawStyle);
    if (!key) return null;
    let bucket = styleBuckets.get(key);
    if (!bucket) {
      bucket = {
        displayStyle: rawStyle.trim(),
        totalYardsIssued: 0,
        totalYardsCut: 0,
        rollsUsedIds: new Set<string>(),
        sharedRollsUsedIds: new Set<string>()
      };
      styleBuckets.set(key, bucket);
    }
    return bucket;
  };

  // 1. Aggregate rolls & actual cut yards from non-cancelled cutPlans
  for (const plan of cutPlans) {
    if (plan.status === 'CANCELLED') continue;
    const planOrder = orders.find(o => o.id === plan.orderId);
    if (planOrder?.status === 'CANCELLED') continue;

    const usages =
      plan.status === 'COMPLETED' ? resolveCutPlanActualRollUsage(plan, rolls, orders) : [];

    for (const rollId of plan.rollIds || []) {
      const roll = rolls.find(r => r.id === rollId);
      const entryStyle =
        plan.rollEntries?.find(e => e.rollId === rollId)?.styleCode ||
        planOrder?.styleCode ||
        roll?.styleCode ||
        '';
      const bucket = ensureBucket(entryStyle);
      if (!bucket) continue;

      bucket.rollsUsedIds.add(rollId);
      if (roll?.isShared) {
        bucket.sharedRollsUsedIds.add(rollId);
      }

      if (plan.status === 'COMPLETED') {
        const usageItem = usages.find(u => u.rollId === rollId);
        if (usageItem) {
          bucket.totalYardsCut = Number((bucket.totalYardsCut + usageItem.yardsUsed).toFixed(2));
        }
      }
    }
  }

  // 2. Aggregate yards issued per style from roll issueLines (shared) and issued/cut non-shared rolls
  for (const roll of rolls) {
    if (roll.isShared) {
      for (const line of getRollIssueLines(roll)) {
        const key = normalizeStyleKey(line.styleCode);
        const bucket = styleBuckets.get(key);
        if (bucket) {
          bucket.totalYardsIssued = Number(
            (bucket.totalYardsIssued + (Number(line.plannedYards) || 0)).toFixed(2)
          );
        } else if ((Number(line.plannedYards) || 0) > 0) {
          const created = ensureBucket(line.styleCode);
          if (created) {
            created.totalYardsIssued = Number(
              (created.totalYardsIssued + (Number(line.plannedYards) || 0)).toFixed(2)
            );
          }
        }
      }
    } else if (roll.status === 'ISSUED' || roll.status === 'CUT' || Boolean(roll.reservedByPlan)) {
      const linkedOrder = roll.orderId ? orders.find(o => o.id === roll.orderId) : undefined;
      const rollStyle = linkedOrder?.styleCode || roll.styleCode || '';
      const key = normalizeStyleKey(rollStyle);
      const bucket = styleBuckets.get(key);
      if (bucket) {
        bucket.totalYardsIssued = Number(
          (bucket.totalYardsIssued + (Number(roll.originalYards ?? roll.currentYards ?? 0) || 0)).toFixed(2)
        );
      }
    }
  }

  // 3. Attach CAD total fabric per style and difference (ONLY where BOTH values exist)
  const cadByStyle = new Map<string, number>();
  for (const ord of orders) {
    if (ord.status === 'CANCELLED') continue;
    const key = normalizeStyleKey(ord.styleCode);
    if (!key || ord.consumptionTotalYards === undefined || ord.consumptionTotalYards === null) continue;
    const val = Number(ord.consumptionTotalYards);
    if (!Number.isFinite(val) || val <= 0) continue;
    cadByStyle.set(key, Number(((cadByStyle.get(key) || 0) + val).toFixed(2)));
  }

  return Array.from(styleBuckets.entries())
    .map(([key, bucket]) => {
      const cadTotalYards = cadByStyle.has(key) ? cadByStyle.get(key)! : null;
      const actualCut = Number(bucket.totalYardsCut.toFixed(2));
      const cadActualDifference =
        cadTotalYards !== null && cadTotalYards > 0 && actualCut > 0
          ? Number((actualCut - cadTotalYards).toFixed(2))
          : null;

      return {
        styleCode: bucket.displayStyle,
        totalYardsIssued: Number(bucket.totalYardsIssued.toFixed(2)),
        totalYardsCut: actualCut,
        rollsUsedCount: bucket.rollsUsedIds.size,
        sharedRollsUsedCount: bucket.sharedRollsUsedIds.size,
        cadTotalYards,
        cadActualDifference
      };
    })
    .sort((a, b) => a.styleCode.localeCompare(b.styleCode));
}

/**
 * Builds the "Shared Roll Register" table & summary KPIs.
 */
export function buildSharedRollRegister({
  rolls,
  cutPlans,
  orders
}: {
  rolls: Roll[];
  cutPlans: CutPlan[];
  orders: Order[];
}): SharedRollRegisterSummary {
  const sharedRolls = rolls.filter(r => Boolean(r.isShared));
  let totalOriginalYards = 0;
  let totalRemainingYards = 0;

  const rows: SharedRollRegisterRow[] = sharedRolls.map(roll => {
    const orig = Number(roll.originalYards ?? roll.currentYards ?? 0) || 0;
    const rem = Number(roll.currentYards ?? 0) || 0;
    totalOriginalYards += orig;
    totalRemainingYards += rem;

    const derived = computeDerivedRollUsage(roll, cutPlans, orders, rolls);
    const usedByCompactText =
      derived.byStyle.length > 0
        ? derived.byStyle.map(s => `${s.styleCode}: ${s.yardsUsed.toFixed(2)} yds`).join(' · ')
        : 'No cuts yet';

    return {
      roll,
      factoryRollNo: roll.factoryRollNo,
      supplierRollNo: roll.supplierRollNo || '—',
      pattern: roll.pattern || 'N/A',
      originalYards: Number(orig.toFixed(2)),
      usedByStyles: derived.byStyle,
      usedByCompactText,
      remainingYards: Number(rem.toFixed(2))
    };
  });

  return {
    sharedRollsCount: sharedRolls.length,
    totalOriginalYards: Number(totalOriginalYards.toFixed(2)),
    totalRemainingYards: Number(totalRemainingYards.toFixed(2)),
    rows
  };
}

export function buildProductionReportCsv(rows: ProductionReportRow[]): string {
  const headers = [
    'Style Code',
    'Ref Number',
    'Buyer',
    'KAM',
    'PO Number',
    'Sample Type',
    'Fabric Type',
    'Wash Type',
    'Order Status',
    'Expected Delivery',
    'Delivery Health',
    'Pattern Master',
    'Master Work Status',
    'Trims Ready',
    'Missing Trims',
    'Buyer Feedback',
    'CAD Cons. (Yds/Dzn)',
    'CAD Fabric Req. (Yds)',
    'Store Rolls Count',
    'Store Fabric Recv. (Yds)',
    'Store Fabric Left (Yds)',
    'Fabric Variance (Yds)',
    'CAD Remarks',
    'Target Qty (Order)',
    'Batch Card (MRN)',
    'Planned Qty (Batch)',
    'Lay Count',
    'Total Plies',
    'Marker Length (Yds)',
    'Batch Cons. (Yds)',
    'Batch Created Date',
    'Cutting Status',
    'Cutting Completed',
    'SMV',
    'Manpower',
    'Sewing Status',
    'Sewing Started',
    'Sewing Finished',
    'Net Sewing Duration (Excl. 1-2 PM)',
    'Sewing Efficiency (%)',
    'Sewing Operator',
    'Washing Status',
    'Washing Started',
    'Washing Finished',
    'Wash Duration',
    'Wash Operator',
    'Finishing Status',
    'Finishing Started',
    'Finishing Finished',
    'Finishing Duration',
    'Finishing Operator',
    'Is Shared',
    'Roll No',
    'Style',
    'Yards Issued',
    'Yards Cut',
    'Remaining'
  ];

  const fmtDate = (iso?: string) => {
    if (!iso) return '';
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '' : d.toLocaleString();
  };

  const csvRows = rows.map(row => [
    row.order.styleCode,
    row.order.referenceNumber || '',
    row.order.buyer,
    row.order.kam || '',
    row.order.poNumber,
    row.order.sampleType || 'N/A',
    row.order.fabricType || '',
    row.hasWash ? 'WASH' : 'NON-WASH',
    row.isCancelled ? 'CANCELLED' : 'ACTIVE',
    row.deliveryDate ? new Date(row.deliveryDate).toLocaleDateString() : '',
    row.deliveryHealth,
    row.masterName || 'Unallocated',
    row.masterWorkStatus,
    `${row.trimsSummary.readyCount}/${row.trimsSummary.totalCount}`,
    row.trimsSummary.missingItems.join('; '),
    row.feedbackStatus,
    row.cadYdsPerDzn ?? '',
    row.cadTotalYards ?? '',
    row.orderRolls.rollCount,
    row.orderRolls.originalYards,
    row.orderRolls.currentYards,
    row.fabricVarianceYards ?? '',
    row.order.consumptionRemarks || '',
    row.targetQty,
    row.mrnNo,
    row.plannedQty,
    row.layCount ?? '',
    row.totalPlies ?? '',
    row.markerLength ?? '',
    row.batchConsumptionYds ?? '',
    row.createdAt ? new Date(row.createdAt).toLocaleDateString() : '',
    row.type === 'UNPLANNED' ? 'UNPLANNED' : row.cuttingStatus,
    fmtDate(row.cuttingDate),
    row.smv ?? '',
    row.manpower ?? '',
    row.type === 'UNPLANNED' ? 'UNPLANNED' : row.sewingStatus,
    fmtDate(row.sewingStartDate),
    fmtDate(row.sewingEndDate),
    row.sewingDurationLabel || '',
    row.efficiencyPct ?? '',
    row.sewingOperator,
    row.hasWash ? (row.type === 'UNPLANNED' ? 'UNPLANNED' : row.washingStatus) : 'N/A',
    row.hasWash ? fmtDate(row.washingStartDate) : 'N/A',
    row.hasWash ? fmtDate(row.washingEndDate) : 'N/A',
    row.hasWash ? row.washingDurationLabel || '' : 'N/A',
    row.hasWash ? row.washingOperator : 'N/A',
    row.type === 'UNPLANNED' ? 'UNPLANNED' : row.finishingStatus,
    fmtDate(row.finishingStartDate),
    fmtDate(row.finishingEndDate),
    row.finishingDurationLabel || '',
    row.finishingOperator,
    row.rowIsShared ? 'YES' : 'NO',
    row.rowRollNumbers,
    row.order.styleCode,
    row.rowYardsIssued,
    row.rowYardsCut,
    row.rowRemainingYards
  ]);

  return [
    headers.join(','),
    ...csvRows.map(cols =>
      cols
        .map(val => {
          const str = val === null || val === undefined ? '' : String(val);
          if (str.includes(',') || str.includes('"') || str.includes('\n')) {
            return `"${str.replace(/"/g, '""')}"`;
          }
          return str;
        })
        .join(',')
    )
  ].join('\n');
}
