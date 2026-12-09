import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ configFile: false, root: rootDir, appType: 'custom', server: { middlewareMode: true, hmr: false } });
const leds = JSON.parse(readFileSync(path.join(rootDir, 'src/data/leds.json'), 'utf8'));
const spec = leds.specs.find((s) => s.partNumber === 'IS-LB-0017-M01');
const EPS = 1e-6;
let lowerStepGapMa = () => 50;

function pMaxOf(driver) {
  const rated = driver.ratedPower ?? 0;
  if (driver.effectiveMaxPowerW !== undefined && driver.effectiveMaxPowerW !== null) return driver.effectiveMaxPowerW;
  if (driver.currentMax && driver.voltageMax) return Math.min(rated, (driver.currentMax * driver.voltageMax) / 1000);
  return rated;
}

function checkCandidate(candidate, calc, isCV, loadCap) {
  const { driver } = candidate;
  const pMax = pMaxOf(driver);
  const setPower = (candidate.candidateGroups ?? []).reduce((sum, group) => sum + (group.voltageV * group.setMa) / 1000, 0);
  for (const group of candidate.candidateGroups ?? []) {
    if (!isCV) {
      const groupTolerance = lowerStepGapMa(driver.currentStepsMa);
      assert.ok(group.setMa + EPS >= group.currentNeed_mA - groupTolerance, `${driver.partNumber} exceeds lower-step tolerance`);
      assert.ok(group.setMa <= (driver.currentMax ?? 0) + EPS, `${driver.partNumber} set ${group.setMa} > Imax`);
    }
    const groupPower = (group.voltageV * group.setMa) / 1000;
    assert.ok(groupPower <= pMax + EPS, `${driver.partNumber} set power ${groupPower} > Pmax ${pMax}`);
    const expectedLoad = Number(((groupPower / pMax) * 100).toFixed(1));
    assert.equal(group.loadPercent, expectedLoad, `${driver.partNumber} group load mismatch`);
  }
  if (!isCV && candidate.splitCount <= 1) {
    const expectedLoad = Number(((setPower / pMax) * 100).toFixed(1));
    assert.equal(candidate.loadPercent, expectedLoad, `${driver.partNumber} load ${candidate.loadPercent} != ${expectedLoad}`);
    assert.ok(candidate.loadPercent <= loadCap + EPS);
  }
}

