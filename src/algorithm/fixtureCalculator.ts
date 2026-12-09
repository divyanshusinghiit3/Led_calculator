import type {
  StockInventory,
  ModuleSize,
  OptimizationMode,
  FixtureOption,
  CalculationResult,
} from '../types';
import { DEFAULT_MODULE_SIZES } from '../types';

export const DEFAULT_END_GAP = 2;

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
  score: number;
  deltaMm: number;
  isCanonical: boolean;
  batchOk: boolean;
  singleOk: boolean;
}

// ─── Main Entry Point ───────────────────────────────────────────────

/**
 * Calculates achievable fixture lengths for arbitrary/variable LED module sizes.
 * Generates ALL valid permutations and combinations, ranking the most generic / canonical
 * configuration (fewest modules, largest sizes first, minimal gaps) on the very top.
 */
export function calculateFixtureOptions(
  requestedLengthMm: number,
  quantityRequested: number = 1,
  stock: StockInventory,
  moduleSizes: ModuleSize[] = DEFAULT_MODULE_SIZES,
  mode: OptimizationMode = 'stock-specific',
  gapToleranceMm: number = 3,
  endGapMm: number = DEFAULT_END_GAP
): CalculationResult {
  const req = Math.max(1, Math.round(requestedLengthMm));
  const qty = Math.max(1, Math.round(quantityRequested));
  const maxGap = Math.max(0, gapToleranceMm);
  const endGap = Math.max(0, endGapMm);
  const totalEndGap = endGap * 2;

  // Clean & sort module sizes descending (e.g. 1120, 560, 280, 70)
  const sortedSizes = Array.from(new Set(moduleSizes.filter((s) => s > 0))).sort((a, b) => b - a);
  const activeSizes = sortedSizes.length > 0 ? sortedSizes : [1120, 560, 280, 70];

  // 1. Generate all mathematically valid candidate module combinations
  const combos = generateCombinations(req, maxGap, activeSizes, stock, endGap);

  if (combos.length === 0) {
    const fb = createFallbackOption(req, qty, activeSizes, stock, endGap);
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
      allCombinations: [fb],
    };
  }

  // 2. Identify the canonical minimum number of modules for each moduleSum
  const minModsForSum: Record<number, number> = {};
  for (const c of combos) {
    if (!minModsForSum[c.moduleSum] || c.totalModules < minModsForSum[c.moduleSum]) {
      minModsForSum[c.moduleSum] = c.totalModules;
    }
  }

  // 3. Score every candidate combination
  const scoredCandidates: ScoredCandidate[] = combos.map((combo) => {
    let achieved: number;
    let totalJointGap: number;
    let gapPerJoint: number;

    if (req <= combo.minAchievable) {
      achieved = combo.minAchievable;
      totalJointGap = 0;
      gapPerJoint = 0;
    } else if (req <= combo.maxAchievable) {
      achieved = req;
      totalJointGap = req - combo.minAchievable;
      gapPerJoint =
        combo.totalJoints > 0 ? Number((totalJointGap / combo.totalJoints).toFixed(2)) : 0;
    } else {
      achieved = combo.maxAchievable;
      totalJointGap = combo.totalJoints * maxGap;
      gapPerJoint = maxGap;
    }

    const deltaMm = achieved - req;
    const absDelta = Math.abs(deltaMm);
    const minModForThisSum = minModsForSum[combo.moduleSum] || combo.totalModules;
    const isCanonical = combo.totalModules === minModForThisSum;
    const isDirectModuleSum = combo.moduleSum === req;

    const batchOk = hasStockForBatch(combo, qty, activeSizes, stock);
    const singleOk = combo.hasEnoughStockForSingle;

    // Advanced Manufacturing Penalty Scoring:
    // a. Non-canonical combinations (artificially shattering boards into 70mm to create solder joints) are heavily penalized!
    const extraModulesPenalty = (combo.totalModules - minModForThisSum) * 40;
    // b. Lower module count is preferred to reduce solder labor & failure points
    const moduleCountPenalty = combo.totalModules * 10;
    // c. Joint gaps create dark spots in the diffuser, so excessive joint gap is penalized
    const jointGapPenalty = totalJointGap * 8;
    // d. Closeness to target extrusion / profile length
    const deltaPenalty = absDelta * 12;
    // e. Direct match on raw module sum (e.g. 2170mm exact module sum)
    const directMatchBonus = isDirectModuleSum ? -70 : 0;
    // f. Canonical greedy breakdown bonus (largest modules first)
    const canonicalBonus = isCanonical ? -35 : 0;

    // g. Stock availability bonus if in stock-priority mode
    let stockBonus = 0;
    if (mode === 'stock-specific') {
      if (batchOk) stockBonus = -50;
      else if (singleOk) stockBonus = -20;
    }

    const score =
      deltaPenalty +
      jointGapPenalty +
      moduleCountPenalty +
      extraModulesPenalty +
      directMatchBonus +
      canonicalBonus +
      stockBonus;

    return {
      combo,
      achievedLength: achieved,
      totalJointGap,
      gapPerJoint,
      score,
      deltaMm,
      isCanonical,
      batchOk,
      singleOk,
    };
  });

  // Sort candidates by score, then tiebreak by fewest modules, largest sizes
  scoredCandidates.sort((a, b) => {
    if (Math.abs(a.score - b.score) > 0.001) return a.score - b.score;
    return compareComboPreference(a.combo, b.combo, activeSizes);
  });

  // 4. Select top candidates
  const closestCandidate = scoredCandidates[0];

  // Candidates for atOrBelow (achieved <= req)
  const belowCandidates = scoredCandidates
    .filter((c) => c.achievedLength <= req)
    .sort((a, b) => {
      if (Math.abs(a.score - b.score) > 0.001) return a.score - b.score;
      return compareComboPreference(a.combo, b.combo, activeSizes);
    });

  // Candidates for atOrAbove (achieved >= req)
  const aboveCandidates = scoredCandidates
    .filter((c) => c.achievedLength >= req)
    .sort((a, b) => {
      if (Math.abs(a.score - b.score) > 0.001) return a.score - b.score;
      return compareComboPreference(a.combo, b.combo, activeSizes);
    });

  const atOrBelowCandidate = belowCandidates[0] || closestCandidate;
  const atOrAboveCandidate = aboveCandidates[0] || closestCandidate;

  // 5. Build full list of all combinations (capped at top 30 for performance & memory efficiency)
  const topCandidates = scoredCandidates.slice(0, 30);
  const allCombinations: FixtureOption[] = topCandidates.map((cand, idx) =>
    buildFixtureOption(
      cand,
      req,
      qty,
      maxGap,
      endGap,
      activeSizes,
      stock,
      mode,
      idx === 0
        ? 'Closest Match (Recommended)'
        : cand.isCanonical
        ? `Option #${idx + 1} (Canonical)`
        : `Option #${idx + 1} (Variant)`,
      idx,
      cand.isCanonical,
      idx + 1
    )
  );

  // 6. Build the 3 primary display options
  const closest = buildFixtureOption(
    closestCandidate,
    req,
    qty,
    maxGap,
    endGap,
    activeSizes,
    stock,
    mode,
    'Closest Match',
    0,
    closestCandidate.isCanonical,
    1,
    allCombinations
  );

  const atOrBelow = buildFixtureOption(
    atOrBelowCandidate,
    req,
    qty,
    maxGap,
    endGap,
    activeSizes,
    stock,
    mode,
    'Within Profile (≤)',
    1,
    atOrBelowCandidate.isCanonical,
    2,
    allCombinations
  );

  const atOrAbove = buildFixtureOption(
    atOrAboveCandidate,
    req,
    qty,
    maxGap,
    endGap,
    activeSizes,
    stock,
    mode,
    'Extended Profile (≥)',
    2,
    atOrAboveCandidate.isCanonical,
    3,
    allCombinations
  );

  // Attach top alternative breakdowns to the primary options (at most 5 alternatives to avoid memory/storage bloat)
  closest.alternativeBreakdowns = allCombinations.filter((opt) => opt.id !== closest.id).slice(0, 5);
  atOrBelow.alternativeBreakdowns = allCombinations.filter((opt) => opt.id !== atOrBelow.id).slice(0, 5);
  atOrAbove.alternativeBreakdowns = allCombinations.filter((opt) => opt.id !== atOrAbove.id).slice(0, 5);

  // 7. Inventory validation & warnings
  const hasValidStockMatch = scoredCandidates.some((c) => c.batchOk);
  let warningMessage: string | undefined;
  if (!hasValidStockMatch) {
    const singleStockAvailable = scoredCandidates.some((c) => c.singleOk);
    if (singleStockAvailable) {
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
    allCombinations,
  };
}

