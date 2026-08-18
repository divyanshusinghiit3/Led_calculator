import type {
  StockInventory,
  ModuleSize,
  OptimizationMode,
  FixtureOption,
  CalculationResult,
} from '../types';
import { DEFAULT_MODULE_SIZES } from '../types';

const FIXED_END_GAP = 2;

// ─── Internal Types ─────────────────────────────────────────────────

interface ModuleCombo {
  counts: Record<ModuleSize, number>;
  totalModules: number;
  totalJoints: number; // totalModules - 1
  moduleSum: number; // raw sum of module lengths (no gaps)
  minAchievable: number; // moduleSum + 2×endGap + 0 joint gap
  maxAchievable: number; // moduleSum + 2×endGap + joints × maxGapPerJoint
  hasEnoughStockForSingle: boolean;
  stockUsedPerFixture: StockInventory;
}

interface ScoredCandidate {
  combo: ModuleCombo;
  achievedLength: number;
  totalJointGap: number;
  gapPerJoint: number;
}

// ─── Main Entry Point ───────────────────────────────────────────────

/**
 * Calculates achievable fixture lengths for arbitrary/variable LED module sizes.
 */
export function calculateFixtureOptions(
  requestedLengthMm: number,
  quantityRequested: number = 1,
  stock: StockInventory,
  moduleSizes: ModuleSize[] = DEFAULT_MODULE_SIZES,
  mode: OptimizationMode = 'stock-specific',
  gapToleranceMm: number = 3,
  _endGapMm: number = FIXED_END_GAP
): CalculationResult {
  const req = Math.max(1, Math.round(requestedLengthMm));
  const qty = Math.max(1, Math.round(quantityRequested));
  const maxGap = Math.max(0, gapToleranceMm);
  const endGap = FIXED_END_GAP;
  const totalEndGap = endGap * 2;

  // Clean & sort module sizes descending
  const sortedSizes = Array.from(new Set(moduleSizes.filter((s) => s > 0))).sort((a, b) => b - a);
  const activeSizes = sortedSizes.length > 0 ? sortedSizes : [1120, 560, 280, 70];

  // 1. Generate candidate module combinations
  const combos = generateCombinations(req, maxGap, activeSizes, stock);

  if (combos.length === 0) {
    const fb = createFallbackOption(req, qty, activeSizes, stock);
    return {
      requestedLengthMm: req,
      quantityRequested: qty,
      mode,
      gapToleranceMm: maxGap,
      endGapMm: endGap,
      totalEndGapMm: totalEndGap,
      closest: fb,
      atOrBelow: fb,
      atOrAbove: fb,
      hasValidStockMatch: false,
      warningMessage: 'No valid module combinations found.',
    };
  }

  // 2. Evaluate candidate pool
  const pool = combos;
  const batchOk = combos.filter((c) => hasStockForBatch(c, qty, activeSizes, stock));
  const singleOk = combos.filter((c) => c.hasEnoughStockForSingle);

  // 3. Find "atOrBelow" — highest achievable length ≤ request
  const belowCandidates: ScoredCandidate[] = [];
  for (const combo of pool) {
    if (combo.minAchievable <= req) {
      let achieved: number;
      let totalJointGap: number;

      if (combo.maxAchievable <= req) {
        achieved = combo.maxAchievable;
        totalJointGap = combo.totalJoints * maxGap;
      } else {
        achieved = req;
        totalJointGap = req - combo.minAchievable;
      }

      const gapPerJoint =
        combo.totalJoints > 0
          ? Number((totalJointGap / combo.totalJoints).toFixed(2))
          : 0;
      belowCandidates.push({ combo, achievedLength: achieved, totalJointGap, gapPerJoint });
    }
  }

  belowCandidates.sort((a, b) => {
    if (a.achievedLength !== b.achievedLength) return b.achievedLength - a.achievedLength;
    return compareComboPreference(a.combo, b.combo, activeSizes, mode);
  });

  // 4. Find "atOrAbove" — lowest achievable length ≥ request
  const aboveCandidates: ScoredCandidate[] = [];
  for (const combo of pool) {
    if (combo.maxAchievable >= req) {
      let achieved: number;
      let totalJointGap: number;

      if (combo.minAchievable >= req) {
        achieved = combo.minAchievable;
        totalJointGap = 0;
      } else {
        achieved = req;
        totalJointGap = req - combo.minAchievable;
      }

      const gapPerJoint =
        combo.totalJoints > 0
          ? Number((totalJointGap / combo.totalJoints).toFixed(2))
          : 0;
      aboveCandidates.push({ combo, achievedLength: achieved, totalJointGap, gapPerJoint });
    }
  }

  aboveCandidates.sort((a, b) => {
    if (a.achievedLength !== b.achievedLength) return a.achievedLength - b.achievedLength;
    return compareComboPreference(a.combo, b.combo, activeSizes, mode);
  });

  // 5. Best picks
  const bestBelow = belowCandidates[0] || null;
  const bestAbove = aboveCandidates[0] || null;

  const atOrBelowData = bestBelow || bestAbove!;
  const atOrAboveData = bestAbove || bestBelow!;

  // 6. Closest pick
  const distBelow = bestBelow ? Math.abs(bestBelow.achievedLength - req) : Infinity;
  const distAbove = bestAbove ? Math.abs(bestAbove.achievedLength - req) : Infinity;
  const closestData = distBelow <= distAbove ? atOrBelowData : atOrAboveData;

  // 7. Build FixtureOption objects
  const closest = buildFixtureOption(
    closestData,
    req,
    qty,
    maxGap,
    endGap,
    activeSizes,
    stock,
    mode,
    'Closest Match',
    0,
    combos
  );
  const atOrBelow = buildFixtureOption(
    atOrBelowData,
    req,
    qty,
    maxGap,
    endGap,
    activeSizes,
    stock,
    mode,
    'Within Profile (≤)',
    1,
    combos
  );
  const atOrAbove = buildFixtureOption(
    atOrAboveData,
    req,
    qty,
    maxGap,
    endGap,
    activeSizes,
    stock,
    mode,
    'Extended Profile (≥)',
    2,
    combos
  );

  // 8. Warning messages
  const hasValidStockMatch = batchOk.length > 0;
  let warningMessage: string | undefined;
  if (!hasValidStockMatch) {
    if (singleOk.length > 0) {
      warningMessage = `Stock can fulfill up to ${closest.quantityFulfillable} of ${qty} requested fixture(s).`;
    } else {
      warningMessage = 'Insufficient inventory. Showing theoretical breakdowns.';
    }
  }

  return {
    requestedLengthMm: req,
    quantityRequested: qty,
    mode,
    gapToleranceMm: maxGap,
    endGapMm: endGap,
    totalEndGapMm: totalEndGap,
    closest,
    atOrBelow,
    atOrAbove,
    hasValidStockMatch,
    warningMessage,
  };
}