function checkCombos(result, calc, isCV, loadCap, fixtureLengthMm) {
  const combos = result.familyCombos;
  const rank = (combo) => [
    combo.stockOk ? 0 : 1,
    Math.round(Math.abs(combo.totalSet_mA - combo.totalNeed_mA) * 1e6),
    combo.hasSetpointOverdrive ? 1 : 0,
    combo.isUnverified ? 1 : 0,
    combo.driverCount,
  ];
  for (let i = 1; i < combos.length; i++) {
    const a = rank(combos[i - 1]);
    const b = rank(combos[i]);
    let ordered = true;
    for (let j = 0; j < a.length; j++) {
      if (a[j] < b[j]) break;
      if (a[j] > b[j]) { ordered = false; break; }
    }
    assert.ok(ordered, 'combos not sorted by stock, overdrive, setpoint accuracy, verification and driver count');
  }
  const ids = new Set();
  for (const combo of combos) {
    assert.ok(!ids.has(combo.id), `duplicate combo id ${combo.id}`);
    ids.add(combo.id);
    assert.equal(combo.units.length, combo.driverCount);
    let need = 0, set = 0, rated = 0, worst = 0, sectionMm = 0;
    let overdrive = false;
    for (const unit of combo.units) {
      const member = combo.members.find((m) => m.driver.partNumber === unit.partNumber);
      assert.ok(member, `${combo.id} unit ${unit.partNumber} missing member`);
      const driver = member.driver;
      const pMax = pMaxOf(driver);
      need += unit.needMa;
      set += unit.setMa;
      rated += unit.ratedMa ?? 0;
      sectionMm += unit.sectionMm;
      assert.ok(unit.needMa > 0, `${combo.id} unit need <= 0`);
      assert.ok(unit.ratedMa === undefined || Math.abs(unit.ratedMa - unit.needMa) < EPS || unit.ratedMa >= unit.needMa - EPS,
        `${combo.id} rated ${unit.ratedMa} < need ${unit.needMa}`);
      if (!isCV) {
        const unitTolerance = lowerStepGapMa(driver.currentStepsMa);
        assert.ok(unit.setMa + EPS >= unit.needMa - unitTolerance, `${combo.id} exceeds lower-step tolerance`);
        assert.ok(unit.setMa <= (driver.currentMax ?? 0) + EPS, `${combo.id} set ${unit.setMa} > Imax ${driver.currentMax}`);
        assert.ok(unit.setMa >= (driver.currentMin ?? 0) - EPS, `${combo.id} set ${unit.setMa} < Imin ${driver.currentMin}`);
        assert.ok(unit.setMa <= (unit.ratedMa ?? 0) * 1.05 + EPS, `${combo.id} set ${unit.setMa} > rated*1.05 ${unit.ratedMa}`);
      }
      const power = (30 * unit.setMa) / 1000;
      assert.ok(power <= pMax + EPS, `${combo.id} ${driver.partNumber} power ${power} > Pmax ${pMax}`);
      const expectedLoad = Number(((power / pMax) * 100).toFixed(1));
      assert.equal(unit.loadPercent, expectedLoad, `${combo.id} ${driver.partNumber} load ${unit.loadPercent} != ${expectedLoad}`);
      assert.ok(unit.loadPercent <= loadCap + EPS, `${combo.id} load ${unit.loadPercent} > cap ${loadCap}`);
      worst = Math.max(worst, unit.loadPercent);
      if (unit.ratedMa !== undefined && unit.setMa > unit.ratedMa + EPS) overdrive = true;
    }
    assert.ok(Math.abs(need - calc.exactCurrent_mA) < 1e-6, `${combo.id} need ${need} != exact ${calc.exactCurrent_mA}`);
    assert.ok(Math.abs(need - combo.totalNeed_mA) < 1e-6, `${combo.id} total need mismatch`);
    assert.ok(Math.abs(set - combo.totalSet_mA) < 1e-6, `${combo.id} total set mismatch`);
    assert.ok(
      combo.totalSet_mA - combo.totalNeed_mA <= 100 + EPS,
      `${combo.id} total set ${combo.totalSet_mA} exceeds need ${combo.totalNeed_mA} by more than 50 mA`
    );
    assert.ok(Math.abs(rated - combo.totalRated_mA) < 1e-6, `${combo.id} total rated mismatch`);
    assert.ok(Math.abs(sectionMm - fixtureLengthMm) < 0.01, `${combo.id} sections ${sectionMm} != fixture ${fixtureLengthMm}`);
    assert.equal(combo.hasSetpointOverdrive, overdrive, `${combo.id} overdrive flag mismatch`);
    assert.equal(combo.worstLoadPercent, worst, `${combo.id} worst load mismatch`);
    const families = new Set(combo.members.map((m) => m.driver.familyNumber));
    assert.equal(families.size, 1, `${combo.id} mixes families`);
    const stockOk = combo.members.every((m) => m.stockAvailable !== null && m.stockAvailable >= m.stockNeed);
    assert.equal(combo.stockOk, stockOk, `${combo.id} stock flag mismatch`);
    const ratedTotal = combo.members.reduce((sum, m) => sum + (m.driver.ratedPower ?? 0) * m.count, 0);
    assert.ok(Math.abs(ratedTotal - combo.ratedPowerTotal_W) < EPS, `${combo.id} rated total mismatch`);
  }
}

