import { CutPlan, Order, OrderTrims, Roll } from '../types';

export interface RequisitionMatchResult {
  order: Order;
  matchedBy: 'REFERENCE' | 'PO' | 'STYLE' | 'MRN' | 'ROLL';
  relatedOrdersForStyle: Order[];
}

export interface StoreRequisitionSnapshot {
  order: Order;
  matchedRolls: Roll[];
  otherSampleRolls: Roll[];
  totalReceivedYards: number;
  totalCurrentBalanceYards: number;
  totalAvailableYards: number;
  totalIssuedYards: number;
  totalUsedYards: number;
  cadYdsPerDzn: number | null;
  cadTotalYards: number | null;
  shortfallYards: number | null; // positive = needed, <= 0 = covered/surplus
  rollCounts: {
    total: number;
    available: number;
    issued: number;
    cut: number;
    remnant: number;
  };
  activeBatchesCount: number;
  totalPlannedPcs: number;
  trimsReadyCount: number | null;
  missingTrims: string[];
}

/**
 * Resolves a scanned barcode / QR string (Requisition Ref #, PO #, Style Code,
 * Batch MRN, or Roll ID) to the corresponding Order/Requisition.
 */
export function findRequisitionByScanCode(
  rawCode: string,
  orders: Order[],
  rolls: Roll[] = [],
  cutPlans: CutPlan[] = []
): RequisitionMatchResult | null {
  const cleanCode = rawCode.trim().toUpperCase();
  if (!cleanCode || orders.length === 0) return null;

  const sortActiveFirst = (list: Order[]) =>
    [...list].sort((a, b) => {
      const aCancelled = a.status === 'CANCELLED' ? 1 : 0;
      const bCancelled = b.status === 'CANCELLED' ? 1 : 0;
      if (aCancelled !== bCancelled) return aCancelled - bCancelled;
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });

  const sortedOrders = sortActiveFirst(orders);

  const relatedFor = (ord: Order) =>
    sortedOrders.filter(o => o.styleCode.trim().toUpperCase() === ord.styleCode.trim().toUpperCase());

  // 1. Exact Requisition Reference Number (printed on Requisition Slip QR)
  const byRefExact = sortedOrders.find(
    o => (o.referenceNumber || '').trim().toUpperCase() === cleanCode
  );
  if (byRefExact) {
    return {
      order: byRefExact,
      matchedBy: 'REFERENCE',
      relatedOrdersForStyle: relatedFor(byRefExact)
    };
  }

  // 2. Exact PO Number
  const byPoExact = sortedOrders.find(
    o => (o.poNumber || '').trim().toUpperCase() === cleanCode
  );
  if (byPoExact) {
    return {
      order: byPoExact,
      matchedBy: 'PO',
      relatedOrdersForStyle: relatedFor(byPoExact)
    };
  }

  // 3. Exact Style Code
  const byStyleExact = sortedOrders.find(
    o => (o.styleCode || '').trim().toUpperCase() === cleanCode
  );
  if (byStyleExact) {
    return {
      order: byStyleExact,
      matchedBy: 'STYLE',
      relatedOrdersForStyle: relatedFor(byStyleExact)
    };
  }

  // 4. Batch / MRN Number -> resolve Order
  const matchedPlan = cutPlans.find(
    p => (p.mrnNo || '').trim().toUpperCase() === cleanCode
  );
  if (matchedPlan) {
    const byPlan = sortedOrders.find(o => o.id === matchedPlan.orderId);
    if (byPlan) {
      return {
        order: byPlan,
        matchedBy: 'MRN',
        relatedOrdersForStyle: relatedFor(byPlan)
      };
    }
  }

  // 5. Factory or Supplier Roll ID -> resolve Order
  const matchedRoll = rolls.find(
    r =>
      (r.factoryRollNo || '').trim().toUpperCase() === cleanCode ||
      (r.supplierRollNo || '').trim().toUpperCase() === cleanCode
  );
  if (matchedRoll) {
    const byRoll =
      (matchedRoll.orderId && sortedOrders.find(o => o.id === matchedRoll.orderId)) ||
      sortedOrders.find(
        o =>
          (o.styleCode || '').trim().toUpperCase() ===
            (matchedRoll.styleCode || '').trim().toUpperCase() &&
          (!matchedRoll.sampleType ||
            !o.sampleType ||
            o.sampleType.trim().toUpperCase() === matchedRoll.sampleType.trim().toUpperCase())
      ) ||
      sortedOrders.find(
        o =>
          (o.styleCode || '').trim().toUpperCase() ===
          (matchedRoll.styleCode || '').trim().toUpperCase()
      );
    if (byRoll) {
      return {
        order: byRoll,
        matchedBy: 'ROLL',
        relatedOrdersForStyle: relatedFor(byRoll)
      };
    }
  }

  // 6. Partial fallback on Reference #, PO #, or Style Code
  const byPartial = sortedOrders.find(
    o =>
      (o.referenceNumber || '').trim().toUpperCase().includes(cleanCode) ||
      (o.poNumber || '').trim().toUpperCase().includes(cleanCode) ||
      (o.styleCode || '').trim().toUpperCase().includes(cleanCode)
  );
  if (byPartial) {
    const refMatch = (byPartial.referenceNumber || '').trim().toUpperCase().includes(cleanCode);
    const poMatch = (byPartial.poNumber || '').trim().toUpperCase().includes(cleanCode);
    return {
      order: byPartial,
      matchedBy: refMatch ? 'REFERENCE' : poMatch ? 'PO' : 'STYLE',
      relatedOrdersForStyle: relatedFor(byPartial)
    };
  }

  return null;
}

