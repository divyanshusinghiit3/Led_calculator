import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ configFile: false, root: rootDir, appType: 'custom', server: { middlewareMode: true } });

const LENGTH = 2389;
const VOLTAGE = 30;
const W_PER_M = 30;
const LOAD_CAP = 90;

try {
  const { matchDrivers, DEFAULT_LED_PROFILE, ALL_DRIVERS } = await server.ssrLoadModule('/src/algorithm/driverCalculator.ts');
  const pEff = W_PER_M * (LENGTH / 1000);
  const exactCurrent_mA = (pEff / VOLTAGE) * 1000;
  const overrideCalculation = {
    lengthMm: LENGTH,
    lengthM: LENGTH / 1000,
    lengthBasis: 'led',
    voltageV: VOLTAGE,
    ratingUnit: 'W/m',
    ratingValue: W_PER_M,
    powerDensityWm: W_PER_M,
    currentPerM: (W_PER_M / VOLTAGE) * 1000,
    totalCurrent_mA: Math.round(exactCurrent_mA),
    exactCurrent_mA,
    totalPower_W: pEff,
    calculatedPower_W: pEff,
    designPower_W: pEff,
    ratedPower_W: W_PER_M * (LENGTH / 1000),
    powerCapW: null,
    minDriverRating_W: pEff / (LOAD_CAP / 100),
    maxLoadingPercent: LOAD_CAP,
  };

  for (const flickerPreference of ['Any', 'Flicker', 'Flicker-free']) {
    const profile = {
      ...DEFAULT_LED_PROFILE,
      ledTypeMode: 'custom', driveType: 'CC', voltageV: VOLTAGE, voltageVHi: VOLTAGE,
      ratingUnit: 'W/m', ratingValue: W_PER_M, powerDensityWm: W_PER_M,
      dimmingPreference: 'Non-Dim', flickerPreference, selv: 'Any',
      inStockOnly: false, driverLocation: 'Remote',
      selectedProfileId: 'LPL2', selectedProfile: null, powerCapW: null, maxAllowedPower_W: null,
      maxLoadingPercent: LOAD_CAP,
    };
    const r = matchDrivers(profile, LENGTH, LENGTH, ALL_DRIVERS, 1, true, overrideCalculation, null);
    console.log('\n=== flicker:', flickerPreference, '===');
    console.log('calc', JSON.stringify({
      exactCurrent: r.calculation.exactCurrent_mA,
      roundedCurrent: r.calculation.totalCurrent_mA,
      designPower: r.calculation.totalPower_W,
      minRating: r.calculation.minDriverRating_W,
      maxLoad: r.calculation.maxLoadingPercent,
    }));
    if (r.bestMatch) {
      const d = r.bestMatch.driver;
      console.log('best', d.partNumber, 'ratedW', d.ratedPower, 'load', r.bestMatch.loadPercent,
        'set', r.bestMatch.setMa, 'range', d.currentMin + '-' + d.currentMax,
        'margin%', r.bestMatch.voltageMarginPercent, 'overshoot%', r.bestMatch.setpointOvershootPercent,
        'edge', r.bestMatch.voltageEdgeWarning, 'unver', r.bestMatch.isUnverified);
    } else {
      console.log('best NONE');
    }
    console.log('feasible', r.feasibleDrivers.length, 'combos', r.familyCombos.length);
    for (const combo of r.familyCombos.slice(0, 8)) {
      console.log('combo', combo.id, 'rated', combo.ratedPowerTotal_W, 'worst', combo.worstLoadPercent,
        'need', combo.totalNeed_mA, 'set', combo.totalSet_mA, 'ratedI', combo.totalRated_mA,
        'overdrive', combo.hasSetpointOverdrive, 'warn', combo.voltageWarnings);
      console.log('  ', combo.units.map(u => `${u.partNumber}@${u.sectionMm.toFixed(1)} need${u.needMa.toFixed(1)} set${u.setMa} rated${u.ratedMa?.toFixed(1)} ${u.loadPercent}% os${u.overshootPercent}%`).join(' | '));
    }
  }
} finally {
  await server.close();
}
