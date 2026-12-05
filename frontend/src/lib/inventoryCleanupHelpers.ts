import { CutPlan, Order, Roll } from '../types';

/**
 * Specific legacy/test style & roll prefixes requested for removal from Store/Inventory.
 * Entries preserve exact prefixes from the spreadsheet export (including cropped trailing prefixes).
 */
export const LEGACY_STYLE_PURGE_PREFIXES = [
  '34566-56-1-02',
  '34566-56-1-01',
  '34566-COUNTERSAM',
  'EC26SS101010-1-A-1-',
  '9999-IKKI-A-2-58',
  '123566-0-A-1-58',
  'EC26SS25502-0-A-1-5',
  '5001-SS-B-1-61',
  '5001-SQ-A-3-62',
  '5001-ASD-A-1-62',
  '5001-0288-C-3-63',
  '5001-1023-C-4-62',
  '5001-876-B-1-62',
  '5001-1202-A-2-61',
  '5001-101-A-1-63',
  '5032-B-1-58',
  '5032-A-1-57',
  '670-90-001-A-3-59',
  '120-05-123123-A-10-',
  '120-05-123-A-1-58',
  '120-05-90-98-A-1-59',
  '5032-099-A-2-56',
  '5032-001-A-1-56',
  '8987-123-A-NONDEN',
  '444-099-098-A-INDIG',
  '666-SHAFI1-1-B-1-59',
  '4441/858-SHAFI-C-A-',
  '4441/858-980S-B-B-2',
  '4441/858-345-1-A-1-',
  '4441/858-989-B-A-1-',
  '4441/858-209-1-A-1-'
] as const;

function normalizeUpper(val?: string | null): string {
  return (val || '').trim().toUpperCase();
}

function normalizeStyle(val?: string | null): string {
  return (val || '').trim().toLowerCase();
}

/**
 * Returns true if a Roll matches one of the requested legacy styles/rolls to delete from Store/Inventory.
 */
export function isLegacyPurgeRoll(roll: Pick<Roll, 'factoryRollNo' | 'styleCode'>): boolean {
  const factoryId = normalizeUpper(roll.factoryRollNo);
  const styleCode = normalizeUpper(roll.styleCode);

  if (!factoryId && !styleCode) return false;

  return LEGACY_STYLE_PURGE_PREFIXES.some((prefix) => {
    if (factoryId && factoryId.startsWith(prefix)) return true;
    if (styleCode && styleCode.startsWith(prefix)) return true;
    if (prefix.endsWith('-') && styleCode && styleCode === prefix.slice(0, -1)) return true;
    return false;
  });
}

export function findLegacyTargetRollsToDelete<T extends Pick<Roll, 'id' | 'factoryRollNo' | 'styleCode'>>(
  rolls: T[]
): T[] {
  return rolls.filter(isLegacyPurgeRoll);
}

/**
 * Finds all CutPlans associated with an Order being deleted.
 */
export function findAssociatedPlansForOrder(
  targetOrder: Order,
  allOrders: Order[],
  allPlans: CutPlan[]
): CutPlan[] {
  const targetStyleLower = normalizeStyle(targetOrder.styleCode);
  const styleOrders = allOrders.filter(
    (o) => normalizeStyle(o.styleCode) === targetStyleLower
  );

  return allPlans.filter((p) => {
    if (p.orderId === targetOrder.id) return true;
    if (styleOrders.length <= 1 && targetStyleLower !== '') {
      const planOrder = allOrders.find((o) => o.id === p.orderId);
      if (!planOrder || normalizeStyle(planOrder.styleCode) === targetStyleLower) {
        return true;
      }
    }
    return false;
  });
}

/**
 * Finds all inventory Rolls (including child remnant rolls) that belong to a deleted order/style
 * and should be permanently deleted when the style/requisition is removed from Merchandiser/Admin.
 * Safely preserves rolls explicitly linked to other remaining requisitions of the same styleCode.
 */