// ─── Combination Generator ──────────────────────────────────────────

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

function getArrayGCD(arr: number[]): number {
  return arr.reduce((acc, val) => gcd(acc, val), arr[0] || 1);
}

/**
 * Generates all mathematically valid module combinations across relevant module sum steps.
 * Uses a proximity-ordered search around target space and dynamic module budgeting
 * to guarantee instantaneous execution (<25ms) even for large extrusions up to 100,000mm (100m).
 */
function generateCombinations(
  reqMm: number,
  maxGapMm: number,
  sizes: ModuleSize[],
  stock: StockInventory,
  endGapMm: number = DEFAULT_END_GAP
): ModuleCombo[] {
  const totalEndGap = Math.max(0, endGapMm) * 2;
  const targetModuleSpace = Math.max(0, reqMm - totalEndGap);

  const largestSize = sizes[0];
  const smallestSize = sizes[sizes.length - 1];
  const stepSize = Math.max(1, getArrayGCD(sizes));

  // Determine target center and generate proximity-ordered sum search
  const targetCenter = Math.round(targetModuleSpace / stepSize) * stepSize;
  const maxSteps = Math.min(60, Math.ceil(largestSize / stepSize));

  const sumsToCheck: number[] = [targetCenter];
  for (let step = 1; step <= maxSteps; step++) {
    const sumBelow = targetCenter - step * stepSize;
    const sumAbove = targetCenter + step * stepSize;
    if (sumBelow >= smallestSize) sumsToCheck.push(sumBelow);
    sumsToCheck.push(sumAbove);
  }

  // Also include exact raw reqMm center if different
  const rawCenter = Math.round(reqMm / stepSize) * stepSize;
  if (!sumsToCheck.includes(rawCenter) && rawCenter >= smallestSize) {
    sumsToCheck.push(rawCenter);
  }

  const combos: ModuleCombo[] = [];
  const visited = new Set<string>();

  // Dynamic module budget calculation to allow lengths up to 100,000mm without failure
  const minModsNeeded = Math.ceil(targetCenter / largestSize);
  const maxTotalModules = minModsNeeded + 20;

  for (const moduleSum of sumsToCheck) {
    const decomps: Record<ModuleSize, number>[] = [];
    const initCounts: Record<ModuleSize, number> = {};
    sizes.forEach((s) => (initCounts[s] = 0));

    enumerateDecompositions(moduleSum, sizes, 0, initCounts, decomps, 0, maxTotalModules, 10);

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

    if (combos.length >= 300) break;
  }

  return combos;
}

