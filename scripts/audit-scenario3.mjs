import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ configFile: false, root: rootDir, appType: 'custom', server: { middlewareMode: true } });

try {
  const { matchDrivers, DEFAULT_LED_PROFILE, ALL_DRIVERS } = await server.ssrLoadModule('/src/algorithm/driverCalculator.ts');
  const profile = {
    ...DEFAULT_LED_PROFILE,
    ledTypeMode: 'custom', driveType: 'CC', voltageV: 30, voltageVHi: 30,
    ratingUnit: 'W/m', ratingValue: 30, powerDensityWm: 30,
    dimmingPreference: 'Non-Dim', flickerPreference: 'Any', selv: 'Any',
    inStockOnly: false, driverLocation: 'Integral',
    selectedProfileId: 'LPL2', selectedProfile: null, powerCapW: null, maxAllowedPower_W: null,
  };
  const r = matchDrivers(profile, 2389, 2389, ALL_DRIVERS, 1);
  console.log('combos', r.familyCombos.length);
  for (const combo of r.familyCombos) {
    console.log(combo.id, 'rated', combo.ratedPowerTotal_W, 'worst', combo.worstLoadPercent, 'spread', combo.loadSpreadPercent, 'stock', combo.stockOk, 'unver', combo.isUnverified);
    console.log('  ', combo.units.map(u => `${u.partNumber}@${u.sectionMm.toFixed(1)}mm need${u.needMa.toFixed(1)} set${u.setMa} ${u.loadPercent}%`).join(' | '));
  }
} finally {
  await server.close();
}
