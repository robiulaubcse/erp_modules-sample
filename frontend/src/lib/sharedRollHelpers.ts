import { CutPlan, Order, Roll, RollIssueLine } from '../types';

export function normalizeStyleKey(val?: string | null): string {
  return (val || '').trim().toUpperCase();
}

export function isRollShared(roll?: Pick<Roll, 'isShared'> | null): boolean {
  return Boolean(roll?.isShared);
}

export function getRollIssueLines(roll?: Pick<Roll, 'issueLines'> | null): RollIssueLine[] {
  return Array.isArray(roll?.issueLines) ? roll.issueLines : [];
}

export function getEffectiveIssueLines(
  roll: Pick<Roll, 'issueLines' | 'parentRollId' | 'sharedStyles' | 'styleCode'>,
  allRolls?: Roll[]
): RollIssueLine[] {
  const direct = getRollIssueLines(roll);
  if (direct.length > 0) return direct;

  // Fallback for remnants referencing a parent roll without copied issueLines
  if (roll.parentRollId && allRolls && allRolls.length > 0) {
    const parent = allRolls.find(r => r.id === roll.parentRollId);
    if (parent && parent.isShared) {
      return getEffectiveIssueLines(parent, allRolls);
    }
  }
  return [];
}

export function getUncutIssueLines(
  roll: Pick<Roll, 'issueLines'>,
  cutPlans?: CutPlan[]
): RollIssueLine[] {
  const completedPlanIds = new Set(
    (cutPlans || [])
      .filter(p => p.status === 'COMPLETED')
      .map(p => p.id)
  );

  return getRollIssueLines(roll).filter(line => {
    if (line.isCut) return false;
    if (line.cutPlanId && completedPlanIds.has(line.cutPlanId)) return false;
    return true;
  });
}

export function getUncutPlannedYardsSum(
  roll: Pick<Roll, 'issueLines'>,
  cutPlans?: CutPlan[]
): number {
  const sum = getUncutIssueLines(roll, cutPlans).reduce((acc, line) => {
    const planned = Number(line.plannedYards);
    return acc + (Number.isFinite(planned) && planned > 0 ? planned : 0);
  }, 0);
  return Number(sum.toFixed(2));
}

/**
 * Remaining available yards = currentYards minus sum of plannedYards of issue lines not yet cut.
 */
export function getRemainingAvailableYards(
  roll: Pick<Roll, 'currentYards' | 'issueLines'>,
  cutPlans?: CutPlan[]
): number {
  const current = Number(roll.currentYards) || 0;
  const reserved = getUncutPlannedYardsSum(roll, cutPlans);
  return Number(Math.max(0, current - reserved).toFixed(2));
}

/**
 * Raw signed remaining available yards (can be negative if over-planned).
 */
export function getRawRemainingAvailableYards(
  roll: Pick<Roll, 'currentYards' | 'issueLines'>,
  cutPlans?: CutPlan[]
): number {
  const current = Number(roll.currentYards) || 0;
  const reserved = getUncutPlannedYardsSum(roll, cutPlans);
  return Number((current - reserved).toFixed(2));
}

/**
 * UI-only label helper: shared rolls stay AVAILABLE in Firestore while currentYards > 0,
 * and render as "Partly Issued" in UI once at least one issue line exists.
 */
export function isPartlyIssuedSharedRoll(
  roll: Pick<Roll, 'isShared' | 'status' | 'issueLines' | 'currentYards'>
): boolean {
  return (
    Boolean(roll.isShared) &&
    roll.status === 'AVAILABLE' &&
    (Number(roll.currentYards) || 0) > 0 &&
    getRollIssueLines(roll).length > 0
  );
}

/**
 * Soft warning if an additional style's fabric type or pattern does not match the roll's pattern / main fabric.
 * Returns null if compatible or cannot determine mismatch; never blocks issuing.
 */
