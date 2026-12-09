import fs from 'node:fs';

const drivers = JSON.parse(fs.readFileSync('src/data/drivers.json', 'utf-8'));

// Import logic replication from driverCalculator for direct acceptance testing
function calculateDriverCurrent(lengthMm, voltageV, ratingValue, ratingUnit = 'W/m', driveType = 'CC') {
  let currentPerM, powerPerM_W;
  if (ratingUnit === 'W/m') {
    powerPerM_W = ratingValue;
    currentPerM = powerPerM_W / voltageV;
  } else {
    currentPerM = ratingValue / 1000;
    powerPerM_W = voltageV * currentPerM;
  }
  const lengthM = lengthMm / 1000;
  const rawTotalCurrent = lengthMm * currentPerM;
  const rawTotalPower = powerPerM_W * lengthM;
  const maxLoading = driveType === 'CC' ? 1.0 : 0.8;
  const minDriverRating = rawTotalPower / maxLoading;

  return {
    lengthMm,
    voltageV,
    ratingUnit,
    ratingValue,
    currentPerM: Number(currentPerM.toFixed(3)),
    powerPerM_W: Number(powerPerM_W.toFixed(2)),
    totalCurrent_mA: Math.round(rawTotalCurrent),
    totalPower_W: Number(rawTotalPower.toFixed(1)),
    minDriverRating_W: Number(minDriverRating.toFixed(1)),
  };
}

function matchDrivers(profile, lengthMm) {
  const calc = calculateDriverCurrent(
    lengthMm,
    profile.voltageV,
    profile.ratingValue,
    profile.ratingUnit,
    profile.driveType
  );

  const matches = [];

  for (const d of drivers) {
    const isDriverCV = Boolean(d.isCV || d.application?.includes('Constant Voltage'));
    if (profile.driveType === 'CC' && isDriverCV) continue;
    if (profile.driveType === 'CV' && !isDriverCV) continue;

    if (profile.controlType && profile.controlType !== 'Any') {
      const cType = d.controlType || '';
      if (profile.controlType === 'DALI DT8') {
        if (!cType.includes('DT8') && !cType.toLowerCase().includes('tunable')) continue;
      } else if (profile.controlType === 'DALI') {
        if (!cType.includes('DALI') || cType.includes('DT8') || cType.toLowerCase().includes('tunable')) continue;
      } else if (profile.controlType === 'Non-Dim') {
        if (cType !== 'Non-Dim') continue;
      }
    }

    if (profile.driveType === 'CC') {
      if (calc.voltageV < d.voltageMin || calc.voltageV > d.voltageMax) continue;
      if (d.currentMax === null || calc.totalCurrent_mA > d.currentMax) continue;
      if (d.currentMin !== null && d.currentMin === d.currentMax) {
        if (calc.totalCurrent_mA < d.currentMax * 0.95 || calc.totalCurrent_mA > d.currentMax * 1.05) continue;
      } else if (d.currentMin !== null && calc.totalCurrent_mA < d.currentMin) {
        continue;
      }
      const loadPercent = Number(((calc.totalPower_W / d.ratedPower) * 100).toFixed(1));
      if (loadPercent > 100) continue;
      matches.push({ driver: d, loadPercent });
    } else {
      // CV
      if (Math.abs(calc.voltageV - d.voltageMax) > 0.5) continue;
      if (d.currentMax !== null && calc.totalCurrent_mA > d.currentMax) continue;
      const loadPercent = Number(((calc.totalPower_W / d.ratedPower) * 100).toFixed(1));
      if (loadPercent > 80.001) continue;
      matches.push({ driver: d, loadPercent });
    }
  }

  return { calc, matches };
}

console.log('=== RUNNING ACCEPTANCE TESTS ===\n');

// 1. Worked Examples
const ex1 = calculateDriverCurrent(2520, 39, 20, 'W/m', 'CC');
console.log('Example 1 (CC 2520mm, 20W/m, 39V):');
console.log(`  I_per_m = ${ex1.currentPerM} A/m (expected: 0.513) -> ${ex1.currentPerM === 0.513 ? 'PASS' : 'FAIL'}`);
console.log(`  I_total = ${ex1.totalCurrent_mA} mA (expected: 1292) -> ${ex1.totalCurrent_mA === 1292 ? 'PASS' : 'FAIL'}`);
console.log(`  P_total = ${ex1.totalPower_W} W (expected: 50.4) -> ${ex1.totalPower_W === 50.4 ? 'PASS' : 'FAIL'}`);
console.log(`  Min Rating = ${ex1.minDriverRating_W} W (expected: 50.4) -> ${ex1.minDriverRating_W === 50.4 ? 'PASS' : 'FAIL'}`);

const ex2 = calculateDriverCurrent(5000, 24, 14.4, 'W/m', 'CV');
console.log('\nExample 2 (CV 5000mm, 14.4W/m, 24V):');
console.log(`  I_per_m = ${ex2.currentPerM} A/m (expected: 0.600) -> ${ex2.currentPerM === 0.6 ? 'PASS' : 'FAIL'}`);
console.log(`  I_total = ${ex2.totalCurrent_mA} mA (expected: 3000) -> ${ex2.totalCurrent_mA === 3000 ? 'PASS' : 'FAIL'}`);
console.log(`  P_total = ${ex2.totalPower_W} W (expected: 72.0) -> ${ex2.totalPower_W === 72 ? 'PASS' : 'FAIL'}`);
console.log(`  Min Rating = ${ex2.minDriverRating_W} W (expected: 90.0) -> ${ex2.minDriverRating_W === 90 ? 'PASS' : 'FAIL'}`);

