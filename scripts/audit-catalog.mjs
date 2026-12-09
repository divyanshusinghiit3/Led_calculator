import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ configFile: false, root: rootDir, appType: 'custom', server: { middlewareMode: true } });

const leds = JSON.parse(readFileSync(path.join(rootDir, 'src/data/leds.json'), 'utf8'));
const spec = leds.specs.find((s) => s.partNumber === 'IS-LB-0017-M01');

try {
  const { matchDrivers, DEFAULT_LED_PROFILE, ALL_DRIVERS } = await server.ssrLoadModule('/src/algorithm/driverCalculator.ts');
  const { calculateArrangement } = await server.ssrLoadModule('/src/algorithm/arrangementEngine.ts');

  const LENGTH = 2389;
  const arr = calculateArrangement({
    spec,
    family: null,
    targetLengthMm: LENGTH,
    electricalLengthMm: LENGTH,
    driveLevelW: null,
    maxAllowedPower_W: null,
    voltageOverrideV: 30,
    driveTypeOverride: 'CC',
    roundDownOverrun: false,
    selectedCct: 'Std',
    availableLeds: leds.specs,
  });
  console.log('arrangement', JSON.stringify({
    mode: arr.arrangementMode,
    topology: arr.topology,
    achieved: arr.achievedLengthMm,
    overrun: arr.overrunMm,
    voltage: arr.voltageV,
    current: arr.current_mA,
    power: arr.power_W,
    driveLevel: arr.driveLevel_W,
    ratedLevel: arr.ratedLevel_W,
    cutPitch: arr.cutPitchMm,
    pieces: arr.calculationTrace?.pieces?.map(p => ({ pn: p.partNumber, mm: p.lengthMm, W: p.ratedW, count: p.count })),
    iRated: arr.calculationTrace?.iRatedTotal_mA,
    pRated: arr.calculationTrace?.pRatedTotal_W,
    iNeed: arr.calculationTrace?.iNeed_mA,
  }, null, 1));

  for (const flickerPreference of ['Any', 'Flicker', 'Flicker-free']) {
    const profile = {
      ...DEFAULT_LED_PROFILE,
      ledTypeMode: 'catalog', selectedSpecId: spec.partNumber, selectedFamilyId: null,
      driveType: 'CC', voltageV: arr.voltageV, voltageVHi: arr.voltageV,
      ratingUnit: 'W/m', ratingValue: arr.driveLevel_W, powerDensityWm: arr.driveLevel_W,
      dimmingPreference: 'Non-Dim', flickerPreference, selv: 'Any',
      inStockOnly: false, driverLocation: 'Remote',
      maxAllowedPower_W: null, powerCapW: null, maxLoadingPercent: 90,
    };
    const calcOverride = {
      lengthMm: LENGTH, lengthM: LENGTH / 1000, lengthBasis: profile.lengthBasis,
      voltageV: arr.voltageV, ratingUnit: 'W/m', ratingValue: arr.driveLevel_W,
      powerDensityWm: arr.driveLevel_W, currentPerM: (arr.driveLevel_W / arr.voltageV) * 1000,
      totalCurrent_mA: arr.current_mA, exactCurrent_mA: arr.current_mA,
      totalPower_W: arr.power_W, calculatedPower_W: arr.power_W, designPower_W: arr.power_W,
      powerCapW: null, minDriverRating_W: arr.power_W / 0.9, maxLoadingPercent: 90,
    };
    const r = matchDrivers(profile, LENGTH, arr.achievedLengthMm, ALL_DRIVERS, 1, true, calcOverride, arr);
    console.log('\n=== catalog flicker:', flickerPreference, '===');
    console.log('best', r.bestMatch ? `${r.bestMatch.driver.partNumber} load ${r.bestMatch.loadPercent} set ${r.bestMatch.setMa} margin ${r.bestMatch.voltageMarginPercent} edge ${r.bestMatch.voltageEdgeWarning}` : 'NONE', 'feasible', r.feasibleDrivers.length, 'combos', r.familyCombos.length);
    for (const combo of r.familyCombos.slice(0, 5)) {
      console.log('combo', combo.id, 'rated', combo.ratedPowerTotal_W, 'worst', combo.worstLoadPercent, 'need', combo.totalNeed_mA, 'set', combo.totalSet_mA, 'ratedI', combo.totalRated_mA, 'overdrive', combo.hasSetpointOverdrive, 'warn', combo.voltageWarnings);
      console.log('  ', combo.units.map(u => `${u.partNumber}@${u.sectionMm} need${u.needMa.toFixed(1)} set${u.setMa} rated${u.ratedMa?.toFixed(1)} ${u.loadPercent}%`).join(' | '));
    }
  }
} finally {
  await server.close();
}
