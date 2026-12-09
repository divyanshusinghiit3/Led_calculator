import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import xlsx from 'xlsx';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const excelPath = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(rootDir, 'Driver_master_-_completed.xlsx');
if (!fs.existsSync(excelPath)) {
  console.error(`Error: Excel file not found at ${excelPath}`);
  process.exit(1);
}

console.log(`Reading driver database from: ${excelPath}`);
const workbook = xlsx.readFile(excelPath);
const sheetName = workbook.SheetNames.includes('Sheet1') ? 'Sheet1' : workbook.SheetNames[0];
const sheet = workbook.Sheets[sheetName];
const rawRows = xlsx.utils.sheet_to_json(sheet, { defval: null });

function parseFamilyNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

const familyByPart = new Map();
const familySheetName = workbook.SheetNames.find((name) => name === 'Part No & Family');
if (familySheetName) {
  let currentFamily = null;
  const familyRows = xlsx.utils.sheet_to_json(workbook.Sheets[familySheetName], { defval: null });
  for (const row of familyRows) {
    const familyNumber = parseFamilyNumber(row['FAMILY NO.']);
    if (familyNumber !== null) currentFamily = familyNumber;
    const partNumber = row['PART NUMBER'] ? String(row['PART NUMBER']).trim() : '';
    if (partNumber) familyByPart.set(partNumber, currentFamily);
  }
}

function parseCurrent(val) {
  if (val === null || val === undefined || val === '') return null;
  const str = String(val).trim();
  if (!str || str === '-') return null;

  // If ends with 'mA', e.g. '1400mA' or '400 mA'
  const maMatch = str.match(/^([0-9]+(?:\.[0-9]+)?)\s*mA/i);
  if (maMatch) return parseFloat(maMatch[1]);

  // If ends with 'A' (not mA), e.g. '1.88A', '6.25A', '6.66 A'
  const aMatch = str.match(/^([0-9]+(?:\.[0-9]+)?)\s*A$/i);
  if (aMatch) return Math.round(parseFloat(aMatch[1]) * 1000);

  const num = parseFloat(str);
  return isNaN(num) ? null : num;
}

function parseCurrentSteps(val) {
  if (val === null || val === undefined || val === '') return { raw: null, steps: null };
  const raw = String(val).trim();
  if (!raw || raw === '-') return { raw: null, steps: null };
  const values = raw.match(/[0-9]+(?:\.[0-9]+)?/g)?.map(Number).filter((value) => value > 0) || [];
  return { raw, steps: values.length > 0 ? [...new Set(values)] : null };
}

function parseFlicker(val) {
  if (val === null || val === undefined || val === '') return { raw: null, type: null };
  const raw = String(val).trim();
  if (!raw || raw === '-') return { raw: null, type: null };
  const normalized = raw.toLowerCase();
  if (normalized.includes('flicker free') || normalized.includes('flicker-free')) {
    return { raw, type: 'flicker-free' };
  }
  if (normalized.includes('flicker')) return { raw, type: 'flicker' };
  return { raw, type: null };
}

function parseVoltage(val) {
  if (val === null || val === undefined || val === '') return { vmin: null, vmax: null, raw: null };
  const str = String(val).trim();
  if (!str || str === '-') return { vmin: null, vmax: null, raw: null };

  // Range: '24-42V', '27-51V', '24 - 42 V', '24~42V', '15–54V'
  const rangeMatch = str.match(/^([0-9]+(?:\.[0-9]+)?)\s*[-~–]\s*([0-9]+(?:\.[0-9]+)?)\s*V?/i);
  if (rangeMatch) {
    return {
      vmin: parseFloat(rangeMatch[1]),
      vmax: parseFloat(rangeMatch[2]),
      raw: str,
    };
  }

  // Single: '24V', '24 V', '48V'
  const singleMatch = str.match(/^([0-9]+(?:\.[0-9]+)?)\s*V?/i);
  if (singleMatch) {
    const v = parseFloat(singleMatch[1]);
    return { vmin: v, vmax: v, raw: str };
  }

  return { vmin: null, vmax: null, raw: str };
}

function parsePower(val) {
  if (val === null || val === undefined || val === '') return null;
  const str = String(val).trim();
  if (!str || str === '-') return null;
  const match = str.match(/^([0-9]+(?:\.[0-9]+)?)\s*W?/i);
  return match ? parseFloat(match[1]) : null;
}

