/**
 * src/algorithm/arrangementEngine.ts
 * Pure functions for LED Subpart Cascading, Arrangement, Electrical Topology,
 * Contiguous Group Partitioning for N Drivers, and Runtime Invariants (v5).
 * Preserves v2 module cascade (1120/560/280/70 mm) and genuine joint-gap rules.
 */

import type {
  LedSpec,
  LedFamily,
  ArrangementMode,
  Topology,
  SubpartBOMItem,
  ArrangementResult,
  InventoryOverride,
  CalculationPiece,
  DriverGroupRequirements,
  CalculationTrace,
  BindingPowerConstraint,
  CobCurrentTrace,
  DriveType,
} from '../types';

export interface ArrangementParams {
  spec: LedSpec;
  family?: LedFamily | null;
  targetLengthMm: number;
  electricalLengthMm?: number | null;
  driveLevelW?: number | null; // User-selected W/m or W/piece
  driveLevelPercent?: number | null; // User-selected % of rated
  driveLevelUnit?: 'W/m' | '%';
  maxAllowedPower_W?: number | null; // Optional fixture hard cap (W)
  voltageOverrideV?: number | null; // User-edited supply voltage (overrides datasheet)
  driveTypeOverride?: DriveType | null; // User-edited CC/CV (overrides datasheet)
  override?: InventoryOverride | null;
  roundDownOverrun?: boolean;
  selectedCct?: string;
  availableLeds?: LedSpec[];
  nDrivers?: number; // 1 to 6 (default 1)
}

// ─── COB Operating-Current Rule ─────────────────────────────────────
// I_op = (W_piece / V) x 0.85 power factor, kept at full precision. The
// programmed setpoint is resolved later against the selected driver's own step
// grid, so the fixture current never depends on a fake 50 mA lattice.
export const COB_POWER_FACTOR = 0.85;

/** COB operating current for a nameplate wattage: (W / V) x PF, exact. */
export function cobOperatingCurrentMa(ratedW: number, voltageV: number): number {
  if (!(ratedW > 0) || !(voltageV > 0)) return 0;
  return ((ratedW / voltageV) * 1000) * COB_POWER_FACTOR;
}

/**
 * Resolves CCT-specific part number if known.
 */
export function resolveCctPartNumber(spec: LedSpec, cct: string): string {
  if (!spec.cctVariants || spec.cctVariants.length === 0) {
    return spec.partNumber;
  }
  const match = spec.cctVariants.find((v) => v.cct === cct);
  return match ? match.partNumber : spec.partNumber;
}

export function resolveSubpartPartNumber(
  basePartNumber: string,
  cct: string,
  availableLeds: LedSpec[]
): string {
  const led = availableLeds.find(
    (l) => l.partNumber === basePartNumber || l.partNumber.startsWith(basePartNumber)
  );
  if (!led || !led.cctVariants || led.cctVariants.length === 0) {
    return basePartNumber;
  }
  const match = led.cctVariants.find((v) => v.cct === cct);
  return match ? match.partNumber : basePartNumber;
}

/**
 * Partitions discrete ordered pieces into N contiguous groups minimizing max group current.
 */
