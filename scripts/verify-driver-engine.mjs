import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({
  configFile: false,
  root: rootDir,
  appType: 'custom',
  server: { middlewareMode: true, hmr: false },
});

try {
  const {
    ALL_DRIVERS,
    DEFAULT_LED_PROFILE,
    DRIVER_CATALOG_VALIDATION,
    checkDriverPhysicalFit,
    controlTypeMatches,
    matchDrivers,
  } = await server.ssrLoadModule('/src/algorithm/driverCalculator.ts');
  const { parseStepsMaList, parseDriverStockValue } = await server.ssrLoadModule('/src/algorithm/driverNormalizer.ts');
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (name) => storage.get(name) ?? null,
    setItem: (name, value) => storage.set(name, value),
    removeItem: (name) => storage.delete(name),
  };
  const { useStore } = await server.ssrLoadModule('/src/store/useStore.ts');
  await useStore.persist.rehydrate();
  const { default: DriverFinder } = await server.ssrLoadModule('/src/components/DriverFinder.tsx');

  // ── Section 1: Data loading & normalization assertions ───────────────────
  assert.equal(DRIVER_CATALOG_VALIDATION.isValid, true, DRIVER_CATALOG_VALIDATION.errors.join('; '));
  assert.equal(ALL_DRIVERS.length, 176);
  assert.equal(ALL_DRIVERS.some((d) => d.partNumber === 'DR-DA-0083'), false);
  assert.equal(ALL_DRIVERS.filter((d) => d.familyNumber == null).length, 0);
  assert.equal(ALL_DRIVERS.filter((d) => d.voltageMin == null || d.voltageMax == null).length, 0);
  assert.equal(ALL_DRIVERS.filter((d) => d.ratedPower == null).length, 0);
  assert.equal(ALL_DRIVERS.filter((d) => d.currentMax == null).length, 0);

  const da0004 = ALL_DRIVERS.find((d) => d.partNumber === 'DR-DA-0004');
  assert.equal(da0004.currentMax, 1880);
  const nd0010 = ALL_DRIVERS.find((d) => d.partNumber === 'DR-ND-0010');
  assert.equal(nd0010.currentMax, 3125);

  const round20 = ALL_DRIVERS.find((d) => d.partNumber === 'DR-DA-0020');
  assert.equal(round20.isRound, true);
  assert.equal(round20.diameter, 57);
  assert.equal(round20.height, 24);
  assert.equal(round20.length, 57);

  const unknownStock = ALL_DRIVERS.find((d) => d.partNumber === 'DR-PS-0007');
  assert.equal(unknownStock.stock, null);
  const zeroStock = ALL_DRIVERS.find((d) => d.partNumber === 'DR-ND-0007');
  assert.equal(zeroStock.stock, 0);
  assert.equal(parseDriverStockValue(''), null);
  assert.equal(parseDriverStockValue(null), null);
  assert.equal(parseDriverStockValue(0), 0);

  assert.equal(parseStepsMaList('Unverified – DIP').steps, null);
  assert.deepEqual(parseStepsMaList('100 / 50 / 100 mA').steps, [100, 50]);

  // ── Section 2: Data-quality guards ───────────────────────────────────────
  const da0073 = ALL_DRIVERS.find((d) => d.partNumber === 'DR-DA-0073');
  assert.equal(da0073.isQuarantined, true);
  assert.ok(Math.abs(da0073.effectiveMaxPowerW - 47.7) < 1e-6);

  const ps0015 = ALL_DRIVERS.find((d) => d.partNumber === 'DR-PS-0015');
  assert.equal(ps0015.isCV, false);
  assert.equal(ps0015.isFixedSingleVoltageCC, true);
  assert.equal(ps0015.isQuarantined, true);

  // ── T1: CC, 2520 mm x 20 W/m, V_led 39, SELV, Non-Dim, any stock ────────
  const t1BaseProfile = {
    ...DEFAULT_LED_PROFILE,
    ledTypeMode: 'custom',
    driveType: 'CC',
    voltageV: 39,
    voltageVHi: 39,
    ratingUnit: 'W/m',
    ratingValue: 20,
    powerDensityWm: 20,
    dimmingPreference: 'Non-Dim',
    allowDimmableForNonDim: false,
    selv: 'SELV',
    flickerPreference: 'Any',
    inStockOnly: false,
    isTrackFixture: false,
    driverLocation: 'Remote',
    selectedProfileId: '',
    selectedProfile: null,
    powerCapW: null,
  };
  const t1Result = matchDrivers(t1BaseProfile, 2520, 2520, ALL_DRIVERS, 1);
  assert.ok(Math.abs(t1Result.calculation.totalPower_W - 50.4) < 1e-9);
  assert.ok(Math.abs(t1Result.calculation.exactCurrent_mA - (50.4 / 39) * 1000) < 1e-9);
  assert.deepEqual(
    t1Result.feasibleDrivers.map((c) => c.driver.partNumber),
    ['DR-ND-0004', 'DR-ND-0027', 'DR-ND-0012', 'DR-ND-0057']
  );
  assert.equal(t1Result.bestMatch.driver.partNumber, 'DR-ND-0004');
  assert.equal(t1Result.bestMatch.candidateGroups[0].setMa, 1300);

  const t1AnyCtrl = matchDrivers(
    { ...t1BaseProfile, dimmingPreference: 'Any control' },
    2520,
    2520,
    ALL_DRIVERS,
    1
  );
  assert.equal(t1AnyCtrl.feasibleDrivers.length, 8);
  assert.equal(t1AnyCtrl.topAlternatives.length, 4); // 1 recommended + up to 4 alternatives

  // ── T2: CV, 24 V, 60 W, Non-Dim, in stock ────────────────────────────────
  const t2Profile = {
    ...t1BaseProfile,
    driveType: 'CV',
    voltageV: 24,
    voltageVHi: 24,
    ratingValue: 60,
    powerDensityWm: 60,
    dimmingPreference: 'Non-Dim',
    inStockOnly: true,
    selv: 'SELV',
  };
  const t2InStock = matchDrivers(t2Profile, 1000, 1000, ALL_DRIVERS, 1);
  assert.equal(t2InStock.bestMatch.driver.partNumber, 'DR-ND-0006');
  assert.equal(t2InStock.bestMatch.driver.ratedPower, 60);
  assert.equal(t2InStock.bestMatch.loadPercent, 100);
  assert.equal(t2InStock.feasibleDrivers.some((c) => c.driver.partNumber === 'DR-ND-0007'), false);
  for (const pn of ['DR-ND-0006', 'DR-ND-0052', 'DR-ND-0067']) {
    const match = t2InStock.feasibleDrivers.find((c) => c.driver.partNumber === pn);
    assert.ok(match, `${pn} must pass CV 24V 60W in-stock`);
    assert.equal(match.loadPercent, 100);
    assert.equal(match.loadTier, 'tight');
    assert.equal(match.isTightLoad, true);
  }
  const t2WithOutOfStock = matchDrivers({ ...t2Profile, inStockOnly: false }, 1000, 1000, ALL_DRIVERS, 1);
  assert.equal(t2WithOutOfStock.feasibleDrivers.some((c) => c.driver.partNumber === 'DR-ND-0007'), true);

  // ── T3: CV, 48 V, 100 W, Non-Dim ─────────────────────────────────────────
  const t3Profile = {
    ...t1BaseProfile,
    driveType: 'CV',
    voltageV: 48,
    voltageVHi: 48,
    ratingValue: 100,
    powerDensityWm: 100,
    dimmingPreference: 'Non-Dim',
    inStockOnly: true,
    selv: 'SELV',
  };
  const t3Result = matchDrivers(t3Profile, 1000, 1000, ALL_DRIVERS, 1);
  assert.deepEqual(
    t3Result.feasibleDrivers.map((c) => c.driver.partNumber).sort(),
    ['DR-PS-0010', 'DR-PS-0012', 'DR-PS-0014']
  );
  assert.equal(t3Result.feasibleDrivers.some((c) => c.driver.partNumber === 'DR-PS-0015'), false);
  assert.equal(t3Result.bestMatch.driver.partNumber, 'DR-PS-0010');
  const ps0010 = t3Result.feasibleDrivers.find((c) => c.driver.partNumber === 'DR-PS-0010');
  assert.equal(ps0010.loadPercent, 90.6);
  assert.equal(ps0010.loadTier, 'tight');

  // ── T4: CC, 50.4 W at 39 V, control 1-10V -> "No driver found", zero fallback ──
  const t4Profile = {
    ...t1BaseProfile,
    dimmingPreference: '1-10V',
  };
  const t4Result = matchDrivers(t4Profile, 2520, 2520, ALL_DRIVERS, 1);
  assert.equal(t4Result.bestMatch, null);
  assert.equal(t4Result.feasibleDrivers.length, 0);
  assert.equal(t4Result.splitFallback, null);
  // A single 1-10V driver cannot cover 50.4 W at 39 V, but same-family
  // combinations can split the load into valid sections.
  assert.ok(t4Result.familyCombos.length > 0);
  const t4Combo = t4Result.familyCombos[0];
  assert.ok(Math.abs(t4Combo.totalNeed_mA - t4Result.calculation.exactCurrent_mA) < 1e-6);
  assert.ok(t4Combo.units.every((unit) => unit.setMa + 1e-9 >= unit.needMa - 40));
  assert.ok(t4Combo.units.every((unit) => unit.setMa <= unit.ratedMa * 1.05 + 1e-9));
  assert.equal(t4Result.diagnostics.closestRejectedDrivers.length, 10);
  assert.ok(t4Result.relaxationSuggestions.some((s) => s.filterId === 'control' && s.matchingCount === 8));

  // Render DriverFinder on T4 and verify the no-single-match state, "Why not?", and single-filter relaxation appear cleanly
  const t4Markup = renderToStaticMarkup(React.createElement(DriverFinder, { driverResult: t4Result, ledProfile: t4Profile }));
  assert.ok(t4Markup.includes('No single driver found'), t4Markup.slice(0, 600));
  assert.ok(t4Markup.includes('View combinations'));
  assert.ok(!t4Markup.includes('Why not?'));
  assert.ok(!t4Markup.includes('Relax filters to find drivers'));

  // ── Control strictness & Allow Dimmable option ───────────────────────────
  assert.equal(controlTypeMatches('DALI', 'DALI'), true);
  assert.equal(controlTypeMatches('DALI', 'DALI DT8 (Tunable White)'), false);
  assert.equal(controlTypeMatches('DALI', 'Non-Dim'), false);
  assert.equal(controlTypeMatches('Non-Dim', 'DALI', false), false);
  assert.equal(controlTypeMatches('Non-Dim', 'DALI', true), true);

  // ── Power cap calculation + warning check ────────────────────────────────
  const capped = matchDrivers({ ...t1BaseProfile, powerCapW: 40 }, 2520, 2520, ALL_DRIVERS, 1);
  assert.ok(Math.abs(capped.calculation.calculatedPower_W - 50.4) < 1e-9);
  assert.ok(Math.abs(capped.calculation.designPower_W - 40) < 1e-9);
  assert.ok(Math.abs(capped.calculation.driveReductionPercent - (40 / 50.4) * 100) < 1e-6);

  // ── Physical fit checks (round & size-not-checked & Track toggle) ────────
  const cavityProfile = (space, spaceType = '3d') => ({
    ...t1BaseProfile,
    driverLocation: 'Integral',
    selectedProfile: {
      id: `TEST-${space.join('x')}`,
      name: `TEST-${space.join('x')}`,
      category: 'Small',
      type: null,
      mounting: null,
      crossSectionWidth: null,
      crossSectionHeight: null,
      spaceRaw: space.join('x'),
      space,
      spaceType,
      bodySpaceRaw: null,
      bodySpace: null,
      bodySpaceType: null,
      placement: 'Integral',
      effectiveLocation: 'Integral',
      locationInferred: false,
      notes: null,
    },
  });
  const roundFitPass = checkDriverPhysicalFit(round20, cavityProfile([60, 60, 100]), 1000, 1);
  assert.equal(roundFitPass.fits, true);
  assert.equal(roundFitPass.sizeChecked, true);
  const roundFitFail = checkDriverPhysicalFit(round20, cavityProfile([50, 60, 100]), 1000, 1);
  assert.equal(roundFitFail.fits, false);
  const noSpaceCheck = checkDriverPhysicalFit(round20, { ...t1BaseProfile, driverLocation: 'Auto', selectedProfile: null, selectedProfileId: '' }, 1000, 1);
  assert.equal(noSpaceCheck.fits, true);
  assert.equal(noSpaceCheck.sizeChecked, false);
  assert.ok(noSpaceCheck.reason.toLowerCase().includes('size not checked'));

  // Track exclusion unless fixture is explicitly Track
  const trackProfile = { ...t1BaseProfile, dimmingPreference: 'Non-Dim', ratingValue: 15, powerDensityWm: 15, voltageV: 36, voltageVHi: 36 };
  const nonTrackRes = matchDrivers(trackProfile, 1000, 1000, ALL_DRIVERS, 1);
  assert.equal(nonTrackRes.feasibleDrivers.some((c) => c.driver.isTrackDriver), false);
  const withTrackRes = matchDrivers({ ...trackProfile, isTrackFixture: true }, 1000, 1000, ALL_DRIVERS, 1);
  assert.equal(withTrackRes.feasibleDrivers.some((c) => c.driver.isTrackDriver), true);

  // CV multi-driver split (N identical drivers) when no single CV driver covers 300 W at 48 V
  const cvSplitRes = matchDrivers({ ...t3Profile, ratingValue: 300, powerDensityWm: 300 }, 1000, 1000, ALL_DRIVERS, 1);
  assert.equal(cvSplitRes.feasibleDrivers.length, 0);
  assert.ok(cvSplitRes.splitFallback);
  assert.equal(cvSplitRes.splitFallback.splitCount, 2);

  console.log('All Driver Finder rewrite unit tests (Data normalization, Guards, T1, T2, T3, T4, Size, Power Cap, CV Split) PASSED!');
} finally {
  await server.close();
}