function parseEfficiency(val) {
  if (val === null || val === undefined || val === '') return null;
  const str = String(val).trim();
  if (!str || str === '-') return null;
  // e.g. '85.5% (max)' or '87%'
  const match = str.match(/^([0-9]+(?:\.[0-9]+)?)\s*%/);
  if (match) return parseFloat(match[1]);
  const num = parseFloat(str);
  return isNaN(num) ? null : num;
}

function parseDimensionsAndVolume(val) {
  if (!val) return { raw: null, length: null, width: null, height: null, diameter: null, volumeMm3: null, isRound: false };
  const str = String(val).trim();
  if (!str) return { raw: null, length: null, width: null, height: null, diameter: null, volumeMm3: null, isRound: false };

  const roundMatch = str.match(/[Øø]\s*([0-9.]+)\s*[xX*×]\s*([0-9.]+)/)
    || str.match(/^\s*D\s*([0-9.]+)\s*[xX*×]\s*([0-9.]+)/i);
  if (roundMatch) {
    const d = parseFloat(roundMatch[1]);
    const h = parseFloat(roundMatch[2]);
    const vol = Math.round(Math.PI * Math.pow(d / 2, 2) * h);
    return { raw: str, length: d, width: d, height: h, diameter: d, volumeMm3: vol, isRound: true };
  }

  const rectMatch = str.match(/([0-9.]+)\s*[xX*×]\s*([0-9.]+)\s*[xX*×]\s*([0-9.]+)/);
  if (rectMatch) {
    const l = parseFloat(rectMatch[1]);
    const w = parseFloat(rectMatch[2]);
    const h = parseFloat(rectMatch[3]);
    const vol = Math.round(l * w * h);
    return { raw: str, length: l, width: w, height: h, diameter: null, volumeMm3: vol, isRound: false };
  }

  return { raw: str, length: null, width: null, height: null, diameter: null, volumeMm3: null, isRound: false };
}

const existingJsonPath = path.join(rootDir, 'src', 'data', 'drivers.json');
const existingByPart = new Map();
if (fs.existsSync(existingJsonPath)) {
  try {
    const prev = JSON.parse(fs.readFileSync(existingJsonPath, 'utf-8'));
    for (const item of prev) {
      if (item?.partNumber) existingByPart.set(item.partNumber, item);
    }
  } catch {
    // ignore invalid existing cache
  }
}

const parsedDrivers = [];
const skippedDrivers = [];
const flaggedDrivers = [];