export function partitionPiecesIntoNGroups(
  pieces: CalculationPiece[],
  n: number,
  topology: Topology,
  operatingV: number,
  kScale: number,
  pEff: number,
  totalNeedMa: number,
  totalRatedMa: number,
  totalRatedW: number
): DriverGroupRequirements[] {
  if (pieces.length === 0) return [];
  const effectiveN = Math.max(1, Math.min(n, pieces.length));

  // Flatten count > 1 into individual items for contiguous assignment
  const flatPieces: CalculationPiece[] = [];
  pieces.forEach((p) => {
    for (let c = 0; c < p.count; c++) {
      flatPieces.push({ ...p, count: 1 });
    }
  });

  const m = flatPieces.length;
  if (effectiveN === 1 || m <= 1) {
    const totalLen = flatPieces.reduce((acc, p) => acc + p.lengthMm, 0);
    const totalRatedW = flatPieces.reduce((acc, p) => acc + p.ratedW, 0);
    let totalRatedMa = 0;
    let voltage = operatingV;

    if (topology === 'series-add') {
      voltage = flatPieces.reduce((acc, p) => acc + p.ratedV, 0);
      totalRatedMa = Math.min(...flatPieces.map((p) => p.ratedMa));
    } else {
      totalRatedMa = flatPieces.reduce((acc, p) => acc + p.ratedMa, 0);
    }

    const currentNeed = topology === 'series-add'
      ? Math.round((pEff / (voltage || 1)) * 1000.0)
      : totalNeedMa;

    return [{
      groupIndex: 0,
      groupName: 'Group 1',
      pieces: [...flatPieces],
      lengthMm: totalLen,
      voltageV: voltage,
      currentNeed_mA: currentNeed,
      currentRated_mA: totalRatedMa,
      powerNeed_W: pEff,
      powerRated_W: totalRatedW,
    }];
  }

  // Find partition of m items into effectiveN contiguous slices that minimizes max group current
  // For small m (<= 20) and N (<= 6), we search combinations of (N-1) dividers
  let bestDividers: number[] = [];
  let minMaxCurrent = Infinity;

  function evaluateDividers(dividers: number[]) {
    // dividers is array of N-1 indices: [d1, d2, ... d_{N-1}] where 0 <= d1 < d2 < ... < m-1
    // Slice 0: [0 .. d1]
    // Slice 1: [d1+1 .. d2]
    // ...
    // Slice N-1: [d_{N-1}+1 .. m-1]
    const cuts = [-1, ...dividers, m - 1];
    let maxCurrent = 0;
    for (let g = 0; g < cuts.length - 1; g++) {
      const groupItems = flatPieces.slice(cuts[g] + 1, cuts[g + 1] + 1);
      let gCurrent = 0;
      if (topology === 'series-add') {
        const vGroup = groupItems.reduce((acc, p) => acc + p.ratedV, 0);
        const pGroup = pEff * (vGroup / (operatingV || 1));
        gCurrent = Math.round((pGroup / (vGroup || 1)) * 1000.0);
      } else {
        const ratedMaGroup = groupItems.reduce((acc, p) => acc + p.ratedMa, 0);
        gCurrent = Math.round(kScale * ratedMaGroup);
      }
      if (gCurrent > maxCurrent) {
        maxCurrent = gCurrent;
      }
    }
    if (maxCurrent < minMaxCurrent) {
      minMaxCurrent = maxCurrent;
      bestDividers = [...dividers];
    }
  }

  function generateCombinations(start: number, chosen: number[]) {
    if (chosen.length === effectiveN - 1) {
      evaluateDividers(chosen);
      return;
    }
    for (let i = start; i < m - (effectiveN - 1 - chosen.length); i++) {
      chosen.push(i);
      generateCombinations(i + 1, chosen);
      chosen.pop();
    }
  }

  generateCombinations(0, []);

  // Build result groups from bestDividers
  const cuts = [-1, ...bestDividers, m - 1];
  const groups: DriverGroupRequirements[] = [];
  for (let g = 0; g < cuts.length - 1; g++) {
    const groupItems = flatPieces.slice(cuts[g] + 1, cuts[g + 1] + 1);
    const lenGroup = groupItems.reduce((acc, p) => acc + p.lengthMm, 0);
    const ratedWGroup = groupItems.reduce((acc, p) => acc + p.ratedW, 0);
    let vGroup = operatingV;
    let ratedMaGroup = 0;
    let needMaGroup = 0;
    let needWGroup = 0;

    if (topology === 'series-add') {
      vGroup = groupItems.reduce((acc, p) => acc + p.ratedV, 0);
      ratedMaGroup = Math.min(...groupItems.map((p) => p.ratedMa));
      needWGroup = pEff * (vGroup / (operatingV || 1));
      needMaGroup = Math.round((needWGroup / (vGroup || 1)) * 1000.0);
    } else {
      ratedMaGroup = groupItems.reduce((acc, p) => acc + p.ratedMa, 0);
      needMaGroup = Math.round(kScale * ratedMaGroup);
      needWGroup = (vGroup * needMaGroup) / 1000.0;
    }

    // Merge identical pieces in group display
    const mergedPieces: CalculationPiece[] = [];
    groupItems.forEach((gi) => {
      const existing = mergedPieces.find(
        (p) => p.partNumber === gi.partNumber && p.lengthMm === gi.lengthMm && p.isCutPiece === gi.isCutPiece
      );
      if (existing) {
        existing.count += 1;
        existing.ratedW += gi.ratedW;
        existing.ratedMa += gi.ratedMa;
      } else {
        mergedPieces.push({ ...gi, count: 1 });
      }
    });

    groups.push({
      groupIndex: g,
      groupName: `Group ${g + 1}`,
      pieces: mergedPieces,
      lengthMm: lenGroup,
      voltageV: vGroup,
      voltageVHi: vGroup,
      currentNeed_mA: needMaGroup,
      currentRated_mA: Math.round(ratedMaGroup),
      powerNeed_W: needWGroup,
      powerRated_W: ratedWGroup,
    });
  }

  if (topology !== 'series-add' && groups.length > 1) {
    const lastIndex = groups.length - 1;
    const last = groups[lastIndex];
    const otherCurrent = groups.reduce((sum, group, index) => index === lastIndex ? sum : sum + group.currentNeed_mA, 0);
    const otherRatedCurrent = groups.reduce((sum, group, index) => index === lastIndex ? sum : sum + group.currentRated_mA, 0);
    const otherPower = groups.reduce((sum, group, index) => index === lastIndex ? sum : sum + group.powerNeed_W, 0);
    const otherRatedPower = groups.reduce((sum, group, index) => index === lastIndex ? sum : sum + group.powerRated_W, 0);
    const balancedRatedMa = totalRatedMa - otherRatedCurrent;
    const balancedRatedW = totalRatedW - otherRatedPower;
    const pieceMa = last.pieces.reduce((sum, piece) => sum + piece.ratedMa, 0);
    const pieceW = last.pieces.reduce((sum, piece) => sum + piece.ratedW, 0);
    const pieces = last.pieces.map((piece, index) => index === last.pieces.length - 1
      ? {
          ...piece,
          ratedMa: piece.ratedMa + balancedRatedMa - pieceMa,
          ratedW: piece.ratedW + balancedRatedW - pieceW,
        }
      : piece);
    groups[lastIndex] = {
      ...last,
      pieces,
      currentNeed_mA: totalNeedMa - otherCurrent,
      currentRated_mA: balancedRatedMa,
      powerNeed_W: pEff - otherPower,
      powerRated_W: balancedRatedW,
    };
  }

  return groups;
}

