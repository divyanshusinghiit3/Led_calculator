import type {
  DriverCatalogValidation,
  DriverDataWarning,
  DriverMasterItem,
} from '../types';

export function parseCurrentToMa(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const str = String(val).trim();
  if (!str || str === '-') return null;

  const maMatch = str.match(/^([0-9]+(?:\.[0-9]+)?)\s*mA$/i);
  if (maMatch) return parseFloat(maMatch[1]);

  const aMatch = str.match(/^([0-9]+(?:\.[0-9]+)?)\s*A$/i);
  if (aMatch) return Math.round(parseFloat(aMatch[1]) * 1000);

  const num = parseFloat(str);
  return Number.isFinite(num) ? num : null;
}

export function parseVoltageRange(val: unknown): {
  vLo: number | null;
  vHi: number | null;
  raw: string | null;
} {
  if (val === null || val === undefined || val === '') return { vLo: null, vHi: null, raw: null };
  if (typeof val === 'number') {
    return Number.isFinite(val) ? { vLo: val, vHi: val, raw: `${val}V` } : { vLo: null, vHi: null, raw: null };
  }
  const str = String(val).trim();
  if (!str || str === '-') return { vLo: null, vHi: null, raw: null };

  const rangeMatch = str.match(/^([0-9]+(?:\.[0-9]+)?)\s*[-~–]\s*([0-9]+(?:\.[0-9]+)?)\s*V?$/i);
  if (rangeMatch) {
    return {
      vLo: parseFloat(rangeMatch[1]),
      vHi: parseFloat(rangeMatch[2]),
      raw: str,
    };
  }

  const singleMatch = str.match(/^([0-9]+(?:\.[0-9]+)?)\s*V?$/i);
  if (singleMatch) {
    const v = parseFloat(singleMatch[1]);
    return { vLo: v, vHi: v, raw: str };
  }

  return { vLo: null, vHi: null, raw: str };
}

export function parseRatedPowerW(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const str = String(val).trim();
  if (!str || str === '-') return null;
  const match = str.match(/^([0-9]+(?:\.[0-9]+)?)\s*W?$/i);
  return match ? parseFloat(match[1]) : null;
}

export function parseDimensionString(val: unknown): {
  raw: string | null;
  length: number | null;
  width: number | null;
  height: number | null;
  diameter: number | null;
  volumeMm3: number | null;
  isRound: boolean;
} {
  if (!val) {
    return {
      raw: null,
      length: null,
      width: null,
      height: null,
      diameter: null,
      volumeMm3: null,
      isRound: false,
    };
  }
  const str = String(val).trim();
  if (!str) {
    return {
      raw: null,
      length: null,
      width: null,
      height: null,
      diameter: null,
      volumeMm3: null,
      isRound: false,
    };
  }

  const roundMatch =
    str.match(/[Øø]\s*([0-9.]+)\s*[xX*×]\s*([0-9.]+)/) ||
    str.match(/^\s*D\s*([0-9.]+)\s*[xX*×]\s*([0-9.]+)/i);
  if (roundMatch) {
    const diameter = parseFloat(roundMatch[1]);
    const height = parseFloat(roundMatch[2]);
    const volumeMm3 = Math.round(Math.PI * Math.pow(diameter / 2, 2) * height);
    return {
      raw: str,
      length: diameter,
      width: diameter,
      height,
      diameter,
      volumeMm3,
      isRound: true,
    };
  }

  const rectMatch = str.match(/([0-9.]+)\s*[xX*×]\s*([0-9.]+)\s*[xX*×]\s*([0-9.]+)/);
  if (rectMatch) {
    const length = parseFloat(rectMatch[1]);
    const width = parseFloat(rectMatch[2]);
    const height = parseFloat(rectMatch[3]);
    const volumeMm3 = Math.round(length * width * height);
    return {
      raw: str,
      length,
      width,
      height,
      diameter: null,
      volumeMm3,
      isRound: false,
    };
  }

  return {
    raw: str,
    length: null,
    width: null,
    height: null,
    diameter: null,
    volumeMm3: null,
    isRound: false,
  };
}