const ex3 = calculateDriverCurrent(5000, 24, 600, 'mA/m', 'CV');
console.log('\nExample 3 (CV in mA/m: 5000mm, 600mA/m, 24V):');
console.log(`  W_per_m = ${ex3.powerPerM_W} W/m (expected: 14.40) -> ${ex3.powerPerM_W === 14.4 ? 'PASS' : 'FAIL'}`);
console.log(`  I_total = ${ex3.totalCurrent_mA} mA (expected: 3000) -> ${ex3.totalCurrent_mA === 3000 ? 'PASS' : 'FAIL'}`);
console.log(`  P_total = ${ex3.totalPower_W} W (expected: 72.0) -> ${ex3.totalPower_W === 72 ? 'PASS' : 'FAIL'}`);
console.log(`  Min Rating = ${ex3.minDriverRating_W} W (expected: 90.0) -> ${ex3.minDriverRating_W === 90 ? 'PASS' : 'FAIL'}`);

const ex4 = calculateDriverCurrent(3000, 12, 10, 'W/m', 'CV');
console.log('\nExample 4 (CV 3000mm, 10W/m, 12V):');
console.log(`  I_per_m = ${ex4.currentPerM} A/m (expected: 0.833) -> ${ex4.currentPerM === 0.833 ? 'PASS' : 'FAIL'}`);
console.log(`  I_total = ${ex4.totalCurrent_mA} mA (expected: 2500) -> ${ex4.totalCurrent_mA === 2500 ? 'PASS' : 'FAIL'}`);
console.log(`  P_total = ${ex4.totalPower_W} W (expected: 30.0) -> ${ex4.totalPower_W === 30 ? 'PASS' : 'FAIL'}`);
console.log(`  Min Rating = ${ex4.minDriverRating_W} W (expected: 37.5) -> ${ex4.minDriverRating_W === 37.5 ? 'PASS' : 'FAIL'}`);

// 2. CC Matching
const ccTest = matchDrivers({ voltageV: 39, ratingValue: 20, ratingUnit: 'W/m', driveType: 'CC', controlType: 'Any' }, 2520);
console.log('\nCC Matching Test for 2520mm @ 20W/m, 39V (total matches: ' + ccTest.matches.length + '):');
['DR-ND-0004', 'DR-ND-0012', 'DR-DA-0049'].forEach(target => {
  const found = ccTest.matches.find(m => m.driver.partNumber === target);
  console.log(`  ${target} in results? -> ${found ? `PASS (load: ${found.loadPercent}%, rated: ${found.driver.ratedPower}W)` : 'FAIL'}`);
});

// 3. CV Matching (24V, 72W)
const cvTest = matchDrivers({ voltageV: 24, ratingValue: 14.4, ratingUnit: 'W/m', driveType: 'CV', controlType: 'Any' }, 5000);
console.log('\nCV Matching Test for 5000mm @ 14.4W/m, 24V (72W load, total matches: ' + cvTest.matches.length + '):');
const hasDRND0055 = cvTest.matches.some(m => m.driver.partNumber === 'DR-ND-0055');
console.log(`  DR-ND-0055 (90W, 80% load) present? -> ${hasDRND0055 ? 'PASS' : 'FAIL'}`);
const hasUnder90W = cvTest.matches.some(m => m.driver.ratedPower < 90);
console.log(`  Any driver below 90W present? -> ${hasUnder90W ? 'FAIL (should never appear)' : 'PASS (none under 90W)'}`);
const hasNonDim = cvTest.matches.some(m => m.driver.controlType === 'Non-Dim');
const hasDali = cvTest.matches.some(m => m.driver.controlType?.includes('DALI'));
console.log(`  Contains Non-Dim? -> ${hasNonDim ? 'PASS' : 'FAIL'}`);
console.log(`  Contains DALI? -> ${hasDali ? 'PASS' : 'FAIL'}`);
const hasDA0017 = cvTest.matches.some(m => m.driver.partNumber === 'DR-DA-0017');
console.log(`  DR-DA-0017 (current written in A: 6.25A) present? -> ${hasDA0017 ? 'PASS' : 'FAIL'}`);

// 4. Data Classifications
const ps0015 = drivers.find(d => d.partNumber === 'DR-PS-0015');
console.log(`\nDR-PS-0015 classified as CV? -> ${ps0015?.isCV ? 'PASS' : 'FAIL'}`);
const nd0010 = drivers.find(d => d.partNumber === 'DR-ND-0010');
console.log(`DR-ND-0010 currentMax = 3125mA? -> ${nd0010?.currentMax === 3125 ? 'PASS' : 'FAIL'}`);

// 5. DALI vs DALI DT8 Strict Separation Test
console.log('\n--- DALI vs DALI DT8 Separation Test ---');
const pureDaliTest = matchDrivers({ voltageV: 24, ratingValue: 14.4, ratingUnit: 'W/m', driveType: 'CV', controlType: 'DALI' }, 2000);
const dt8InDali = pureDaliTest.matches.filter(m => m.driver.controlType?.includes('DT8') || m.driver.controlType?.includes('Tunable'));
console.log(`Selecting 'DALI' returns ZERO DALI DT8 drivers? -> ${dt8InDali.length === 0 ? 'PASS (0 DT8 drivers)' : `FAIL (${dt8InDali.length} DT8 drivers leaked)`}`);

const dt8Test = matchDrivers({ voltageV: 24, ratingValue: 14.4, ratingUnit: 'W/m', driveType: 'CV', controlType: 'DALI DT8' }, 2000);
const nonDt8InDt8 = dt8Test.matches.filter(m => !m.driver.controlType?.includes('DT8') && !m.driver.controlType?.includes('Tunable'));
console.log(`Selecting 'DALI DT8' returns ONLY DT8 drivers? -> ${nonDt8InDt8.length === 0 ? 'PASS' : 'FAIL'}`);