/**
 * Cuts a CUT-TO-LENGTH run into N near-equal sections at cut-pitch multiples.
 */
export function sectionCutToLengthIntoNGroups(
  totalLengthMm: number,
  cutPitchMm: number,
  n: number,
  voltageV: number,
  pEff: number,
  iNeed_mA: number,
  pRatedTotal: number,
  iRatedTotal: number,
  spec: LedSpec,
  selectedCct: string
): DriverGroupRequirements[] {
  const effectiveN = Math.max(1, Math.min(n, 6));
  const pitch = cutPitchMm || 25.0;
  const totalUnits = Math.round(totalLengthMm / pitch);
  const baseUnits = Math.floor(totalUnits / effectiveN);
  const remUnits = totalUnits % effectiveN;

  const groups: DriverGroupRequirements[] = [];
  let accumulatedLen = 0;

  for (let g = 0; g < effectiveN; g++) {
    const units = g < remUnits ? baseUnits + 1 : baseUnits;
    const lenGroup = units * pitch;
    accumulatedLen += lenGroup;
    const fraction = totalLengthMm > 0 ? lenGroup / totalLengthMm : 1 / effectiveN;
    const powerGroup = pEff * fraction;
    const currentGroup = Math.round(iNeed_mA * fraction);
    const ratedPowerGroup = pRatedTotal * fraction;
    const ratedCurrentGroup = Math.round(iRatedTotal * fraction);

    groups.push({
      groupIndex: g,
      groupName: `Section ${g + 1} (${lenGroup}mm)`,
      pieces: [
        {
          partNumber: resolveCctPartNumber(spec, selectedCct),
          name: `${lenGroup}mm Cut Section`,
          lengthMm: lenGroup,
          ratedV: voltageV,
          ratedW: ratedPowerGroup,
          ratedMa: ratedCurrentGroup,
          isCutPiece: true,
          count: 1,
          cct: selectedCct,
        },
      ],
      lengthMm: lenGroup,
      voltageV: voltageV,
      currentNeed_mA: currentGroup,
      currentRated_mA: ratedCurrentGroup,
      powerNeed_W: powerGroup,
      powerRated_W: ratedPowerGroup,
    });
  }

  if (groups.length > 0) {
    const lastIndex = groups.length - 1;
    const last = groups[lastIndex];
    const otherCurrent = groups.reduce((sum, group, index) => index === lastIndex ? sum : sum + group.currentNeed_mA, 0);
    const otherRatedCurrent = groups.reduce((sum, group, index) => index === lastIndex ? sum : sum + group.currentRated_mA, 0);
    const otherPower = groups.reduce((sum, group, index) => index === lastIndex ? sum : sum + group.powerNeed_W, 0);
    const otherRatedPower = groups.reduce((sum, group, index) => index === lastIndex ? sum : sum + group.powerRated_W, 0);
    const balancedRatedMa = iRatedTotal - otherRatedCurrent;
    const balancedRatedW = pRatedTotal - otherRatedPower;
    const pieceMa = last.pieces.reduce((sum, piece) => sum + piece.ratedMa, 0);
    const pieceW = last.pieces.reduce((sum, piece) => sum + piece.ratedW, 0);
    const pieces = last.pieces.map((piece, index) => index === last.pieces.length - 1
      ? {
          ...piece,
          ratedMa: piece.ratedMa + balancedRatedMa - pieceMa,
          ratedW: piece.ratedW + balancedRatedW - pieceW,
        }
      : piece);
    groups[lastIndex] = {
      ...last,
      pieces,
      currentNeed_mA: iNeed_mA - otherCurrent,
      currentRated_mA: balancedRatedMa,
      powerNeed_W: pEff - otherPower,
      powerRated_W: balancedRatedW,
    };
  }

  return groups;
}

/**
 * Calculates physical subparts, exact pieces table, rated totals, drive scaling,
 * N-group partitions, and runtime invariants.
 */