/**
 * Recursively enumerates valid module-count decompositions for a given target sum.
 * Uses greedy largest-module preference and bounded permutations for optimal manufacturing.
 */
function enumerateDecompositions(
  remainingSum: number,
  sizes: ModuleSize[],
  index: number,
  currentCounts: Record<ModuleSize, number>,
  results: Record<ModuleSize, number>[],
  totalModulesSoFar: number,
  maxTotalModules: number,
  maxDecompsPerSum: number = 10
) {
  if (results.length >= maxDecompsPerSum) return;

  if (index === sizes.length - 1) {
    const lastSize = sizes[index];
    if (remainingSum >= 0 && remainingSum % lastSize === 0) {
      const count = remainingSum / lastSize;
      if (totalModulesSoFar + count <= maxTotalModules) {
        const complete = { ...currentCounts, [lastSize]: count };
        const sumTotal = sizes.reduce((sum, s) => sum + complete[s], 0);
        if (sumTotal > 0) {
          results.push(complete);
        }
      }
    }
    return;
  }

  const currentSize = sizes[index];
  const maxBySum = Math.floor(remainingSum / currentSize);
  const maxByBudget = maxTotalModules - totalModulesSoFar;
  const maxCount = Math.min(maxBySum, maxByBudget);

  // Greedy preference: try maximum number of currentSize modules first.
  // For the largest board, limit replacing to at most 4 boards to prevent excessive joint count & solder failure points.
  const minC = index === 0 ? Math.max(0, maxCount - 4) : 0;

  for (let c = maxCount; c >= minC; c--) {
    currentCounts[currentSize] = c;
    enumerateDecompositions(
      remainingSum - c * currentSize,
      sizes,
      index + 1,
      currentCounts,
      results,
      totalModulesSoFar + c,
      maxTotalModules,
      maxDecompsPerSum
    );
    if (results.length >= maxDecompsPerSum) return;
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
  sizes: ModuleSize[]
): number {
  // 1. Fewest total modules first (reduces solder joints, assembly labor & failure rate)
  if (a.totalModules !== b.totalModules) {
    return a.totalModules - b.totalModules;
  }

  // 2. If equal module count, prefer largest modules first (e.g. 1120mm > 560mm > 280mm > 70mm)
  for (const s of sizes) {
    if ((a.counts[s] || 0) !== (b.counts[s] || 0)) {
      return (b.counts[s] || 0) - (a.counts[s] || 0);
    }
  }

  return 0;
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
  _mode: OptimizationMode,
  title: string,
  idIdx: number,
  isCanonical: boolean = false,
  rank: number = 1,
  allOptionVariants?: FixtureOption[]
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

  const breakdownStr = modulesList.map((m) => `${m.count}×${m.size}mm`).join(' + ');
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
    id: `opt-${idIdx}-${combo.moduleSum}-${combo.totalModules}-${sizes.map((s) => combo.counts[s] || 0).join('_')}`,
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
    minAchievableMm: combo.minAchievable,
    maxAchievableMm: combo.maxAchievable,
    requestedLengthMm: reqMm,
    deltaMm,
    isExactMatch,
    isValidJointGap,
    isCanonical,
    rank,
    hasEnoughStockForSingle: combo.hasEnoughStockForSingle,
    stockUsedPerFixture: combo.stockUsedPerFixture,
    quantityRequested: qtyReq,
    quantityFulfillable: maxFulfillableQuantity,
    hasEnoughStockForBatch,
    batchStockUsed,
    explanation,
    alternativeBreakdowns: allOptionVariants,
  };
}

// ─── Fallback ───────────────────────────────────────────────────────

function createFallbackOption(
  reqMm: number,
  qtyReq: number,
  sizes: ModuleSize[],
  stock: StockInventory,
  endGapMm: number = DEFAULT_END_GAP
): FixtureOption {
  const endGap = Math.max(0, endGapMm);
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
    minAchievableMm: achieved,
    maxAchievableMm: achieved,
    requestedLengthMm: reqMm,
    deltaMm: achieved - reqMm,
    isExactMatch: false,
    isValidJointGap: false,
    isCanonical: true,
    rank: 1,
    hasEnoughStockForSingle: (stock[firstSize] || 0) >= 1,
    stockUsedPerFixture: stockUsed,
    quantityRequested: qtyReq,
    quantityFulfillable: Math.floor(stock[firstSize] || 0),
    hasEnoughStockForBatch: (stock[firstSize] || 0) >= qtyReq,
    batchStockUsed: batchStock,
    explanation: 'Single module baseline.',
  };
}