rawRows.forEach((row, index) => {
  const partNumber = row['PART NUMBER'] ? String(row['PART NUMBER']).trim() : `ROW-${index + 1}`;
  const driverName = row['DRIVER NAME'] ? String(row['DRIVER NAME']).trim() : '';
  const rawDimension = row['DIMENSION(LXWXH)'] ? String(row['DIMENSION(LXWXH)']).trim() : null;
  const controlType = row['CONTROL TYPE'] ? String(row['CONTROL TYPE']).trim() : null;
  const selv = row['SELV/NON SELV'] ? String(row['SELV/NON SELV']).trim() : null;
  const rawApplication = row['APPLICATION'] ? String(row['APPLICATION']).trim() : '';
  const prevDriver = existingByPart.get(partNumber);
  const stepInfo = row['Steps (mA)'] !== undefined
    ? parseCurrentSteps(row['Steps (mA)'])
    : {
        raw: prevDriver?.currentStepRaw ?? null,
        steps: prevDriver?.currentStepsMa ?? null,
      };
  const flickerInfo = row['flicker'] !== undefined
    ? parseFlicker(row['flicker'])
    : {
        raw: prevDriver?.flickerRaw ?? null,
        type: prevDriver?.flicker ?? null,
      };

  const parsedVoltage = parseVoltage(row['VOLTAGE RANGE']);
  const vInfo = parsedVoltage.vmax === null && prevDriver
    ? {
        vmin: prevDriver.voltageMin ?? null,
        vmax: prevDriver.voltageMax ?? null,
        raw: prevDriver.voltageRaw ?? null,
      }
    : parsedVoltage;
  const currentMax = parseCurrent(row['CURRENT MAX']) ?? prevDriver?.currentMax ?? null;
  const currentMin = parseCurrent(row['CURRENT MIN']) ?? prevDriver?.currentMin ?? null;
  // A blank rated-power cell in the workbook keeps the previously verified value.
  const ratedPower = parsePower(row['RATED POWER']) ?? prevDriver?.ratedPower ?? null;
  const efficiency = parseEfficiency(row['EFFICIENCY']);
  const dimInfo = parseDimensionsAndVolume(rawDimension);

  const stockKey = Object.keys(row).find((k) => k.toUpperCase().startsWith('STOCK'));
  const stockRaw = stockKey ? row[stockKey] : null;
  const stockVal = stockRaw !== null && stockRaw !== undefined && String(stockRaw).trim() !== ''
    ? parseInt(String(stockRaw).trim(), 10)
    : null;
  const stock = stockVal !== null && !isNaN(stockVal) ? Math.max(0, stockVal) : null;

  const dsKey = Object.keys(row).find((k) => k.toUpperCase().startsWith('DATA SOURCE'));
  const dataSource = dsKey && row[dsKey] ? String(row[dsKey]).trim() : null;

  // Drop blank/incomplete row DR-DA-0083 (exists only in the family sheet)
  if (partNumber === 'DR-DA-0083' || (!vInfo.vmax && !currentMax && !ratedPower)) {
    skippedDrivers.push({
      partNumber,
      driverName,
      reason: 'Dropped DR-DA-0083 / missing electrical specs',
    });
    return;
  }

  const flags = [];
  const quarantineReasons = [];

  // Classify CV strictly from APPLICATION column (never coerce non-CV fixed-V rows)
  const isFixedV = vInfo.vmin !== null && vInfo.vmax !== null && vInfo.vmin === vInfo.vmax;
  const isCV = rawApplication.toLowerCase().includes('voltage');
  const isTrack = rawApplication.toLowerCase().includes('track');

  let normalizedApplication = 'Constant Current';
  if (isCV) {
    normalizedApplication = isTrack ? 'Track / Constant Voltage' : 'Constant Voltage';
  } else if (isTrack) {
    normalizedApplication = 'Track / Constant Current';
  }

  const ivPower = currentMax !== null && vInfo.vmax !== null ? (currentMax * vInfo.vmax) / 1000 : null;
  const effectiveMaxPowerW = ratedPower !== null && ivPower !== null ? Math.min(ratedPower, ivPower) : ratedPower;

  if (ratedPower !== null && ivPower !== null && ratedPower > ivPower * 1.03) {
    const msg = `${partNumber}: QUARANTINED — Rated power ${ratedPower}W exceeds Imax × Vhi × 1.03 (${(ivPower * 1.03).toFixed(2)}W).`;
    flags.push(msg);
    quarantineReasons.push(msg);
    flaggedDrivers.push(msg);
  }

  const isFixedSingleVoltageCC = !isCV && isFixedV;
  if (isFixedSingleVoltageCC) {
    const msg = `${partNumber}: Flagged non-CV row ('${rawApplication}') with fixed ${vInfo.vmax}V output — excluded from auto-selection.`;
    flags.push(msg);
    quarantineReasons.push(msg);
    flaggedDrivers.push(msg);
  }

  const isTwoChannel = driverName.includes('2CH') || driverName.includes('2-CH') || driverName.includes('2 Channel');
  if (isTwoChannel) {
    flags.push('2-Channel driver (sheet values represent total rated power/current across both channels)');
  }

  if (currentMin === null && !isCV) {
    flags.push('Imin not listed, check datasheet');
  }

  if (currentMin !== null && currentMax !== null && currentMin === currentMax && !isCV) {
    flags.push('Fixed-current driver');
  }

  parsedDrivers.push({
    id: partNumber,
    partNumber,
    // Sheet1 is the updated master. Use its FAMILY NO. when present, and only
    // fall back to the legacy "Part No & Family" tab for blank cells.
    familyNumber: parseFamilyNumber(row['FAMILY NO.']) ?? familyByPart.get(partNumber),
    driverName,
    dimensionRaw: dimInfo.raw,
    shortName: String(row['Short Names'] ?? '').trim() || prevDriver?.shortName || '',
    dimensions: rawDimension,
    length: dimInfo.length,
    width: dimInfo.width,
    height: dimInfo.height,
    diameter: dimInfo.diameter,
    isRound: dimInfo.isRound,
    sizeKnown: dimInfo.length !== null && dimInfo.width !== null && dimInfo.height !== null,
    sortedDims: dimInfo.length !== null && dimInfo.width !== null && dimInfo.height !== null
      ? [dimInfo.length, dimInfo.width, dimInfo.height].sort((a, b) => a - b)
      : null,
    dimensionLength: dimInfo.length,
    dimensionWidth: dimInfo.width,
    dimensionHeight: dimInfo.height,
    volumeMm3: dimInfo.volumeMm3,
    controlType,
    selv,
    application: normalizedApplication,
    rawApplication,
    isCV,
    isTrackDriver: isTrack,
    isTwoChannel,
    voltageMin: vInfo.vmin,
    voltageMax: vInfo.vmax,
    voltageRaw: row['VOLTAGE RANGE'] ? String(row['VOLTAGE RANGE']).trim() : null,
    currentMax,
    currentMin,
    currentMaxRaw: row['CURRENT MAX'] ? String(row['CURRENT MAX']).trim() : null,
    currentMinRaw: row['CURRENT MIN'] ? String(row['CURRENT MIN']).trim() : null,
    currentStepsMa: stepInfo.steps,
    currentStepRaw: stepInfo.raw,
    flicker: flickerInfo.type,
    flickerRaw: flickerInfo.raw,
    ratedPower,
    ratedPowerRaw: row['RATED POWER'] ? String(row['RATED POWER']).trim() : null,
    effectiveMaxPowerW,
    isFixedSingleVoltageCC,
    quarantineReasons,
    isQuarantined: quarantineReasons.length > 0,
    efficiency,
    stock,
    dataSource,
    flags,
  });
});