export function calculateArrangement(params: ArrangementParams): ArrangementResult {
  const {
    spec,
    family,
    targetLengthMm,
    override,
    roundDownOverrun = false,
    selectedCct = 'Std',
    availableLeds = [],
    driveLevelUnit = 'W/m',
    nDrivers = 1,
  } = params;

  // 1. Resolve effective parameters with overrides
  const arrMode: ArrangementMode = override?.arrangementMode || spec.arrangementMode || 'MODULAR+CUT';
  const topology: Topology = override?.topology || spec.topology || 'parallel-add';
  const cutPitchMm: number | null = override?.cutPitchMm !== undefined ? override.cutPitchMm : spec.cutting.usedCutPitchMm;
  const isMissingCutPitch: boolean = cutPitchMm === null && (arrMode === 'MODULAR+CUT' || arrMode === 'CUT-TO-LENGTH');

  const hasVoltageOverride = !!params.voltageOverrideV && params.voltageOverrideV > 0;
  const vLo: number = hasVoltageOverride
    ? (params.voltageOverrideV as number)
    : override?.voltageV || spec.voltage.vLo || 36.0;
  const vHi: number = hasVoltageOverride ? vLo : spec.voltage.vHi || vLo;
  const effectiveDriveType: DriveType = params.driveTypeOverride || spec.driveType;

  // Rated power definition — keep W/piece and W/m apart. Cascades and cut
  // pieces scale with metres, so they must use W/m even for per-piece specs.
  const pieceLenMm = spec.dimensions.lengthMm && spec.dimensions.lengthMm > 0 ? spec.dimensions.lengthMm : null;
  const ratedWPerUnit: number =
    spec.power.powerBasis === 'per_m' ? spec.power.wPerM || 20.0 : spec.power.wPiece || 20.0;
  const ratedWPerM: number =
    spec.power.powerBasis === 'per_m'
      ? ratedWPerUnit
      : spec.power.wPerM && spec.power.wPerM > 0
      ? spec.power.wPerM
      : pieceLenMm
      ? (ratedWPerUnit * 1000.0) / pieceLenMm
      : ratedWPerUnit;

  const warnings: string[] = [];
  if (isMissingCutPitch) {
    warnings.push(`Cutting is blocked for ${spec.partNumber}: no cut pitch defined in datasheet.`);
  }

  const subparts: SubpartBOMItem[] = [];
  const calculationPieces: CalculationPiece[] = [];
  let achievedLengthMm = 0;
  let overrunMm = 0;
  let totalStrings = 0;

  // 2. Physical breakdown per mode
  if (arrMode === 'FIXED') {
    // Single piece (COB, Moonfull, AK 24x279, ALW 990, Chip)
    // COB-style pieces have no defined physical length; normalise to 1000mm
    // so per-metre displays and current calculations use a clean 1 m reference.
    const pieceLen = spec.dimensions.lengthMm && spec.dimensions.lengthMm > 0
      ? spec.dimensions.lengthMm
      : 1000;
    achievedLengthMm = pieceLen;
    overrunMm = 0;
    const resolvedPn = resolveCctPartNumber(spec, selectedCct);
    // COB: the piece's rated ceiling is the derated operating current, so a
    // fixed-current driver above it is rejected as an overdrive.
    const isCobPiece = spec.source === 'COB';
    const pieceRatedMa = isCobPiece
      ? cobOperatingCurrentMa(ratedWPerUnit, vLo)
      : Math.round((ratedWPerUnit / vLo) * 1000.0);
    const pieceRatedW = isCobPiece ? (vLo * pieceRatedMa) / 1000.0 : ratedWPerUnit;
    subparts.push({
      partNumber: resolvedPn,
      name: spec.name,
      lengthMm: pieceLen,
      count: 1,
      cct: selectedCct,
      isCutPiece: false,
    });
    calculationPieces.push({
      partNumber: resolvedPn,
      name: spec.name,
      lengthMm: pieceLen,
      ratedV: vLo,
      ratedW: pieceRatedW,
      ratedMa: pieceRatedMa,
      isCutPiece: false,
      count: 1,
      cct: selectedCct,
    });
  } else if (arrMode === 'MODULAR') {
    // Fixed discrete subparts only, no cutting (e.g. AK FR4 series chain)
    const availableSubparts = family?.subparts && family.subparts.length > 0
      ? [...family.subparts].sort((a, b) => b.lengthMm - a.lengthMm)
      : [
          { lengthMm: 1120, partNumber: spec.partNumber, specId: spec.partNumber },
          { lengthMm: 560, partNumber: spec.partNumber, specId: spec.partNumber },
          { lengthMm: 280, partNumber: spec.partNumber, specId: spec.partNumber },
          { lengthMm: 70, partNumber: spec.partNumber, specId: spec.partNumber },
        ];

    let rem = targetLengthMm;
    for (const sub of availableSubparts) {
      if (rem <= 0) break;
      const count = Math.floor(rem / sub.lengthMm);
      if (count > 0) {
        const resolvedPn = resolveSubpartPartNumber(sub.partNumber, selectedCct, availableLeds);
        const subDef = family?.subparts.find((s) => s.lengthMm === sub.lengthMm);
        const vPiece = subDef?.voltageV || (sub.lengthMm === 1120 ? 48 : sub.lengthMm === 560 ? 24 : sub.lengthMm === 280 ? 12 : 3);
        const ratedMaPiece = subDef?.ratedMa || 1000;
        const wPiece = (vPiece * ratedMaPiece) / 1000.0;

        subparts.push({
          partNumber: resolvedPn,
          name: `${sub.lengthMm}mm Modular Board`,
          lengthMm: sub.lengthMm,
          count,
          cct: selectedCct,
          isCutPiece: false,
        });

        calculationPieces.push({
          partNumber: resolvedPn,
          name: `${sub.lengthMm}mm Modular Board`,
          lengthMm: sub.lengthMm,
          ratedV: vPiece,
          ratedW: wPiece,
          ratedMa: ratedMaPiece,
          isCutPiece: false,
          count,
          cct: selectedCct,
        });

        achievedLengthMm += count * sub.lengthMm;
        rem -= count * sub.lengthMm;
      }
    }
    overrunMm = Math.max(0, achievedLengthMm - targetLengthMm);
  } else if (arrMode === 'MODULAR+CUT') {
    // v2 module cascade (1120, 560, 280, 70 mm) then ONE custom cut piece
    const stdSizes = [1120, 560, 280, 70];
    const pitch = cutPitchMm || 70.0;
    const stringPitch = spec.strings.stringPitchMm || pitch;

    let rem = targetLengthMm;
    for (const size of stdSizes) {
      if (rem <= 0) break;
      const count = Math.floor(rem / size);
      if (count > 0) {
        const subDef = family?.subparts.find((s) => s.lengthMm === size);
        const resolvedPn = subDef
          ? resolveSubpartPartNumber(subDef.partNumber, selectedCct, availableLeds)
          : resolveCctPartNumber(spec, selectedCct);
        const numStrings = Math.round(size / stringPitch);
        const wPiece = ratedWPerM * (size / 1000.0);
        const maPiece = Math.round((wPiece / vLo) * 1000.0);

        subparts.push({
          partNumber: resolvedPn,
          name: `${size}mm Standard Module`,
          lengthMm: size,
          count,
          cct: selectedCct,
          isCutPiece: false,
          stringCount: numStrings,
        });

        calculationPieces.push({
          partNumber: resolvedPn,
          name: `${size}mm Module`,
          lengthMm: size,
          ratedV: vLo,
          ratedW: wPiece,
          ratedMa: maPiece,
          isCutPiece: false,
          count,
          cct: selectedCct,
        });

        achievedLengthMm += count * size;
        rem -= count * size;
      }
    }

    // Custom cut piece for remainder if any
    if (rem > 0) {
      let cutLen = 0;
      if (roundDownOverrun) {
        cutLen = Math.floor(rem / pitch) * pitch;
      } else {
        cutLen = Math.ceil(rem / pitch) * pitch;
      }
      if (cutLen <= 0 && !roundDownOverrun) {
        cutLen = pitch;
      }

      if (cutLen > 0) {
        const cutFrom = stdSizes.slice().reverse().find((s) => s >= cutLen) || stdSizes[stdSizes.length - 1];
        const subDef = family?.subparts.find((s) => s.lengthMm === cutFrom);
        const resolvedPn = subDef
          ? resolveSubpartPartNumber(subDef.partNumber, selectedCct, availableLeds)
          : resolveCctPartNumber(spec, selectedCct);

        const numStrings = Math.round(cutLen / stringPitch);
        const wPiece = ratedWPerM * (cutLen / 1000.0);
        const maPiece = Math.round((wPiece / vLo) * 1000.0);

        subparts.push({
          partNumber: resolvedPn,
          name: `Custom Cut Piece (${cutLen}mm cut from ${cutFrom}mm board)`,
          lengthMm: cutLen,
          count: 1,
          cct: selectedCct,
          isCutPiece: true,
          cutFromLengthMm: cutFrom,
          stringCount: numStrings,
        });

        calculationPieces.push({
          partNumber: resolvedPn,
          name: `Cut Piece (${cutLen}mm)`,
          lengthMm: cutLen,
          ratedV: vLo,
          ratedW: wPiece,
          ratedMa: maPiece,
          isCutPiece: true,
          count: 1,
          cct: selectedCct,
        });

        achievedLengthMm += cutLen;
      }
    }

    overrunMm = Math.max(0, achievedLengthMm - targetLengthMm);
    totalStrings = subparts.reduce((acc, sp) => acc + (sp.stringCount || 0) * sp.count, 0);
  } else if (arrMode === 'CUT-TO-LENGTH') {
    // FH linear boards, flexible strips
    const stockLen = spec.dimensions.lengthMm || 1000.0;
    const pitch = cutPitchMm || 25.0;

    const fullCount = Math.floor(targetLengthMm / stockLen);
    let rem = targetLengthMm - fullCount * stockLen;

    if (fullCount > 0) {
      const resolvedPn = resolveCctPartNumber(spec, selectedCct);
      const wFull = ratedWPerM * (stockLen / 1000.0);
      const maFull = Math.round((wFull / vLo) * 1000.0);

      subparts.push({
        partNumber: resolvedPn,
        name: `${stockLen}mm Full Stock Piece`,
        lengthMm: stockLen,
        count: fullCount,
        cct: selectedCct,
        isCutPiece: false,
      });

      calculationPieces.push({
        partNumber: resolvedPn,
        name: `${stockLen}mm Piece`,
        lengthMm: stockLen,
        ratedV: vLo,
        ratedW: wFull,
        ratedMa: maFull,
        isCutPiece: false,
        count: fullCount,
        cct: selectedCct,
      });

      achievedLengthMm += fullCount * stockLen;
    }

    if (rem > 0) {
      let cutLen = 0;
      if (roundDownOverrun) {
        cutLen = Math.floor(rem / pitch) * pitch;
      } else {
        cutLen = Math.ceil(rem / pitch) * pitch;
      }
      if (cutLen <= 0 && !roundDownOverrun) {
        cutLen = pitch;
      }

      if (cutLen > 0) {
        const resolvedPn = resolveCctPartNumber(spec, selectedCct);
        const wCut = ratedWPerM * (cutLen / 1000.0);
        const maCut = Math.round((wCut / vLo) * 1000.0);

        subparts.push({
          partNumber: resolvedPn,
          name: `Custom Cut Piece (${cutLen}mm cut from ${stockLen}mm piece)`,
          lengthMm: cutLen,
          count: 1,
          cct: selectedCct,
          isCutPiece: true,
          cutFromLengthMm: stockLen,
        });

        calculationPieces.push({
          partNumber: resolvedPn,
          name: `Cut Piece (${cutLen}mm)`,
          lengthMm: cutLen,
          ratedV: vLo,
          ratedW: wCut,
          ratedMa: maCut,
          isCutPiece: true,
          count: 1,
          cct: selectedCct,
        });

        achievedLengthMm += cutLen;
      }
    }

    overrunMm = Math.max(0, achievedLengthMm - targetLengthMm);
  }

  // Driver sizing uses the exact requested LED length; the BOM keeps its physical overrun.
  const requestedElectricalLengthMm = params.electricalLengthMm && params.electricalLengthMm > 0
    ? params.electricalLengthMm
    : targetLengthMm;
  const electricalLengthMm = arrMode === 'FIXED' && achievedLengthMm > 0
    ? achievedLengthMm
    : requestedElectricalLengthMm;
  const electricalScale = arrMode !== 'FIXED' && achievedLengthMm > 0
    ? electricalLengthMm / achievedLengthMm
    : 1;
  if (Math.abs(electricalScale - 1) > 1e-9) {
    calculationPieces.forEach((piece) => {
      piece.ratedW = piece.ratedW * electricalScale;
      piece.ratedMa = Math.round(piece.ratedMa * electricalScale);
    });
  }

  // 3. Rated Totals (Section 5.2)
  const lUsedM = electricalLengthMm / 1000.0;
  let pRatedTotal = 0;
  let iRatedTotal = 0;
  let operatingV = vLo;

  if (topology === 'series-add') {
    let vTotal = 0;
    let minPieceMa = Infinity;
    calculationPieces.forEach((p) => {
      vTotal += p.ratedV * p.count;
      if (p.ratedMa < minPieceMa) {
        minPieceMa = p.ratedMa;
      }
    });
    operatingV = vTotal;
    iRatedTotal = minPieceMa === Infinity ? 1000 : minPieceMa;
    pRatedTotal = (operatingV * iRatedTotal) / 1000.0;

    if (operatingV > 60) {
      warnings.push(`Chain operating voltage ${operatingV}V is above the 60V SELV limit.`);
    }
  } else if (topology === 'single') {
    operatingV = vLo;
    // COB: power baseline stays nameplate (drive level scales from it); the
    // current ceiling is the 85% house-rule operating point, not nameplate.
    pRatedTotal = ratedWPerUnit;
    iRatedTotal = spec.source === 'COB'
      ? cobOperatingCurrentMa(ratedWPerUnit, operatingV)
      : Math.round((pRatedTotal / operatingV) * 1000.0);
  } else {
    // parallel-add / CUT-TO-LENGTH: power scales with LED metres, not pieces
    operatingV = vLo;
    pRatedTotal = ratedWPerM * lUsedM;
    iRatedTotal = Math.round((pRatedTotal / operatingV) * 1000.0);
  }

  // 4. Drive Scaling (Section 5.3)
  let pDrive = pRatedTotal;
  if (driveLevelUnit === '%') {
    const pct = params.driveLevelPercent !== undefined && params.driveLevelPercent !== null
      ? Math.max(1, Math.min(100, params.driveLevelPercent))
      : 100;
    pDrive = pRatedTotal * (pct / 100.0);
  } else if (params.driveLevelW !== undefined && params.driveLevelW !== null && params.driveLevelW > 0) {
    if (topology === 'single') {
      pDrive = Math.min(params.driveLevelW, ratedWPerUnit);
    } else {
      const cappedWPerM = Math.min(params.driveLevelW, ratedWPerM);
      pDrive = cappedWPerM * lUsedM;
    }
  }

  // Hard cap P_cap
  const pCap = params.maxAllowedPower_W !== undefined && params.maxAllowedPower_W !== null && params.maxAllowedPower_W > 0
    ? params.maxAllowedPower_W
    : null;

  let pEff = Math.min(pDrive, pRatedTotal);
  if (pCap !== null) {
    pEff = Math.min(pEff, pCap);
  }

  // Binding constraint identification
  let bindingConstraint: BindingPowerConstraint = 'rated_limit';
  if (pCap !== null && Math.abs(pEff - pCap) <= 0.05 && pCap < pRatedTotal && pCap <= pDrive) {
    bindingConstraint = 'power_cap';
  } else if (pDrive < pRatedTotal - 0.05) {
    bindingConstraint = 'drive_level';
  } else {
    bindingConstraint = 'rated_limit';
  }

  // Current need I_need
  let iNeed_mA = 0;
  if (topology === 'series-add') {
    iNeed_mA = Math.min(iRatedTotal, Math.round((pEff / (operatingV || 1)) * 1000.0));
  } else if (spec.source === 'COB' && topology === 'single') {
    // COB current stays exact: (W / V) x 1000; the 0.85 PF derate below is
    // applied without an intermediate integer rounding, and the chosen
    // driver's programming grid resolves the final setpoint.
    iNeed_mA = (pEff / (operatingV || 1)) * 1000.0;
  } else {
    iNeed_mA = Math.round((pEff / (operatingV || 1)) * 1000.0);
  }

  // COB operating-current rule: I_op = I x 0.85 PF, kept exact. The driver
  // setpoint is chosen later from the driver's own programming grid, so the
  // LED-side current is never pre-rounded here.
  let cobCurrent: CobCurrentTrace | undefined;
  if (spec.source === 'COB' && topology === 'single' && operatingV > 0) {
    const baseMa = iNeed_mA;
    const rawMa = baseMa * COB_POWER_FACTOR;
    iNeed_mA = rawMa;
    pEff = (operatingV * iNeed_mA) / 1000.0;
    if (bindingConstraint === 'rated_limit') {
      bindingConstraint = 'cob_derate';
    }
    cobCurrent = {
      nameplateW: ratedWPerUnit,
      nameplateMa: Math.round((ratedWPerUnit / operatingV) * 1000.0),
      baseMa,
      powerFactor: COB_POWER_FACTOR,
      rawMa,
      stepMa: 0,
      operatingMa: iNeed_mA,
      ceilingMa: iRatedTotal,
    };
  }

  // Scaling factor k
  const kScale = pRatedTotal > 0 ? pEff / pRatedTotal : 1.0;

  if (kScale < 0.2) {
    warnings.push(`LED is driven below 20% of rated capacity (k = ${(kScale * 100).toFixed(0)}%).`);
  }

  // Min driver rating W
  const minDriverRating_W = effectiveDriveType === 'CV'
    ? pEff / 0.8
    : pEff;

  // 5. Partition into N driver groups
  let groups: DriverGroupRequirements[] = [];
  if (arrMode === 'CUT-TO-LENGTH') {
    groups = sectionCutToLengthIntoNGroups(
      achievedLengthMm,
      cutPitchMm || 25.0,
      nDrivers,
      operatingV,
      pEff,
      iNeed_mA,
      pRatedTotal,
      iRatedTotal,
      spec,
      selectedCct
    );
  } else {
    groups = partitionPiecesIntoNGroups(
      calculationPieces,
      nDrivers,
      topology,
      operatingV,
      kScale,
      pEff,
      iNeed_mA,
      iRatedTotal,
      pRatedTotal
    );
  }

  // 6. Runtime Invariants Check (Section 5.6)
  const invariantErrors: string[] = [];
  // 1) P_eff within 0.5% of V * I_need / 1000 (for CC)
  if (effectiveDriveType === 'CC' && operatingV > 0 && iNeed_mA > 0) {
    const calcP = (operatingV * iNeed_mA) / 1000.0;
    const diff = Math.abs(pEff - calcP);
    if (diff > 0.005 * Math.max(pEff, calcP) + 0.3) {
      invariantErrors.push(`P_eff (${pEff}W) does not match V x I / 1000 (${calcP.toFixed(1)}W).`);
    }
  }

  // 2) Sum of group currents & voltages
  if (groups.length > 0) {
    if (topology === 'series-add') {
      const sumV = groups.reduce((acc, g) => acc + g.voltageV, 0);
      if (Math.abs(sumV - operatingV) > 0.1) {
        invariantErrors.push(`Sum of group voltages (${sumV}V) does not equal chain voltage (${operatingV}V).`);
      }
    } else {
      const sumI = groups.reduce((acc, g) => acc + g.currentNeed_mA, 0);
      if (Math.abs(sumI - iNeed_mA) > Math.max(2, groups.length)) {
        invariantErrors.push(`Sum of group currents (${sumI}mA) does not equal total current (${iNeed_mA}mA).`);
      }
    }

    const sumP = groups.reduce((acc, g) => acc + g.powerNeed_W, 0);
    if (Math.abs(sumP - pEff) > Math.max(0.5, groups.length * 0.2)) {
      invariantErrors.push(`Sum of group powers (${sumP.toFixed(1)}W) does not equal effective power (${pEff}W).`);
    }
  }

  // 3) Sum of piece lengths
  const sumLen = calculationPieces.reduce((acc, p) => acc + p.lengthMm * p.count, 0);
  if (Math.abs(sumLen - achievedLengthMm) > 0.1) {
    invariantErrors.push(`Sum of piece lengths (${sumLen}mm) does not equal achieved length (${achievedLengthMm}mm).`);
  }

  // 4) I_need <= I_rated
  if (iNeed_mA > iRatedTotal + 1) {
    invariantErrors.push(`Required current (${iNeed_mA}mA) exceeds rated current (${iRatedTotal}mA).`);
  }

  // 5) P_eff <= P_cap
  if (pCap !== null && pEff > pCap + 0.01) {
    invariantErrors.push(`Effective power (${pEff}W) exceeds user power cap (${pCap}W).`);
  }

  const invariantsPassed = invariantErrors.length === 0;

  // Build CalculationTrace
  const calculationTrace: CalculationTrace = {
    lRequested: targetLengthMm,
    lUsed: achievedLengthMm,
    overrunMm,
    pieces: calculationPieces,
    pRatedTotal_W: pRatedTotal,
    iRatedTotal_mA: iRatedTotal,
    operatingVoltage_V: operatingV,
    topology,
    driveLevelValue: params.driveLevelW || ratedWPerM,
    driveLevelUnit: driveLevelUnit,
    pDrive_W: pDrive,
    pCap_W: pCap,
    pEff_W: pEff,
    bindingConstraint,
    kScale,
    iNeed_mA,
    nDrivers,
    groups,
    invariantsPassed,
    invariantErrors,
    cobCurrent,
  };

  // Common sense guards
  if (effectiveDriveType === 'CV' && achievedLengthMm > 5000) {
    warnings.push(
      `Run length ${achievedLengthMm}mm exceeds standard 5000mm reel. Requires power feed from both ends or intermediate power injection.`
    );
  }
  if (spec.isTunable) {
    warnings.push('Tunable white part: requires multi-channel or DALI DT8 driver.');
  }

  return {
    targetLengthMm,
    achievedLengthMm,
    overrunMm,
    arrangementMode: arrMode,
    topology,
    subparts,
    totalStrings: totalStrings > 0 ? totalStrings : undefined,
    voltageV: operatingV,
    voltageVHi: vHi,
    current_mA: iNeed_mA,
    power_W: pEff,
    minDriverRating_W,
    driveLevel_W: pEff / Math.max(0.001, lUsedM),
    ratedLevel_W: ratedWPerM,
    isOverrunRoundedDown: roundDownOverrun,
    warnings,
    isMissingCutPitch,
    cutPitchMm,
    selectedCct,
    calculationTrace,
  };
}