export function checkAdditionalStyleFabricWarning(
  roll: Roll,
  targetOrder: Order,
  mainOrder?: Order | null
): string | null {
  const rollPattern = (roll.pattern || '').trim();
  const rollPatternLower = rollPattern.toLowerCase();
  const targetFabric = (targetOrder.fabricType || '').trim();
  const targetFabricLower = targetFabric.toLowerCase();
  const mainFabric = (mainOrder?.fabricType || '').trim();
  const mainFabricLower = mainFabric.toLowerCase();

  if (mainFabricLower && targetFabricLower && mainFabricLower !== targetFabricLower) {
    return `Fabric mismatch notice: ${targetOrder.styleCode} requires "${targetFabric}", while main style uses "${mainFabric}".`;
  }

  if (rollPatternLower && rollPatternLower !== 'unknown' && rollPatternLower !== 'n/a') {
    const mainMatchesPattern = mainFabricLower ? mainFabricLower.includes(rollPatternLower) : false;
    if (targetFabricLower && mainMatchesPattern && !targetFabricLower.includes(rollPatternLower)) {
      return `Pattern mismatch notice: Roll pattern "${rollPattern}" does not match ${targetOrder.styleCode} fabric "${targetFabric}".`;
    }
    if (
      targetFabricLower &&
      !mainFabricLower &&
      !targetFabricLower.includes(rollPatternLower) &&
      !rollPatternLower.includes(targetFabricLower)
    ) {
      return `Pattern notice: Roll pattern is "${rollPattern}" while ${targetOrder.styleCode} fabric is "${targetFabric}".`;
    }
  }

  return null;
}

/**
 * Checks whether a roll (or remnant) has fabric allocated/available for a given styleCode.
 * Used for Master Allocation "Ready to sew" and Tracking style lookups.
 */
export function doesRollHaveFabricForStyle(
  roll: Roll,
  styleCode: string,
  allRolls?: Roll[]
): boolean {
  if ((Number(roll.currentYards) || 0) <= 0) return false;
  if (roll.status === 'CUT') return false;

  const targetKey = normalizeStyleKey(styleCode);
  if (!targetKey) return false;

  if (normalizeStyleKey(roll.styleCode) === targetKey) return true;

  if (roll.isShared) {
    const lines = getEffectiveIssueLines(roll, allRolls);
    if (lines.some(l => normalizeStyleKey(l.styleCode) === targetKey)) return true;
    if (Array.isArray(roll.sharedStyles) && roll.sharedStyles.some(s => normalizeStyleKey(s) === targetKey)) {
      return true;
    }
  }

  return false;
}

/**
 * Computes un-committed yards available for new Cut Planner allocations on a roll
 * by subtracting yards needed by active PLANNED/IN_PROGRESS plans that already include this roll.
 */
export function getPlannableYardsForRoll(
  roll: Roll,
  plans: CutPlan[],
  allRolls?: Roll[]
): number {
  const current = Number(roll.currentYards) || 0;
  if (current <= 0 || roll.status === 'CUT') return 0;

  const activePlans = plans.filter(
    p => (p.status === 'PLANNED' || p.status === 'IN_PROGRESS') && (p.rollIds || []).includes(roll.id)
  );

  if (!roll.isShared) {
    return activePlans.length > 0 ? 0 : Number(current.toFixed(2));
  }

  let committed = 0;
  for (const plan of activePlans) {
    const planNeeded = (Number(plan.markerLength) || 0) * (Number(plan.layCount) || 1);
    if (planNeeded <= 0) continue;

    if (plan.rollIds.length <= 1) {
      committed += Math.min(current, planNeeded);
    } else {
      let rem = planNeeded;
      for (const rid of plan.rollIds) {
        const r = allRolls?.find(item => item.id === rid);
        const cap = r ? Number(r.currentYards) || 0 : current;
        const share = Math.min(cap, rem);
        if (rid === roll.id) {
          committed += share;
          break;
        }
        rem = Math.max(0, rem - share);
      }
    }
  }

  return Number(Math.max(0, current - committed).toFixed(2));
}

export function hasIssueLineForStyle(
  roll: Roll,
  styleCode: string,
  allRolls?: Roll[]
): boolean {
  const targetKey = normalizeStyleKey(styleCode);
  if (!targetKey) return false;

  const lines = getEffectiveIssueLines(roll, allRolls);
  if (lines.some(line => normalizeStyleKey(line.styleCode) === targetKey)) {
    return true;
  }

  if (
    roll.isShared &&
    Array.isArray(roll.sharedStyles) &&
    roll.sharedStyles.some(s => normalizeStyleKey(s) === targetKey)
  ) {
    return true;
  }

  // Inherit from parent roll if remnant
  if (roll.parentRollId && allRolls) {
    const parent = allRolls.find(r => r.id === roll.parentRollId);
    if (parent && parent.isShared) {
      return hasIssueLineForStyle(parent, styleCode, allRolls);
    }
  }

  return false;
}