// ─── Combination Generator ──────────────────────────────────────────

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

function getArrayGCD(arr: number[]): number {
  return arr.reduce((acc, val) => gcd(acc, val), arr[0] || 1);
}

function generateCombinations(
  reqMm: number,
  maxGapMm: number,
  sizes: ModuleSize[],
  stock: StockInventory
): ModuleCombo[] {
  const totalEndGap = FIXED_END_GAP * 2;
  const targetModuleSpace = Math.max(0, reqMm - totalEndGap);

  const largestSize = sizes[0];
  const smallestSize = sizes[sizes.length - 1];
  const stepSize = Math.max(1, getArrayGCD(sizes));

  const combos: ModuleCombo[] = [];
  const visited = new Set<string>();

  const searchMin = Math.max(smallestSize, targetModuleSpace - largestSize);
  const searchMax = targetModuleSpace + largestSize;

  const startSum = Math.max(smallestSize, Math.ceil(searchMin / stepSize) * stepSize);
  const endSumVal = Math.floor(searchMax / stepSize) * stepSize;

  for (let moduleSum = startSum; moduleSum <= endSumVal; moduleSum += stepSize) {
    const decomps: Record<ModuleSize, number>[] = [];
    const initCounts: Record<ModuleSize, number> = {};
    sizes.forEach((s) => (initCounts[s] = 0));

    enumerateDecompositions(moduleSum, sizes, 0, initCounts, decomps);

    for (const counts of decomps) {
      const key = sizes.map((s) => `${s}:${counts[s] || 0}`).join('-');
      if (visited.has(key)) continue;
      visited.add(key);

      const totalModules = sizes.reduce((sum, s) => sum + (counts[s] || 0), 0);
      if (totalModules === 0) continue;

      const totalJoints = totalModules - 1;
      const minAchievable = moduleSum + totalEndGap;
      const maxAchievable = moduleSum + totalEndGap + totalJoints * maxGapMm;

      let hasEnoughStockForSingle = true;
      for (const s of sizes) {
        if ((counts[s] || 0) > (stock[s] || 0)) {
          hasEnoughStockForSingle = false;
          break;
        }
      }

      combos.push({
        counts: { ...counts },
        totalModules,
        totalJoints,
        moduleSum,
        minAchievable,
        maxAchievable,
        hasEnoughStockForSingle,
        stockUsedPerFixture: { ...counts },
      });
    }
  }

  return combos;
}