/**
 * Validates CCT availability across all required subparts in an arrangement.
 * Greys out CCTs missing on any needed subpart.
 */
export function validateCctAvailability(
  subpartLengths: number[],
  family: LedFamily | null,
  availableLeds: LedSpec[]
): { availableCcts: string[]; missingCcts: Record<string, string[]> } {
  if (!family || subpartLengths.length === 0) {
    return {
      availableCcts: ['827', '830', '835', '840', '850', '927', '930', '935', '940', '945', '950', '965', 'Std'],
      missingCcts: {},
    };
  }

  const subpartSpecs = subpartLengths
    .map((len) => {
      const subDef = family.subparts.find((s) => s.lengthMm === len);
      if (!subDef) return null;
      const led = availableLeds.find(
        (l) => l.partNumber === subDef.specId || l.partNumber.startsWith(subDef.partNumber)
      );
      return { lengthMm: len, partNumber: subDef.partNumber, led };
    })
    .filter(Boolean);

  if (subpartSpecs.length === 0) {
    return { availableCcts: ['Std'], missingCcts: {} };
  }

  const allCcts = new Set<string>();
  subpartSpecs.forEach((sp) => {
    if (sp?.led?.cctVariants) {
      sp.led.cctVariants.forEach((v) => allCcts.add(v.cct));
    }
  });

  const availableCcts: string[] = [];
  const missingCcts: Record<string, string[]> = {};

  allCcts.forEach((cct) => {
    const missingIn: string[] = [];
    subpartSpecs.forEach((sp) => {
      const hasCct = sp?.led?.cctVariants?.some((v) => v.cct === cct);
      if (!hasCct && sp) {
        missingIn.push(`${sp.lengthMm}mm (${sp.partNumber})`);
      }
    });

    if (missingIn.length === 0) {
      availableCcts.push(cct);
    } else {
      missingCcts[cct] = missingIn;
    }
  });

  return {
    availableCcts: availableCcts.sort(),
    missingCcts,
  };
}
