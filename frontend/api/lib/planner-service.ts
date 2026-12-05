import { GoogleGenAI, Type } from "@google/genai";

// Initialize GoogleGenAI client lazily or safely
let ai: GoogleGenAI | null = null;
if (process.env.GEMINI_API_KEY) {
  try {
    ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
  } catch (err) {
    console.error("[Planner AI] Failed to initialize Google Gen AI SDK client:", err);
  }
}

/**
 * Local mathematical optimization algorithm for Cut Planning
 * Respects pattern group integrity, table limit constraints, and fabric yardage requirements.
 */
export function calculateOptimalLayoutPlan(
  order: any,
  availableRolls: any[],
  plannedPerSize: any,
  remainingQty: number,
  layCountParam?: number,
  tableLengthParam?: number
) {
  const targetLay = Math.max(1, layCountParam || 20);
  const maxTableLimit = Math.max(1, tableLengthParam || 17.0);

  // 1. Calculate realistic remaining quantities required per size
  const needed: Record<string, number> = {};
  let totalNeeded = 0;
  
  for (const size of Object.keys(order.sizeBreakdown || {})) {
    const target = order.sizeBreakdown[size] || 0;
    const planned = plannedPerSize?.[size] || 0;
    needed[size] = Math.max(0, target - planned);
    totalNeeded += needed[size];
  }

  // Fallback: if all sizes are fully planned, plan the entire size breakdown again
  if (totalNeeded === 0) {
    for (const size of Object.keys(order.sizeBreakdown || {})) {
      needed[size] = order.sizeBreakdown[size] || 0;
      totalNeeded += needed[size];
    }
  }

  // 2. Choose ONLY ONE category of pattern
  const patternGroups: Record<string, { patternName: string, rolls: any[], totalYards: number }> = {};
  for (const r of availableRolls) {
    const rawPattern = r.pattern || "Plain";
    const key = rawPattern.trim().toUpperCase();
    if (!patternGroups[key]) {
      patternGroups[key] = {
        patternName: rawPattern,
        rolls: [],
        totalYards: 0
      };
    }
    patternGroups[key].rolls.push(r);
    patternGroups[key].totalYards += r.currentYards || 0;
  }

  // Calculate the optimal ratio for this table limit
  let bestRatio: Record<string, number> = {};
  const sizeConsumptions = order.sizeConsumption || {};
  let markerLen = 0;

  const sizes = Object.keys(needed);
  const targetProportions: Record<string, number> = {};
  sizes.forEach(size => {
    targetProportions[size] = totalNeeded > 0 ? needed[size] / totalNeeded : 0;
  });

  let bestLength = 0;
  let bestError = Infinity;

  for (let targetSum = 1; targetSum <= 45; targetSum++) {
    const candidateRatio: Record<string, number> = {};
    let approxSum = 0;

    sizes.forEach(size => {
      const val = Math.round(targetProportions[size] * targetSum);
      candidateRatio[size] = val;
      approxSum += val;
    });

    if (approxSum === 0) continue;

    let candidateLen = 0;
    sizes.forEach(size => {
      const cons = Number(sizeConsumptions[size] || 0.50);
      candidateLen += candidateRatio[size] * cons;
    });

    if (candidateLen <= maxTableLimit) {
      let currentError = 0;
      sizes.forEach(size => {
        const targetProp = targetProportions[size];
        const actualProp = candidateRatio[size] / approxSum;
        currentError += Math.abs(targetProp - actualProp);
      });

      if (bestLength === 0 || candidateLen > bestLength) {
        bestLength = candidateLen;
        bestError = currentError;
        bestRatio = { ...candidateRatio };
      } else if (Math.abs(candidateLen - bestLength) < 0.1 && currentError < bestError) {
        bestLength = candidateLen;
        bestError = currentError;
        bestRatio = { ...candidateRatio };
      }
    }
  }

  // Greedy step to fill remaining gap
  markerLen = bestLength;
  const finalRatio = { ...bestRatio };
  while (true) {
    let bestUnderRepSize: string | null = null;
    let bestUnderRepScore = -Infinity;

    for (const size of sizes) {
      const cons = Number(sizeConsumptions[size] || 0.50);
      if (markerLen + cons > maxTableLimit) {
        continue;
      }

      const currentTotalRatio = Object.values(finalRatio).reduce((acc, v) => acc + v, 0) || 1;
      const currentRatioProp = (finalRatio[size] || 0) / currentTotalRatio;
      const score = targetProportions[size] - currentRatioProp;

      if (score > bestUnderRepScore) {
        bestUnderRepScore = score;
        bestUnderRepSize = size;
      }
    }

    if (!bestUnderRepSize) {
      break;
    }

    finalRatio[bestUnderRepSize] = (finalRatio[bestUnderRepSize] || 0) + 1;
    markerLen += Number(sizeConsumptions[bestUnderRepSize] || 0.50);
  }

  // Force at least one piece check
  const totalAllocated = Object.values(finalRatio).reduce((sum, v) => sum + v, 0);
  if (totalAllocated === 0 && sizes.length > 0) {
    let primeSize = sizes[0];
    let maxNeededVal = -1;
    sizes.forEach(size => {
      if (needed[size] > maxNeededVal) {
        maxNeededVal = needed[size];
        primeSize = size;
      }
    });
    if (primeSize) {
      finalRatio[primeSize] = 1;
      markerLen = Number(sizeConsumptions[primeSize] || 0.50);
    }
  }

  // Fabric required for target lay
  const fabricReqTotal = markerLen * targetLay;

  // Find pattern groups that can fulfill fabricReqTotal
  const validGroups = Object.values(patternGroups).filter(g => g.totalYards >= fabricReqTotal);

  let selectedGroup: { patternName: string, rolls: any[], totalYards: number };
  if (validGroups.length > 0) {
    validGroups.sort((a, b) => b.totalYards - a.totalYards);
    selectedGroup = validGroups[0];
  } else {
    const allGroupsSorted = Object.values(patternGroups).sort((a, b) => b.totalYards - a.totalYards);
    selectedGroup = allGroupsSorted[0] || { patternName: "Plain", rolls: [], totalYards: 0 };
  }

  // Prioritize long rolls to minimize splits/joints
  const candidateRolls = [...selectedGroup.rolls];
  candidateRolls.sort((a, b) => (b.currentYards || 0) - (a.currentYards || 0));

  const plannedRollIds: string[] = [];
  let currentAccumYards = 0;
  for (const r of candidateRolls) {
    plannedRollIds.push(r.id);
    currentAccumYards += r.currentYards || 0;
    if (currentAccumYards >= fabricReqTotal) {
      break;
    }
  }

  if (plannedRollIds.length === 0 && candidateRolls.length > 0) {
    plannedRollIds.push(candidateRolls[0].id);
  }

  return {
    selectedRollIds: plannedRollIds,
    markerRatio: finalRatio,
    layCount: targetLay,
    reasoning: `Selected ONLY pattern category [${selectedGroup.patternName}] because ${
      validGroups.length > 0 
        ? `its existing fabric (${selectedGroup.totalYards.toFixed(1)} YDS) is sufficient to allow ${targetLay} layers within the ${maxTableLimit} YDS table limit (requires ${fabricReqTotal.toFixed(1)} YDS).`
        : `no other single pattern could handle the full ${targetLay} layers (requires ${fabricReqTotal.toFixed(1)} YDS). Selected pattern [${selectedGroup.patternName}] with ${selectedGroup.totalYards.toFixed(1)} available YDS.`
    }`
  };
}

