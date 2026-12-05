import React, { useState, useEffect, useRef } from 'react';
import { collection, query, onSnapshot, where, doc, runTransaction, writeBatch } from 'firebase/firestore';
import { auth, db, OperationType, handleFirestoreError } from '../lib/firebase';
import { commitQueuedWrite, executeTransactionWithOfflineFallback } from '../lib/offlineSync';
import { User, Order, Roll, CutPlan, OrderTrims } from '../types';
import { LayoutDashboard, Scissors, FileText, CheckCircle2, AlertCircle, Plus, Minus, Search, Info, ChevronRight, Package, Package2, RefreshCcw, Printer, X, Warehouse, History, AlertTriangle, Sparkles, Filter, Lock } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import QRCode from 'qrcode';
import {
  getPlannableYardsForRoll,
  isPartlyIssuedSharedRoll,
  isRollEligibleForPlanner
} from '../lib/sharedRollHelpers';

export default function PlannerModule({ user }: { user: User }) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [availableRolls, setAvailableRolls] = useState<Roll[]>([]);
  const [plans, setPlans] = useState<CutPlan[]>([]);
  const [trimsList, setTrimsList] = useState<OrderTrims[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddForm, setShowAddForm] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [archiveSearchTerm, setArchiveSearchTerm] = useState('');

  // Form State
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [selectedRollIds, setSelectedRollIds] = useState<string[]>([]);
  const [viewingTicket, setViewingTicket] = useState<CutPlan | null>(null);
  const [layCount, setLayCount] = useState('1');
  const [markerRatio, setMarkerRatio] = useState<Record<string, number>>({});
  const [markerLength, setMarkerLength] = useState('0');
  const [isRollSelectionManual, setIsRollSelectionManual] = useState(false);
  const [selectedFilterPattern, setSelectedFilterPattern] = useState<string | null>(null);
  const [selectedFilterShade, setSelectedFilterShade] = useState<string | null>(null);
  const [bypassTrimWarning, setBypassTrimWarning] = useState(false);
  const [aiSuggesting, setAiSuggesting] = useState(false);
  const [aiSuggestError, setAiSuggestError] = useState<string | null>(null);

  const handleFetchAISuggestion = async () => {
    if (!selectedOrderId || !selectedOrder) {
      alert("Please select a primary production order first.");
      return;
    }

    setAiSuggesting(true);
    setAiSuggestError(null);

    try {
      const currentUser = auth?.currentUser;
      if (!currentUser) {
        throw new Error("Authentication context missing. Please sign in again.");
      }

      const idToken = await currentUser.getIdToken(false);

      const response = await fetch('/api/planner/suggest', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({
          order: selectedOrder,
          availableRolls: displayRolls,
          plannedPerSize,
          remainingQty,
          layCount: Number(layCount) || 20,
          tableLength: 17.0
        })
      });

      if (response.status === 401) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.message || "401 Unauthorized: Invalid or expired authentication token.");
      }

      if (response.status === 429) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.message || "429 Too Many Requests: Rate limit exceeded (10 requests/min). Please try again shortly.");
      }

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.message || errData.error || `Server error (${response.status})`);
      }

      const suggestion = await response.json();

      if (suggestion.selectedRollIds && Array.isArray(suggestion.selectedRollIds)) {
        setSelectedRollIds(suggestion.selectedRollIds);
        setIsRollSelectionManual(true);
      }
      if (suggestion.markerRatio && typeof suggestion.markerRatio === 'object') {
        setMarkerRatio(suggestion.markerRatio);
      }
      if (suggestion.layCount) {
        setLayCount(String(suggestion.layCount));
      }
    } catch (err: any) {
      console.error("AI Layout Suggestion failed:", err);
      setAiSuggestError(err.message || "Failed to fetch AI layout recommendation.");
    } finally {
      setAiSuggesting(false);
    }
  };

  // Close cut plan form or cut ticket modal when ESC is pressed
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Esc') {
        if (viewingTicket) {
          setViewingTicket(null);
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
  }, [viewingTicket, showAddForm]);

  const selectedOrder = orders.find(o => o.id === selectedOrderId);

  const getOptimizedRatio = (limit: number = 9999) => {
    if (!selectedOrder) return { suggestedRatio: {}, currentLength: 0 };
    
    // Calculate realistic remaining quantities required per size
    const targetBreakdown = selectedOrder.sizeBreakdown || {};
    const needed: Record<string, number> = {};
    let totalNeeded = 0;
    
    // Calculate planned so far
    const planned: Record<string, number> = {};
    for (const size of Object.keys(targetBreakdown)) {
      planned[size] = 0;
    }
    
    plans
      .filter(p => p.orderId === selectedOrderId && p.status !== 'CANCELLED')
      .forEach(p => {
        Object.entries(p.markerRatio || {}).forEach(([size, ratio]) => {
          if (planned[size] !== undefined) {
            planned[size] += (Number(ratio) || 0) * (p.layCount || 0);
          }
        });
      });

    for (const size of Object.keys(targetBreakdown)) {
      needed[size] = Math.max(0, (targetBreakdown[size] || 0) - (planned[size] || 0));
      totalNeeded += needed[size];
    }

    if (totalNeeded === 0) {
      for (const size of Object.keys(targetBreakdown)) {
        needed[size] = targetBreakdown[size] || 0;
        totalNeeded += needed[size];
      }
    }

    const sizes = Object.keys(targetBreakdown);
    const suggestedRatio: Record<string, number> = {};
    sizes.forEach(s => {
      suggestedRatio[s] = 0;
    });

    const targetProportions: Record<string, number> = {};
    sizes.forEach(size => {
      targetProportions[size] = totalNeeded > 0 ? needed[size] / totalNeeded : 0;
    });

    const consumptions = selectedOrder.sizeConsumption || {};
    let bestRatio: Record<string, number> = {};
    let bestLength = 0;
    let bestError = Infinity;

    // Try a broad range of target sums (1 to 45) to support high-density layouts up to table limit
    for (let targetSum = 1; targetSum <= 45; targetSum++) {
      const candidateRatio: Record<string, number> = {};
      let approxSum = 0;

      sizes.forEach(size => {
        const val = Math.round(targetProportions[size] * targetSum);
        candidateRatio[size] = val;
        approxSum += val;
      });

      if (approxSum === 0) continue;

      let markerLen = 0;
      sizes.forEach(size => {
        const cons = Number(consumptions[size] || 0.50);
        markerLen += candidateRatio[size] * cons;
      });

      if (markerLen <= limit) {
        let currentError = 0;
        sizes.forEach(size => {
          const targetProp = targetProportions[size];
          const actualProp = candidateRatio[size] / approxSum;
          currentError += Math.abs(targetProp - actualProp);
        });

        // We want to prioritize utilization first (markerLen must be as close to limit as possible).
        if (bestLength === 0 || markerLen > bestLength) {
          bestLength = markerLen;
          bestError = currentError;
          bestRatio = { ...candidateRatio };
        } else if (Math.abs(markerLen - bestLength) < 0.1 && currentError < bestError) {
          bestLength = markerLen;
          bestError = currentError;
          bestRatio = { ...candidateRatio };
        }
      }
    }

    // Populate bestRatio
    sizes.forEach(s => {
      suggestedRatio[s] = bestRatio[s] || 0;
    });

    let currentLength = bestLength;

    // Greedy Step: try to fill any remaining gaps up to the limit physically
    while (true) {
      let bestUnderRepSize: string | null = null;
      let bestUnderRepScore = -Infinity;

      for (const size of sizes) {
        const cons = Number(consumptions[size] || 0.50);
        if (currentLength + cons > limit) {
          continue; // Physically exceeds table limit
        }

        const currentTotalRatio = Object.values(suggestedRatio).reduce((acc, v) => acc + v, 0) || 1;
        const currentRatioProp = suggestedRatio[size] / currentTotalRatio;
        const score = targetProportions[size] - currentRatioProp;

        if (score > bestUnderRepScore) {
          bestUnderRepScore = score;
          bestUnderRepSize = size;
        }
      }

      if (!bestUnderRepSize) {
        break; // Completely packed up to the physical maximum possible limit!
      }

      suggestedRatio[bestUnderRepSize] += 1;
      currentLength += Number(consumptions[bestUnderRepSize] || 0.50);
    }

    // Unallocated Fallback: force at least one piece so layout is not empty
    const totalAllocatedRatio = Object.values(suggestedRatio).reduce((sum, v) => sum + v, 0);
    if (totalAllocatedRatio === 0 && sizes.length > 0) {
      let primeSize = sizes[0];
      let maxNeededVal = -1;
      sizes.forEach(size => {
        if (needed[size] > maxNeededVal) {
          maxNeededVal = needed[size];
          primeSize = size;
        }
      });
      if (primeSize) {
        suggestedRatio[primeSize] = 1;
        currentLength = Number(consumptions[primeSize] || 0.50);
      }
    }

    return { suggestedRatio, currentLength };
  };

  useEffect(() => {
    // Selection manual toggle handles resetting if needed
  }, [selectedRollIds]);

  useEffect(() => {
    setIsRollSelectionManual(false);
    setSelectedFilterPattern(null);
    setSelectedFilterShade(null);
    setBypassTrimWarning(false);
  }, [selectedOrderId]);

  // Auto-allocate fabric rolls strictly prioritized by: Pattern > Width > Shade > Length
  useEffect(() => {
    if (!selectedOrderId || !selectedOrder || isRollSelectionManual) return;
    if (availableRolls.length === 0) return;

    // Filter rolls eligible for this order (handles both non-shared ISSUED rolls and shared AVAILABLE/ISSUED/REMNANT rolls with an issueLine for this style)
    const eligibleRolls = availableRolls.filter(r =>
      isRollEligibleForPlanner(r, selectedOrder, plans, [], availableRolls)
    );

    if (eligibleRolls.length === 0) {
      setSelectedRollIds([]);
      return;
    }

    // Sort rolls strictly prioritized by: Pattern > Width > Shade > Length
    const sortedRolls = [...eligibleRolls].sort((a, b) => {
      // Pattern comparison (alphabetical ascending)
      const patA = (a.pattern || '').toLowerCase();
      const patB = (b.pattern || '').toLowerCase();
      if (patA !== patB) {
        return patA.localeCompare(patB);
      }

      // Width comparison (descending - wider is better)
      const wA = Number(a.width) || 0;
      const wB = Number(b.width) || 0;
      if (wA !== wB) {
        return wB - wA;
      }

      // Shade comparison (alphabetical ascending)
      const sA = (a.shade || '').toLowerCase();
      const sB = (b.shade || '').toLowerCase();
      if (sA !== sB) {
        return sA.localeCompare(sB);
      }

      // Length/currentYards comparison (descending - longer first)
      const lenA = a.isShared ? getPlannableYardsForRoll(a, plans, availableRolls) : (Number(a.currentYards) || 0);
      const lenB = b.isShared ? getPlannableYardsForRoll(b, plans, availableRolls) : (Number(b.currentYards) || 0);
      return lenB - lenA;
    });

    const reqYards = (Number(markerLength) || 0) * (Number(layCount) || 1);
    
    if (reqYards <= 0) {
      setSelectedRollIds([]);
      return;
    }

    const autoPlanned: string[] = [];
    let accumulated = 0;
    for (const r of sortedRolls) {
      autoPlanned.push(r.id);
      accumulated += r.isShared ? getPlannableYardsForRoll(r, plans, availableRolls) : (r.currentYards || 0);
      if (accumulated >= reqYards) {
        break;
      }
    }

    if (autoPlanned.length === 0 && sortedRolls.length > 0) {
      autoPlanned.push(sortedRolls[0].id);
    }

    setSelectedRollIds(autoPlanned);
  }, [selectedOrderId, selectedOrder, availableRolls, plans, layCount, markerLength, isRollSelectionManual]);

  useEffect(() => {
    // Orders
    const unsubscribeOrders = onSnapshot(
      collection(db, 'orders'), 
      (snapshot) => {
        setOrders(snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Order)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'orders')
    );

    // Issued Rolls & Shared/Remnant Rolls visible to Planner (status gate enforced by isRollEligibleForPlanner)
    const qRolls = query(collection(db, 'rolls'), where('status', 'in', ['AVAILABLE', 'ISSUED', 'REMNANT']));
    const unsubscribeRolls = onSnapshot(
      qRolls, 
      (snapshot) => {
        setAvailableRolls(snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Roll)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'rolls')
    );

    // Plans
    const unsubscribePlans = onSnapshot(
      collection(db, 'cutPlans'), 
      (snapshot) => {
        setPlans(snapshot.docs.map(d => ({ id: d.id, ...d.data() } as CutPlan)));
        setLoading(false);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'cutPlans');
        setLoading(false);
      }
    );

    // Trims tracking
    const unsubscribeTrims = onSnapshot(
      collection(db, 'trims'),
      (snapshot) => {
        setTrimsList(snapshot.docs.map(d => ({ id: d.id, ...d.data() } as OrderTrims)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'trims')
    );

    return () => {
      unsubscribeOrders();
      unsubscribeRolls();
      unsubscribePlans();
      unsubscribeTrims();
    };
  }, []);

  const [isArchiveOpen, setIsArchiveOpen] = useState(false);

  useEffect(() => {
    if (!selectedOrder) return;
    
    let totalLength = 0;
    let hasSizeConsumption = false;
    Object.entries(markerRatio).forEach(([size, qty]) => {
      const cons = selectedOrder.sizeConsumption?.[size];
      if (cons !== undefined) {
        totalLength += Number(qty) * Number(cons);
        hasSizeConsumption = true;
      }
    });

    if (hasSizeConsumption) {
      setMarkerLength(totalLength.toFixed(2));
    }
  }, [selectedOrderId, markerRatio, selectedOrder]);

  useEffect(() => {
    if (selectedOrderId && selectedOrder) {
      setMarkerRatio({});
      setLayCount('1');
    } else {
      setMarkerRatio({});
      setLayCount('1');
    }
  }, [selectedOrderId]);

  const calculateTotalPcs = (): number => {
    const ratioValues: number[] = Object.values(markerRatio) as number[];
    const ratioSum = ratioValues.reduce((a: number, b: number) => a + (Number(b) || 0), 0);
    return ratioSum * Number(layCount);
  };

  const calculateRatioSum = (): number => {
    return (Object.values(markerRatio) as number[]).reduce((a: number, b: number) => a + (Number(b) || 0), 0);
  };

  const calculateTotalFabricRequired = (): number => {
    return Number(markerLength) * Number(layCount);
  };

  const calculateSelectedRollsTotal = (): number => {
    return selectedRollIds.reduce((sum: number, rid) => {
      const roll = availableRolls.find(r => r.id === rid);
      if (!roll) return sum;
      return sum + (roll.isShared ? getPlannableYardsForRoll(roll, plans, availableRolls) : (roll.currentYards || 0));
    }, 0);
  };

  const calculateGoverningWidth = (): number => {
    if (selectedRollIds.length === 0) return 0;
    const widths = selectedRollIds.map(rid => availableRolls.find(r => r.id === rid)?.width || 0);
    return Math.min(...widths);
  };

  const calculateWidthVarianceAnalysis = () => {
    if (selectedRollIds.length < 1) return null;
    const selectedRolls = selectedRollIds.map(rid => availableRolls.find(r => r.id === rid)).filter(Boolean) as Roll[];
    const widths = selectedRolls.map(r => r.width);
    const minWidth = Math.min(...widths);
    const maxWidth = Math.max(...widths);
    const variance = maxWidth - minWidth;
    
    // Estimate loss: Area of wider rolls not covered by minWidth marker
    let totalArea = 0;
    let wastedArea = 0;
    
    selectedRolls.forEach(r => {
      totalArea += r.width * r.currentYards;
      wastedArea += (r.width - minWidth) * r.currentYards;
    });
    
    const lossPercentage = (wastedArea / totalArea) * 100;
    
    return {
      minWidth,
      maxWidth,
      variance,
      lossPercentage,
      rollCount: selectedRolls.length,
      needsSplit: variance > 1.5 || lossPercentage > 2
    };
  };

  const widthAnalysis = calculateWidthVarianceAnalysis();

  const activePlanRollIds = plans
    .filter(p => p.status === 'PLANNED' || p.status === 'IN_PROGRESS')
    .flatMap(p => p.rollIds);

  const displayRolls = selectedOrder
    ? availableRolls.filter(r =>
        isRollEligibleForPlanner(r, selectedOrder, plans, selectedRollIds, availableRolls)
      )
    : availableRolls.filter(r => !activePlanRollIds.includes(r.id) || selectedRollIds.includes(r.id));
  const filteredDisplayRolls = displayRolls;

  const shadeAnalysis = (() => {
    if (selectedRollIds.length < 2) return { hasVariance: false, shades: [] };
    const selectedRolls = selectedRollIds.map(rid => availableRolls.find(r => r.id === rid)).filter(Boolean) as Roll[];
    const shades = Array.from(new Set(selectedRolls.map(r => r.shade)));
    return {
      hasVariance: shades.length > 1,
      shades,
      count: shades.length
    };
  })();

  const patternAnalysis = (() => {
    if (selectedRollIds.length < 2) return { hasVariance: false, patterns: [] };
    const selectedRolls = selectedRollIds.map(rid => availableRolls.find(r => r.id === rid)).filter(Boolean) as Roll[];
    const patterns = Array.from(new Set(selectedRolls.map(r => r.pattern || 'Unknown')));
    return {
      hasVariance: patterns.length > 1,
      patterns,
      count: patterns.length
    };
  })();

  const plannedPerSize = (() => {
    if (!selectedOrderId || !selectedOrder) return {};
    const res: Record<string, number> = {};
    Object.keys(selectedOrder.sizeBreakdown).forEach(size => res[size] = 0);
    
    plans.filter(p => p.orderId === selectedOrderId && p.status !== 'CANCELLED').forEach(plan => {
      Object.entries(plan.markerRatio || {}).forEach(([size, ratio]) => {
        if (res[size] !== undefined) {
          res[size] += (Number(ratio) * (plan.layCount || 0));
        }
      });
    });
    return res;
  })();

  const existingPlans = plans.filter(p => p.orderId === selectedOrderId);
  const totalPlannedAlready = existingPlans.reduce((sum, p) => sum + p.totalPlannedPcs, 0);
  const remainingQty = selectedOrder ? selectedOrder.targetQty - totalPlannedAlready : 0;
  const currentPlanQty = calculateTotalPcs();
  const plansNeeded = currentPlanQty > 0 ? Math.ceil(remainingQty / currentPlanQty) : 0;

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const hasEditPermission = user.roles?.includes('PLANNER') || user.roles?.includes('ADMIN');
    if (!hasEditPermission) {
      alert("Permission Denied: You do not have permission to create cut plans.");
      return;
    }

    if (!selectedOrderId || selectedRollIds.length === 0) {
      alert("Please select an order and at least one roll.");
      return;
    }

    const totalPlanned = calculateTotalPcs();
    const minWidth = calculateGoverningWidth();

    // Check trims received status
    const orderTrims = trimsList.find(t => t.orderId === selectedOrderId);
    const missingTrimsList = [];
    if (!orderTrims?.thread?.received) missingTrimsList.push('Sewing Thread');
    if (!orderTrims?.zipper?.received) missingTrimsList.push('Zipper');
    if (!orderTrims?.poly?.received) missingTrimsList.push('Poly Bags');
    if (!orderTrims?.button?.received) missingTrimsList.push('Buttons');

    if (missingTrimsList.length > 0 && !bypassTrimWarning) {
      alert(`⚠️ PLANNER BLOCKED: Trims & Accessories for this style are not fully received (Missing: ${missingTrimsList.join(', ')}).\n\nIf you still wish to plan this style under urgent conditions, please check the acknowledgment box in the warning alert section below.`);
      return;
    }

    if (minWidth > 65) {
      alert("CRITICAL ERROR: Selected rolls exceed the physical table width limit of 65 inches. Please re-select rolls within capacity.");
      return;
    }

    if (patternAnalysis.hasVariance) {
      alert(`CRITICAL ERROR: Pattern Mismatch detected (${patternAnalysis.patterns.join(' | ')}). Multi-pattern cutting is strictly forbidden in a single cut plan.`);
      return;
    }

    // Block saving a plan when selected rolls' total yards is less than marker length x lay count
    const totalRollYards = calculateSelectedRollsTotal();
    const fabricRequired = Number(markerLength) * Number(layCount);
    if (totalRollYards < fabricRequired) {
      alert(`INSUFFICIENT FABRIC: Selected rolls total ${totalRollYards.toFixed(2)} YDS, but this cut plan requires at least ${fabricRequired.toFixed(2)} YDS (${Number(markerLength).toFixed(2)} YDS Marker Length × ${layCount} Layers). Please select additional fabric rolls or adjust the lay count.`);
      return;
    }

    try {
      const { queuedOffline } = await executeTransactionWithOfflineFallback({
        database: db,
        runTransactionImpl: runTransaction,
        txFn: async (transaction) => {
          // Step 1: Generate unique MRN and check inside transaction, retrying up to 5 times
          let chosenMrn = '';
          let chosenPlanRef: any = null;
          let foundUnique = false;

          for (let attempt = 1; attempt <= 5; attempt++) {
            const today = new Date();
            const dateStr = today.toISOString().slice(0, 10).replace(/-/g, '');
            const randomSuffix = Math.floor(1000 + Math.random() * 9000);
            const candidateMrn = `BDL-${dateStr}-${randomSuffix}`;

            if (plans.some(p => p.mrnNo === candidateMrn)) {
              continue;
            }

            const candidateRef = doc(db, 'cutPlans', candidateMrn);
            const candidateSnap = await transaction.get(candidateRef);
            if (!candidateSnap.exists()) {
              chosenMrn = candidateMrn;
              chosenPlanRef = candidateRef;
              foundUnique = true;
              break;
            }
          }

          if (!foundUnique || !chosenPlanRef) {
            throw new Error("Failed to generate a unique MRN number after 5 attempts. Please try again.");
          }

          // Step 2: Re-read each selected roll inside the transaction
          const rollReads: { ref: any; rollId: string; data: Roll }[] = [];
          for (const rollId of selectedRollIds) {
            const rollRef = doc(db, 'rolls', rollId);
            const rollSnap = await transaction.get(rollRef);
            if (!rollSnap.exists()) {
              throw new Error(`Roll "${rollId}" was not found in inventory.`);
            }
            const rollData = rollSnap.data() as Roll;
            if (!rollData.isShared && rollData.reservedByPlan) {
              throw new Error(`Roll "${rollData.factoryRollNo || rollData.supplierRollNo || rollId}" is already reserved by plan ${rollData.reservedByPlan}`);
            }
            if (rollData.status === 'CUT' || (Number(rollData.currentYards) || 0) <= 0) {
              throw new Error(`Roll "${rollData.factoryRollNo || rollData.supplierRollNo || rollId}" has already been CUT or has 0 yards remaining.`);
            }
            rollReads.push({ ref: rollRef, rollId, data: rollData });
          }

          // Step 3: Perform all writes inside the transaction
          const planData: Omit<CutPlan, 'id'> = {
            orderId: selectedOrderId,
            rollIds: selectedRollIds,
            rollEntries: selectedRollIds.map(rollId => ({
              rollId,
              styleCode: selectedOrder?.styleCode || ''
            })),
            markerRatio,
            layCount: Number(layCount),
            totalPlannedPcs: totalPlanned,
            mrnNo: chosenMrn,
            markerLength: Number(markerLength),
            status: 'PLANNED',
            plannedBy: user.uid,
            createdAt: new Date().toISOString()
          };

          transaction.set(chosenPlanRef, planData);

          for (const { ref: rollRef, data: rollData } of rollReads) {
            if (!rollData.isShared) {
              transaction.update(rollRef, { status: 'ISSUED', reservedByPlan: chosenPlanRef.id });
            }
          }
        },
        offlineFallbackFn: async () => {
          let chosenMrn = '';
          for (let attempt = 1; attempt <= 10; attempt++) {
            const today = new Date();
            const dateStr = today.toISOString().slice(0, 10).replace(/-/g, '');
            const randomSuffix = Math.floor(1000 + Math.random() * 9000);
            const candidateMrn = `BDL-${dateStr}-${randomSuffix}`;
            if (!plans.some(p => p.mrnNo === candidateMrn)) {
              chosenMrn = candidateMrn;
              break;
            }
          }
          if (!chosenMrn) {
            chosenMrn = `BDL-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Date.now().toString().slice(-4)}`;
          }

          const chosenPlanRef = doc(db, 'cutPlans', chosenMrn);
          const batch = writeBatch(db);
          const rollReads: { ref: any; data: Roll }[] = [];

          for (const rollId of selectedRollIds) {
            const rollData = availableRolls.find(r => r.id === rollId);
            if (!rollData) {
              throw new Error(`Roll "${rollId}" was not found in local inventory cache.`);
            }
            if (!rollData.isShared && rollData.reservedByPlan) {
              throw new Error(`Roll "${rollData.factoryRollNo || rollData.supplierRollNo || rollId}" is already reserved by plan ${rollData.reservedByPlan}`);
            }
            if (rollData.status === 'CUT' || (Number(rollData.currentYards) || 0) <= 0) {
              throw new Error(`Roll "${rollData.factoryRollNo || rollData.supplierRollNo || rollId}" has already been CUT or has 0 yards remaining.`);
            }
            rollReads.push({ ref: doc(db, 'rolls', rollId), data: rollData });
          }

          const planData: Omit<CutPlan, 'id'> = {
            orderId: selectedOrderId,
            rollIds: selectedRollIds,
            rollEntries: selectedRollIds.map(rollId => ({
              rollId,
              styleCode: selectedOrder?.styleCode || ''
            })),
            markerRatio,
            layCount: Number(layCount),
            totalPlannedPcs: totalPlanned,
            mrnNo: chosenMrn,
            markerLength: Number(markerLength),
            status: 'PLANNED',
            plannedBy: user.uid,
            createdAt: new Date().toISOString()
          };

          batch.set(chosenPlanRef, planData);
          for (const { ref: rollRef, data: rollData } of rollReads) {
            if (!rollData.isShared) {
              batch.update(rollRef, { status: 'ISSUED', reservedByPlan: chosenPlanRef.id });
            }
          }
          await commitQueuedWrite(batch.commit());
        }
      });

      setShowAddForm(false);
      resetForm();
      if (queuedOffline) {
        alert("OFFLINE SAVED: Cut plan was stored locally and will sync automatically when reconnected.");
      }
    } catch (error: any) {
      console.error("Atomic plan creation failed:", error);
      alert(error.message || "Failed to create cut plan.");
      handleFirestoreError(error, OperationType.CREATE, 'cutPlans');
    }
  };

  const handleCancelPlan = async (plan: CutPlan) => {
    const hasEditPermission = user.roles?.includes('PLANNER') || user.roles?.includes('ADMIN') || user.rolePreset === 'IE';
    if (!hasEditPermission) {
      alert("Permission Denied: You do not have permission to cancel cut plans.");
      return;
    }
    const isAdmin = Boolean(user.roles?.includes('ADMIN') || user.rolePreset === 'IE');
    if ((plan.status === 'COMPLETED' || plan.status === 'IN_PROGRESS') && !isAdmin) {
      alert("Cannot cancel a plan that is in progress or completed. Contact an Administrator or IE if this plan needs to be cancelled.");
      return;
    }
    
    if (plan.status === 'COMPLETED' || plan.status === 'IN_PROGRESS') {
      if (!confirm(`⚠️ ADMIN / IE OVERRIDE:\n\nCut Plan MRN ${plan.mrnNo} is currently ${plan.status}.\n\nCancelling will mark it CANCELLED and release all roll reservations back to AVAILABLE.\n\nDo you want to proceed?`)) return;
    } else {
      if (!confirm(`Are you sure you want to cancel Cut Plan MRN ${plan.mrnNo}?`)) return;
    }

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'cutPlans', plan.id), { status: 'CANCELLED' });
      for (const rollId of plan.rollIds) {
        batch.update(doc(db, 'rolls', rollId), { reservedByPlan: null });
      }
      const writeRes = await commitQueuedWrite(batch.commit());
      alert(
        writeRes.queuedOffline
          ? `Offline Saved: Plan ${plan.mrnNo} cancellation queued locally and will sync automatically when online.`
          : `Plan ${plan.mrnNo} has been CANCELLED and roll reservations cleared.`
      );
    } catch (err: any) {
      console.error("Failed to cancel plan:", err);
      alert(err.message || "Failed to cancel plan.");
    }
  };


  const resetForm = () => {
    setSelectedOrderId('');
    setSelectedRollIds([]);
    setLayCount('1');
    setMarkerRatio({});
    setSelectedFilterPattern(null);
    setSelectedFilterShade(null);
    setBypassTrimWarning(false);
  };

  const getOrderLabel = (id: string) => orders.find(o => o.id === id)?.poNumber || 'Unknown';
  const getRollLabel = (id: string) => availableRolls.find(r => r.id === id)?.factoryRollNo || 'Unknown';

  const filteredOrders = orders.filter(order => 
    order.styleCode.toLowerCase().includes(searchTerm.toLowerCase()) ||
    order.poNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
    order.buyer.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const hasEditPermission = user.roles?.includes('PLANNER') || user.roles?.includes('ADMIN');

  return (
    <div className="space-y-6 sm:space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">Cut Job Engineering</h2>
            {!hasEditPermission && (
              <span className="px-2 py-0.5 bg-rose-50 border border-rose-200 rounded text-[9px] font-black uppercase tracking-wider text-rose-600 font-mono flex items-center gap-1">
                <Lock size={10} /> View Only
              </span>
            )}
          </div>
          <p className="text-slate-500 text-xs sm:text-sm">Strategic alignment of production orders with available fabric inventory.</p>
        </div>
        <button 
          onClick={() => {
            if (!hasEditPermission) {
              alert("Permission Denied: You do not have permission to create cut plans.");
              return;
            }
            setShowAddForm(true);
          }}
          disabled={!hasEditPermission}
          className={`w-full sm:w-auto justify-center px-5 py-2.5 rounded-lg font-bold text-xs uppercase tracking-widest flex items-center gap-2 transition-all shadow-md active:scale-95 ${
            hasEditPermission 
              ? 'bg-brand-accent hover:bg-slate-900 text-white cursor-pointer'
              : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed shadow-none'
          }`}
        >
          {hasEditPermission ? <Plus size={16} /> : <Lock size={14} />}
          New Planning Matrix
        </button>
      </div>

      {/* Balance Requirement Tracker */}
      <div className="grid grid-cols-1 gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
            <LayoutDashboard size={14} /> Balance Requirement Tracking
          </h3>
          <div className="relative group w-full sm:w-auto">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-brand-accent transition-colors" size={14} />
            <input 
              type="text"
              placeholder="Search Style / PO..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="pl-9 pr-4 py-2 sm:py-1.5 bg-white border border-slate-200 rounded-lg text-xs sm:text-[10px] font-bold focus:ring-2 focus:ring-brand-accent outline-none w-full sm:w-[220px] shadow-sm transition-all"
            />
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredOrders.filter(order => {
            const planned = plans
              .filter(p => p.orderId === order.id && p.status !== 'CANCELLED')
              .reduce((sum, p) => sum + p.totalPlannedPcs, 0);
            return planned < order.targetQty;
          }).map(order => {
            const plannedForOrder = plans
              .filter(p => p.orderId === order.id && p.status !== 'CANCELLED')
              .reduce((sum, p) => sum + p.totalPlannedPcs, 0);
            const balance = order.targetQty - plannedForOrder;
            const progress = (plannedForOrder / order.targetQty) * 100;

            const orderTrims = trimsList.find(t => t.orderId === order.id);
            const isTrimsComplete = orderTrims && orderTrims.thread?.received && orderTrims.zipper?.received && orderTrims.poly?.received && orderTrims.button?.received;
            
            return (
              <div key={order.id} className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm relative overflow-hidden group">
                <div className="flex justify-between items-start mb-4">
                  <div>
                    <div className="flex items-center gap-1.5 mb-1">
                      <p className="text-xs font-bold text-slate-900 font-mono tracking-tight">{order.poNumber}</p>
                      {orderTrims ? (
                        <span className={`text-[7px] font-black px-1.5 py-0.5 rounded-full uppercase tracking-wider select-none ${
                          isTrimsComplete 
                            ? 'bg-emerald-50 text-emerald-600 border border-emerald-100' 
                            : 'bg-amber-50 text-amber-600 border border-amber-100'
                        }`}>
                          {isTrimsComplete ? 'Trims Ready' : 'Trims Pending'}
                        </span>
                      ) : (
                        <span className="text-[7px] font-black px-1.5 py-0.5 rounded-full bg-slate-50 text-slate-400 border border-slate-100 uppercase tracking-wider select-none">
                          No Trims
                        </span>
                      )}
                    </div>
                    <p className="text-[9px] text-slate-400 font-bold uppercase">{order.styleCode} • {order.buyer}</p>
                  </div>
                  <div className="text-right">
                    <p className={`text-xs font-bold font-mono ${balance <= 0 ? 'text-emerald-500' : 'text-brand-accent'}`}>
                      {balance <= 0 ? 'Balance: 0' : `Rem: ${balance}`}
                    </p>
                    <p className="text-[8px] text-slate-400 font-bold uppercase">Requirement</p>
                  </div>
                </div>
                
                <div className="space-y-2">
                  <div className="flex justify-between items-end text-[10px] font-mono font-bold">
                    <span className="text-slate-400 uppercase">Progress</span>
                    <span className="text-slate-900">{plannedForOrder} / {order.targetQty} PCS</span>
                  </div>
                  <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                    <motion.div 
                      initial={{ width: 0 }}
                      animate={{ width: `${Math.min(100, progress)}%` }}
                      className={`h-full rounded-full ${progress >= 100 ? 'bg-emerald-500' : 'bg-brand-accent'}`}
                    />
                  </div>
                </div>

                {/* Size Breakdown in Planner */}
                {order.sizeBreakdown && (
                  <div className="mt-4 pt-3 border-t border-slate-50 flex flex-wrap gap-1.5">
                    {Object.entries(order.sizeBreakdown).map(([size, qty]) => (
                      <div key={size} className="bg-slate-50 border border-slate-100 px-2 py-1 rounded text-center min-w-[35px]">
                        <p className="text-[7px] font-bold text-slate-400 font-mono uppercase leading-none mb-1">{size}</p>
                        <p className="text-[10px] font-bold text-slate-900 font-mono leading-none">{qty}</p>
                      </div>
                    ))}
                  </div>
                )}
                
                {progress >= 100 && (
                  <div className="absolute top-2 right-2 opacity-10 group-hover:opacity-20 transition-opacity">
                    <CheckCircle2 size={40} className="text-emerald-500" />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <AnimatePresence>
        {showAddForm && (
          <motion.div 
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="professional-card border-brand-accent/20 bg-slate-50/50"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 pb-4 border-b border-slate-200">
              <h3 className="text-[10px] font-bold text-brand-accent uppercase tracking-widest flex items-center gap-2">
                <Scissors size={14} /> Cut Configuration Studio
              </h3>
              {selectedOrder && (
                <button
                  type="button"
                  onClick={handleFetchAISuggestion}
                  disabled={aiSuggesting}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-2 shadow-sm transition-all cursor-pointer disabled:opacity-50"
                >
                  <Sparkles size={14} className={aiSuggesting ? "animate-spin" : ""} />
                  <span>{aiSuggesting ? "Optimizing Layout..." : "AI Smart Layout Recommendation"}</span>
                </button>
              )}
            </div>
            {aiSuggestError && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs font-medium mb-4 flex items-center justify-between">
                <span>⚠️ {aiSuggestError}</span>
                <button type="button" onClick={() => setAiSuggestError(null)} className="text-rose-500 font-bold ml-2">✕</button>
              </div>
            )}
            <form onSubmit={handleCreatePlan} className="space-y-8">
              {/* New: Style Progress Dashboard */}
              {selectedOrder && (
                <motion.div 
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  className="bg-slate-900 rounded-2xl p-6 text-white border border-slate-800 shadow-xl overflow-hidden relative"
                >
                  <div className="absolute top-0 right-0 w-32 h-32 bg-brand-accent/10 blur-3xl -mr-16 -mt-16 rounded-full" />
                  
                  <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                    <div className="space-y-1">
                      <p className="text-[10px] font-black text-slate-500 uppercase tracking-[0.3em]">Style Planning Progress</p>
                      <h3 className="text-xl font-black">{selectedOrder.styleCode}</h3>
                      <p className="text-[10px] text-slate-400 font-bold uppercase">{selectedOrder.buyer} | PO: {selectedOrder.poNumber}</p>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between lg:justify-end gap-6 sm:gap-8 w-full lg:w-auto">
                      <div className="flex items-center justify-around sm:justify-start gap-4 sm:gap-8 bg-slate-950/20 p-3 sm:p-0 rounded-xl sm:bg-transparent">
                        <div className="text-center">
                          <p className="text-[9px] font-bold text-slate-500 uppercase tracking-widest mb-1">Total Order</p>
                          <p className="text-lg sm:text-xl font-mono font-bold leading-none">{selectedOrder.targetQty}</p>
                        </div>
                        <div className="text-center">
                          <p className="text-[9px] font-bold text-slate-500 uppercase tracking-widest mb-1">Planned</p>
                          <p className="text-lg sm:text-xl font-mono font-bold text-brand-accent leading-none">{totalPlannedAlready}</p>
                        </div>
                        <div className="text-center border-l border-slate-800 pl-4 sm:pl-8">
                          <p className="text-[9px] font-bold text-amber-500 uppercase tracking-widest mb-1">Balance</p>
                          <p className="text-lg sm:text-xl font-mono font-bold text-amber-400 leading-none">{remainingQty}</p>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="mt-6 flex flex-col gap-2">
                    <div className="flex justify-between items-center text-[9px] font-black uppercase tracking-tighter">
                      <span className="text-slate-500">Progress Visualization</span>
                      <span className="text-brand-accent">{Math.min(100, Math.round((totalPlannedAlready / selectedOrder.targetQty) * 100))}% Complete</span>
                    </div>
                    <div className="h-2 bg-slate-800 rounded-full overflow-hidden border border-slate-700">
                      <motion.div 
                        initial={{ width: 0 }}
                        animate={{ width: `${Math.min(100, (totalPlannedAlready / selectedOrder.targetQty) * 100)}%` }}
                        className="h-full bg-brand-accent shadow-[0_0_15px_rgba(37,99,235,0.5)]"
                      />
                    </div>
                  </div>

                  {remainingQty > 0 && currentPlanQty > 0 && (
                    <div className="mt-4 flex items-center gap-2 bg-slate-800/50 p-2.5 rounded-xl border border-slate-700/50">
                      <RefreshCcw size={12} className="text-brand-accent" />
                      <p className="text-[10px] font-bold text-slate-300">
                        ESTIMATED: <span className="text-brand-accent font-black">{plansNeeded} MORE PLANS</span> REQUIRED TO MEET BALANCE TARGET
                      </p>
                    </div>
                  )}

                  {(() => {
                    const orderTrims = trimsList.find(t => t.orderId === selectedOrderId);
                    const missingTrimsList = [];
                    if (!orderTrims?.thread?.received) missingTrimsList.push('Sewing Thread');
                    if (!orderTrims?.zipper?.received) missingTrimsList.push('Zipper');
                    if (!orderTrims?.poly?.received) missingTrimsList.push('Poly Bags');
                    if (!orderTrims?.button?.received) missingTrimsList.push('Buttons');

                    if (missingTrimsList.length === 0) return null;

                    return (
                      <div className="mt-4 bg-amber-500/10 border border-amber-500/20 p-4 rounded-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
                        <div className="flex gap-3 items-start">
                          <AlertTriangle size={18} className="text-amber-400 shrink-0 mt-0.5 animate-pulse" />
                          <div>
                            <p className="text-[10px] font-black uppercase tracking-widest text-amber-400 leading-none mb-1">⚠️ TRIMS & ACCESSORIES SHORTAGE WARNING</p>
                            <p className="text-[11px] text-slate-300 font-medium leading-relaxed">
                              The following items have not been received: <span className="font-extrabold text-amber-300">{missingTrimsList.join(', ')}</span>. Please coordinate with the store.
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 bg-slate-950/45 px-3 py-2 rounded-lg border border-slate-800">
                          <input
                            type="checkbox"
                            id="bypassCheck"
                            checked={bypassTrimWarning}
                            onChange={(e) => setBypassTrimWarning(e.target.checked)}
                            className="w-4 h-4 text-amber-500 focus:ring-amber-500 border-slate-700 bg-slate-900 rounded cursor-pointer"
                          />
                          <label htmlFor="bypassCheck" className="text-[9px] font-black uppercase tracking-wider text-amber-400 select-none cursor-pointer">
                            Override & Plan style
                          </label>
                        </div>
                      </div>
                    );
                  })()}
                </motion.div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                {/* Order Selection */}
                <div className="space-y-3">
                  <div className="flex justify-between items-center">
                    <label className="data-label">Primary Production Order</label>
                  </div>
                  <div className="grid grid-cols-1 gap-2 max-h-[350px] overflow-y-auto pr-2 custom-scrollbar">
                    {filteredOrders.filter(order => {
                      const planned = plans
                        .filter(p => p.orderId === order.id && p.status !== 'CANCELLED')
                        .reduce((sum, p) => sum + p.totalPlannedPcs, 0);
                      return planned < order.targetQty;
                    }).map(order => {
                      const orderTrims = trimsList.find(t => t.orderId === order.id);
                      const isTrimsComplete = orderTrims && orderTrims.thread?.received && orderTrims.zipper?.received && orderTrims.poly?.received && orderTrims.button?.received;

                      return (
                        <button
                          key={order.id}
                          type="button"
                          onClick={() => setSelectedOrderId(order.id)}
                          className={`p-4 rounded-xl border-2 text-left transition-all ${
                            selectedOrderId === order.id 
                              ? 'border-brand-accent bg-brand-accent/5 ring-4 ring-brand-accent/10' 
                              : 'border-slate-100 bg-white hover:border-slate-200'
                          }`}
                        >
                          <div className="flex justify-between items-center mb-1">
                            <p className="text-xs font-bold text-slate-900 font-mono">{order.poNumber}</p>
                            <p className="text-[10px] font-mono font-bold text-brand-accent uppercase">{order.targetQty} PCS</p>
                          </div>
                          <div className="flex justify-between items-center gap-2 mt-1">
                            <p className="text-[10px] text-slate-400 font-bold uppercase tracking-tight truncate">Style: {order.styleCode}</p>
                            {orderTrims ? (
                              <span className={`text-[7px] shrink-0 font-black px-1.5 py-0.5 rounded-md uppercase tracking-wider ${
                                isTrimsComplete 
                                  ? 'bg-emerald-50 text-emerald-600 border border-emerald-100' 
                                  : 'bg-amber-50 text-amber-600 border border-amber-100'
                              }`}>
                                {isTrimsComplete ? 'Trims OK' : 'Shortage'}
                              </span>
                            ) : (
                              <span className="text-[7px] shrink-0 font-black px-1.5 py-0.5 rounded-md bg-slate-50 text-slate-400 border border-slate-100 uppercase tracking-wider">
                                No Trims
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Roll Selection */}
                <div className="space-y-3">
                  <div className="flex justify-between items-end">
                    <div>
                      <label className="data-label">Physical Resource Allocation</label>
                      {selectedRollIds.length > 0 && (
                        <p className="text-[10px] font-black text-brand-accent uppercase mt-1">
                          Selected Total: {calculateSelectedRollsTotal().toFixed(2)} YDS
                        </p>
                      )}
                    </div>
                    <p className="text-[9px] font-bold text-slate-400 uppercase">
                      {selectedOrderId ? `${displayRolls.length} Units Ready` : 'Awaiting Selection'}
                    </p>
                  </div>
                  
                  {!selectedOrderId ? (
                    <div className="h-[350px] flex flex-col items-center justify-center bg-slate-50 border-2 border-dashed border-slate-200 rounded-2xl text-center px-6">
                      <div className="w-12 h-12 bg-white rounded-full flex items-center justify-center shadow-sm mb-4">
                        <ChevronRight size={24} className="text-slate-300" />
                      </div>
                      <p className="text-[10px] font-black text-slate-400 uppercase leading-relaxed tracking-widest">
                        Matrix Sequence Locked<br/>
                        <span className="text-[9px] font-bold text-slate-300 mt-1 block">Please Select a Production Order First</span>
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-2 max-h-[350px] overflow-y-auto pr-2 custom-scrollbar">
                      {displayRolls.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-12 bg-white border-2 border-dashed border-slate-100 rounded-2xl text-center px-4">
                          <Package size={32} className="text-slate-200 mb-2" />
                          <p className="text-[10px] font-bold text-slate-400 uppercase leading-relaxed text-center">
                            No Resources Found for Style {selectedOrder?.styleCode}<br/>
                            <span className="text-slate-300 font-medium">Please ensure inventory is received in Store against this style reference.</span>
                          </p>
                        </div>
                      ) : (
                        filteredDisplayRolls.map(roll => {
                          const isSelected = selectedRollIds.includes(roll.id);
                          const plannableYards = roll.isShared
                            ? getPlannableYardsForRoll(roll, plans, availableRolls)
                            : roll.currentYards;
                          const isPartly = isPartlyIssuedSharedRoll(roll);
                          return (
                            <button
                              key={roll.id}
                              type="button"
                              onClick={() => {
                                setIsRollSelectionManual(true);
                                if (isSelected) setSelectedRollIds(prev => prev.filter(id => id !== roll.id));
                                else setSelectedRollIds(prev => [...prev, roll.id]);
                              }}
                              className={`p-4 rounded-xl border-2 text-left transition-all flex items-center gap-4 ${
                                isSelected 
                                  ? 'border-brand-accent bg-brand-accent/5 ring-4 ring-brand-accent/10' 
                                  : 'border-slate-100 bg-white hover:border-slate-200'
                              }`}
                            >
                              <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${isSelected ? 'bg-brand-accent text-white' : 'bg-slate-100 text-slate-400'}`}>
                                <Package size={16} />
                              </div>
                              <div className="flex-1">
                                <div className="flex justify-between items-center gap-2 mb-0.5">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <p className="text-xs font-bold text-slate-900 font-mono">{roll.factoryRollNo}</p>
                                    {roll.isShared && (
                                      <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 border border-indigo-200 text-[8px] font-black uppercase">
                                        {isPartly ? 'SHARED · PARTLY ISSUED' : 'SHARED'}
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[10px] font-mono font-bold text-slate-700 shrink-0">
                                    {roll.isShared && plannableYards < roll.currentYards
                                      ? `${plannableYards.toFixed(1)} / ${roll.currentYards.toFixed(1)} YDS`
                                      : `${roll.currentYards.toFixed(1)} YDS`}
                                  </p>
                                </div>
                                <p className="text-[10px] text-slate-400 font-bold uppercase tracking-tight">Pattern: {roll.pattern || 'N/A'} • Shade: {roll.shade} • Width: {roll.width}"</p>
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-8 pt-4 border-t border-slate-100">
                {/* Step 2: Lay & Marker Length */}
                <div className="space-y-6">
                  <label className="data-label">Production Engineering</label>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    {/* Marker Length */}
                    <div className="space-y-1.5">
                      <div className="flex justify-between items-center">
                        <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Marker Length (Yds)</p>
                        {selectedOrder?.sizeConsumption && (
                          <span className="text-[8px] font-black text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded uppercase tracking-wider">
                            Yield Linked
                          </span>
                        )}
                      </div>
                      <div className="relative">
                        <input 
                          type="number" 
                          step="0.01"
                          min="0"
                          value={markerLength}
                          onChange={e => setMarkerLength(e.target.value)}
                          className="w-full p-3 pr-12 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-brand-accent outline-none font-bold font-mono text-slate-800 text-sm shadow-sm"
                          placeholder="e.g. 1.25"
                        />
                        <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400 pointer-events-none">
                          YDS
                        </span>
                      </div>
                    </div>

                    {/* Lay */}
                    <div className="space-y-1.5">
                      <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Lay Count</p>
                      <div className="relative">
                        <input 
                          type="number" 
                          min="1"
                          step="1"
                          value={layCount}
                          onChange={e => setLayCount(e.target.value)}
                          className="w-full p-3 pr-12 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-brand-accent outline-none font-bold font-mono text-slate-800 text-sm shadow-sm"
                          placeholder="Lay Count"
                        />
                        <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400 pointer-events-none">
                          LAY
                        </span>
                      </div>
                    </div>

                    {/* Total Fabric */}
                    <div className="space-y-1.5">
                      <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Total Fabric</p>
                      <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 font-mono font-bold text-sm text-slate-800 flex items-center justify-between h-[46px]">
                        <span>{calculateTotalFabricRequired().toFixed(2)}</span>
                        <span className="text-xs font-bold text-slate-400">YDS</span>
                      </div>
                    </div>
                  </div>

                  {/* Width Constraint & Utilization Analysis */}
                  <div className="bg-slate-900 rounded-2xl p-6 border border-slate-800 shadow-inner">
                    <div className="flex justify-between items-start mb-6">
                      <div>
                        <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1">Governing CAD Width</p>
                        <h4 className="text-3xl font-mono font-black text-white tracking-tighter">
                          {widthAnalysis?.minWidth || '--'}<span className="text-slate-600 ml-1">"</span>
                        </h4>
                      </div>
                      <div className="text-right">
                        <div className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-[9px] font-black uppercase tracking-widest ${
                          widthAnalysis?.minWidth && widthAnalysis.minWidth > 65 
                            ? 'bg-rose-500/10 border-rose-500/20 text-rose-500' 
                            : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-500'
                        }`}>
                          {widthAnalysis?.minWidth && widthAnalysis.minWidth > 65 ? (
                            <>
                              <AlertCircle size={12} /> Exceeds Table Capacity (65")
                            </>
                          ) : (
                            <>
                              <CheckCircle2 size={12} /> Table Safe (Max 65")
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {widthAnalysis && widthAnalysis.rollCount > 1 && (
                      <div className="space-y-4 pt-4 border-t border-slate-800">
                        <div className="flex justify-between items-center">
                          <span className="text-[10px] font-bold text-slate-400 uppercase">Width Variance Loss</span>
                          <span className={`text-[10px] font-black font-mono ${widthAnalysis.lossPercentage > 2 ? 'text-rose-400' : 'text-emerald-400'}`}>
                            {widthAnalysis.lossPercentage.toFixed(1)}% Est. Waste
                          </span>
                        </div>
                        <div className="h-1 bg-slate-800 rounded-full overflow-hidden">
                          <motion.div 
                            initial={{ width: 0 }}
                            animate={{ width: `${Math.min(100, widthAnalysis.lossPercentage * 10)}%` }}
                            className={`h-full ${widthAnalysis.lossPercentage > 2 ? 'bg-rose-500' : 'bg-emerald-500'}`}
                          />
                        </div>

                        {widthAnalysis.needsSplit && (
                          <div className="bg-amber-500/10 border border-amber-500/20 p-3 rounded-xl flex items-start gap-3">
                            <Info size={14} className="text-amber-500 mt-0.5 shrink-0" />
                            <p className="text-[9px] font-bold text-amber-200/80 leading-relaxed uppercase">
                              <span className="text-amber-400">Optimization Hint:</span> High width variation detected ({widthAnalysis.variance}"). Consider splitting these rolls into separate plans for better fabric utilization.
                            </p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Step 4: Marker Ratio */}
                <div className="space-y-4">
                  <div className="flex justify-between items-center bg-slate-50/50 p-2.5 rounded-xl border border-slate-100">
                    <label className="data-label text-[10px] font-black uppercase text-slate-500 tracking-wider">Marker Ratio Breakdown</label>
                  </div>
                  {!selectedOrder ? (
                    <div className="h-24 flex items-center justify-center bg-slate-100 rounded-2xl border-2 border-dotted border-slate-200">
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Select an order to configure ratio</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-1 lg:grid-cols-2 xl:grid-cols-2 2xl:grid-cols-3 gap-4">
                      {Object.entries(selectedOrder.sizeBreakdown).map(([size, orderQty]) => {
                        const plannedSoFar = plannedPerSize[size] || 0;
                        const currentProjected = (markerRatio[size] || 0) * Number(layCount);
                        const balanceRemaining = Number(orderQty) - plannedSoFar - currentProjected;

                        return (
                          <div key={size} className="bg-white border-2 border-slate-200 rounded-xl p-4 space-y-3.5 focus-within:border-indigo-500 focus-within:ring-4 focus-within:ring-indigo-100 transition-all shadow-sm">
                            <div className="flex justify-between items-center pb-2 border-b border-slate-100">
                              <span className="text-sm font-black text-slate-800 uppercase tracking-tight">{size}</span>
                              {selectedOrder.sizeConsumption?.[size] && (
                                <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-full select-none">@{selectedOrder.sizeConsumption[size]}</span>
                              )}
                            </div>
                            
                            <div className="flex items-center gap-2 justify-center">
                              <button
                                type="button"
                                onClick={() => {
                                  const currentVal = markerRatio[size] || 0;
                                  const newVal = Math.max(0, currentVal - 1);
                                  setMarkerRatio(prev => ({
                                    ...prev,
                                    [size]: newVal
                                  }));
                                }}
                                className="w-10 h-10 shrink-0 flex items-center justify-center bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-800 active:scale-90 rounded-xl transition-all cursor-pointer select-none font-bold"
                              >
                                <Minus size={16} strokeWidth={3} />
                              </button>
                              
                              <input 
                                type="number"
                                min="0"
                                step="1"
                                value={markerRatio[size] || ''}
                                onChange={e => {
                                  const val = e.target.value === '' ? 0 : Number(e.target.value);
                                  setMarkerRatio(prev => ({
                                    ...prev,
                                    [size]: val
                                  }));
                                }}
                                className="w-16 shrink-0 bg-slate-50 border-2 border-slate-100 rounded-xl py-2 text-slate-900 font-mono font-black text-xl text-center focus:border-indigo-500 focus:bg-white outline-none placeholder:text-slate-300 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                placeholder="0"
                              />

                              <button
                                type="button"
                                onClick={() => {
                                  const currentVal = markerRatio[size] || 0;
                                  const newVal = currentVal + 1;
                                  setMarkerRatio(prev => ({
                                    ...prev,
                                    [size]: newVal
                                  }));
                                }}
                                className="w-10 h-10 shrink-0 flex items-center justify-center bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-800 active:scale-90 rounded-xl transition-all cursor-pointer select-none font-bold"
                              >
                                <Plus size={16} strokeWidth={3} />
                              </button>
                            </div>

                            <div className="space-y-1.5 pt-1.5 border-t border-slate-100">
                              <div className="flex justify-between items-center text-xs font-bold">
                                <span className="text-slate-400 uppercase tracking-tight">Projected:</span>
                                <span className="text-indigo-600 font-mono font-extrabold">{currentProjected}</span>
                              </div>
                              <div className="flex justify-between items-center text-xs font-bold">
                                <span className="text-slate-400 uppercase tracking-tight">Balance:</span>
                                <span className={`font-mono px-1.5 py-0.5 rounded text-xs font-extrabold ${
                                  balanceRemaining < 0 
                                    ? 'text-rose-600 bg-rose-50' 
                                    : balanceRemaining === 0 
                                      ? 'text-emerald-600 bg-emerald-50' 
                                      : 'text-slate-600 bg-slate-50'
                                }`}>
                                  {balanceRemaining}
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-6 border-t border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 w-full xl:w-auto">
                  <div className="bg-brand-accent/5 px-4 sm:px-6 py-4 rounded-2xl flex items-center gap-3 sm:gap-4 border border-brand-accent/10">
                    <Info className="text-brand-accent shrink-0" size={20} />
                    <div>
                      <p className="text-[9px] font-bold uppercase text-brand-accent tracking-widest">Total Projected Yield</p>
                      <p className="text-xl sm:text-2xl font-mono font-bold text-slate-900 leading-none">{calculateTotalPcs()} PCS</p>
                    </div>
                  </div>
                  <div className="bg-slate-900 px-4 sm:px-6 py-4 rounded-2xl flex items-center gap-3 sm:gap-4 border border-slate-800">
                    <Package2 className="text-slate-400 shrink-0" size={20} />
                    <div>
                      <p className="text-[9px] font-bold uppercase text-slate-500 tracking-widest">Fabric Requirement</p>
                      <p className="text-xl sm:text-2xl font-mono font-bold text-white leading-none">{calculateTotalFabricRequired().toFixed(2)} YDS</p>
                    </div>
                  </div>
                  <div className="bg-emerald-500/10 px-4 sm:px-6 py-4 rounded-2xl flex items-center gap-3 sm:gap-4 border border-emerald-500/20">
                    <Warehouse className="text-emerald-500 shrink-0" size={20} />
                    <div>
                      <p className="text-[9px] font-bold uppercase text-emerald-600 tracking-widest">Total Selected Fabric</p>
                      <p className="text-xl sm:text-2xl font-mono font-bold text-emerald-500 leading-none">{calculateSelectedRollsTotal().toFixed(2)} YDS</p>
                    </div>
                  </div>
                </div>

                {calculateTotalFabricRequired() > calculateSelectedRollsTotal() && selectedRollIds.length > 0 && (
                  <div className="flex items-center gap-3 bg-rose-50 text-rose-600 px-4 py-3 rounded-xl border border-rose-100 font-bold text-[10px] uppercase tracking-widest animate-pulse">
                    <AlertCircle size={14} className="shrink-0" />
                    Shortfall: {(calculateTotalFabricRequired() - calculateSelectedRollsTotal()).toFixed(2)} YDS missing from selected rolls
                  </div>
                )}
                <div className="flex flex-col items-stretch sm:items-end gap-3 w-full xl:w-auto">
                  {/* Validation Feedback */}
                  {!selectedOrderId && (
                    <p className="text-[9px] font-bold text-rose-500 uppercase tracking-tighter flex items-center gap-1.5">
                      <AlertCircle size={10} /> Selection Required: Production Order
                    </p>
                  )}
                  {selectedRollIds.length === 0 && (
                    <p className="text-[9px] font-bold text-rose-500 uppercase tracking-tighter flex items-center gap-1.5">
                      <AlertCircle size={10} /> Selection Required: Fabric Rolls
                    </p>
                  )}
                  {calculateTotalPcs() === 0 && (
                    <p className="text-[9px] font-bold text-rose-500 uppercase tracking-tighter flex items-center gap-1.5">
                      <AlertCircle size={10} /> Configuration Required: Marker Ratio
                    </p>
                  )}
                  {calculateGoverningWidth() > 65 && (
                    <p className="text-[9px] font-bold text-rose-500 uppercase tracking-tighter flex items-center gap-1.5 font-black">
                      <AlertCircle size={10} /> CAP-LIMIT EXCEEDED: MAX 65" WIDTH
                    </p>
                  )}
                  {shadeAnalysis.hasVariance && (
                    <div className="bg-amber-500/10 border border-amber-500/20 px-3 py-2 rounded-lg flex items-center gap-2 animate-pulse">
                      <AlertCircle size={12} className="text-amber-500" />
                      <p className="text-[9px] font-black text-amber-500 uppercase tracking-widest">
                        Multi-Shade Alert: {shadeAnalysis.shades.join(' + ')} detected
                      </p>
                    </div>
                  )}

                  {patternAnalysis.hasVariance && (
                    <div className="bg-rose-500/10 border border-rose-500/20 px-3 py-2.5 rounded-xl flex flex-col gap-1.5">
                      <div className="flex items-center gap-2">
                        <AlertTriangle size={14} className="text-rose-500" />
                        <p className="text-[10px] font-black text-rose-500 uppercase tracking-widest">
                          PATTERN MISMATCH ERROR
                        </p>
                      </div>
                      <p className="text-[10px] font-bold text-rose-600 leading-relaxed">
                        Multiple patterns ({patternAnalysis.patterns.join(' | ')}) cannot be mixed in one cutting. Please filter and select matching rolls.
                      </p>
                    </div>
                  )}

                  <div className="flex gap-4">
                    <button 
                      type="button" 
                      onClick={() => setShowAddForm(false)}
                      className="px-6 py-3 text-xs font-bold uppercase tracking-widest text-slate-400 hover:text-slate-600 transition-all font-mono"
                    >
                      Cancel
                    </button>
                    <button 
                      type="submit"
                      disabled={!selectedOrderId || selectedRollIds.length === 0 || calculateTotalPcs() === 0 || (calculateGoverningWidth() > 65) || patternAnalysis.hasVariance}
                      className="px-10 py-3 bg-slate-900 text-white rounded-xl text-xs font-bold uppercase tracking-widest hover:bg-brand-accent transition-all shadow-xl active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-slate-900"
                    >
                      Lock Execution
                    </button>
                  </div>
                </div>
              </div>
            </form>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="space-y-6">
        <div className="flex flex-wrap justify-between items-center gap-3 bg-white/50 p-2.5 sm:p-2 rounded-2xl border border-slate-100">
          <div className="flex flex-wrap items-center gap-2 sm:gap-4">
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest pl-2 flex items-center gap-2">
              <FileText size={14} /> Active Cut Jobs Repository
            </h3>
            <div className="flex items-center gap-2 px-2 py-0.5 bg-brand-accent/10 rounded-full">
              <div className="w-1.5 h-1.5 rounded-full bg-brand-accent animate-pulse" />
              <span className="text-[9px] font-black text-brand-accent uppercase tracking-tighter">Live Monitor</span>
            </div>
          </div>
          
          <button 
            onClick={() => setIsArchiveOpen(true)}
            className="flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 rounded-xl hover:border-brand-accent transition-all group shadow-sm active:scale-95"
          >
            <History size={14} className="text-slate-400 group-hover:text-brand-accent transition-colors" />
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest group-hover:text-brand-accent transition-colors">
              Completed ({plans.filter(p => p.status === 'COMPLETED').length})
            </span>
          </button>
        </div>
        
        {loading ? (
          <div className="py-20 text-center text-slate-400 font-mono text-xs uppercase animate-pulse">Syncing Planning Data...</div>
        ) : plans.filter(p => p.status !== 'COMPLETED' && p.status !== 'CANCELLED').length === 0 ? (
          <div className="py-24 text-center bg-white border-2 border-dashed border-slate-200 rounded-3xl">
            <LayoutDashboard size={48} className="mx-auto mb-4 text-slate-100" />
            <p className="text-slate-400 font-medium italic">No active cut jobs. Archive contains {plans.filter(p => p.status === 'COMPLETED').length} historical records.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {plans.filter(p => p.status !== 'COMPLETED' && p.status !== 'CANCELLED').map(plan => (
              <motion.div 
                key={plan.id}
                layout
                className="professional-card group flex flex-col md:flex-row hover:border-brand-accent/40 transition-colors cursor-pointer !p-0 overflow-hidden"
              >
                <div className="bg-slate-900 text-white p-6 md:w-56 shrink-0 flex flex-col justify-between">
                  <div>
                    <p className="text-[9px] font-bold uppercase tracking-widest text-slate-500 mb-1">MRN Reference</p>
                    <p className="text-lg font-mono font-bold tracking-tighter truncate">{plan.mrnNo}</p>
                    <span className={`mt-3 inline-block px-2 py-0.5 rounded text-[8px] font-bold uppercase tracking-widest ${
                      plan.status === 'PLANNED' ? 'bg-blue-500 text-white' :
                      plan.status === 'IN_PROGRESS' ? 'bg-amber-500 text-white' :
                      'bg-emerald-500 text-white'
                    }`}>
                      {plan.status}
                    </span>
                  </div>
                  <div className="mt-8 pt-4 border-t border-slate-800">
                    <p className="text-[10px] font-mono text-slate-500 font-bold">{new Date(plan.createdAt).toLocaleDateString()}</p>
                  </div>
                </div>

                <div className="flex-1 p-5 sm:p-8 grid grid-cols-1 md:grid-cols-3 gap-6 sm:gap-10">
                  <div>
                    <p className="data-label mb-3">Target Details</p>
                    <div className="space-y-1">
                      <p className="text-sm font-bold text-slate-900">{getOrderLabel(plan.orderId)}</p>
                      <div className="flex flex-wrap gap-1 pt-2">
                        {plan.rollIds.map(rid => (
                          <span key={rid} className="px-2 py-0.5 bg-slate-50 rounded text-[9px] font-mono font-bold text-slate-500 border border-slate-100 uppercase">
                            {getRollLabel(rid).slice(0, 8)}
                          </span>
                        ))}
                      </div>
                      
                      {/* Ratio Breakdown Badge list */}
                      <div className="pt-3 flex flex-wrap gap-1 items-center">
                        <span className="text-[8px] font-black text-slate-400 uppercase tracking-widest mr-1">Ratios:</span>
                        {Object.entries(plan.markerRatio || {}).map(([size, val]) => {
                          const numRatio = Number(val) || 0;
                          if (numRatio === 0) return null;
                          return (
                            <span key={size} className="px-1.5 py-0.5 bg-indigo-50 border border-indigo-100 text-[10px] font-mono font-black text-indigo-700 rounded uppercase">
                              {size}:{numRatio}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div>
                    <p className="data-label mb-3">Job Configuration</p>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <p className="text-[10px] text-slate-400 font-bold uppercase tracking-tight mb-1">Lay Count</p>
                        <p className="text-sm font-bold text-slate-900 font-mono">{plan.layCount}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-slate-400 font-bold uppercase tracking-tight mb-1">Fabric Req</p>
                        <p className="text-sm font-bold text-brand-accent font-mono">
                          {(plan.markerLength ? plan.markerLength * plan.layCount : 0).toFixed(1)} YDS
                        </p>
                      </div>
                      {plan.consumption && (
                        <div className="col-span-full">
                          <p className="text-[8px] text-slate-400 font-bold uppercase tracking-tight mb-1">Consumption: {plan.consumption} Yds/Pc</p>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col justify-center items-start md:items-end">
                    <p className="text-[10px] font-bold text-brand-accent uppercase tracking-widest mb-1">Final Planned Yield</p>
                    <p className="text-2xl sm:text-3xl font-mono font-bold text-slate-900 tracking-tighter leading-none mb-4 sm:mb-6">{plan.totalPlannedPcs} PCS</p>
                    <div className="w-full space-y-2">
                      <button 
                        onClick={() => setViewingTicket(plan)}
                        className="w-full py-3 px-4 bg-slate-900 text-white rounded-xl text-[10px] font-bold uppercase tracking-[0.2em] hover:bg-slate-800 transition-all flex items-center justify-center gap-2 shadow-lg cursor-pointer"
                      >
                        <Printer size={14} /> Print MRN Ticket
                      </button>
                      {plan.status === 'PLANNED' && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleCancelPlan(plan);
                          }}
                          className="w-full py-2 px-3 bg-rose-50 text-rose-700 hover:bg-rose-600 hover:text-white border border-rose-200 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <X size={12} /> Cancel Plan
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </motion.div>
            ))}
          </div>
        )}
      </div>

      {/* Completed Archive Sidebar */}
      <AnimatePresence>
        {isArchiveOpen && (
          <>
            {/* Backdrop */}
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsArchiveOpen(false)}
              className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[100]"
            />
            
            {/* Sidebar Panel */}
            <motion.div 
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 200 }}
              className="fixed right-0 top-0 bottom-0 w-full max-w-md bg-slate-50 shadow-2xl z-[101] border-l border-white/20 flex flex-col"
            >
              <div className="p-6 bg-white border-b border-slate-100 flex justify-between items-center">
                <div>
                  <h2 className="text-sm font-black text-slate-900 uppercase tracking-[0.2em]">Completed</h2>
                  <p className="text-[10px] font-bold text-slate-400 uppercase mt-1">Verified Completion History</p>
                </div>
                <button 
                  onClick={() => setIsArchiveOpen(false)}
                  className="p-2 bg-slate-50 rounded-lg text-slate-400 hover:text-slate-900 transition-colors"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="p-4 bg-slate-50 border-b border-slate-200">
                <div className="relative group">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-brand-accent transition-colors" size={14} />
                  <input 
                    type="text"
                    placeholder="Search Finished Styles / POs..."
                    value={archiveSearchTerm}
                    onChange={e => setArchiveSearchTerm(e.target.value)}
                    className="pl-9 pr-4 py-2 bg-white border border-slate-200 rounded-xl text-[10px] font-bold focus:ring-2 focus:ring-brand-accent outline-none w-full shadow-sm transition-all"
                  />
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-6 space-y-6 custom-scrollbar">
                {/* Orders Section */}
                <div className="space-y-3">
                  <h3 className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                    <Package size={12} /> Fulfilled Orders
                  </h3>
                  {orders.filter(order => {
                    const planned = plans
                      .filter(p => p.orderId === order.id && p.status !== 'CANCELLED')
                      .reduce((sum, p) => sum + p.totalPlannedPcs, 0);
                    const isFulfilled = planned >= order.targetQty;
                    const matchesSearch = order.styleCode.toLowerCase().includes(archiveSearchTerm.toLowerCase()) || 
                                        order.poNumber.toLowerCase().includes(archiveSearchTerm.toLowerCase()) ||
                                        order.buyer.toLowerCase().includes(archiveSearchTerm.toLowerCase());
                    return isFulfilled && matchesSearch;
                  }).length === 0 ? (
                    <p className="text-[9px] font-bold text-slate-300 uppercase pl-5">No matching fulfilled orders</p>
                  ) : (
                    <div className="space-y-2">
                      {orders.filter(order => {
                        const planned = plans
                          .filter(p => p.orderId === order.id && p.status !== 'CANCELLED')
                          .reduce((sum, p) => sum + p.totalPlannedPcs, 0);
                        const isFulfilled = planned >= order.targetQty;
                        const matchesSearch = order.styleCode.toLowerCase().includes(archiveSearchTerm.toLowerCase()) || 
                                            order.poNumber.toLowerCase().includes(archiveSearchTerm.toLowerCase()) ||
                                            order.buyer.toLowerCase().includes(archiveSearchTerm.toLowerCase());
                        return isFulfilled && matchesSearch;
                      }).map(order => (
                        <div key={order.id} className="bg-emerald-50/50 border border-emerald-100 p-3 rounded-xl">
                          <div className="flex justify-between items-center mb-1">
                            <p className="text-[10px] font-bold text-slate-900 font-mono">{order.poNumber}</p>
                            <span className="text-[7px] font-black text-emerald-600 bg-emerald-100 px-1.5 py-0.5 rounded">100% PLANNED</span>
                          </div>
                          <p className="text-[8px] text-slate-400 font-bold uppercase tracking-tight">{order.styleCode} • {order.buyer}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="h-px bg-slate-100" />

                {/* Plans Section */}
                <div className="space-y-3">
                  <h3 className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                    <History size={12} /> Finished Cut Jobs
                  </h3>
                  {plans.filter(p => {
                    const isCompleted = p.status === 'COMPLETED';
                    const order = orders.find(o => o.id === p.orderId);
                    const matchesSearch = order?.styleCode.toLowerCase().includes(archiveSearchTerm.toLowerCase()) || 
                                        order?.poNumber.toLowerCase().includes(archiveSearchTerm.toLowerCase()) ||
                                        p.mrnNo.toLowerCase().includes(archiveSearchTerm.toLowerCase());
                    return isCompleted && matchesSearch;
                  }).length === 0 ? (
                    <div className="py-12 text-center bg-white border border-dashed border-slate-200 rounded-2xl">
                      <History size={32} className="mx-auto text-slate-100 mb-3" />
                      <p className="text-[9px] font-bold text-slate-300 uppercase tracking-widest">No matching records</p>
                    </div>
                  ) : (
                    plans.filter(p => {
                      const isCompleted = p.status === 'COMPLETED';
                      const order = orders.find(o => o.id === p.orderId);
                      const matchesSearch = order?.styleCode.toLowerCase().includes(archiveSearchTerm.toLowerCase()) || 
                                          order?.poNumber.toLowerCase().includes(archiveSearchTerm.toLowerCase()) ||
                                          p.mrnNo.toLowerCase().includes(archiveSearchTerm.toLowerCase());
                      return isCompleted && matchesSearch;
                    }).map(plan => (
                    <motion.div 
                      key={plan.id}
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={{ opacity: 1, scale: 1 }}
                      className="bg-white border border-slate-200 p-4 rounded-2xl group hover:border-emerald-500 transition-all shadow-sm"
                    >
                      <div className="flex justify-between items-start mb-4">
                        <div>
                          <p className="text-[8px] font-black text-slate-400 uppercase tracking-widest leading-none mb-1">UNIT: {plan.mrnNo}</p>
                          <h4 className="text-xs font-black text-slate-900">{getOrderLabel(plan.orderId)}</h4>
                        </div>
                        <span className="text-[7px] font-black bg-emerald-50 text-emerald-600 px-2 py-0.5 rounded-full uppercase">Archived</span>
                      </div>
                      
                      <div className="grid grid-cols-2 gap-3 mb-4">
                        <div className="bg-slate-50 px-3 py-2 rounded-xl">
                          <p className="text-[7px] font-black text-slate-400 uppercase mb-1">Output</p>
                          <p className="text-xs font-black text-slate-700 font-mono">{plan.totalPlannedPcs} PCS</p>
                        </div>
                        <div className="bg-slate-50 px-3 py-2 rounded-xl text-right">
                          <p className="text-[7px] font-black text-slate-400 uppercase mb-1">Plies</p>
                          <p className="text-xs font-black text-slate-700 font-mono">{plan.totalPlies} LAYERS</p>
                        </div>
                      </div>

                      <div className="flex gap-2">
                        <button 
                          onClick={() => {
                            setViewingTicket(plan);
                          }}
                          className="flex-1 py-2 rounded-lg bg-slate-900 text-white text-[9px] font-bold uppercase tracking-widest flex items-center justify-center gap-2 hover:bg-slate-800 transition-all"
                        >
                          <Printer size={12} /> View Ticket
                        </button>
                      </div>
                    </motion.div>
                  ))
                )}
                </div>
              </div>

              <div className="p-6 bg-white border-t border-slate-100 space-y-3">
                {archiveSearchTerm && (
                  <div className="flex justify-between items-center px-1">
                    <p className="text-[10px] font-bold text-slate-400 uppercase">Results Found</p>
                    <p className="text-[10px] font-black text-brand-accent uppercase">
                      {plans.filter(p => {
                        const isCompleted = p.status === 'COMPLETED';
                        const order = orders.find(o => o.id === p.orderId);
                        const matchesSearch = order?.styleCode.toLowerCase().includes(archiveSearchTerm.toLowerCase()) || 
                                            order?.poNumber.toLowerCase().includes(archiveSearchTerm.toLowerCase()) ||
                                            p.mrnNo.toLowerCase().includes(archiveSearchTerm.toLowerCase());
                        return isCompleted && matchesSearch;
                      }).length} Matched
                    </p>
                  </div>
                )}
                <div className="bg-slate-900 rounded-2xl p-4 flex items-center justify-between">
                  <div>
                    <p className="text-[8px] font-bold text-slate-400 uppercase leading-none mb-1">Lifetime Total</p>
                    <p className="text-lg font-black text-white font-mono leading-none">
                      {plans.filter(p => p.status === 'COMPLETED').reduce((sum, p) => sum + p.totalPlannedPcs, 0)}
                    </p>
                  </div>
                  <Package className="text-slate-800" size={32} />
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {viewingTicket && (
          <CutTicketModal 
            plan={viewingTicket} 
            order={orders.find(o => o.id === viewingTicket.orderId)}
            rolls={availableRolls.filter(r => viewingTicket.rollIds.includes(r.id))}
            onClose={() => setViewingTicket(null)} 
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function QRCodeValue({ value, size = 60 }: { value: string; size?: number }) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  useEffect(() => {
    if (value) {
      QRCode.toDataURL(value, { margin: 1, width: size })
        .then(url => setQrDataUrl(url))
        .catch(err => console.error("QR Code generation failed:", err));
    }
  }, [value, size]);

  if (!qrDataUrl) return <div style={{ width: size, height: size }} className="animate-pulse bg-slate-100 rounded border border-slate-200 mx-auto" />;
  return <img src={qrDataUrl} alt="QR Code" width={size} height={size} className="mx-auto block" referrerPolicy="no-referrer" />;
}

function CutTicketModal({ plan, order, rolls, onClose }: { plan: CutPlan; order?: Order; rolls: Roll[]; onClose: () => void }) {
  const [isDownloading, setIsDownloading] = useState(false);

  const handleDownloadPdf = () => {
    const printContent = document.getElementById('cut-ticket-print-content');
    if (!printContent) return;

    setIsDownloading(true);

    // Create a hidden iframe for sandboxed rendering
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.width = '850px';
    iframe.style.height = '1100px';
    iframe.style.left = '-10000px';
    iframe.style.top = '-10000px';
    iframe.style.visibility = 'hidden';
    document.body.appendChild(iframe);

    const styleCode = order?.styleCode || 'Job';
    const mrnNo = plan.mrnNo;

    const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!iframeDoc) {
      setIsDownloading(false);
      alert("Could not initialize PDF renderer.");
      cleanupIframe(iframe);
      return;
    }

    const contentHtml = `
      <!DOCTYPE html>
      <html>
        <head>
          <title>Cut Ticket - ${styleCode}</title>
          <!-- Use Tailwind v3 which uses standard hex/rgb colors to completely bypass oklch parsing crashes -->
          <script src="https://cdn.tailwindcss.com/3.4.15"></script>
          <!-- Load html2pdf inside the iframe directly so its html2canvas checks only the iframe's stylesheet -->
          <script src="https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js"></script>
          <style>
            body { 
              font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
            .font-mono { 
              font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace; 
            }
          </style>
        </head>
        <body class="bg-white text-slate-900 p-2">
          <div id="capture-area" class="space-y-4 select-none">
            ${printContent.innerHTML}
          </div>
          <script>
            window.generatePdf = function() {
              const element = document.getElementById('capture-area');
              const opt = {
                margin: [0.2, 0.25, 0.2, 0.25],
                filename: 'Cut_Job_Slip_BDL_${mrnNo}.pdf',
                image: { type: 'jpeg', quality: 0.98 },
                html2canvas: { 
                  scale: 2, 
                  useCORS: true,
                  logging: false
                },
                jsPDF: { unit: 'in', format: 'letter', orientation: 'portrait' }
              };
              
              window.html2pdf()
                .set(opt)
                .from(element)
                .save()
                .then(() => {
                  window.parent.postMessage({ type: 'PDF_SUCCESS' }, '*');
                })
                .catch((err) => {
                  console.error("PDF generation error in iframe:", err);
                  window.parent.postMessage({ type: 'PDF_ERROR', error: err ? err.message : '' }, '*');
                });
            };
          </script>
        </body>
      </html>
    `;

    iframeDoc.open();
    iframeDoc.write(contentHtml);
    iframeDoc.close();

    const handleMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === 'PDF_SUCCESS') {
        setIsDownloading(false);
        cleanup();
      } else if (event.data && event.data.type === 'PDF_ERROR') {
        setIsDownloading(false);
        alert("Failed to export PDF automatically. Please try the Print Option instead.");
        cleanup();
      }
    };

    function cleanup() {
      window.removeEventListener('message', handleMessage);
      cleanupIframe(iframe);
    }

    function cleanupIframe(ifr: HTMLIFrameElement) {
      if (document.body.contains(ifr)) {
        document.body.removeChild(ifr);
      }
    }

    window.addEventListener('message', handleMessage);

    iframe.onload = () => {
      // Allow library scripts and tailwind build time to fully complete
      setTimeout(() => {
        try {
          if (iframe.contentWindow && (iframe.contentWindow as any).generatePdf) {
            (iframe.contentWindow as any).generatePdf();
          } else {
            setIsDownloading(false);
            alert("Preparing PDF engine, please try again.");
            cleanup();
          }
        } catch (e) {
          console.error("Failed to run generatePdf", e);
          setIsDownloading(false);
          cleanup();
        }
      }, 750);
    };
  };

  const handlePrint = () => {
    const printContent = document.getElementById('cut-ticket-print-content');
    if (!printContent) return;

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

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      clearTimeout(fallbackTimeout);
      window.removeEventListener('message', handlePrintMessage);
      if (document.body.contains(iframe)) {
        document.body.removeChild(iframe);
      }
    };

    const handlePrintMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === 'PRINT_FINISHED') {
        cleanup();
      }
    };

    // Safety fallback cleanup after 15 seconds
    const fallbackTimeout = setTimeout(() => {
      cleanup();
    }, 15000);

    window.addEventListener('message', handlePrintMessage);

    iframeDoc.write(`
      <html>
        <head>
          <title>Cut Ticket - ${order?.styleCode || 'Job'}</title>
          <script src="https://cdn.tailwindcss.com/3.4.15"></script>
          <style>
            @media print {
              body { padding: 0; margin: 0; }
              .print-container { padding: 16px; }
            }
          </style>
        </head>
        <body class="bg-white text-slate-900 font-sans">
          <div class="print-container">
            ${printContent.innerHTML}
          </div>
          <script>
            window.onload = function() {
              // Wait an extra 600ms to allow Tailwind CDN compiled classes to apply
              setTimeout(function() {
                try {
                  window.focus();
                  window.print();
                } catch (e) {
                  console.error("Print dialog launch failed:", e);
                }
                window.parent.postMessage({ type: 'PRINT_FINISHED' }, '*');
              }, 600);
            };
          </script>
        </body>
      </html>
    `);
    iframeDoc.close();
  };

  return (
    <motion.div 
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
    >
      <motion.div 
        initial={{ scale: 0.95, y: 20 }}
        animate={{ scale: 1, y: 0 }}
        className="bg-white w-full max-w-4xl max-h-[90vh] rounded-3xl shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-slate-900 rounded-xl flex items-center justify-center text-white">
              <FileText size={20} />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900 uppercase tracking-widest leading-none mb-1">Cut Job Slip</h3>
              <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">MRN: {plan.mrnNo}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button 
              onClick={handleDownloadPdf}
              disabled={isDownloading}
              className={`px-4 py-2.5 bg-emerald-600 disabled:bg-slate-300 text-white rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-emerald-700 flex items-center gap-2 shadow-lg hover:shadow-xl transition-all cursor-pointer ${isDownloading ? 'cursor-not-allowed opacity-75' : ''}`}
            >
              <FileText size={14} className={isDownloading ? 'animate-bounce' : ''} />
              {isDownloading ? 'Generating PDF...' : 'Download PDF'}
            </button>
            <button 
              onClick={handlePrint}
              className="px-4 py-2.5 bg-slate-900 text-white rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-slate-800 flex items-center gap-2 shadow-lg hover:shadow-xl transition-all cursor-pointer"
            >
              <Printer size={14} /> Print Slip
            </button>
            <button 
              onClick={onClose}
              className="p-2.5 hover:bg-slate-100 rounded-xl text-slate-400 transition-colors cursor-pointer"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-8 bg-slate-50/30">
          <div className="bg-white shadow-sm border border-slate-100 rounded-2xl p-5 space-y-4" id="cut-ticket-print-content">
            {/* Header */}
            <div className="flex justify-between items-start border-b-2 border-slate-900 pb-3">
              <div>
                <h1 className="text-2xl font-black text-slate-900 tracking-tighter leading-none">CUT JOB SLIP</h1>
              </div>
              <div className="text-right flex flex-col items-end">
                <p className="text-[9px] font-black text-slate-400 uppercase mb-0.5">MRN REF</p>
                <p className="text-xl font-mono font-black text-slate-900 leading-none mb-1">{plan.mrnNo}</p>
                <div className="bg-white p-0.5 rounded border border-slate-200">
                  <QRCodeValue value={plan.mrnNo} size={64} />
                </div>
              </div>
            </div>

            {/* Basic Info */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-100">
              <div>
                <p className="text-[8px] font-black text-slate-400 uppercase mb-0.5 tracking-widest">Style Code</p>
                <p className="text-sm font-black text-slate-900">{order?.styleCode}</p>
              </div>
              <div>
                <p className="text-[8px] font-black text-slate-400 uppercase mb-0.5 tracking-widest">PO Number</p>
                <p className="text-sm font-bold text-slate-900">{order?.poNumber}</p>
              </div>
              <div>
                <p className="text-[8px] font-black text-slate-400 uppercase mb-0.5 tracking-widest">Buyer</p>
                <p className="text-sm font-bold text-slate-900">{order?.buyer}</p>
              </div>
              <div>
                <p className="text-[8px] font-black text-slate-400 uppercase mb-0.5 tracking-widest">Date</p>
                <p className="text-sm font-bold text-slate-900">{new Date(plan.createdAt).toLocaleDateString()}</p>
              </div>
            </div>

            {/* Marker Details */}
            <div className="space-y-2.5">
              <div className="flex items-center gap-2 border-l-4 border-slate-900 pl-2 py-0.5">
                <Scissors size={12} />
                <h2 className="text-xs font-black uppercase tracking-widest">Marker & Lay Profile</h2>
              </div>
              
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="bg-white border border-slate-200 p-2 px-3 rounded-lg flex justify-between items-center">
                  <span className="text-[9px] font-bold text-slate-500 uppercase">Lay Count</span>
                  <span className="text-sm font-black text-slate-900 font-mono">{plan.layCount}</span>
                </div>
                <div className="bg-white border border-slate-200 p-2 px-3 rounded-lg flex justify-between items-center">
                  <span className="text-[9px] font-bold text-slate-500 uppercase">Marker Length</span>
                  <span className="text-sm font-black text-slate-900 font-mono">{plan.markerLength?.toFixed(2)} YDS</span>
                </div>
                <div className="bg-white border border-slate-200 p-2 px-3 rounded-lg flex justify-between items-center text-brand-accent">
                  <span className="text-[9px] font-bold uppercase">Total Planned Yield</span>
                  <span className="text-sm font-black font-mono">{plan.totalPlannedPcs} PCS</span>
                </div>
              </div>

              <div className="bg-slate-50 rounded-lg p-2.5 flex flex-wrap gap-2 border border-slate-100">
                <span className="text-[8px] font-black text-slate-400 uppercase tracking-widest w-full mb-1">Size Ratio Breakdown:</span>
                {Object.entries(plan.markerRatio).map(([size, ratio]) => (
                  <div key={size} className="bg-white border border-slate-200 px-2 py-1 rounded text-center min-w-[50px]">
                    <p className="text-[8px] font-black text-slate-400 uppercase mb-0.5">{size}</p>
                    <p className="text-xs font-black text-slate-900">{ratio}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Fabric Resources */}
            <div className="space-y-2">
              <div className="flex items-center gap-2 border-l-4 border-slate-900 pl-2 py-0.5">
                <Package size={12} />
                <h2 className="text-xs font-black uppercase tracking-widest">Fabric Roll Details</h2>
              </div>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-900 text-white rounded-t-lg overflow-hidden">
                    <th className="py-1.5 px-3 text-[8px] font-black uppercase tracking-widest rounded-tl-lg">Roll Number</th>
                    <th className="py-1.5 px-3 text-[8px] font-black uppercase tracking-widest">Width</th>
                    <th className="py-1.5 px-3 text-[8px] font-black uppercase tracking-widest">Shade</th>
                    <th className="py-1.5 px-3 text-right text-[8px] font-black uppercase tracking-widest">Adjustment</th>
                    <th className="py-1.5 px-3 text-right text-[8px] font-black uppercase tracking-widest rounded-tr-lg">Available Fabric</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 border-x border-b border-slate-200">
                  {rolls.map(roll => (
                    <tr key={roll.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-1.5 px-3 font-mono font-bold text-xs text-slate-900">{roll.factoryRollNo}</td>
                      <td className="py-1.5 px-3 font-mono font-bold text-[11px] text-slate-600">{roll.width}"</td>
                      <td className="py-1.5 px-3">
                        <span className="px-1.5 py-0.2 bg-slate-100 rounded text-[8px] font-bold text-slate-500 border border-slate-200 uppercase">{roll.shade}</span>
                      </td>
                      <td className="py-1.5 px-3 text-right">
                        {plan.rollAdjustments?.[roll.id] ? (
                          <span className={`font-mono font-bold text-[11px] ${plan.rollAdjustments[roll.id] > 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                            {plan.rollAdjustments[roll.id] > 0 ? '+' : ''}{plan.rollAdjustments[roll.id].toFixed(2)} YDS
                          </span>
                        ) : (
                          <span className="font-mono text-[11px] text-slate-300">0.00</span>
                        )}
                      </td>
                      <td className="py-1.5 px-3 text-right font-mono font-black text-xs text-slate-900">{roll.currentYards.toFixed(2)} YDS</td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50">
                    <td colSpan={4} className="py-1.5 px-3 text-right text-[8px] font-black text-slate-900 uppercase tracking-widest">
                      <div className="flex flex-col items-end">
                        <span>Total Batch Yardage</span>
                        {plan.status === 'COMPLETED' && (
                          <div className="flex items-center gap-2 mt-0.5">
                            {((Object.values(plan.rollAdjustments || {}) as number[]).reduce((a, b) => a + b, 0)) !== 0 && (
                              <span className={`text-[7px] font-bold ${((Object.values(plan.rollAdjustments || {}) as number[]).reduce((a, b) => a + b, 0)) > 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                                Net Adjustment: {((Object.values(plan.rollAdjustments || {}) as number[]).reduce((a, b) => a + b, 0)).toFixed(2)} YDS
                              </span>
                            )}
                            <span className={`text-[7px] px-1 py-0.2 rounded ${
                              ((Object.values(plan.rollAdjustments || {}) as number[]).reduce((a, b) => a + b, 0)) === 0 
                                ? 'bg-emerald-100 text-emerald-700' 
                                : 'bg-slate-200 text-slate-700'
                            }`}>
                              Audit: {((Object.values(plan.rollAdjustments || {}) as number[]).reduce((a, b) => a + b, 0)) === 0 ? 'PERFECT' : 'DEVIATION'}
                            </span>
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="py-1.5 px-3 text-right font-mono font-black text-brand-accent text-sm">
                      {rolls.reduce((sum, r) => sum + r.currentYards, 0).toFixed(2)} YDS
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>



            {/* Batch Card - Embedded directly below to fit on a single page */}
            <div className="pt-2 space-y-2">
              {/* Batch Card Container (A4 half size length-wise) */}
              <div className="border-2 border-slate-900 rounded-xl p-3 bg-white space-y-2.5 relative overflow-hidden">
                {/* Header */}
                <div className="flex justify-between items-start border-b-2 border-slate-900 pb-1.5">
                  <div>
                    <span className="px-1.5 py-0.2 bg-slate-900 text-white text-[7px] font-black uppercase tracking-widest rounded">PRODUCTION BATCH CARD</span>
                    <h2 className="text-sm font-black text-slate-900 tracking-tight uppercase mt-0.5">GARMENT BATCH TRACKER</h2>
                    <p className="text-[8px] font-bold text-slate-500 uppercase tracking-widest font-mono">Style: {order?.styleCode} • PO: {order?.poNumber}</p>
                  </div>
                  <div className="text-right flex flex-col items-end">
                    <p className="text-[7px] font-black text-slate-400 uppercase mb-0.5 font-mono">BATCH ID / MRN</p>
                    <p className="text-[11px] font-mono font-black text-slate-900 leading-none">{plan.mrnNo}</p>
                  </div>
                </div>

                {/* Batch Information Grid */}
                <div className="grid grid-cols-3 gap-2 bg-slate-50 p-2 rounded-lg border border-slate-200">
                  <div>
                    <span className="text-[7px] font-black text-slate-400 uppercase tracking-widest block">Style Code</span>
                    <span className="text-[10px] font-black text-slate-900 block">{order?.styleCode || 'N/A'}</span>
                  </div>
                  <div>
                    <span className="text-[7px] font-black text-slate-400 uppercase tracking-widest block">PO Number</span>
                    <span className="text-[10px] font-bold text-slate-900 block">{order?.poNumber || 'N/A'}</span>
                  </div>
                  <div>
                    <span className="text-[7px] font-black text-slate-400 uppercase tracking-widest block">Total Planned</span>
                    <span className="text-[10px] font-black text-indigo-600 font-mono block">{plan.totalPlannedPcs} PCS</span>
                  </div>
                </div>

                {/* Process Routing Checklist Table */}
                <div className="space-y-1">
                  <span className="text-[8px] font-extrabold text-slate-900 uppercase tracking-wider block">ROUTE OPERATIONS CHECKLIST (MANUAL TICK)</span>
                  <table className="w-full text-left border-collapse border-2 border-slate-900">
                    <thead>
                      <tr className="bg-slate-900 text-white text-[8px] font-black uppercase tracking-wider">
                        <th className="py-1 px-2 border border-slate-900 w-4/5">Operation / Section</th>
                        <th className="py-1 px-2 border border-slate-900 text-center w-20">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-300 border border-slate-900">
                      <tr>
                        <td className="py-1 px-2 font-bold text-[10px] text-slate-800 border border-slate-900 uppercase tracking-wide">Sewing Status</td>
                        <td className="py-1 px-2 border border-slate-900 text-center">
                          <div className="w-4 h-4 border-2 border-slate-900 rounded bg-white mx-auto"></div>
                        </td>
                      </tr>
                      <tr>
                        <td className="py-1 px-2 font-bold text-[10px] text-slate-800 border border-slate-900 uppercase tracking-wide">Wash Status</td>
                        <td className="py-1 px-2 border border-slate-900 text-center">
                          <div className="w-4 h-4 border-2 border-slate-900 rounded bg-white mx-auto"></div>
                        </td>
                      </tr>
                      <tr>
                        <td className="py-1 px-2 font-bold text-[10px] text-slate-800 border border-slate-900 uppercase tracking-wide">Finishing Status</td>
                        <td className="py-1 px-2 border border-slate-900 text-center">
                          <div className="w-4 h-4 border-2 border-slate-900 rounded bg-white mx-auto"></div>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>


              </div>
            </div>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