try {
  const { matchDrivers, DEFAULT_LED_PROFILE, ALL_DRIVERS } = await server.ssrLoadModule('/src/algorithm/driverCalculator.ts');
  const { calculateArrangement } = await server.ssrLoadModule('/src/algorithm/arrangementEngine.ts');
  ({ lowerStepGapMa } = await server.ssrLoadModule('/src/algorithm/combinationEngine.ts'));

  const length = 2389, voltage = 30, wPerM = 30, loadCap = 90;
  const pEff = wPerM * (length / 1000);
  const current = (pEff / voltage) * 1000;

  for (const flickerPreference of ['Any', 'Flicker', 'Flicker-free']) {
    const profile = {
      ...DEFAULT_LED_PROFILE, ledTypeMode: 'custom', driveType: 'CC', voltageV: voltage, voltageVHi: voltage,
      ratingUnit: 'W/m', ratingValue: wPerM, powerDensityWm: wPerM,
      dimmingPreference: 'Non-Dim', flickerPreference, selv: 'Any',
      inStockOnly: false, driverLocation: 'Remote', selectedProfileId: 'LPL2', selectedProfile: null,
      powerCapW: null, maxAllowedPower_W: null, maxLoadingPercent: loadCap,
    };
    const calcOverride = {
      lengthMm: length, lengthM: length / 1000, lengthBasis: 'led', voltageV: voltage,
      ratingUnit: 'W/m', ratingValue: wPerM, powerDensityWm: wPerM, currentPerM: (wPerM / voltage) * 1000,
      totalCurrent_mA: Math.round(current), exactCurrent_mA: current,
      totalPower_W: pEff, calculatedPower_W: pEff, designPower_W: pEff,
      ratedPower_W: pEff, powerCapW: null,
      minDriverRating_W: pEff / (loadCap / 100), maxLoadingPercent: loadCap,
    };
    const result = matchDrivers(profile, length, length, ALL_DRIVERS, 1, true, calcOverride, null);
    assert.ok(Math.abs(result.calculation.exactCurrent_mA - current) < EPS);
    assert.equal(result.calculation.totalCurrent_mA, Math.round(current));
    for (const candidate of result.feasibleDrivers) checkCandidate(candidate, result.calculation, false, loadCap);
    checkCombos(result, result.calculation, false, loadCap, length);
    console.log(`custom ${flickerPreference}: ${result.feasibleDrivers.length} singles, ${result.familyCombos.length} combos OK`);
  }

  const arrangement = calculateArrangement({
    spec, family: null, targetLengthMm: length, electricalLengthMm: length,
    driveLevelW: null, maxAllowedPower_W: null, voltageOverrideV: voltage, driveTypeOverride: 'CC',
    roundDownOverrun: false, selectedCct: 'Std', availableLeds: leds.specs,
  });
  const profile = {
    ...DEFAULT_LED_PROFILE, ledTypeMode: 'catalog', selectedSpecId: spec.partNumber, selectedFamilyId: null,
    driveType: 'CC', voltageV: arrangement.voltageV, voltageVHi: arrangement.voltageV,
    ratingUnit: 'W/m', ratingValue: arrangement.driveLevel_W, powerDensityWm: arrangement.driveLevel_W,
    dimmingPreference: 'Non-Dim', flickerPreference: 'Flicker-free', selv: 'Any',
    inStockOnly: false, driverLocation: 'Remote', maxAllowedPower_W: null, powerCapW: null, maxLoadingPercent: loadCap,
  };
  const calcOverride = {
    lengthMm: length, lengthM: length / 1000, lengthBasis: profile.lengthBasis,
    voltageV: arrangement.voltageV, ratingUnit: 'W/m', ratingValue: arrangement.driveLevel_W,
    powerDensityWm: arrangement.driveLevel_W, currentPerM: (arrangement.driveLevel_W / arrangement.voltageV) * 1000,
    totalCurrent_mA: arrangement.current_mA, exactCurrent_mA: arrangement.current_mA,
    totalPower_W: arrangement.power_W, calculatedPower_W: arrangement.power_W, designPower_W: arrangement.power_W,
    ratedPower_W: arrangement.calculationTrace.pRatedTotal_W,
    powerCapW: null, minDriverRating_W: arrangement.power_W / (loadCap / 100), maxLoadingPercent: loadCap,
  };
  const catalogResult = matchDrivers(profile, length, arrangement.achievedLengthMm, ALL_DRIVERS, 1, true, calcOverride, arrangement);
  for (const candidate of catalogResult.feasibleDrivers) checkCandidate(candidate, catalogResult.calculation, false, loadCap);
  checkCombos(catalogResult, catalogResult.calculation, false, loadCap, length);
  console.log(`catalog: ${catalogResult.feasibleDrivers.length} singles, ${catalogResult.familyCombos.length} combos OK`);
  console.log('All calculation invariants passed.');
} finally {
  await server.close();
}