// Assert on load: 176 drivers, 0 missing family, 0 missing voltage/power/Imax, DR-DA-0083 dropped.
assert.equal(parsedDrivers.length, 176, `Expected 176 drivers, got ${parsedDrivers.length}`);
assert.equal(parsedDrivers.some((d) => d.partNumber === 'DR-DA-0083'), false, 'DR-DA-0083 must be dropped');
assert.equal(parsedDrivers.filter((d) => d.familyNumber === null || d.familyNumber === undefined).length, 0, 'Missing familyNumber');
assert.equal(parsedDrivers.filter((d) => d.voltageMin === null || d.voltageMax === null).length, 0, 'Missing voltage');
assert.equal(parsedDrivers.filter((d) => d.ratedPower === null).length, 0, 'Missing ratedPower');
assert.equal(parsedDrivers.filter((d) => d.currentMax === null).length, 0, 'Missing currentMax');

// Output targets:
const srcDataDir = path.join(rootDir, 'src', 'data');
if (!fs.existsSync(srcDataDir)) {
  fs.mkdirSync(srcDataDir, { recursive: true });
}
const srcJsonPath = path.join(srcDataDir, 'drivers.json');
fs.writeFileSync(srcJsonPath, JSON.stringify(parsedDrivers, null, 2), 'utf-8');

const publicDir = path.join(rootDir, 'public');
if (!fs.existsSync(publicDir)) {
  fs.mkdirSync(publicDir, { recursive: true });
}
const publicJsonPath = path.join(publicDir, 'drivers.json');
fs.writeFileSync(publicJsonPath, JSON.stringify(parsedDrivers, null, 2), 'utf-8');

const familyCounts = new Map();
for (const driver of parsedDrivers) {
  if (driver.familyNumber !== null) {
    familyCounts.set(driver.familyNumber, (familyCounts.get(driver.familyNumber) || 0) + 1);
  }
}
const multiDriverFamilies = [...familyCounts.values()].filter((count) => count > 1).length;

console.log(`\n✅ Converted ${parsedDrivers.length} drivers (skipped ${skippedDrivers.length} blank rows).`);
console.log(`   ${familyCounts.size} families; ${multiDriverFamilies} contain multiple models.`);
console.log(`\n⚠️ Sheet Data Flags (${flaggedDrivers.length}):`);
flaggedDrivers.forEach((f) => console.log(`  - ${f}`));
console.log(`\nSaved output files:\n  - ${srcJsonPath}\n  - ${publicJsonPath}`);