/**
 * Cut Planner roll eligibility:
 * - Non-shared roll: ISSUED + main style matches order.styleCode + not in another active plan
 * - Shared roll: AVAILABLE/ISSUED/REMNANT + has issueLine for order.styleCode + yards available
 */
export function isRollEligibleForPlanner(
  roll: Roll,
  order: Order,
  plans: CutPlan[],
  selectedRollIds: string[] = [],
  allRolls?: Roll[]
): boolean {
  if (roll.status === 'CUT') return false;
  if ((Number(roll.currentYards) || 0) <= 0) return false;

  const isSelected = selectedRollIds.includes(roll.id);

  if (!isRollShared(roll)) {
    const activePlanRollIds = plans
      .filter(p => p.status === 'PLANNED' || p.status === 'IN_PROGRESS')
      .flatMap(p => p.rollIds || []);
    return (
      roll.status === 'ISSUED' &&
      normalizeStyleKey(roll.styleCode) === normalizeStyleKey(order.styleCode) &&
      (!activePlanRollIds.includes(roll.id) || isSelected)
    );
  }

  const validSharedStatus = roll.status === 'AVAILABLE' || roll.status === 'ISSUED' || roll.status === 'REMNANT';
  if (!validSharedStatus) return false;

  if (!hasIssueLineForStyle(roll, order.styleCode, allRolls)) return false;

  if (isSelected) return true;
  return getPlannableYardsForRoll(roll, plans, allRolls) > 0;
}

export interface CutPlanRollUsageEntry {
  rollId: string;
  styleCode: string;
  yardsUsed: number;
}

/**
 * Resolves actual yards cut per roll from a completed CutPlan.
 * Uses stored `rollConsumptions[rollId]` when available, otherwise falls back cleanly
 * to legacy plan marker*lays + rollAdjustments for older records.
 */
export function resolveCutPlanActualRollUsage(
  plan: CutPlan,
  rolls: Roll[],
  orders: Order[]
): CutPlanRollUsageEntry[] {
  if (plan.status !== 'COMPLETED') return [];

  const rollIds = Array.isArray(plan.rollIds) ? plan.rollIds : [];
  if (rollIds.length === 0) return [];

  const order = orders.find(o => o.id === plan.orderId);
  const totalMarkerNeeded = (Number(plan.markerLength) || 0) * (Number(plan.layCount) || 0);
  let remainingMarker = totalMarkerNeeded;

  return rollIds.map(rollId => {
    const roll = rolls.find(r => r.id === rollId);
    const entryMatch = plan.rollEntries?.find(e => e.rollId === rollId);
    const resolvedStyle =
      entryMatch?.styleCode ||
      order?.styleCode ||
      roll?.styleCode ||
      'Unknown';

    if (plan.rollConsumptions && typeof plan.rollConsumptions[rollId] === 'number') {
      return {
        rollId,
        styleCode: resolvedStyle,
        yardsUsed: Number(Math.max(0, plan.rollConsumptions[rollId]).toFixed(2))
      };
    }

    // Legacy fallback: derive from marker*layCount sequentially minus variance adjustment
    const adjustment = Number(plan.rollAdjustments?.[rollId] || 0);
    if (totalMarkerNeeded > 0) {
      const cap = roll ? Number(roll.originalYards || roll.currentYards || totalMarkerNeeded) : totalMarkerNeeded;
      const plannedShare = rollIds.length === 1 ? totalMarkerNeeded : Math.min(cap, remainingMarker);
      remainingMarker = Math.max(0, Number((remainingMarker - plannedShare).toFixed(2)));
      const derived = Math.max(0, Number((plannedShare - adjustment).toFixed(2)));
      return {
        rollId,
        styleCode: resolvedStyle,
        yardsUsed: derived
      };
    }

    return {
      rollId,
      styleCode: resolvedStyle,
      yardsUsed: 0
    };
  });
}

export interface DerivedRollStyleUsage {
  styleCode: string;
  yardsUsed: number;
}

export interface DerivedRollUsageSummary {
  rollId: string;
  byStyle: DerivedRollStyleUsage[];
  totalCutYards: number;
  remainingYards: number;
}

/**
 * Calculates "Used by" per roll dynamically from cutPlans (no manual entry).
 */