export function parseStepsMaList(val: unknown): { raw: string | null; steps: number[] | null } {
  if (val === null || val === undefined || val === '') return { raw: null, steps: null };
  const raw = String(val).trim();
  if (!raw || raw === '-' || /^n\/?a$/i.test(raw)) return { raw: raw || null, steps: null };
  const values =
    raw
      .match(/[0-9]+(?:\.[0-9]+)?/g)
      ?.map(Number)
      .filter((value) => Number.isFinite(value) && value > 0) || [];
  return { raw, steps: values.length > 0 ? [...new Set(values)] : null };
}

export function parseDriverStockValue(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return null;
    return Math.max(0, val);
  }
  const str = String(val).trim();
  if (!str) return null;
  const parsed = Number(str);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : null;
}

/**
 * Computes P_max = min(RATED POWER, Imax * Vhi / 1000) using full precision.
 */
export function computeEffectiveMaxPowerW(driver: Pick<DriverMasterItem, 'ratedPower' | 'currentMax' | 'voltageMax' | 'voltageMin'>): number | null {
  const rated = driver.ratedPower;
  const imax = driver.currentMax;
  const vhi = driver.voltageMax ?? driver.voltageMin;
  if (rated === null || rated === undefined || !Number.isFinite(rated)) return null;
  if (imax !== null && imax !== undefined && vhi !== null && vhi !== undefined && imax > 0 && vhi > 0) {
    return Math.min(rated, (imax * vhi) / 1000);
  }
  return rated;
}

/**
 * Normalizes a driver record strictly from datasheet columns (never parsing DRIVER NAME)
 * and evaluates data-quality guards.
 */
export function normalizeDriverRecord(driver: DriverMasterItem): DriverMasterItem {
  const rawApp = (driver.rawApplication || driver.application || '').trim();
  const isCV = rawApp.toLowerCase().includes('voltage') || (!rawApp.toLowerCase().includes('current') && Boolean(driver.isCV));
  const isTrackDriver = rawApp.toLowerCase().includes('track');
  const normalizedApplication = isCV
    ? isTrackDriver
      ? 'Track / Constant Voltage'
      : 'Constant Voltage'
    : isTrackDriver
      ? 'Track / Constant Current'
      : 'Constant Current';

  const dimRaw = driver.dimensionRaw || driver.dimensions || null;
  const parsedDim = dimRaw ? parseDimensionString(dimRaw) : null;
  const isRound = parsedDim ? parsedDim.isRound : Boolean(driver.isRound);

  const diameter = isRound
    ? driver.diameter ?? parsedDim?.diameter ?? driver.width ?? null
    : null;
  const height = isRound
    ? parsedDim?.height ?? driver.height ?? null
    : driver.height ?? parsedDim?.height ?? null;
  const length = isRound
    ? diameter
    : driver.length ?? parsedDim?.length ?? null;
  const width = isRound
    ? diameter
    : driver.width ?? parsedDim?.width ?? null;
  const volumeMm3 =
    parsedDim?.volumeMm3 ??
    driver.volumeMm3 ??
    (length && width && height
      ? isRound && diameter
        ? Math.round(Math.PI * Math.pow(diameter / 2, 2) * height)
        : Math.round(length * width * height)
      : null);

  const voltageMin = driver.voltageMin ?? null;
  const voltageMax = driver.voltageMax ?? voltageMin;
  const currentMax = driver.currentMax ?? null;
  const currentMin = isCV ? driver.currentMin ?? null : driver.currentMin ?? null;
  const ratedPower = driver.ratedPower ?? null;
  const effectiveMaxPowerW = computeEffectiveMaxPowerW({
    ratedPower,
    currentMax,
    voltageMax,
    voltageMin,
  });

  const quarantineReasons: string[] = [];
  if (voltageMin === null || voltageMax === null || ratedPower === null || currentMax === null) {
    quarantineReasons.push('Missing required voltage, power, or Imax column data.');
  }

  if (
    ratedPower !== null &&
    currentMax !== null &&
    voltageMax !== null &&
    currentMax > 0 &&
    voltageMax > 0
  ) {
    const ivPower = (currentMax * voltageMax) / 1000;
    if (ratedPower > ivPower * 1.03) {
      quarantineReasons.push(
        `Rated power (${ratedPower} W) exceeds Imax × Vhi × 1.03 (${(ivPower * 1.03).toFixed(2)} W; Imax×Vhi = ${ivPower.toFixed(2)} W).`
      );
    }
  }

  const isFixedSingleVoltageCC =
    !isCV &&
    voltageMin !== null &&
    voltageMax !== null &&
    Math.abs(voltageMin - voltageMax) < 1e-9;
  if (isFixedSingleVoltageCC) {
    quarantineReasons.push(
      `Non-CV row (${normalizedApplication}) has a single fixed voltage (${voltageMin} V); excluded from auto-selection.`
    );
  }

  const sortedDims =
    length !== null && width !== null && height !== null
      ? [length, width, height].sort((a, b) => a - b)
      : driver.sortedDims ?? null;

  return {
    ...driver,
    application: normalizedApplication,
    rawApplication: rawApp || driver.rawApplication || normalizedApplication,
    isCV,
    isTrackDriver,
    isRound,
    diameter,
    length,
    width,
    height,
    dimensionLength: length,
    dimensionWidth: width,
    dimensionHeight: height,
    sizeKnown: length !== null && width !== null && height !== null,
    sortedDims,
    volumeMm3,
    voltageMin,
    voltageMax,
    currentMin,
    currentMax,
    ratedPower,
    effectiveMaxPowerW,
    isFixedSingleVoltageCC,
    quarantineReasons,
    isQuarantined: quarantineReasons.length > 0,
  };
}

