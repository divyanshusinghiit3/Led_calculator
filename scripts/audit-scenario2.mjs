import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ configFile: false, root: rootDir, appType: 'custom', server: { middlewareMode: true } });

try {
  const { matchDrivers, DEFAULT_LED_PROFILE, ALL_DRIVERS } = await server.ssrLoadModule('/src/algorithm/driverCalculator.ts');
  for (const flicker of ['Any', 'Flicker', 'Flicker-free']) {
    for (const location of ['Integral', 'Remote']) {
      for (const selv of ['Any', 'SELV']) {
        const profile = {
          ...DEFAULT_LED_PROFILE,
          ledTypeMode: 'custom', driveType: 'CC', voltageV: 30, voltageVHi: 30,
          ratingUnit: 'W/m', ratingValue: 30, powerDensityWm: 30,
          dimmingPreference: 'Non-Dim', flickerPreference: flicker, selv,
          inStockOnly: false, driverLocation: location,
          selectedProfileId: 'LPL2', selectedProfile: null, powerCapW: null, maxAllowedPower_W: null,
        };
        const r = matchDrivers(profile, 2389, 2389, ALL_DRIVERS, 1);
        console.log(flicker, location, selv, '=> feasible', r.feasibleDrivers.length, 'combos', r.familyCombos.length,
          'best', r.bestMatch?.driver.partNumber, 'bestLoad', r.bestMatch?.loadPercent,
          'comboBest', r.familyCombos[0]?.id, r.familyCombos[0]?.worstLoadPercent);
      }
    }
  }
} finally {
  await server.close();
}