export function computeDerivedRollUsage(
  roll: Roll,
  cutPlans: CutPlan[],
  orders: Order[],
  allRolls: Roll[] = []
): DerivedRollUsageSummary {
  const styleTotals = new Map<string, { displayStyle: string; yards: number }>();
  const lookupRolls = allRolls.length > 0 ? allRolls : [roll];

  for (const plan of cutPlans) {
    if (plan.status !== 'COMPLETED') continue;
    if (!(plan.rollIds || []).includes(roll.id)) continue;

    const usages = resolveCutPlanActualRollUsage(plan, lookupRolls, orders);
    for (const u of usages) {
      if (u.rollId !== roll.id || u.yardsUsed <= 0) continue;
      const key = normalizeStyleKey(u.styleCode);
      const existing = styleTotals.get(key);
      if (existing) {
        existing.yards = Number((existing.yards + u.yardsUsed).toFixed(2));
      } else {
        styleTotals.set(key, { displayStyle: u.styleCode, yards: u.yardsUsed });
      }
    }
  }

  const byStyle: DerivedRollStyleUsage[] = Array.from(styleTotals.values()).map(v => ({
    styleCode: v.displayStyle,
    yardsUsed: Number(v.yards.toFixed(2))
  }));

  const totalCutYards = Number(
    byStyle.reduce((sum, item) => sum + item.yardsUsed, 0).toFixed(2)
  );
  const remainingYards = Number((Number(roll.currentYards) || 0).toFixed(2));

  return {
    rollId: roll.id,
    byStyle,
    totalCutYards,
    remainingYards
  };
}

/**
 * Remnants created from a shared roll inherit `isShared` and the list of styles from the parent roll.
 */
export function buildInheritedRemnantFields(
  parentRoll: Roll,
  issuedBy: string = 'SYSTEM',
  issuedAt: string = new Date().toISOString()
): Pick<Roll, 'parentRollId' | 'isShared' | 'sharedStyles' | 'issueLines'> {
  const shared = Boolean(parentRoll.isShared);
  if (!shared) {
    return {
      parentRollId: parentRoll.id,
      isShared: false
    };
  }

  const seenStyles = new Map<string, { styleCode: string; referenceNo: string }>();

  if (parentRoll.styleCode?.trim()) {
    seenStyles.set(normalizeStyleKey(parentRoll.styleCode), {
      styleCode: parentRoll.styleCode.trim(),
      referenceNo: ''
    });
  }

  for (const line of getRollIssueLines(parentRoll)) {
    const key = normalizeStyleKey(line.styleCode);
    if (!key) continue;
    if (!seenStyles.has(key) || (!seenStyles.get(key)?.referenceNo && line.referenceNo)) {
      seenStyles.set(key, {
        styleCode: line.styleCode.trim(),
        referenceNo: line.referenceNo || ''
      });
    }
  }

  for (const st of parentRoll.sharedStyles || []) {
    const key = normalizeStyleKey(st);
    if (key && !seenStyles.has(key)) {
      seenStyles.set(key, { styleCode: st.trim(), referenceNo: '' });
    }
  }

  const sharedStyles = Array.from(seenStyles.values()).map(s => s.styleCode);
  const inheritedLines: RollIssueLine[] = Array.from(seenStyles.values()).map((s, idx) => ({
    id: `rem-${parentRoll.id}-${idx + 1}`,
    styleCode: s.styleCode,
    referenceNo: s.referenceNo,
    issuedBy,
    issuedAt,
    isCut: false
  }));

  return {
    parentRollId: parentRoll.id,
    isShared: true,
    sharedStyles,
    issueLines: inheritedLines
  };
}

/**
 * Inside Cutting transaction: marks the matching uncut issue line for `cutStyleCode` as cut.
 */
export function markRollIssueLinesOnCut(
  issueLines: RollIssueLine[] | undefined,
  cutStyleCode: string,
  cutPlanId: string
): RollIssueLine[] {
  const lines = Array.isArray(issueLines) ? issueLines : [];
  if (lines.length === 0) return lines;

  const targetKey = normalizeStyleKey(cutStyleCode);
  let markedOne = false;

  return lines.map(line => {
    if (!markedOne && !line.isCut && normalizeStyleKey(line.styleCode) === targetKey) {
      markedOne = true;
      return {
        ...line,
        isCut: true,
        cutPlanId
      };
    }
    return line;
  });
}
