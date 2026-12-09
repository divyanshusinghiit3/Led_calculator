import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
const rootDir = path.dirname(fileURLToPath(import.meta.url));
const server = await createServer({ configFile: false, root: rootDir, appType: 'custom', server: { middlewareMode: true } });
try {
  const leds = JSON.parse(readFileSync(path.join(rootDir, 'src/data/leds.json'), 'utf8'));
  const spec = leds.specs.find(s => s.partNumber === 'IS-LB-0001-M01');
  const { matchDrivers, DEFAULT_LED_PROFILE, ALL_DRIVERS, ALL_PROFILES } = await server.ssrLoadModule('/src/algorithm/driverCalculator.ts');
  const { calculateArrangement } = await server.ssrLoadModule('/src/algorithm/arrangementEngine.ts');
  const LENGTH = 2150;
  const arr = calculateArrangement({ spec, family: null, targetLengthMm: LENGTH, electricalLengthMm: LENGTH, driveLevelW: 32, maxAllowedPower_W: null, voltageOverrideV: 30, driveTypeOverride: 'CC', roundDownOverrun: false, selectedCct: '827', availableLeds: leds.specs });
  const lpl2 = ALL_PROFILES.find(p => p.id === 'LPL2');
  const profile = {...DEFAULT_LED_PROFILE, ledTypeMode:'catalog', selectedSpecId:spec.partNumber, selectedFamilyId:null, driveType:'CC', voltageV:arr.voltageV, voltageVHi:arr.voltageV, ratingUnit:'W/m', ratingValue:arr.driveLevel_W, powerDensityWm:arr.driveLevel_W, dimmingPreference:'Non-Dim', flickerPreference:'Flicker-free', selv:'SELV', inStockOnly:true, driverLocation:'Auto', selectedProfile:lpl2, selectedProfileId:'LPL2', maxAllowedPower_W:null, powerCapW:null, maxLoadingPercent:90};
  const calc={lengthMm:LENGTH,lengthM:2.15,lengthBasis:profile.lengthBasis,voltageV:arr.voltageV,ratingUnit:'W/m',ratingValue:arr.driveLevel_W,powerDensityWm:arr.driveLevel_W,currentPerM:arr.driveLevel_W/arr.voltageV*1000,totalCurrent_mA:arr.current_mA,exactCurrent_mA:arr.current_mA,totalPower_W:arr.power_W,calculatedPower_W:arr.power_W,designPower_W:arr.power_W,ratedPower_W:arr.calculationTrace?.pRatedTotal_W ?? arr.power_W,powerCapW:null,minDriverRating_W:arr.power_W/0.9,maxLoadingPercent:90};
  const r = matchDrivers(profile, LENGTH, arr.achievedLengthMm, ALL_DRIVERS, 1, true, calc, arr);
  console.log('need', arr.current_mA.toFixed(3), 'combos', r.familyCombos.length);
  for (const c of r.familyCombos) {
    console.log(
      c.totalSet_mA.toFixed(3).padStart(8),
      'drv', c.driverCount,
      'fam', c.familyLabel,
      c.members.map(m=>m.count+'x'+m.driver.partNumber).join('+'),
      'unver', c.isUnverified,
      'ovd', c.hasSetpointOverdrive,
      'warn', (c.voltageWarnings||[]).length,
      'need/set', c.units.map(u=>u.needMa.toFixed(0)+'/'+u.setMa.toFixed(0)).join(' ')
    );
  }
} finally { await server.close(); }