export function findRollsToDeleteForOrder(
  targetOrder: Order,
  allOrders: Order[],
  allPlans: CutPlan[],
  allRolls: Roll[]
): Roll[] {
  const targetStyleLower = normalizeStyle(targetOrder.styleCode);
  const remainingOrders = allOrders.filter((o) => o.id !== targetOrder.id);
  const remainingOrderIdSet = new Set(remainingOrders.map((o) => o.id));
  const remainingSameStyleOrders = remainingOrders.filter(
    (o) => targetStyleLower !== '' && normalizeStyle(o.styleCode) === targetStyleLower
  );
  const isLastOrderForStyle = remainingSameStyleOrders.length === 0;

  const associatedPlans = findAssociatedPlansForOrder(targetOrder, allOrders, allPlans);
  const associatedPlanRollIds = new Set(associatedPlans.flatMap((p) => p.rollIds || []));

  const idsToDelete = new Set<string>();

  allRolls.forEach((roll) => {
    if (!roll.id) return;

    // Never auto-delete a shared roll that still serves another surviving style in issueLines
    if (roll.isShared && Array.isArray(roll.issueLines) && roll.issueLines.length > 0) {
      const hasSurvivingStyle = roll.issueLines.some((line) => {
        const lineStyleLower = normalizeStyle(line.styleCode);
        return lineStyleLower !== '' && remainingOrders.some((o) => normalizeStyle(o.styleCode) === lineStyleLower);
      });
      if (hasSurvivingStyle) {
        return;
      }
    }

    // 1. Roll explicitly linked to the deleted order
    if (roll.orderId === targetOrder.id) {
      idsToDelete.add(roll.id);
      return;
    }

    // Never touch rolls explicitly owned by another surviving order
    const ownedBySurvivingOrder = Boolean(roll.orderId && remainingOrderIdSet.has(roll.orderId));
    if (ownedBySurvivingOrder) {
      return;
    }

    // 2. Roll consumed/reserved in a cut plan belonging to this deleted order
    if (associatedPlanRollIds.has(roll.id)) {
      idsToDelete.add(roll.id);
      return;
    }

    // 3. When no other orders remain for this styleCode, remove all matching style rolls
    //    (including pre-linked/orphan rolls whose orderId is missing or points to a deleted order)
    if (isLastOrderForStyle && targetStyleLower !== '') {
      const rollStyleLower = normalizeStyle(roll.styleCode);
      const factoryUpper = normalizeUpper(roll.factoryRollNo);
      if (
        rollStyleLower === targetStyleLower ||
        (!rollStyleLower && factoryUpper === targetStyleLower.toUpperCase())
      ) {
        idsToDelete.add(roll.id);
      }
    }
  });

  // Transitively include any child remnant rolls whose parent roll is being deleted
  let addedRemnant = true;
  while (addedRemnant) {
    addedRemnant = false;
    for (const roll of allRolls) {
      if (roll.id && !idsToDelete.has(roll.id) && roll.parentRollId && idsToDelete.has(roll.parentRollId)) {
        const ownedBySurvivingOrder = Boolean(roll.orderId && remainingOrderIdSet.has(roll.orderId));
        if (!ownedBySurvivingOrder) {
          idsToDelete.add(roll.id);
          addedRemnant = true;
        }
      }
    }
  }

  return allRolls.filter((r) => idsToDelete.has(r.id));
}

/**
 * Finds rolls currently in Store/Inventory whose orderId/styleCode no longer match any existing
 * Merchandiser order and are not part of an active plan with a valid order.
 */
export function findOrphanedRolls(orders: Order[], plans: CutPlan[], rolls: Roll[]): Roll[] {
  const activeOrderIds = new Set(orders.map((o) => o.id));
  const activeStyleCodes = new Set(
    orders.map((o) => normalizeStyle(o.styleCode)).filter(Boolean)
  );
  const activePlanRollIds = new Set(
    plans
      .filter((p) => p.status !== 'CANCELLED' && activeOrderIds.has(p.orderId))
      .flatMap((p) => p.rollIds || [])
  );

  return rolls.filter((roll) => {
    if (isLegacyPurgeRoll(roll)) return true;
    if (activePlanRollIds.has(roll.id)) return false;
    if (
      roll.isShared &&
      Array.isArray(roll.issueLines) &&
      roll.issueLines.some((line) => activeStyleCodes.has(normalizeStyle(line.styleCode)))
    ) {
      return false;
    }
    if (roll.orderId) {
      return !activeOrderIds.has(roll.orderId);
    }
    const styleLower = normalizeStyle(roll.styleCode);
    if (!styleLower) return true;
    return !activeStyleCodes.has(styleLower);
  });
}