/**
 * Generate Planner Suggestion using Gemini AI with fallback to mathematical optimization
 */
export async function generatePlannerSuggestion(body: any): Promise<any> {
  const { order, availableRolls, plannedPerSize, remainingQty, layCount, tableLength } = body;

  const parsedLayCount = Number(layCount) || 20;
  const parsedTableLength = Number(tableLength) || 17.0;

  // Single pattern group selection
  const patternGroups: Record<string, { patternName: string, rolls: any[], totalYards: number }> = {};
  for (const r of availableRolls) {
    const rawPattern = r.pattern || "Plain";
    const key = rawPattern.trim().toUpperCase();
    if (!patternGroups[key]) {
      patternGroups[key] = {
        patternName: rawPattern,
        rolls: [],
        totalYards: 0
      };
    }
    patternGroups[key].rolls.push(r);
    patternGroups[key].totalYards += r.currentYards || 0;
  }

  const estimatedMarkerLen = 8.0;
  const requiredFabricEstimate = estimatedMarkerLen * parsedLayCount;

  const validGroups = Object.values(patternGroups).filter(g => g.totalYards >= requiredFabricEstimate);
  let selectedGroup: { patternName: string, rolls: any[], totalYards: number };
  if (validGroups.length > 0) {
    validGroups.sort((a, b) => b.totalYards - a.totalYards);
    selectedGroup = validGroups[0];
  } else {
    const allGroupsSorted = Object.values(patternGroups).sort((a, b) => b.totalYards - a.totalYards);
    selectedGroup = allGroupsSorted[0] || { patternName: "Plain", rolls: [], totalYards: 0 };
  }

  const filteredAvailableRolls = selectedGroup.rolls;

  if (ai) {
    try {
      const systemInstruction = `
        You are an expert Garment Production Planner. 
        Your task is to analyze an order and its associated fabric rolls to suggest the most OPTIMAL cut plan.
        
        The goal is to:
        1. Minimize fabric wastage.
        2. Meet the target quantity as efficiently as possible.
        3. CRITICAL: You MUST choose rolls that have the exact same pattern category (all matches the pattern group: ${selectedGroup.patternName}).
        4. Verify that the combined fabric yardage of the chosen rolls is enough to support the required lay count for the table limit (Fabric required = Marker Length * Lay Count <= Sum of selected roll yardages).
        5. Respect physical constraints:
           - Maximum table width is 65 inches.
           - Marker Length should ideally be under ${parsedTableLength} yards (the table length limit).
 
        Return a JSON object with:
        - selectedRollIds: string[] (IDs of the rolls to pick, which MUST belong to the pattern: ${selectedGroup.patternName})
        - markerRatio: Record<string, number> (The quantity per size in the marker)
        - layCount: number (Total layers of fabric to spread, set this to ${parsedLayCount})
        - reasoning: string (Explanation of why this plan was chosen, mentioning the pattern group: ${selectedGroup.patternName})
      `;

      const prompt = `
        Order Information:
        - Style: ${order.styleCode}
        - Total Target Quantity: ${order.totalPieces} pcs
        - Remaining Quantity Needed: ${remainingQty} pcs
        - Size Breakdown: ${JSON.stringify(order.sizeBreakdown)}
        - Size Consumption (Yards per piece): ${JSON.stringify(order.sizeConsumption || {})}
        - Already Planned per Size: ${JSON.stringify(plannedPerSize)}
        - Required Table Length Limit: ${parsedTableLength} yards
        - Target Lay Count requested: ${parsedLayCount}
        
        Available Fabric Rolls (FILTERED TO ONLY PATTERN GROUP [${selectedGroup.patternName}]):
        ${JSON.stringify(filteredAvailableRolls.map((r: any) => ({
          id: r.id,
          rollNumber: r.rollNumber,
          pattern: r.pattern || 'Plain',
          shade: r.shade,
          width: r.width,
          currentYards: r.currentYards
        })))}
      `;

      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              selectedRollIds: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'The IDs of the rolls that will be used for this plan'
              },
              markerRatio: {
                type: Type.OBJECT,
                description: 'Quantities of each size in the marker layout'
              },
              layCount: {
                type: Type.INTEGER,
                description: 'Number of plies/lays to spread'
              },
              reasoning: {
                type: Type.STRING,
                description: 'Short explanation of why this plan was chosen'
              }
            },
            required: ['selectedRollIds', 'markerRatio', 'layCount', 'reasoning']
          }
        }
      });

      if (response.text) {
        const parsed = JSON.parse(response.text);
        // Validate returned rolls
        const validIds = new Set(filteredAvailableRolls.map((r: any) => r.id));
        parsed.selectedRollIds = (parsed.selectedRollIds || []).filter((id: string) => validIds.has(id));
        if (parsed.selectedRollIds.length > 0) {
          return parsed;
        }
      }
    } catch (err) {
      console.warn("[Planner AI] Gemini generation error, falling back to math optimizer:", err);
    }
  }

  // Mathematical fallback
  return calculateOptimalLayoutPlan(
    order,
    availableRolls,
    plannedPerSize,
    remainingQty,
    parsedLayCount,
    parsedTableLength
  );
}
