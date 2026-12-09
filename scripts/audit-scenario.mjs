import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ configFile: false, root: rootDir, appType: 'custom', server: { middlewareMode: true } });

try {
  const { matchDrivers, DEFAULT_LED_PROFILE, ALL_DRIVERS } = await server.ssrLoadModule('/src/algorithm/driverCalculator.ts');

  const profile = {
    ...DEFAULT_LED_PROFILE,
    ledTypeMode: 'custom',
    driveType: 'CC',
    voltageV: 30,
    voltageVHi: 30,
    ratingUnit: 'W/m',
    ratingValue: 30,
    powerDensityWm: 30,
    dimmingPreference: 'Non-Dim',
    flickerPreference: 'Flicker',
    selv: 'Any',
    inStockOnly: false,
    driverLocation: 'Integral',
    selectedProfileId: 'LPL2',
    selectedProfile: null,
    powerCapW: null,
    maxAllowedPower_W: null,
  };
  const result = matchDrivers(profile, 2389, 2389, ALL_DRIVERS, 1);

  console.log('CALC', JSON.stringify({
    lengthMm: result.calculation.lengthMm,
    voltageV: result.calculation.voltageV,
    pCalc: result.calculation.calculatedPower_W,
    pDesign: result.calculation.designPower_W,
    iExact: result.calculation.exactCurrent_mA,
    iDisplay: result.calculation.totalCurrent_mA,
    currentPerM: result.calculation.currentPerM,
    minDriverRating: result.calculation.minDriverRating_W,
    loadCap: result.calculation.maxLoadingPercent,
  }, null, 2));

  console.log('\nFEASIBLE', result.feasibleDrivers.length);
  for (const c of result.feasibleDrivers) {
    console.log(c.driver.partNumber, 'load', c.loadPercent, 'rated', c.driver.ratedPower,
      'V', c.driver.voltageMin + '-' + c.driver.voltageMax,
      'I', c.driver.currentMin + '-' + c.driver.currentMax,
      'set', (c.candidateGroups || []).map(g => g.setMa).join(','),
      'pMax', c.effectiveMaxPowerW, 'flk', c.driver.flicker);
  }

  console.log('\nCOMBOS', result.familyCombos.length);
  for (const combo of result.familyCombos.slice(0, 12)) {
    console.log('---', combo.id, combo.ratedPowerTotal_W + 'W', combo.worstLoadPercent + '%', 'stock', combo.stockOk);
    for (const u of combo.units) {
      console.log('   ', u.sectionMm.toFixed(2) + 'mm', u.partNumber, 'need', u.needMa.toFixed(2), 'set', u.setMa, 'load', u.loadPercent + '%');
    }
    console.log('    totalNeed', combo.units.reduce((s, u) => s + u.needMa, 0).toFixed(2), 'totalSet', combo.units.reduce((s, u) => s + u.setMa, 0));
  }
} finally {
  await server.close();
}