function enumerateDecompositions(
  remainingSum: number,
  sizes: ModuleSize[],
  index: number,
  currentCounts: Record<ModuleSize, number>,
  results: Record<ModuleSize, number>[]
) {
  if (index === sizes.length - 1) {
    const lastSize = sizes[index];
    if (remainingSum >= 0 && remainingSum % lastSize === 0) {
      const count = remainingSum / lastSize;
      const complete = { ...currentCounts, [lastSize]: count };
      const sumTotal = sizes.reduce((sum, s) => sum + complete[s], 0);
      if (sumTotal > 0) {
        results.push(complete);
      }
    }
    return;
  }

  const currentSize = sizes[index];
  const maxCount = Math.floor(remainingSum / currentSize);

  for (let c = maxCount; c >= 0; c--) {
    currentCounts[currentSize] = c;
    enumerateDecompositions(
      remainingSum - c * currentSize,
      sizes,
      index + 1,
      currentCounts,
      results
    );
    if (results.length > 600) return; // safety boundary
  }
}

function hasStockForBatch(
  combo: ModuleCombo,
  qty: number,
  sizes: ModuleSize[],
  stock: StockInventory
): boolean {
  for (const s of sizes) {
    if ((combo.counts[s] || 0) * qty > (stock[s] || 0)) {
      return false;
    }
  }
  return true;
}

function compareComboPreference(
  a: ModuleCombo,
  b: ModuleCombo,
  sizes: ModuleSize[],
  mode: OptimizationMode
): number {
  if (mode === 'stock-specific') {
    // Prefer larger modules in order of sizes array
    for (const s of sizes) {
      if ((a.counts[s] || 0) !== (b.counts[s] || 0)) {
        return (b.counts[s] || 0) - (a.counts[s] || 0);
      }
    }
    return a.totalModules - b.totalModules;
  } else {
    // Client-specific: fewer total modules first
    if (a.totalModules !== b.totalModules) {
      return a.totalModules - b.totalModules;
    }
    for (const s of sizes) {
      if ((a.counts[s] || 0) !== (b.counts[s] || 0)) {
        return (b.counts[s] || 0) - (a.counts[s] || 0);
      }
    }
    return 0;
  }
}

// ─── FixtureOption Builder ──────────────────────────────────────────