export function normalizeDriverCatalog(drivers: DriverMasterItem[]): DriverMasterItem[] {
  return drivers
    .filter((d) => d.partNumber && d.partNumber.trim() !== 'DR-DA-0083')
    .map(normalizeDriverRecord);
}

/**
 * Rule 1 assertion: 176 drivers, 0 missing family, 0 missing voltage/power/Imax.
 */
export function validateDriverCatalog(drivers: DriverMasterItem[]): DriverCatalogValidation {
  const normalized = normalizeDriverCatalog(drivers);
  const missingFamilyCount = normalized.filter((d) => d.familyNumber === null || d.familyNumber === undefined).length;
  const missingVoltageCount = normalized.filter((d) => d.voltageMin === null || d.voltageMax === null).length;
  const missingPowerCount = normalized.filter((d) => d.ratedPower === null).length;
  const missingImaxCount = normalized.filter((d) => d.currentMax === null).length;
  const hasDroppedGhost = drivers.some((d) => d.partNumber === 'DR-DA-0083');

  const errors: string[] = [];
  if (normalized.length !== 176) errors.push(`Expected 176 drivers, got ${normalized.length}.`);
  if (hasDroppedGhost) errors.push('DR-DA-0083 was not dropped.');
  if (missingFamilyCount > 0) errors.push(`${missingFamilyCount} driver(s) missing familyNumber.`);
  if (missingVoltageCount > 0) errors.push(`${missingVoltageCount} driver(s) missing voltage range.`);
  if (missingPowerCount > 0) errors.push(`${missingPowerCount} driver(s) missing ratedPower.`);
  if (missingImaxCount > 0) errors.push(`${missingImaxCount} driver(s) missing currentMax.`);

  return {
    totalDrivers: normalized.length,
    missingFamilyCount,
    missingVoltageCount,
    missingPowerCount,
    missingImaxCount,
    isValid: errors.length === 0,
    errors,
  };
}

/**
 * Collects Data Warnings for the UI "Data warnings" panel.
 */
export function collectDriverDataWarnings(drivers: DriverMasterItem[]): DriverDataWarning[] {
  const normalized = normalizeDriverCatalog(drivers);
  const warnings: DriverDataWarning[] = [];

  for (const d of normalized) {
    if (d.isFixedSingleVoltageCC) {
      warnings.push({
        partNumber: d.partNumber,
        driverName: d.driverName,
        kind: 'flagged_cc_fixed_v',
        message: `${d.partNumber}: ${d.rawApplication || d.application} with single fixed voltage (${d.voltageMin} V) — flagged and excluded from auto-selection.`,
        autoSelectExcluded: true,
      });
    } else if (d.isQuarantined) {
      warnings.push({
        partNumber: d.partNumber,
        driverName: d.driverName,
        kind: 'quarantined_power',
        message: `${d.partNumber}: QUARANTINED — ${(d.quarantineReasons || []).join(' ')}`,
        autoSelectExcluded: true,
      });
    }
  }

  return warnings;
}