/**
 * Computes all inventory, CAD requirement, balance/shortfall, roll status,
 * and trims readiness metrics repeatedly required by Store/Inventory staff
 * when checking or receiving fabric against a scanned requisition.
 */
export function computeStoreRequisitionSnapshot(
  order: Order,
  rolls: Roll[],
  cutPlans: CutPlan[],
  trimsList: OrderTrims[] = []
): StoreRequisitionSnapshot {
  const orderStyleNorm = (order.styleCode || '').trim().toUpperCase();
  const orderSampleNorm = (order.sampleType || '').trim().toUpperCase();

  const matchedRolls: Roll[] = [];
  const otherSampleRolls: Roll[] = [];

  for (const r of rolls) {
    if (r.orderId === order.id) {
      matchedRolls.push(r);
      continue;
    }

    const rStyleNorm = (r.styleCode || '').trim().toUpperCase();
    if (!r.orderId && orderStyleNorm && rStyleNorm === orderStyleNorm) {
      const rSampleNorm = (r.sampleType || '').trim().toUpperCase();
      if (!orderSampleNorm || !rSampleNorm || rSampleNorm === orderSampleNorm) {
        matchedRolls.push(r);
      } else {
        otherSampleRolls.push(r);
      }
    } else if (r.orderId && r.orderId !== order.id && orderStyleNorm && rStyleNorm === orderStyleNorm) {
      otherSampleRolls.push(r);
    }
  }

  let totalReceivedYards = 0;
  let totalCurrentBalanceYards = 0;
  let totalAvailableYards = 0;
  let totalIssuedYards = 0;

  let available = 0;
  let issued = 0;
  let cut = 0;
  let remnant = 0;

  for (const r of matchedRolls) {
    const orig = Number(r.originalYards ?? r.currentYards ?? 0) || 0;
    const curr = Number(r.currentYards ?? 0) || 0;
    totalReceivedYards += orig;
    totalCurrentBalanceYards += curr;

    if (r.status === 'AVAILABLE') {
      available++;
      totalAvailableYards += curr;
    } else if (r.status === 'ISSUED') {
      issued++;
      totalIssuedYards += curr;
    } else if (r.status === 'CUT') {
      cut++;
    } else if (r.status === 'REMNANT') {
      remnant++;
      totalAvailableYards += curr;
    }
  }

  totalReceivedYards = Number(totalReceivedYards.toFixed(2));
  totalCurrentBalanceYards = Number(totalCurrentBalanceYards.toFixed(2));
  totalAvailableYards = Number(totalAvailableYards.toFixed(2));
  totalIssuedYards = Number(totalIssuedYards.toFixed(2));
  const totalUsedYards = Number(Math.max(0, totalReceivedYards - totalCurrentBalanceYards).toFixed(2));

  const cadYdsPerDzn =
    order.consumptionYdsPerDzn !== undefined ? Number(order.consumptionYdsPerDzn) : null;
  const cadTotalYards =
    order.consumptionTotalYards !== undefined ? Number(order.consumptionTotalYards) : null;
  const shortfallYards =
    cadTotalYards !== null ? Number((cadTotalYards - totalReceivedYards).toFixed(2)) : null;

  const activeBatches = cutPlans.filter(
    p => p.orderId === order.id && p.status !== 'CANCELLED'
  );
  const totalPlannedPcs = activeBatches.reduce((sum, p) => sum + (p.totalPlannedPcs || 0), 0);

  const trimDoc = trimsList.find(
    t => t.orderId === order.id || (t.styleCode && t.styleCode === order.styleCode)
  );
  let trimsReadyCount: number | null = null;
  const missingTrims: string[] = [];
  if (trimDoc) {
    let count = 0;
    if (trimDoc.thread?.received) count++;
    else missingTrims.push('Thread');
    if (trimDoc.zipper?.received) count++;
    else missingTrims.push('Zipper');
    if (trimDoc.poly?.received) count++;
    else missingTrims.push('Poly');
    if (trimDoc.button?.received) count++;
    else missingTrims.push('Button');
    trimsReadyCount = count;
  }

  return {
    order,
    matchedRolls,
    otherSampleRolls,
    totalReceivedYards,
    totalCurrentBalanceYards,
    totalAvailableYards,
    totalIssuedYards,
    totalUsedYards,
    cadYdsPerDzn,
    cadTotalYards,
    shortfallYards,
    rollCounts: {
      total: matchedRolls.length,
      available,
      issued,
      cut,
      remnant
    },
    activeBatchesCount: activeBatches.length,
    totalPlannedPcs,
    trimsReadyCount,
    missingTrims
  };
}

/**
 * Computes the suggested fabric yards to pre-fill when inwarding a roll
 * after scanning a requisition (prefers remaining CAD shortfall, then total CAD yards).
 */
export function getSuggestedFabricYardsForOrder(snapshot: StoreRequisitionSnapshot): string {
  if (snapshot.shortfallYards !== null && snapshot.shortfallYards > 0) {
    return String(snapshot.shortfallYards);
  }
  if (snapshot.cadTotalYards !== null && snapshot.cadTotalYards > 0) {
    return String(snapshot.cadTotalYards);
  }
  return '';
}