function buildFixtureOption(
  candidate: ScoredCandidate,
  reqMm: number,
  qtyReq: number,
  maxGapMm: number,
  endGapMm: number,
  sizes: ModuleSize[],
  stock: StockInventory,
  mode: OptimizationMode,
  title: string,
  idIdx: number,
  allCombos?: ModuleCombo[]
): FixtureOption {
  const { combo, achievedLength, totalJointGap, gapPerJoint } = candidate;
  const totalEndGapMm = endGapMm * 2;
  const deltaMm = achievedLength - reqMm;
  const isExactMatch = deltaMm === 0;
  const isValidJointGap = combo.totalJoints === 0 || gapPerJoint <= maxGapMm;

  // Active modules list
  const modulesList: { size: ModuleSize; count: number }[] = [];
  for (const size of sizes) {
    if ((combo.counts[size] || 0) > 0) {
      modulesList.push({ size, count: combo.counts[size] });
    }
  }

  // Batch stock calculations
  const batchStockUsed: StockInventory = {};
  for (const size of sizes) {
    batchStockUsed[size] = (combo.counts[size] || 0) * qtyReq;
  }

  let hasEnoughStockForBatch = true;
  let maxFulfillableQuantity = qtyReq;

  for (const sz of sizes) {
    const neededPerUnit = combo.counts[sz] || 0;
    const available = stock[sz] || 0;
    if (neededPerUnit * qtyReq > available) {
      hasEnoughStockForBatch = false;
    }
    if (neededPerUnit > 0) {
      const possible = Math.floor(available / neededPerUnit);
      if (possible < maxFulfillableQuantity) {
        maxFulfillableQuantity = possible;
      }
    }
  }

  // Find alternative module breakdowns
  const altOptions: FixtureOption[] = [];
  if (allCombos && allCombos.length > 0) {
    const matchingCombos = allCombos.filter((c) => {
      if (c.moduleSum !== combo.moduleSum) return false;
      return sizes.some((s) => (c.counts[s] || 0) !== (combo.counts[s] || 0));
    });

    for (let i = 0; i < matchingCombos.length; i++) {
      const altCombo = matchingCombos[i];
      let altAchieved = achievedLength;
      let altTotalJointGap = totalJointGap;
      let altGapPerJoint = gapPerJoint;

      if (altCombo.totalJoints > 0) {
        const gapNeeded = achievedLength - altCombo.minAchievable;
        if (gapNeeded >= 0 && gapNeeded <= altCombo.totalJoints * maxGapMm) {
          altTotalJointGap = gapNeeded;
          altGapPerJoint = Number((gapNeeded / altCombo.totalJoints).toFixed(2));
        } else if (achievedLength <= altCombo.minAchievable) {
          altAchieved = altCombo.minAchievable;
          altTotalJointGap = 0;
          altGapPerJoint = 0;
        } else {
          altAchieved = altCombo.maxAchievable;
          altTotalJointGap = altCombo.totalJoints * maxGapMm;
          altGapPerJoint = maxGapMm;
        }
      } else {
        altAchieved = altCombo.minAchievable;
        altTotalJointGap = 0;
        altGapPerJoint = 0;
      }

      const altCandidate: ScoredCandidate = {
        combo: altCombo,
        achievedLength: altAchieved,
        totalJointGap: altTotalJointGap,
        gapPerJoint: altGapPerJoint,
      };

      altOptions.push(
        buildFixtureOption(
          altCandidate,
          reqMm,
          qtyReq,
          maxGapMm,
          endGapMm,
          sizes,
          stock,
          mode,
          `${title} (Variant)`,
          idIdx * 100 + i + 1
        )
      );
    }
  }

  // Sort alternatives
  altOptions.sort((a, b) => {
    if (a.hasEnoughStockForBatch !== b.hasEnoughStockForBatch) {
      return a.hasEnoughStockForBatch ? -1 : 1;
    }
    if (a.quantityFulfillable !== b.quantityFulfillable) {
      return b.quantityFulfillable - a.quantityFulfillable;
    }
    return a.totalModulesCount - b.totalModulesCount;
  });

  const breakdownStr = modulesList.map((m) => `${m.count}×${m.size}mm`).join(', ');
  const endGapText = `2×${endGapMm}mm end gaps`;

  let explanation = '';
  if (isExactMatch && totalJointGap === 0) {
    explanation = `${breakdownStr} + ${endGapText} = ${achievedLength}mm exact match.`;
  } else if (isExactMatch && totalJointGap > 0) {
    explanation = `${breakdownStr} + ${endGapText} + ${totalJointGap}mm joint gap (${gapPerJoint}mm/jt) = ${achievedLength}mm.`;
  } else if (totalJointGap > 0) {
    explanation = `${breakdownStr} + ${endGapText} + ${totalJointGap}mm joint gap = ${achievedLength}mm.`;
  } else {
    explanation = `${breakdownStr} + ${endGapText} = ${achievedLength}mm.`;
  }

  return {
    id: `opt-${idIdx}-${combo.moduleSum}-${combo.totalModules}`,
    title,
    modules: modulesList,
    totalModulesCount: combo.totalModules,
    totalJointsCount: combo.totalJoints,
    moduleSumMm: combo.moduleSum,
    endGapMm,
    totalEndGapMm,
    totalJointGapMm: totalJointGap,
    totalGapMm: totalJointGap,
    gapPerJointMm: gapPerJoint,
    achievedLengthMm: achievedLength,
    requestedLengthMm: reqMm,
    deltaMm,
    isExactMatch,
    isValidJointGap,
    hasEnoughStockForSingle: combo.hasEnoughStockForSingle,
    stockUsedPerFixture: combo.stockUsedPerFixture,
    quantityRequested: qtyReq,
    quantityFulfillable: maxFulfillableQuantity,
    hasEnoughStockForBatch,
    batchStockUsed,
    explanation,
    alternativeBreakdowns: altOptions.length > 0 ? altOptions : undefined,
  };
}

// ─── Fallback ───────────────────────────────────────────────────────

function createFallbackOption(
  reqMm: number,
  qtyReq: number,
  sizes: ModuleSize[],
  stock: StockInventory
): FixtureOption {
  const endGap = FIXED_END_GAP;
  const totalEndGap = endGap * 2;
  const firstSize = sizes[0] || 1000;
  const achieved = firstSize + totalEndGap;

  const stockUsed: StockInventory = {};
  sizes.forEach((s) => (stockUsed[s] = s === firstSize ? 1 : 0));

  const batchStock: StockInventory = {};
  sizes.forEach((s) => (batchStock[s] = s === firstSize ? qtyReq : 0));

  return {
    id: 'fallback-0',
    title: 'Closest Fit',
    modules: [{ size: firstSize, count: 1 }],
    totalModulesCount: 1,
    totalJointsCount: 0,
    moduleSumMm: firstSize,
    endGapMm: endGap,
    totalEndGapMm: totalEndGap,
    totalJointGapMm: 0,
    totalGapMm: 0,
    gapPerJointMm: 0,
    achievedLengthMm: achieved,
    requestedLengthMm: reqMm,
    deltaMm: achieved - reqMm,
    isExactMatch: false,
    isValidJointGap: false,
    hasEnoughStockForSingle: (stock[firstSize] || 0) >= 1,
    stockUsedPerFixture: stockUsed,
    quantityRequested: qtyReq,
    quantityFulfillable: Math.floor(stock[firstSize] || 0),
    hasEnoughStockForBatch: (stock[firstSize] || 0) >= qtyReq,
    batchStockUsed: batchStock,
    explanation: 'Single module baseline.',
  };
}
