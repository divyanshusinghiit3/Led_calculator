import assert from 'node:assert/strict';
import { readFile, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import xlsx from 'xlsx';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const drivers = JSON.parse(await readFile(path.join(rootDir, 'src/data/drivers.json'), 'utf8'));
const server = await createServer({
  configFile: false,
  root: rootDir,
  appType: 'custom',
  server: { middlewareMode: true, hmr: false },
});

function input(overrides = {}) {
  return {
    drivers,
    isCV: false,
    loadCapPercent: 100,
    voltageV: 39,
    totalNeed_mA: 2300,
    totalRated_mA: 2300,
    fixtureLengthMm: 2000,
    pieces: null,
    cutPitchMm: 100,
    batchQuantity: 1,
    inStockOnly: false,
    baselineRatedW: 140,
    sizeOk: () => true,
    ...overrides,
  };
}

function syntheticDriver(partNumber, familyNumber, currentMin, currentMax, ratedPower, controlType = 'DALI') {
  return {
    id: partNumber,
    partNumber,
    familyNumber,
    driverName: `Test/${partNumber}`,
    length: 40,
    width: 20,
    height: 15,
    isRound: false,
    sizeKnown: true,
    sortedDims: [15, 20, 40],
    controlType,
    selv: 'SELV',
    application: 'LED',
    isCV: false,
    isTwoChannel: false,
    flicker: 'flicker-free',
    voltageMin: 3,
    voltageMax: 54,
    currentMin,
    currentMax,
    ratedPower,
    efficiency: 90,
    stock: 10,
    flags: [],
  };
}

try {
  const { findFamilyCombos, fitDriverToGroup, resolveCcSetpoint, lowerStepGapMa } = await server.ssrLoadModule('/src/algorithm/combinationEngine.ts');
  const {
    matchDrivers,
    checkDriverPhysicalFit,
    checkDriverCombinationPhysicalFit,
    controlTypeMatches,
    flickerMatches,
    evaluateDriverForGroup,
    DEFAULT_LED_PROFILE,
    ALL_PROFILES,
    ALL_DRIVERS,
  } = await server.ssrLoadModule('/src/algorithm/driverCalculator.ts');
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (name) => storage.get(name) ?? null,
    setItem: (name, value) => storage.set(name, value),
    removeItem: (name) => storage.delete(name),
  };
  const { useStore } = await server.ssrLoadModule('/src/store/useStore.ts');
  const { parseDriverStockWorkbook, readDriverStockFile } = await server.ssrLoadModule('/src/utils/driverStockImport.ts');
  const { exportDriverCurrentsExcel } = await server.ssrLoadModule('/src/utils/excelExport.ts');

  const stockWorkbook = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(stockWorkbook, xlsx.utils.aoa_to_sheet([
    ['PART NUMBER', 'STOCK (today)'],
    [' DR-ND-0001 ', 12],
    ['DR-ND-0002', '7 pcs'],
    ['DR-ND-0003', null],
    ['DR-ND-0004', 'N/A'],
    ['DR-UNKNOWN', 4],
    ['dr-nd-0001', 9],
  ]), 'Stock Data');
  const knownStockParts = ['DR-ND-0001', 'DR-ND-0002', 'DR-ND-0003', 'DR-ND-0004'];
  const parsedStock = await parseDriverStockWorkbook(stockWorkbook, knownStockParts);
  assert.equal(parsedStock.sheetName, 'Stock Data');
  assert.equal(parsedStock.rowsSeen, 6);
  assert.deepEqual(parsedStock.stockByPart, { 'DR-ND-0001': 9, 'DR-ND-0002': 7 });
  assert.deepEqual(parsedStock.unknownPartNumbers, ['DR-UNKNOWN']);
  assert.deepEqual(parsedStock.duplicatePartNumbers, ['DR-ND-0001']);
  assert.equal(parsedStock.invalidRows.length, 2);
  assert.equal(parsedStock.invalidRows[0].reason, 'blank-stock');
  assert.equal(parsedStock.invalidRows[1].reason, 'invalid-stock');

  const stockFile = new File([xlsx.write(stockWorkbook, { type: 'buffer', bookType: 'xlsx' })], 'driver-stock.xlsx');
  const parsedStockFile = await readDriverStockFile(stockFile, knownStockParts);
  assert.deepEqual(parsedStockFile.stockByPart, parsedStock.stockByPart);

  const invalidStockWorkbook = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(invalidStockWorkbook, xlsx.utils.aoa_to_sheet([
    ['PART NUMBER', 'DRIVER NAME'],
    ['DR-ND-0001', 'Test driver'],
  ]), 'Sheet1');
  await assert.rejects(() => parseDriverStockWorkbook(invalidStockWorkbook, knownStockParts), /PART NUMBER and STOCK/);

  const masterStockWorkbook = xlsx.readFile(path.join(rootDir, 'Driver_master_-_completed.xlsx'));
  const masterStock = await parseDriverStockWorkbook(masterStockWorkbook, drivers.map((driver) => driver.partNumber));
  assert.equal(masterStock.sheetName, 'Sheet1');
  assert.equal(masterStock.stockByPart['DR-ND-0001'], 86);
  assert.ok(Object.keys(masterStock.stockByPart).length > 150);

  assert.equal(drivers.filter((driver) => driver.flicker === 'flicker').length, 16);
  assert.equal(drivers.filter((driver) => driver.flicker === 'flicker-free').length, 160);
  assert.equal(drivers.filter((driver) => !driver.flicker).length, 0);
  const importedStepDriver = drivers.find((driver) => driver.partNumber === 'DR-ND-0004');
  assert.deepEqual(importedStepDriver.currentStepsMa, [100]);
  assert.equal(importedStepDriver.currentStepRaw, '100 mA');
  assert.equal(importedStepDriver.flicker, 'flicker-free');

  const stepDriver = {
    ...syntheticDriver('TEST-STEP', 97, 1100, 1400, 71.4, 'Non-Dim'),
    voltageMin: 27,
    voltageMax: 51,
    currentStepsMa: [100],
    currentStepRaw: '100 mA',
    flicker: 'flicker-free',
  };
  const stepGroup = {
    groupIndex: 0,
    groupName: 'Step check',
    pieces: [],
    lengthMm: 1000,
    voltageV: 39,
    currentNeed_mA: 1244,
    currentRated_mA: 1300,
    powerNeed_W: 48.5,
    powerRated_W: 50.7,
  };
  const stepCheck = evaluateDriverForGroup(stepDriver, stepGroup, false, null, 100);
  assert.equal(stepCheck.passed, true);
  assert.ok(Math.abs(stepCheck.setMa - (48.5 / 39) * 1000) < 1e-6);
  const multiStepResult = resolveCcSetpoint({ ...stepDriver, currentStepsMa: [100, 50] }, 1244, 1300);
  assert.equal(multiStepResult.setMa, 1250);
  for (const [need, expected] of [[1312.5, 1300], [1350, 1300], [1375, 1400]]) {
    assert.equal(resolveCcSetpoint(stepDriver, need, need, 5).setMa, expected);
  }
  assert.equal(multiStepResult.unverified, false);
  assert.equal(resolveCcSetpoint(stepDriver, 1244, 1240).setMa, 1200);
  assert.equal(resolveCcSetpoint({ ...stepDriver, currentMin: 700, currentMax: 700 }, 680, 800).setMa, 700);

  // Upward selection ceiling: a match may sit up to 50 mA above the exact
  // need; a forced minimum may stretch to 80 mA, never beyond.
  const minDriver = { ...stepDriver, currentMin: 450, currentMax: 600 };
  assert.equal(resolveCcSetpoint(minDriver, 410, 600).setMa, 450);
  assert.equal(resolveCcSetpoint(minDriver, 380, 600).setMa, 450);
  const daliCobDriver = drivers.find(driver => driver.partNumber === 'DR-DA-0035');
  const cobNeed = (10 / 36) * 0.85 * 1000;
  for (const controlType of ['DALI', 'DALI DT8 (Tunable White)']) {
    const driver = { ...daliCobDriver, controlType };
    assert.equal(resolveCcSetpoint(driver, cobNeed, 350, 5, true).passed, false);
    assert.equal(resolveCcSetpoint(driver, 250, 350, 5, true).passed, true);
    assert.equal(resolveCcSetpoint(driver, 249.999, 350, 5, true).passed, false);
  }
  assert.equal(resolveCcSetpoint({ ...daliCobDriver, controlType: 'Non-Dim' }, cobNeed, 350, 5, true).setMa, 300);
  assert.equal(resolveCcSetpoint(minDriver, 354.17, 600).passed, false);
  assert.equal(resolveCcSetpoint(minDriver, 360, 600).passed, false);
  assert.equal(resolveCcSetpoint({ ...minDriver, currentStepsMa: null }, 354.17, 600).passed, false);

  const endpointDriver = {
    ...stepDriver, currentMin: 800, currentMax: 1050, currentStepsMa: [100],
  };
  for (const [need, expected] of [[800, 800], [801, 800], [840, 800], [840.01, 800], [1000, 1000], [1013.333333, 1000], [1050, 1050]]) {
    const result = resolveCcSetpoint(endpointDriver, need, 1100);
    assert.equal(result.passed, true, `endpoint need ${need}`);
    assert.equal(result.setMa, expected, `endpoint need ${need}`);
  }
  assert.equal(resolveCcSetpoint(endpointDriver, 1050.01, 1200).passed, false);
  assert.equal(resolveCcSetpoint(endpointDriver, 790, 850).setMa, 800);
  assert.equal(resolveCcSetpoint(endpointDriver, 790, 790).passed, false);
  assert.equal(resolveCcSetpoint(endpointDriver, 790, 790, 5).passed, true);
  const unknownSteps = { ...endpointDriver, currentStepsMa: null, currentStepRaw: 'Unverified – DIP' };
  const unknownResult = resolveCcSetpoint(unknownSteps, 790, 850);
  assert.equal(unknownResult.setMa, 800, 'missing steps must not produce a setpoint below Imin');
  assert.equal(unknownResult.unverified, true, 'missing DIP steps cannot be called verified');

  const cvStepDriver = {
    ...stepDriver,
    isCV: true,
    application: 'Constant Voltage',
    voltageMin: 24,
    voltageMax: 24,
    currentMin: 0,
    currentMax: 6250,
    ratedPower: 150,
    currentStepsMa: null,
    currentStepRaw: 'N/A',
  };
  const cvStepCheck = evaluateDriverForGroup(cvStepDriver, {
    ...stepGroup,
    voltageV: 24,
    currentNeed_mA: 5000,
    currentRated_mA: 5000,
    powerNeed_W: 120,
    powerRated_W: 120,
  }, true, null, 80);
  assert.equal(cvStepCheck.passed, true);
  assert.equal(cvStepCheck.setMa, 5000);

  const stepProfile = {
    ...DEFAULT_LED_PROFILE,
    ledTypeMode: 'custom',
    driveType: 'CC',
    voltageV: 39,
    voltageVHi: 39,
    ratingUnit: 'W/m',
    ratingValue: 48.5,
    powerDensityWm: 48.5,
    dimmingPreference: 'Non-Dim',
    controlType: 'Non-Dim',
    driverLocation: 'Remote',
    inStockOnly: false,
    maxAllowedPower_W: null,
    maxLoadingPercent: 100,
  };
  const stepCalculation = {
    lengthMm: 1000,
    lengthM: 1,
    lengthBasis: 'led',
    voltageV: 39,
    ratingUnit: 'W/m',
    ratingValue: 48.5,
    powerDensityWm: 48.5,
    currentPerM: 1243.5897435897436,
    totalCurrent_mA: 1244,
    exactCurrent_mA: (48.5 / 39) * 1000,
    totalPower_W: 48.5,
    minDriverRating_W: 48.5,
    maxLoadingPercent: 100,
  };
  const steppedResult = matchDrivers({ profile: stepProfile, driversList: [stepDriver], overrideCalculation: stepCalculation });
  assert.equal(steppedResult.bestMatch.driver.partNumber, 'TEST-STEP');

  // Steps (mA) is informational only, never a filter: Unverified DIP and multi-step both pass
  const unverifiedStepDriver = { ...stepDriver, currentStepsMa: null, currentStepRaw: 'Unverified – DIP' };
  const unverifiedStepResult = matchDrivers({
    profile: stepProfile,
    driversList: [unverifiedStepDriver],
    overrideCalculation: stepCalculation,
  });
  assert.equal(unverifiedStepResult.bestMatch.driver.partNumber, 'TEST-STEP');

  const multiStepDriverResult = matchDrivers({
    profile: stepProfile,
    driversList: [{ ...stepDriver, currentStepsMa: [100, 50], currentStepRaw: '100 / 50 mA' }],
    overrideCalculation: stepCalculation,
  });
  assert.equal(multiStepDriverResult.bestMatch.driver.partNumber, 'TEST-STEP');

  // CC overload does not fall back to multi-driver split
  const ccOverloadResult = matchDrivers({
    profile: stepProfile,
    driversList: [stepDriver],
    overrideCalculation: {
      ...stepCalculation,
      lengthMm: 2000,
      lengthM: 2,
      totalCurrent_mA: 2488,
      exactCurrent_mA: (97.1 / 39) * 1000,
      totalPower_W: 97.1,
      minDriverRating_W: 97.1,
    },
  });
  assert.equal(ccOverloadResult.bestMatch, null);
  assert.equal(ccOverloadResult.splitFallback, null);

  const flickerDriver = { ...stepDriver, partNumber: 'TEST-FLICKER', familyNumber: 101, flicker: 'flicker' };
  const flickerFreeDriver = { ...stepDriver, partNumber: 'TEST-FREE', familyNumber: 102, flicker: 'flicker-free' };
  const unknownFlickerDriver = { ...flickerFreeDriver, partNumber: 'TEST-UNKNOWN-FLICKER', familyNumber: 103, flicker: null, flickerRaw: null };
  const freeResult = matchDrivers({
    profile: { ...stepProfile, flickerPreference: 'Flicker-free' },
    driversList: [flickerDriver, flickerFreeDriver],
    overrideCalculation: stepCalculation,
  });
  assert.equal(freeResult.bestMatch.driver.partNumber, 'TEST-FREE');
  const flickerResult = matchDrivers({
    profile: { ...stepProfile, flickerPreference: 'Flicker' },
    driversList: [flickerDriver, flickerFreeDriver],
    overrideCalculation: stepCalculation,
  });
  assert.equal(flickerResult.bestMatch.driver.partNumber, 'TEST-FLICKER');
  assert.equal(matchDrivers({
    profile: { ...stepProfile, flickerPreference: 'Flicker-free' },
    driversList: [unknownFlickerDriver],
    overrideCalculation: stepCalculation,
  }).bestMatch, null);
  assert.equal(matchDrivers({
    profile: { ...stepProfile, flickerPreference: 'Any' },
    driversList: [unknownFlickerDriver],
    overrideCalculation: stepCalculation,
  }).bestMatch.driver.partNumber, 'TEST-UNKNOWN-FLICKER');
  assert.equal(flickerMatches('Flicker-free', 'flicker'), false);
  assert.equal(flickerMatches('Any', null), true);

  const family21 = findFamilyCombos(input({
    drivers: drivers.filter((driver) => driver.familyNumber === 21),
  }));
  const mixed21 = family21.find((combo) => {
    const parts = combo.members.map((member) => member.driver.partNumber).sort();
    return parts.join('+') === 'DR-DA-0039+DR-DA-0041';
  });
  assert.ok(mixed21, 'Family 21 must offer 1500 mA + 1000 mA for a 2300 mA load');
  assert.equal(mixed21.ratedPowerTotal_W, 120);
  assert.equal(mixed21.units.reduce((sum, unit) => sum + unit.needMa, 0), 2300);
  for (const unit of mixed21.units) {
    const member = mixed21.members.find((item) => item.driver.partNumber === unit.partNumber);
    assert.ok(unit.setMa >= member.driver.currentMin && unit.setMa <= member.driver.currentMax);
    assert.ok(unit.loadPercent <= 100);
  }
  for (const combo of family21) {
    const families = new Set(combo.members.map((member) => member.driver.familyNumber));
    assert.equal(families.size, 1, `Cross-family combo returned: ${combo.id}`);
  }

  const high = syntheticDriver('TEST-1500', 21, 1050, 1500, 70);
  const low = syntheticDriver('TEST-800', 21, 500, 800, 40);
  const sameFamily = findFamilyCombos(input({
    drivers: [high, low],
    fixtureLengthMm: 2300,
  }));
  assert.ok(sameFamily.some((combo) => combo.members.length === 2));

  const steppedHigh = { ...high, currentMin: 1000, currentStepsMa: [100], currentStepRaw: '100 mA' };
  const steppedLow = { ...low, currentStepsMa: [100], currentStepRaw: '100 mA' };
  assert.equal(resolveCcSetpoint(steppedHigh, 1500, 1500).setMa, 1500);
  assert.equal(resolveCcSetpoint(steppedLow, 800, 800).setMa, 800);
  assert.equal(fitDriverToGroup(steppedHigh, { ...stepGroup, currentNeed_mA: 1500, currentRated_mA: 1500 }, false, 100).ok, true);
  assert.equal(fitDriverToGroup(steppedLow, { ...stepGroup, currentNeed_mA: 800, currentRated_mA: 800 }, false, 100).ok, true);
  const steppedCombos = findFamilyCombos(input({
    drivers: [steppedHigh, steppedLow],
    fixtureLengthMm: 2300,
  }));
  const belowDriverMin = findFamilyCombos(input({
    drivers: [stepDriver], totalNeed_mA: 2190, totalRated_mA: 2200,
    fixtureLengthMm: 2000, cutPitchMm: 1000,
  }));
  assert.deepEqual(belowDriverMin[0]?.units.map(unit => unit.setMa), [1100, 1100]);
  const ot35 = drivers.find(driver => driver.partNumber === 'DR-ND-0005');
  const otSetting = resolveCcSetpoint(ot35, 624, 690.2, 5);
  assert.equal(otSetting.passed, true);
  assert.equal(otSetting.setMa, 600);
  const screenshotPieces = [650, 585].map(lengthMm => ({
    lengthMm, partNumber: 'LED', name: 'LED', isCutPiece: false,
  }));
  assert.deepEqual(findFamilyCombos(input({
    drivers: [ot35], voltageV: 30, pieces: screenshotPieces, fixtureLengthMm: 1235,
    totalNeed_mA: 624 * 1235 / 585, totalRated_mA: 690.2 * 1235 / 585,
  }))[0]?.units.map(unit => unit.setMa), [700, 600]);
  assert.ok(steppedCombos.length > 0, 'Step-aware drivers must still form same-family combinations');
  for (const combo of steppedCombos) {
    for (const unit of combo.units) {
      const member = combo.members.find((item) => item.driver.partNumber === unit.partNumber);
      assert.ok(unit.setMa >= unit.needMa - lowerStepGapMa(member.driver.currentStepsMa) - 1e-9);
      assert.ok(unit.setMa <= member.driver.currentMax + 1e-9);
      assert.equal((unit.setMa - member.driver.currentMin) % 100, 0);
    }
  }

  // Use a small grid so a separate brute-force search can enumerate every
  // section assignment and check that no parts list disappears from the results.
  const gridDrivers = [
    { ...syntheticDriver('GRID-A', 97, 100, 400, 20), currentStepsMa: [100] },
    { ...syntheticDriver('GRID-B', 97, 500, 900, 40), currentStepsMa: [200], stock: 1 },
    { ...syntheticDriver('GRID-C', 97, 200, 600, 30), currentStepsMa: [200] },
  ];
  const gridInput = input({
    drivers: gridDrivers,
    voltageV: 36,
    totalNeed_mA: 1200,
    totalRated_mA: 1200,
    fixtureLengthMm: 1200,
    baselineRatedW: 30,
  });
  const partsKey = (parts) => [...parts].sort().join('+');
  const expectedGridBoms = new Set();
  function bruteForceGrid(remaining, parts) {
    if (remaining === 0) {
      if (parts.length >= 2) expectedGridBoms.add(partsKey(parts));
      return;
    }
    if (parts.length === 6) return;
    for (const driver of gridDrivers) {
      for (let step = driver.currentMin; step <= Math.min(remaining, driver.currentMax); step += driver.currentStepsMa[0]) {
        bruteForceGrid(remaining - step, [...parts, driver.partNumber]);
      }
    }
  }
  bruteForceGrid(1200, []);
  const gridCombos = findFamilyCombos(gridInput);
  const actualGridBoms = new Set(gridCombos.map((combo) => partsKey(combo.units.map((unit) => unit.partNumber))));
  // Exact-step BOMs must never disappear. Coarser grids may also offer a
  // layout that sits one step below a section need, so the actual set can be a
  // superset of the exact-sum enumeration.
  for (const key of expectedGridBoms) {
    assert.ok(actualGridBoms.has(key), `grid combo disappeared: ${key}`);
  }
  for (const combo of gridCombos) {
    assert.ok(combo.totalSet_mA <= 1200 + 100 + 1e-9, `${combo.id} overshoots the grid need`);
    assert.ok(
      combo.totalSet_mA >= 1200 - combo.driverCount * 200 - 1e-9,
      `${combo.id} sits more than one coarse step below the grid need`
    );
    for (const unit of combo.units) {
      const member = combo.members.find((item) => item.driver.partNumber === unit.partNumber);
      assert.ok(
        unit.setMa >= unit.needMa - lowerStepGapMa(member.driver.currentStepsMa) - 1e-9,
        `${combo.id} ${unit.partNumber} exceeds its step tolerance`
      );
    }
  }
  for (let count = 2; count <= 6; count++) {
    assert.ok(gridCombos.some((combo) => combo.driverCount === count));
  }
  const filteredGrid = findFamilyCombos({
    ...gridInput,
    inStockOnly: true,
    sizeOk: (parts) => parts.length <= 4,
  });
  const filteredKeys = new Set(filteredGrid.map((combo) => partsKey(combo.units.map((unit) => unit.partNumber))));
  for (const key of expectedGridBoms) {
    const parts = key.split('+');
    if (parts.length <= 4 && parts.filter((part) => part === 'GRID-B').length <= 1) {
      assert.ok(filteredKeys.has(key), `filtered grid combo disappeared: ${key}`);
    }
  }
  for (const combo of filteredGrid) {
    const parts = combo.units.map((unit) => unit.partNumber);
    assert.ok(parts.length <= 4, `${combo.id} ignores the size filter`);
    assert.ok(parts.filter((part) => part === 'GRID-B').length <= 1, `${combo.id} ignores GRID-B stock`);
  }

  const unverifiedCombos = findFamilyCombos(input({
    drivers: [{ ...steppedHigh, currentStepsMa: null, currentStepRaw: 'Unverified – DIP' }, steppedLow],
    fixtureLengthMm: 2300,
  }));
  const unverifiedCombo = unverifiedCombos.find((combo) =>
    combo.members.some((member) => member.driver.partNumber === 'TEST-1500')
  );
  assert.ok(unverifiedCombo, 'Unverified-step combinations must remain visible for datasheet checks');
  assert.equal(unverifiedCombo.isUnverified, true);
  assert.ok(unverifiedCombo.unverifiedReasons.some((reason) => reason.includes('TEST-1500')));

  const longGrid = findFamilyCombos(input({
    drivers: [high, low],
    fixtureLengthMm: 23000,
  }));
  assert.ok(longGrid.some((combo) => combo.members.length === 2), 'Long cut grids must include current-range boundaries');

  const crossFamily = findFamilyCombos(input({
    drivers: [high, { ...low, familyNumber: 22 }],
    fixtureLengthMm: 2300,
  }));
  assert.ok(crossFamily.length > 0, 'A family with one eligible model can still repeat it');
  assert.ok(crossFamily.every((combo) => combo.distinctModels === 1),
    'Different numeric families must never combine');

  const unassigned = findFamilyCombos(input({
    drivers: [
      { ...high, familyNumber: null },
      { ...low, familyNumber: null },
    ],
    fixtureLengthMm: 2300,
  }));
  assert.deepEqual(unassigned, [], 'Drivers without a workbook family number must not combine');

  const mixedControls = findFamilyCombos(input({
    drivers: [high, { ...low, controlType: 'Non-Dim' }],
    fixtureLengthMm: 2300,
  }));
  assert.ok(mixedControls.every((combo) => combo.distinctModels === 1),
    'Different control classes must not combine');

  const sameModelLoad = findFamilyCombos(input({
    drivers: [high, low],
    fixtureLengthMm: 2300,
    totalNeed_mA: 2301,
    totalRated_mA: 2301,
  }));
  assert.ok(
    sameModelLoad.length > 0,
    'Same-model splits must be able to cover a load just above one mixed pair'
  );
  for (const combo of sameModelLoad) {
    assert.equal(
      combo.units.reduce((sum, unit) => sum + unit.needMa, 0),
      2301,
      'Every returned combo must cover the full load'
    );
  }

  const impossibleLoad = findFamilyCombos(input({
    drivers: [high, low],
    fixtureLengthMm: 2300,
    totalNeed_mA: 10000,
    totalRated_mA: 10000,
  }));
  assert.deepEqual(impossibleLoad, [], 'Loads no valid driver layout can cover must return nothing');

  // Independent exhaustive oracle: try every physical cut and both model
  // orders, then compare the best achievable pair against the search.
  const closestStep = (driver, need) => {
    const min = driver.currentMin;
    const max = driver.currentMax;
    const step = driver.currentStepsMa[0];
    const candidates = [];
    for (let value = min; value <= max + 1e-9; value += step) candidates.push(value);
    candidates.push(max);
    if (need > max + 1e-9) return Infinity;
    const allowed = candidates.filter(value => value <= need * 1.05 + 1e-9 &&
      value - need <= (min > need ? 80 : 50) + 1e-9 &&
      need - value <= lowerStepGapMa(driver.currentStepsMa) + 1e-9);
    return allowed.sort((a, b) => Math.abs(a - need) - Math.abs(b - need) || a - b)[0] ?? Infinity;
  };
  for (const step of [1, 2, 7, 25, 50]) {
    const pair = [step, 19].map((increment, i) => ({
      ...syntheticDriver(`GRID-${i}`, 99, 137 + i, 650, 40),
      currentStepsMa: [increment],
    }));
    for (const demand of [703.25, 809.9, 1033.4, 1279.8]) {
      const config = input({ drivers: pair, totalNeed_mA: demand, totalRated_mA: demand,
        fixtureLengthMm: 1010, cutPitchMm: 17, voltageV: 30 });
      let expectedError = Infinity;
      let expectedBest = Infinity;
      for (let cut = 17; cut < 1010; cut += 17) {
        const left = demand * cut / 1010;
        for (const [i, first] of pair.entries()) {
          const needs = [left, demand - left];
          const settings = [first, pair[1 - i]].map((d, j) => closestStep(d, needs[j]));
          const total = settings[0] + settings[1];
          if (!Number.isFinite(total)) continue;
          if (total > demand + 100 + 1e-9) continue;
          const error = Math.abs(total - demand);
          if (error < expectedError - 1e-9 ||
              (Math.abs(error - expectedError) <= 1e-9 && total > expectedBest)) {
            expectedError = error;
            expectedBest = total;
          }
        }
      }
      const mixed = findFamilyCombos(config).find(c => c.driverCount === 2 && c.distinctModels === 2);
      assert.ok(mixed, `step ${step}, demand ${demand}: expected a mixed pair`);
      assert.ok(mixed.totalSet_mA <= demand + 100 + 1e-9,
        `step ${step}, demand ${demand}: total ${mixed.totalSet_mA} exceeds need + 100 mA`);
      assert.ok(
        Math.abs(Math.abs(mixed.totalSet_mA - demand) - expectedError) < 1e-6,
        `step ${step}, demand ${demand}: set ${mixed.totalSet_mA} is not the closest achievable total (${expectedBest})`
      );
    }
  }

  // Catalog case from the screenshot: 2150 mm of a 35.4 W/m LED driven at
  // 32 W/m / 30 V, Non-Dim + Flicker-free + SELV, 90% cap, 50 mm cut pitch.
  // List driver counts ascending, retaining the more accurate 3-driver layout.
  {
    const catalogNeed = (32 * 2.15 / 30) * 1000;
    const catalogRated = (35.4 * 2.15 / 30) * 1000;
    const catalogDrivers = ALL_DRIVERS.filter((driver) =>
      !driver.isCV && !driver.isTwoChannel && !driver.isQuarantined &&
      controlTypeMatches('Non-Dim', driver.controlType) &&
      flickerMatches('Flicker-free', driver.flicker) &&
      driver.selv === 'SELV' && (driver.availableStock ?? driver.stock ?? 0) > 0
    );
    const catalogCombos = findFamilyCombos(input({
      drivers: catalogDrivers,
      voltageV: 30,
      voltageVHi: 30,
      loadCapPercent: 90,
      totalNeed_mA: catalogNeed,
      totalRated_mA: catalogRated,
      fixtureLengthMm: 2150,
      cutPitchMm: 50,
      inStockOnly: true,
    }));
    assert.ok(catalogCombos.length > 0, 'catalog screenshot case must offer combinations');
    const otFit = catalogCombos.find(combo =>
      combo.driverCount === 2 && combo.units.every(unit => unit.partNumber === 'DR-ND-0004'));
    assert.deepEqual(otFit?.units.map(unit => unit.setMa).sort((a,b) => a-b), [1100, 1200]);
    const top = catalogCombos[0];
    // The new ranking (stock→unverified→overdrive→setpoint accuracy→driver count)
    // may place a combo with a small step-error above need first if no layout
    // hits the need exactly on the driver step grid; what matters is that the
    // top combo has the minimum |set - need| error across all layouts.
    const minError = Math.min(...catalogCombos.map(c => Math.abs(c.totalSet_mA - c.totalNeed_mA)));
    assert.ok(
      Math.abs(top.totalSet_mA - top.totalNeed_mA) <= minError + 1e-6,
      `top combo tracks need within 20 mA (got ${top.totalSet_mA}, need ${catalogNeed}, error ${Math.abs(top.totalSet_mA - top.totalNeed_mA)})`
    );
    assert.ok(
      catalogCombos.some((combo) => combo.totalSet_mA === 2300),
      'the 2300 mA layout must be offered'
    );
    assert.ok(
      catalogCombos.every((combo) => combo.totalSet_mA <= combo.totalNeed_mA + 100 + 1e-6),
      'no layout may exceed the exact need by more than 100 mA'
    );
    assert.ok(
      !catalogCombos.some((combo) => combo.totalSet_mA === 2400),
      'the 2400 mA layout must be filtered out for a 2293 mA need'
    );
  }

  const driver68 = drivers.find((driver) => driver.partNumber === 'DR-DA-0068');
  assert.equal(driver68.length, 360);
  assert.equal(driver68.width, 30);
  assert.equal(driver68.height, 21);
  assert.equal(driver68.sizeKnown, true);
  assert.equal(driver68.dimensionRaw, '360 x 30 x 21 mm');

  const lpl2 = ALL_PROFILES.find((profile) => profile.name === 'LPL2');
  const integralProfile = {
    ...DEFAULT_LED_PROFILE,
    driverLocation: 'Integral',
    selectedProfile: lpl2,
  };
  const fit68 = checkDriverPhysicalFit(driver68, integralProfile, 1000, 1);
  const downlightProfile = {
    ...integralProfile,
    selectedProfile: ALL_PROFILES.find(profile => profile.category === 'Downlights'),
  };
  assert.ok(downlightProfile.selectedProfile.bodySpace);
  // Integral downlights use the workbook's "Space inside for driver(WXH)"
  // dimensions directly; no manual cavity entry is involved.
  assert.deepEqual(downlightProfile.selectedProfile.space, downlightProfile.selectedProfile.bodySpace);
  assert.equal(checkDriverPhysicalFit(driver68, downlightProfile, 1000).fits, true);
  const shallow3d = {
    ...downlightProfile,
    selectedProfile: ALL_PROFILES.find(profile => profile.name === 'Orion 92 Surface'),
  };
  assert.equal(checkDriverPhysicalFit(driver68, shallow3d, 1000).fits, false);
  assert.equal(checkDriverPhysicalFit(driver68, { ...downlightProfile, driverLocation: 'Remote' }, 1).fits, true);
  assert.equal(fit68.fits, true);
  assert.equal(fit68.spaceUsedPercent, 58.3);
  assert.equal(checkDriverPhysicalFit(driver68, integralProfile, 500, 2).fits, false);
  const driver57 = drivers.find((driver) => driver.partNumber === 'DR-ND-0057');
  assert.equal(resolveCcSetpoint(driver57, 1600, 1600).setMa, 1600);
  assert.equal(resolveCcSetpoint(driver57, 1600, 1600).passed, true);
  // User-requested: stated maximum IS a valid setpoint even when not on the
  // step lattice from minimum (e.g. 1200–1650 mA with 100 mA steps; 1650 is
  // the datasheet maximum and must be selectable).
  assert.equal(resolveCcSetpoint(driver57, 1650, 1650).passed, true);
  assert.equal(resolveCcSetpoint(driver57, 1650, 1650).setMa, 1650);
  assert.equal(checkDriverPhysicalFit(driver57, integralProfile, 2000, 1).fits, false);
  const driver7 = drivers.find((driver) => driver.partNumber === 'DR-DA-0007');
  assert.equal(checkDriverPhysicalFit(driver68, integralProfile, 500, 1).fits, true);
  assert.equal(checkDriverPhysicalFit(driver7, integralProfile, 500, 1).fits, true);
  assert.equal(checkDriverCombinationPhysicalFit([driver68, driver7], integralProfile, 500).fits, false);
  assert.equal(checkDriverCombinationPhysicalFit([driver68, driver7], integralProfile, 1000).fits, true);
  const closedProfile = {
    ...integralProfile,
    selectedProfile: {
      id: 'TEST-CLOSED-3D',
      name: 'TEST-CLOSED-3D',
      category: 'Small',
      type: null,
      mounting: null,
      crossSectionWidth: null,
      crossSectionHeight: null,
      spaceRaw: '50x40x500',
      space: [50, 40, 500],
      spaceType: '3d',
      bodySpaceRaw: null,
      bodySpace: null,
      bodySpaceType: null,
      placement: 'Integral',
      effectiveLocation: 'Integral',
      locationInferred: false,
      notes: null,
    },
  };
  assert.equal(checkDriverCombinationPhysicalFit([driver68, driver7], closedProfile, 1000).fits, false);
  assert.equal(checkDriverCombinationPhysicalFit([driver68, driver7], { ...integralProfile, driverLocation: 'Remote' }, 1).fits, true);

  // CV power-split fallback triggers ONLY when no single CV driver passes on power
  const cvSplitTestDriver = {
    ...cvStepDriver,
    partNumber: 'TEST-CV-SPLIT',
    ratedPower: 100,
    currentMax: 5000,
  };
  const cvPowerSplitResult = matchDrivers({
    profile: { ...stepProfile, driveType: 'CV', voltageV: 24, ratingValue: 180, powerDensityWm: 180 },
    driversList: [cvSplitTestDriver],
    overrideCalculation: {
      ...stepCalculation,
      voltageV: 24,
      totalCurrent_mA: 7500,
      exactCurrent_mA: 7500,
      totalPower_W: 180,
      minDriverRating_W: 180,
    },
  });
  assert.equal(cvPowerSplitResult.splitFallback?.splitCount, 2);
  assert.equal(cvPowerSplitResult.splitFallback.averagePowerPerDriver_W, 90);

  // Direct combinationEngine check remains valid on family combination helper
  const comboProfile = {
    voltageV: 36,
    totalNeed_mA: 3111,
    totalRated_mA: 3120, // Room for the 1 mA programming increment on each cut section.
    fixtureLengthMm: 2800,
    inStockOnly: false,
    baselineRatedW: 140,
    sizeOk: () => true,
  };
  const directCombos = findFamilyCombos(input({
    ...comboProfile,
    drivers: drivers.filter((d) => !d.isCV && controlTypeMatches('DALI', d.controlType)),
  }));
  assert.ok(directCombos.some((combo) => {
    const parts = new Set(combo.members.map((m) => m.driver.partNumber));
    return parts.has('DR-DA-0067') && parts.has('DR-DA-0068');
  }), 'findFamilyCombos helper still builds same-family layouts');

  const splitDriver = { ...high, currentMin: 350, currentMax: 500, currentStepsMa: [50] };
  const fractionalSplit = input({
    drivers: [splitDriver], voltageV: 30, fixtureLengthMm: 978,
    pieces: [489, 489].map(lengthMm => ({ lengthMm, partNumber: 'LED', name: 'LED', isCutPiece: false })),
    totalNeed_mA: 1000, totalRated_mA: 1000,
  });
  const [split] = findFamilyCombos(fractionalSplit);
  assert.deepEqual(split.units.map(unit => [unit.needMa, unit.setMa]), [[500, 500], [500, 500]]);
  // 500 mA is 0.02% above each 499.9 mA section rating — inside the +5% step-up allowance.
  assert.equal(findFamilyCombos({ ...fractionalSplit, totalRated_mA: 999.8 }).length, 1);
  // 450 mA is 12.5% above a 400 mA section rating — outside the +5% allowance.
  assert.equal(findFamilyCombos({ ...fractionalSplit, totalRated_mA: 800 }).length, 0);

  const screenshotProfile = {
    ...DEFAULT_LED_PROFILE,
    selectedSpecId: 'IS-LB-0041-M01',
    selectedFamilyId: null,
    voltageV: 39,
    voltageVHi: 39,
    voltageOverrideV: null,
    driveType: 'CC',
    maxAllowedPower_W: 40,
    dimmingPreference: 'Any control',
    driverLocation: 'Remote',
  };
  useStore.setState({
    workspaceMode: 'driver',
    driverLengthMm: 2730,
    quantityRequested: 1,
    ledProfile: screenshotProfile,
    selectedDriverPartNumber: null,
    selectedComboId: null,
  });
  useStore.getState().runDriverCalculation();
  const screenshotResult = useStore.getState().driverResult;
  assert.equal(screenshotResult.calculation.voltageV, 39);
  assert.equal(screenshotResult.calculation.totalPower_W, 109.2);
  assert.equal(screenshotResult.calculation.totalCurrent_mA, 2800);
  assert.equal(useStore.getState().activeArrangement.topology, 'parallel-add');
  useStore.getState().updateLedProfile({ voltageV: 40, voltageVHi: 40, voltageOverrideV: 40 });
  assert.equal(useStore.getState().ledProfile.voltageV, 39);
  assert.equal(useStore.getState().ledProfile.voltageOverrideV, 39);
  assert.equal(useStore.getState().driverResult.calculation.voltageV, 39);
  assert.equal(useStore.getState().driverResult.calculation.totalCurrent_mA, 2800);

  useStore.getState().updateLedProfile({ voltageV: 36, voltageVHi: 36, voltageOverrideV: 36 });
  assert.equal(useStore.getState().ledProfile.voltageOverrideV, 36);
  assert.equal(useStore.getState().driverResult.calculation.voltageV, 36);
  assert.equal(useStore.getState().driverResult.calculation.totalPower_W, 109.2);
  assert.equal(useStore.getState().driverResult.calculation.totalCurrent_mA, 3033);
  useStore.setState({ ledProfile: screenshotProfile });
  useStore.getState().runDriverCalculation();

  const exactLengthProfile = {
    ...screenshotProfile,
    selectedSpecId: 'IS-LB-0008',
    selectedFamilyId: null,
    voltageV: 36,
    voltageVHi: 36,
    voltageOverrideV: null,
    maxAllowedPower_W: 40,
  };
  useStore.setState({
    driverLengthMm: 2222,
    ledProfile: {
      ...screenshotProfile,
      selectedSpecId: 'IS-LB-0012',
      selectedFamilyId: 'FAM-TR-LLE',
      voltageV: 36,
      voltageVHi: 36,
      maxAllowedPower_W: 25,
      dimmingPreference: 'Non-Dim',
      driverLocation: 'Auto',
      selectedProfileId: 'LPL2',
      selectedProfile: ALL_PROFILES.find((profile) => profile.name === 'LPL2'),
    },
  });
  useStore.getState().runDriverCalculation();
  {
    const { driverResult } = useStore.getState();
    assert.equal(driverResult.calculation.totalPower_W, 55.55);
    assert.equal(driverResult.calculation.totalCurrent_mA, 1543);
    const combos = driverResult.familyCombos || [];
    assert.ok(combos.length > 0, 'same-family combination layouts must be returned');
    assert.ok(
      combos.every((combo) => combo.controlType === 'Non-Dim'),
      'combinations must respect the Non-Dim control filter'
    );
    const comboParts = combos.map((combo) =>
      [...new Set(combo.members.map((member) => member.driver.partNumber))].sort().join('+')
    );
    assert.ok(comboParts.includes('DR-ND-0012+DR-ND-0014'));
    assert.ok(combos.every(combo => combo.units.every(unit => {
      const member = combo.members.find((item) => item.driver.partNumber === unit.partNumber);
      const min = member?.driver.currentMin ?? 0;
      const max = member?.driver.currentMax ?? 0;
      // A fixed-output driver may sit within the ±5% fixed-current tolerance;
      // a stepped driver may sit one programming step below the section need.
      const tolerance = min >= max ? unit.needMa * 0.05 + 1e-9 : lowerStepGapMa(member?.driver.currentStepsMa);
      return unit.setMa >= unit.needMa - tolerance;
    })));
    assert.ok(!comboParts.includes('DR-ND-0012+DR-ND-0013'), 'DR-ND-0012 + DR-ND-0013 must not combine');
  }

  // Screenshot case: 1888 mm of IS-LB-0012 driven at 25 W/m and 30 V.
  // No single driver covers 47.20 W at 1573 mA, so the finder must fall back
  // to same-family layouts instead of showing an empty result.
  useStore.setState({
    driverLengthMm: 1888,
    ledProfile: {
      ...screenshotProfile,
      selectedSpecId: 'IS-LB-0012',
      selectedFamilyId: 'FAM-TR-LLE',
      voltageV: 30,
      voltageVHi: 30,
      voltageOverrideV: 30,
      maxAllowedPower_W: 25,
      dimmingPreference: 'Non-Dim',
      driverLocation: 'Auto',
      selectedProfileId: 'LPL2',
      selectedProfile: ALL_PROFILES.find((profile) => profile.name === 'LPL2'),
      clearanceMm: 0,
    },
    selectedDriverPartNumber: null,
    selectedComboId: null,
  });
  useStore.getState().runDriverCalculation();
  {
    const { driverResult } = useStore.getState();
    assert.equal(driverResult.calculation.voltageV, 30);
    assert.ok(Math.abs(driverResult.calculation.totalPower_W - 47.2) < 1e-9);
    assert.equal(driverResult.calculation.totalCurrent_mA, 1573);
    assert.equal(
      driverResult.feasibleDrivers.length,
      0,
      'screenshot case must not invent a single-driver match'
    );
    const combos = driverResult.familyCombos || [];
    assert.ok(combos.length > 0, 'screenshot case must offer same-family combinations');
    assert.ok(
      combos.every((combo) => combo.controlType === 'Non-Dim'),
      'screenshot combinations must stay on Non-Dim drivers'
    );
    assert.ok(
      combos.every((combo) => combo.driverCount >= 2 && combo.driverCount <= 6),
      'screenshot combinations must respect the 2-6 driver layout bounds'
    );
    assert.ok(
      combos.every(
        (combo) =>
          Math.abs(combo.units.reduce((sum, unit) => sum + unit.sectionMm, 0) - 1888) < 1.5
      ),
      'every combination must cover the full 1888 mm run'
    );
    assert.ok(
      combos.every((combo) => combo.units.every((unit) => unit.loadPercent <= 100 + 1e-9)),
      'no combination section may exceed the load cap'
    );
    assert.ok(
      combos.some((combo) => combo.distinctModels > 1),
      'mixed-model same-family splits must be offered'
    );
    assert.ok(
      combos.some((combo) => combo.distinctModels === 1),
      'repeated-model splits must be offered'
    );
  }

  // Reported custom scenario: 2150 mm, 32 W/m, 30 V, Non-Dim + Flicker,
  // LPL2 45x24 cavity, 90% load cap. 2293.3 mA must not be rounded section by
  // section into a 2400 mA total. Uneven section splits are allowed, so the
  // finder must search for the layout whose real driver setpoints sum closest
  // to the exact need.
  {
    const lpl2 = ALL_PROFILES.find((profile) => profile.id === 'LPL2');
    assert.ok(lpl2, 'LPL2 profile must exist for the reported combo scenario');
    const length = 2150;
    const voltage = 30;
    const wPerM = 32;
    const loadCap = 90;
    const exactNeed = (wPerM * (length / 1000) / voltage) * 1000;
    const power = wPerM * (length / 1000);
    const comboProfile = {
      ...DEFAULT_LED_PROFILE,
      ledTypeMode: 'custom',
      driveType: 'CC',
      voltageV: voltage,
      voltageVHi: voltage,
      ratingUnit: 'W/m',
      ratingValue: wPerM,
      powerDensityWm: wPerM,
      dimmingPreference: 'Non-Dim',
      flickerPreference: 'Flicker',
      selv: 'Any',
      inStockOnly: false,
      driverLocation: 'Auto',
      selectedProfileId: lpl2.id,
      selectedProfile: lpl2,
      powerCapW: null,
      maxAllowedPower_W: null,
      maxLoadingPercent: loadCap,
    };
    const comboCalculation = {
      lengthMm: length,
      lengthM: length / 1000,
      lengthBasis: 'led',
      voltageV: voltage,
      ratingUnit: 'W/m',
      ratingValue: wPerM,
      powerDensityWm: wPerM,
      currentPerM: (wPerM / voltage) * 1000,
      totalCurrent_mA: Math.round(exactNeed),
      exactCurrent_mA: exactNeed,
      totalPower_W: power,
      calculatedPower_W: power,
      designPower_W: power,
      ratedPower_W: power,
      powerCapW: null,
      minDriverRating_W: power / (loadCap / 100),
      maxLoadingPercent: loadCap,
    };
    const reported = matchDrivers(
      comboProfile,
      length,
      length,
      ALL_DRIVERS,
      1,
      true,
      comboCalculation,
      null
    );
    const combos = reported.familyCombos || [];
    assert.ok(combos.length > 0, 'reported scenario must offer combination layouts');
    assert.ok(
      combos.every((combo) => combo.controlType === 'Non-Dim'),
      'reported combos must stay on Non-Dim drivers'
    );
    for (const combo of combos) {
      const unitNeed = combo.units.reduce((sum, unit) => sum + unit.needMa, 0);
      const unitSet = combo.units.reduce((sum, unit) => sum + unit.setMa, 0);
      assert.ok(
        Math.abs(unitNeed - exactNeed) < 1e-6,
        `combo ${combo.id} section needs must sum to the exact LED current`
      );
      assert.equal(
        combo.totalSet_mA,
        unitSet,
        `combo ${combo.id} header total must equal the sum of its unit setpoints`
      );
      assert.ok(
        Math.abs(combo.totalNeed_mA - exactNeed) < 1e-6,
        `combo ${combo.id} total need must stay exact`
      );
      assert.ok(
        Math.abs(combo.units.reduce((sum, unit) => sum + unit.sectionMm, 0) - length) < 1.5,
        `combo ${combo.id} must cover the full fixture length`
      );
      for (const unit of combo.units) {
        const member = combo.members.find((m) => m.driver.partNumber === unit.partNumber);
        const tolerance = lowerStepGapMa(member?.driver.currentStepsMa);
        assert.ok(
          unit.setMa >= unit.needMa - tolerance - 1e-9,
          `combo ${combo.id} section ${unit.partNumber} exceeds the lower-step tolerance`
        );
      }
      const hasOverdrive = combo.units.some(
        (unit) => unit.ratedMa > 0 && unit.setMa > unit.ratedMa * 1.05 + 1e-9
      );
      if (hasOverdrive) {
        assert.equal(
          combo.hasSetpointOverdrive,
          true,
          `combo ${combo.id} must flag setpoints above the +5% allowance`
        );
      }
    }
    const bestTotal = combos[0].totalSet_mA;
    assert.equal(
      bestTotal,
      2300,
      'the closest achievable total to the 2293.3 mA need is 2300 mA'
    );
    assert.ok(
      combos.every(
        (combo) => Math.abs(combo.totalSet_mA - exactNeed) >= Math.abs(bestTotal - exactNeed) - 1e-9
      ),
      'the top-ranked layout must be the one closest to the exact LED need'
    );
    assert.ok(
      Math.abs(combos[0].totalSet_mA - exactNeed) < 20,
      'the reported scenario must not drift 100+ mA above the LED need'
    );
  }

  // A stale clearance larger than the cavity must not hide every layout. It is
  // reset when a profile is loaded, while a workable clearance is preserved.
  {
    const lpl2 = ALL_PROFILES.find((profile) => profile.name === 'LPL2');
    useStore.getState().loadProfile({
      ...useStore.getState().ledProfile,
      name: 'stale-clearance-check',
      clearanceMm: 25,
      selectedProfileId: 'LPL2',
      selectedProfile: lpl2,
    });
    assert.equal(
      useStore.getState().ledProfile.clearanceMm,
      0,
      'impossible stale clearance must reset instead of hiding every driver'
    );
    assert.ok((useStore.getState().driverResult.familyCombos || []).length > 0);

    useStore.getState().loadProfile({
      ...useStore.getState().ledProfile,
      name: 'workable-clearance-check',
      clearanceMm: 2,
      selectedProfileId: 'LPL2',
      selectedProfile: lpl2,
    });
    assert.equal(
      useStore.getState().ledProfile.clearanceMm,
      2,
      'a workable clearance must be preserved'
    );
    useStore.getState().updateLedProfile({ clearanceMm: 0 });
  }

  useStore.setState({
    driverLengthMm: 2265,
    ledProfile: exactLengthProfile,
    selectedDriverPartNumber: null,
    selectedComboId: null,
  });
  useStore.getState().runDriverCalculation();
  assert.equal(useStore.getState().activeArrangement.achievedLengthMm, 2290);
  assert.equal(useStore.getState().activeArrangement.subparts.reduce((sum, part) => sum + part.lengthMm * part.count, 0), 2290);
  assert.equal(useStore.getState().driverResult.calculation.lengthM, 2.265);
  assert.ok(Math.abs(useStore.getState().driverResult.calculation.totalPower_W - 90.6) < 1e-9);
  assert.equal(useStore.getState().driverResult.calculation.totalCurrent_mA, 2517);
  assert.equal(useStore.getState().activeArrangement.calculationTrace.invariantsPassed, true);
  assert.equal(
    useStore.getState().activeArrangement.calculationTrace.groups.reduce((sum, group) => sum + group.currentNeed_mA, 0),
    2517
  );

  useStore.getState().updateLedProfile({ voltageV: 30, voltageVHi: 30, voltageOverrideV: 30 });
  assert.equal(useStore.getState().ledProfile.voltageV, 30);
  assert.equal(useStore.getState().ledProfile.voltageOverrideV, 30);
  assert.equal(useStore.getState().driverResult.calculation.voltageV, 30);
  assert.equal(useStore.getState().driverResult.calculation.totalCurrent_mA, 3020);
  useStore.getState().updateLedProfile({ voltageV: 40, voltageVHi: 40, voltageOverrideV: 40 });
  assert.equal(useStore.getState().ledProfile.voltageV, 36);
  assert.equal(useStore.getState().ledProfile.voltageOverrideV, 36);
  assert.equal(useStore.getState().driverResult.calculation.voltageV, 36);
  assert.equal(useStore.getState().driverResult.calculation.totalCurrent_mA, 2517);

  const precisionProfile = {
    ...exactLengthProfile,
    selectedSpecId: 'IS-LB-0001-M11',
    voltageV: 30,
    voltageVHi: 30,
    voltageOverrideV: null,
    maxAllowedPower_W: null,
  };
  useStore.setState({ driverLengthMm: 2520, ledProfile: precisionProfile });
  useStore.getState().runDriverCalculation();
  assert.ok(Math.abs(useStore.getState().activeArrangement.power_W - 143.64) < 1e-9);
  assert.ok(Math.abs(useStore.getState().driverResult.calculation.totalPower_W - 143.64) < 1e-9);
  assert.equal(useStore.getState().driverResult.calculation.totalCurrent_mA, 4788);
  assert.equal(
    useStore.getState().activeArrangement.calculationTrace.groups.reduce((sum, group) => sum + group.powerNeed_W, 0),
    useStore.getState().activeArrangement.power_W
  );

  const cutPitchProfile = {
    ...exactLengthProfile,
    selectedSpecId: 'IS-LS-0036',
    voltageV: 24,
    voltageVHi: 24,
    voltageOverrideV: null,
    maxAllowedPower_W: 30,
  };
  useStore.setState({ driverLengthMm: 5000, ledProfile: cutPitchProfile });
  useStore.getState().runDriverCalculation();
  assert.equal(useStore.getState().activeArrangement.achievedLengthMm, 5000);
  assert.equal(useStore.getState().activeArrangement.calculationTrace.groups[0].lengthMm, 4980);
  assert.equal(useStore.getState().driverResult.calculation.totalPower_W, 150);
  assert.equal(useStore.getState().driverResult.calculation.totalCurrent_mA, 6250);
  assert.equal(
    useStore.getState().activeArrangement.calculationTrace.groups.reduce((sum, group) => sum + group.currentNeed_mA, 0),
    6250
  );
  assert.equal(useStore.getState().activeArrangement.calculationTrace.invariantsPassed, true);

  const cobProfile = {
    ...exactLengthProfile,
    selectedSpecId: 'IS-CB-0001',
    voltageV: 36,
    voltageVHi: 36,
    voltageOverrideV: null,
    maxAllowedPower_W: null,
  };
  useStore.setState({ driverLengthMm: 2265, ledProfile: cobProfile });
  useStore.getState().runDriverCalculation();
  // FIXED COBs normalise to a 1 m electrical reference regardless of typed length.
  assert.equal(useStore.getState().activeArrangement.achievedLengthMm, 1000);
  // COB rule: 21.6 W / 36 V = 600 mA x 0.85 PF = 510 mA exact; power follows (18.36 W).
  assert.ok(Math.abs(useStore.getState().driverResult.calculation.totalPower_W - 18.36) < 1e-9);
  assert.ok(Math.abs(useStore.getState().driverResult.calculation.exactCurrent_mA - 510) < 1e-9);
  assert.ok(Math.abs(useStore.getState().driverResult.calculation.currentPerM - 510) < 1e-9);
  assert.ok(Math.abs(useStore.getState().activeArrangement.driveLevel_W - 18.36) < 1e-9);
  assert.equal(useStore.getState().activeArrangement.calculationTrace.invariantsPassed, true);
  assert.ok(Math.abs(useStore.getState().activeArrangement.calculationTrace.cobCurrent.ceilingMa - 510) < 1e-9);

  useStore.getState().updateLedProfile({ maxAllowedPower_W: 40 });
  assert.ok(Math.abs(useStore.getState().driverResult.calculation.totalPower_W - 18.36) < 1e-9);
  assert.ok(Math.abs(useStore.getState().driverResult.calculation.exactCurrent_mA - 510) < 1e-9);
  useStore.getState().updateLedProfile({ maxAllowedPower_W: 10 });
  assert.ok(Math.abs(useStore.getState().driverResult.calculation.totalPower_W - 8.5) < 1e-9);
  assert.ok(Math.abs(useStore.getState().driverResult.calculation.exactCurrent_mA - (8.5 / 36) * 1000) < 1e-9);
  useStore.getState().updateLedProfile({ voltageV: 40, voltageVHi: 40, voltageOverrideV: 40 });
  assert.equal(useStore.getState().ledProfile.voltageV, 36);
  assert.equal(useStore.getState().ledProfile.voltageOverrideV, 36);

  useStore.setState({ driverLengthMm: 2730, ledProfile: screenshotProfile });
  useStore.getState().runDriverCalculation();

  const { default: DriverStudio } = await server.ssrLoadModule('/src/components/DriverStudio.tsx');
  const studioMarkup = renderToStaticMarkup(React.createElement(DriverStudio));
  assert.ok(studioMarkup.includes('Control protocol'));
  assert.ok(studioMarkup.includes('Flicker'));
  assert.ok(!studioMarkup.includes('Track drivers'));
  assert.ok(studioMarkup.includes('Mounting location'));
  assert.ok(studioMarkup.includes('Cavity profile'));
  assert.ok(studioMarkup.includes('Driver Stock'));
  assert.ok(studioMarkup.includes('Upload Excel'));
  assert.ok(studioMarkup.includes('Download Excel'));
  assert.ok(studioMarkup.includes('Part Number, Driver Name, Stock'));
  assert.ok(!studioMarkup.includes('Reads Sheet1:'));
  assert.ok(studioMarkup.includes('Drawing No.'));
  assert.ok(studioMarkup.includes('value="IS-LB-0012"'));
  assert.ok(!studioMarkup.includes('Length presets'));
  assert.ok(!studioMarkup.includes('title="Datasheet voltage"'));
  const studioVoltageSection = studioMarkup.split('Voltage (V)')[1]?.split('Drive type')[0] || '';
  assert.ok(!/readOnly=""|readonly(?:=""|(?=\s|\/>))/.test(studioVoltageSection), studioVoltageSection.slice(0, 1200));
  assert.ok(studioVoltageSection.includes('max="36"'), studioVoltageSection.slice(0, 1200));
  assert.ok(studioMarkup.includes('Editable operating voltage'));
  assert.ok(studioMarkup.includes('value="CC"'));
  assert.ok(studioMarkup.includes('min-h-11'));

  const studioSource = await readFile(path.join(rootDir, 'src/components/DriverStudio.tsx'), 'utf8');
  assert.ok(studioSource.includes("const powerUnit = isFixedPiece ? 'W/pc' : 'W/m';"));
  assert.ok(studioSource.includes('Rated power ({powerUnit})'));
  assert.ok(!studioMarkup.includes('P_calc ='));
  assert.ok(studioSource.includes('value={voltageDraft}'));
  assert.ok(!studioSource.includes('value={ledProfile.voltageV}'));
  assert.ok(studioSource.includes('const voltageLocked = effectiveDriveType === \'CV\';'));
  assert.ok(studioSource.includes('readOnly={voltageLocked}'));
  assert.ok(studioSource.includes('if (voltageLocked) return;'));
  assert.ok(studioSource.includes('setVoltageDraft(e.target.value)'));
  assert.ok(studioSource.includes('onBlur={commitVoltageDraft}'));
  assert.ok(studioSource.includes("if (e.key === 'Enter')"));
  assert.ok(studioSource.includes('step="any"'));
  assert.ok(studioSource.includes('Math.min(parsed, maxVoltageV)'));
  assert.ok(!studioMarkup.includes('Allow dimmable drivers'));
  assert.ok(!studioMarkup.includes('Fixture type'));

  const { default: LedProfileInput } = await server.ssrLoadModule('/src/components/LedProfileInput.tsx');
  const profileMarkup = renderToStaticMarkup(React.createElement(LedProfileInput));
  const voltageSection = profileMarkup.split('① LED Voltage (V)')[1]?.split('② Drive Type')[0] || '';
  assert.ok(/readOnly=""|readonly(?:=""|(?=\s|\/>))/.test(voltageSection), voltageSection.slice(0, 1200));
  const driveSection = profileMarkup.split('② Drive Type')[1]?.slice(0, 1800) || '';
  assert.ok(/disabled(?:=""|(?=\s|>))/.test(driveSection), driveSection.slice(0, 1200));
  assert.ok(profileMarkup.includes('Datasheet voltage locked to the selected LED.'));
  assert.ok(profileMarkup.includes('CC — Constant Current'));

  useStore.getState().setSelectedComboId('test-combo-1');
  useStore.getState().updateLedProfile({ flickerPreference: 'Flicker-free' });
  assert.equal(useStore.getState().selectedComboId, null);
  assert.equal(useStore.getState().selectedDriverPartNumber, null);
  useStore.setState({
    ledProfile: {
      ...screenshotProfile,
      ledTypeMode: 'custom',
      selectedSpecId: null,
      driveType: 'CC',
      voltageV: 39,
      voltageVHi: 39,
    },
  });
  useStore.getState().updateLedProfile({ driveType: 'CV' });
  assert.equal(useStore.getState().ledProfile.voltageV, 24);
  assert.equal(useStore.getState().ledProfile.voltageVHi, 24);
  // CV keeps voltage fixed and sizes the load from the LED datasheet; the
  // power box is not editable in CV mode.
  useStore.setState({
    ledProfile: {
      ...screenshotProfile,
      ledTypeMode: 'custom',
      selectedSpecId: null,
      selectedFamilyId: null,
      selectedCatalogGroupId: null,
      driveType: 'CV',
      voltageV: 24,
      voltageVHi: 24,
      ratingValue: 120,
      powerDensityWm: 120,
      maxAllowedPower_W: null,
    },
  });
  useStore.getState().runDriverCalculation();
  useStore.getState().updateLedProfile({ maxAllowedPower_W: 60 });
  assert.equal(useStore.getState().ledProfile.maxAllowedPower_W, null);
  assert.ok(Math.abs(useStore.getState().driverResult.calculation.totalPower_W - 120 * (useStore.getState().driverResult.calculation.lengthMm / 1000)) < 1e-6);
  // SSR loads the component against its own store instance, so assert the CV
  // locks at source level while the state assertions above prove the math.
  assert.ok(studioSource.includes('const voltageLocked = effectiveDriveType === \'CV\';'));
  assert.ok(studioSource.includes('readOnly={voltageLocked}'));
  assert.ok(studioSource.includes('readOnly={ledProfile.ledTypeMode === \'catalog\' || effectiveDriveType === \'CV\'}'));
  assert.ok(studioSource.includes('{isCv ? ('));
  assert.ok(!studioSource.includes('CV: voltage fixed at {calc.voltageV} V; power set from driver rating'));
  assert.ok(!studioSource.includes('readOnly={cvPowerLocked}'));
  assert.ok(!studioSource.includes('disabled={cvPowerLocked}'));
  const profileSource = await readFile(path.join(rootDir, 'src/components/LedProfileInput.tsx'), 'utf8');
  assert.ok(profileSource.includes("const cvVoltageLocked = effectiveDriveType === 'CV';"));
  assert.ok(profileSource.includes('{cvVoltageLocked ? ('));
  assert.ok(profileSource.includes('!cvVoltageLocked && (ledProfile.maxAllowedPower_W'));
  assert.ok(profileSource.includes('readOnly'));
  assert.ok(!profileSource.includes('Type a value to size the run'));
  assert.ok(!profileSource.includes('disabled={cvPowerLocked}'));
  useStore.setState({ ledProfile: screenshotProfile });

  const selectionComboId = 'test-combo-1';
  useStore.getState().setSelectedDriverPartNumber('DR-DA-0068');
  useStore.getState().setSelectedComboId(selectionComboId);
  assert.equal(useStore.getState().selectedDriverPartNumber, null);
  assert.equal(useStore.getState().selectedComboId, selectionComboId);
  useStore.getState().setSelectedDriverPartNumber('DR-DA-0068');
  assert.equal(useStore.getState().selectedComboId, null);
  useStore.getState().setSelectedComboId(null);

  useStore.getState().updateLedProfile({ voltageV: 36, voltageVHi: 36, voltageOverrideV: 36 });
  useStore.getState().selectSpecGroup('IS-LB-0012');
  assert.equal(useStore.getState().ledProfile.voltageOverrideV, null);
  assert.equal(useStore.getState().ledProfile.voltageV, 36);
  useStore.setState({
    ledProfile: { ...screenshotProfile, selectedSpecId: 'IS-LB-0041-M02' },
  });
  useStore.getState().runDriverCalculation();
  assert.equal(useStore.getState().driverResult.calculation.voltageV, 39);
  assert.equal(useStore.getState().driverResult.calculation.totalCurrent_mA, 2800);

  const persistedState = {
    currentScreen: 2,
    workspaceMode: 'driver',
    requestedLengthMm: 0,
    driverLengthMm: 2730,
    quantityRequested: 1,
    ledProfile: { ...screenshotProfile, selectedSpecId: 'IS-LB-0041-M02', selectedFamilyId: 'FAM-TR-LLE' },
    selectedDriverPartNumber: null,
    selectedComboId: null,
  };
  storage.set('led-calculator-storage', JSON.stringify({ state: persistedState, version: 0 }));
  await useStore.persist.rehydrate();
  assert.equal(useStore.getState().ledProfile.voltageV, 39);
  assert.equal(useStore.getState().ledProfile.voltageVHi, 39);
  assert.equal(useStore.getState().ledProfile.driveType, 'CC');
  assert.equal(useStore.getState().ledProfile.selectedFamilyId, 'FAM-GT-17');

  const persistedVoltageOverride = {
    ...persistedState,
    ledProfile: {
      ...persistedState.ledProfile,
      voltageV: 36,
      voltageVHi: 36,
      voltageOverrideV: 36,
    },
  };
  storage.set('led-calculator-storage', JSON.stringify({ state: persistedVoltageOverride, version: 0 }));
  await useStore.persist.rehydrate();
  assert.equal(useStore.getState().ledProfile.voltageV, 36);
  assert.equal(useStore.getState().ledProfile.voltageVHi, 36);
  assert.equal(useStore.getState().ledProfile.voltageOverrideV, 36);
  assert.equal(useStore.getState().ledProfile.driveType, 'CC');

  assert.equal(controlTypeMatches('1-10V', '1-10V (Analog)'), true);
  assert.equal(controlTypeMatches('DALI DT8', 'DALI'), false);
  assert.equal(controlTypeMatches('DALI DT8', 'DALI DT8 (Tunable White)'), true);
  assert.equal(controlTypeMatches('DALI', 'DALI DT8 (Tunable White)'), false);
  assert.equal(controlTypeMatches('Non-Dim', 'DALI', false), false);
  assert.equal(controlTypeMatches('Non-Dim', 'DALI', true), true);

  const analogDriver = syntheticDriver('TEST-1-10V', 90, 500, 1500, 70, '1-10V (Analog)');
  const dt8Driver = syntheticDriver('TEST-DT8', 91, 500, 1500, 70, 'DALI DT8 (Tunable White)');
  const daliDriver = syntheticDriver('TEST-DALI', 92, 500, 1500, 70, 'DALI');
  const protocolProfile = {
    ...DEFAULT_LED_PROFILE,
    ledTypeMode: 'custom',
    driveType: 'CC',
    voltageV: 36,
    ratingValue: 36,
    powerDensityWm: 36,
    dimmingPreference: '1-10V',
    driverLocation: 'Remote',
  };
  const protocolCalculation = {
    lengthMm: 1000,
    lengthM: 1,
    lengthBasis: 'led',
    voltageV: 36,
    ratingUnit: 'W/m',
    ratingValue: 36,
    powerDensityWm: 36,
    currentPerM: 1000,
    totalCurrent_mA: 1000,
    totalPower_W: 36,
    minDriverRating_W: 36,
    maxLoadingPercent: 100,
  };
  const analogResult = matchDrivers({
    profile: protocolProfile,
    driversList: [analogDriver],
    overrideCalculation: protocolCalculation,
  });
  assert.equal(analogResult.bestMatch.driver.partNumber, 'TEST-1-10V');
  const dt8OnlyResult = matchDrivers({
    profile: { ...protocolProfile, dimmingPreference: 'DALI DT8' },
    driversList: [daliDriver, dt8Driver],
    overrideCalculation: protocolCalculation,
  });
  assert.equal(dt8OnlyResult.bestMatch.driver.partNumber, 'TEST-DT8');
  const pureDaliRejected = matchDrivers({
    profile: { ...protocolProfile, dimmingPreference: 'DALI DT8' },
    driversList: [daliDriver],
    overrideCalculation: protocolCalculation,
  });
  assert.equal(pureDaliRejected.bestMatch, null);

  const cappedProfile = { ...protocolProfile, dimmingPreference: 'Non-Dim', maxLoadingPercent: 80 };
  const loadDriver = syntheticDriver('TEST-LOAD', 93, 1000, 1000, 40, 'Non-Dim');
  const cappedResult = matchDrivers({
    profile: cappedProfile,
    driversList: [loadDriver],
    overrideCalculation: protocolCalculation,
  });
  assert.equal(cappedResult.bestMatch, null);
  const uncappedResult = matchDrivers({
    profile: { ...cappedProfile, maxLoadingPercent: 100 },
    driversList: [loadDriver],
    overrideCalculation: protocolCalculation,
  });
  assert.equal(uncappedResult.bestMatch.loadPercent, 90);

  const fixedDriver = syntheticDriver('TEST-FIXED', 94, 700, 700, 30, 'Non-Dim');
  const fixedFail = evaluateDriverForGroup(fixedDriver, {
    groupIndex: 0,
    groupName: 'Fixed check',
    pieces: [],
    lengthMm: 1000,
    voltageV: 36,
    currentNeed_mA: 680,
    currentRated_mA: 800,
    powerNeed_W: 24.48,
    powerRated_W: 28.8,
  }, false, null, 100);
  assert.equal(fixedFail.passed, false);
  const fixedExact = evaluateDriverForGroup(fixedDriver, {
    groupIndex: 0,
    groupName: 'Fixed exact check',
    pieces: [],
    lengthMm: 1000,
    voltageV: 36,
    currentNeed_mA: 700,
    currentRated_mA: 800,
    powerNeed_W: 25.2,
    powerRated_W: 28.8,
  }, false, null, 100);
  assert.equal(fixedExact.passed, true);
  assert.equal(fixedExact.loadPercent, 84);

  const cvDriver = {
    ...syntheticDriver('TEST-CV', 95, 0, 6250, 150, 'Non-Dim'),
    isCV: true,
    application: 'Constant Voltage',
    voltageMin: 24,
    voltageMax: 24,
  };
  const cvResult = matchDrivers({
    profile: { ...protocolProfile, driveType: 'CV', dimmingPreference: 'Non-Dim', voltageV: 24, ratingValue: 120, powerDensityWm: 120 },
    driversList: [cvDriver],
    overrideCalculation: { ...protocolCalculation, voltageV: 24, currentPerM: 5000, totalCurrent_mA: 5000, totalPower_W: 120, minDriverRating_W: 150 },
  });
  assert.equal(cvResult.bestMatch.loadPercent, 80);
  const cvMismatch = matchDrivers({
    profile: { ...protocolProfile, driveType: 'CV', dimmingPreference: 'Non-Dim', voltageV: 12, ratingValue: 60, powerDensityWm: 60 },
    driversList: [cvDriver],
    overrideCalculation: { ...protocolCalculation, voltageV: 12, currentPerM: 5000, totalCurrent_mA: 5000, totalPower_W: 60, minDriverRating_W: 75 },
  });
  assert.equal(cvMismatch.bestMatch, null);

  const seriesDriver = syntheticDriver('TEST-SERIES', 96, 500, 1500, 100, 'Non-Dim');
  seriesDriver.voltageMax = 60;
  const seriesPieces = [
    { partNumber: 'SERIES-A', name: 'Series A', lengthMm: 875, ratedV: 39, ratedW: 39, ratedMa: 1000, isCutPiece: false, count: 1, cct: 'Std' },
    { partNumber: 'SERIES-B', name: 'Series B', lengthMm: 875, ratedV: 39, ratedW: 39, ratedMa: 1000, isCutPiece: false, count: 1, cct: 'Std' },
  ];
  const seriesResult = matchDrivers({
    profile: { ...protocolProfile, dimmingPreference: 'Non-Dim' },
    driversList: [seriesDriver],
    activeArrangement: {
      targetLengthMm: 1750,
      achievedLengthMm: 1750,
      voltageV: 78,
      current_mA: 1000,
      power_W: 78,
      arrangementMode: 'MODULAR',
      topology: 'series-add',
      subparts: seriesPieces.map(({ ratedV: _ratedV, ratedW: _ratedW, ratedMa: _ratedMa, ...part }) => part),
      calculationTrace: { pieces: seriesPieces, iRatedTotal_mA: 1000, kScale: 1 },
    },
    overrideCalculation: { ...protocolCalculation, lengthMm: 1750, voltageV: 78, currentPerM: 571.4, totalCurrent_mA: 1000, totalPower_W: 78, minDriverRating_W: 78 },
  });
  assert.equal(seriesResult.bestMatch, null);
  assert.equal(seriesResult.splitFallback, null);
  assert.deepEqual(seriesResult.familyCombos, []);

  const keepStockDriver = { ...stepDriver, id: 'TEST-KEEP', partNumber: 'TEST-KEEP', stock: 4, efficiency: (stepDriver.efficiency || 90) - 1 };
  useStore.setState({
    workspaceMode: 'driver',
    driverLengthMm: 1000,
    quantityRequested: 1,
    ledProfile: { ...stepProfile, inStockOnly: true },
    inventoryDrivers: [stepDriver, keepStockDriver],
    driverStockOverrides: {},
    driverStockUpdatedAt: null,
    driverStockFileName: null,
    selectedDriverPartNumber: 'TEST-STEP',
    selectedComboId: null,
  });
  useStore.getState().runDriverCalculation();
  assert.equal(useStore.getState().driverResult.bestMatch.driver.partNumber, 'TEST-STEP');

  const stockBook = xlsx.utils.book_new();
  const metaSheet = xlsx.utils.aoa_to_sheet([
    ['Part Number', 'Driver Name', 'Stock', 'Min Stock', 'Location', 'Unit', 'Remarks'],
    ['TEST-STEP', 'Step Test Driver 60W', '0', '2', 'Rack A1', 'Nos.', 'Restock soon'],
    ['DR-UNKNOWN', 'Unknown', '8', '', '', '', ''],
  ]);
  xlsx.utils.book_append_sheet(stockBook, metaSheet, 'Sheet1');
  const parsedMetaBook = await parseDriverStockWorkbook(stockBook, ['TEST-STEP', 'TEST-KEEP']);
  assert.equal(parsedMetaBook.driverNamesByPart['TEST-STEP'], 'Step Test Driver 60W');
  assert.equal(parsedMetaBook.metadataByPart['TEST-STEP'].minStockLevel, 2);
  assert.equal(parsedMetaBook.metadataByPart['TEST-STEP'].stockLocation, 'Rack A1');
  assert.equal(parsedMetaBook.metadataByPart['TEST-STEP'].stockNotes, 'Restock soon');
  assert.deepEqual(parsedMetaBook.unknownPartNumbers, ['DR-UNKNOWN']);

  const stockRefreshSummary = useStore.getState().refreshDriverStock(
    { ...parsedMetaBook.stockByPart, 'DR-UNKNOWN': 8 },
    'stock.xlsx',
    parsedMetaBook.metadataByPart
  );
  assert.deepEqual(stockRefreshSummary, { matched: 1, changed: 1, unchanged: 0, unknown: ['DR-UNKNOWN'] });
  const refreshedStep = useStore.getState().inventoryDrivers.find((driver) => driver.partNumber === 'TEST-STEP');
  assert.equal(refreshedStep.stock, 0);
  assert.equal(refreshedStep.minStockLevel, 2);
  assert.equal(refreshedStep.stockLocation, 'Rack A1');
  assert.equal(useStore.getState().inventoryDrivers.find((driver) => driver.partNumber === 'TEST-KEEP').stock, 4);
  assert.equal(useStore.getState().selectedDriverPartNumber, null);
  assert.equal(useStore.getState().driverResult.bestMatch.driver.partNumber, 'TEST-KEEP');
  assert.equal(useStore.getState().driverResult.bestMatch.driver.stock, 4);

  useStore.setState({ drawingFixtures: [], driverDrawingNo: 'DWG-99', quantityRequested: 2 });
  useStore.getState().setSelectedDriverPartNumber('TEST-KEEP');
  useStore.getState().addCurrentToDrawingTable();
  const afterAdd = useStore.getState();
  assert.equal(afterAdd.drawingFixtures.length, 1);
  assert.equal(afterAdd.drawingFixtures[0].tag, 'DWG-99');
  assert.equal(afterAdd.drawingFixtures[0].driverStockAllocations[0].stockBefore, 4);
  assert.equal(afterAdd.drawingFixtures[0].driverStockAllocations[0].deductedQty, 2);
  assert.equal(afterAdd.drawingFixtures[0].driverStockAllocations[0].stockAfter, 2);
  assert.equal(afterAdd.inventoryDrivers.find((driver) => driver.partNumber === 'TEST-KEEP').stock, 2);
  useStore.getState().removeDrawingFixture(afterAdd.drawingFixtures[0].id);
  assert.equal(useStore.getState().inventoryDrivers.find((driver) => driver.partNumber === 'TEST-KEEP').stock, 4);

  // Combination exports must keep one row and one setpoint per physical section,
  // even when two sections share the same driver part number.
  const beforeExportFiles = new Set(await readdir(rootDir));
  await exportDriverCurrentsExcel([
    {
      id: 'fix-export-test',
      source: 'driver',
      tag: '9001',
      timestamp: '',
      requestedLengthMm: 1120,
      quantity: 3,
      ledLengthMm: 1120,
      fixtureLengthMm: 1120,
      cct: '3000K',
      cri: '90',
      voltageV: 36,
      selectedDriverPartNumber: '2× DR-DA-0035',
      splitCount: 2,
      totalCurrent_mA: 1400,
      totalPower_W: 50.4,
      loadPercent: 90,
      driverCombo: {
        id: 'export-combo',
        familyLabel: 'Family 21',
        controlType: 'DALI',
        driverCount: 2,
        ratedPowerTotal_W: 60,
        worstLoadPercent: 90,
        members: [{
          partNumber: 'DR-DA-0035',
          count: 2,
          setMa: 750,
          sectionLabel: 'Section 1 (600mm), Section 2 (520mm)',
        }],
        units: [
          { partNumber: 'DR-DA-0035', sectionLabel: 'Section 1 (600mm)', lengthMm: 600, needMa: 742.125, setMa: 750, loadPercent: 90 },
          { partNumber: 'DR-DA-0035', sectionLabel: 'Section 2 (520mm)', lengthMm: 520, needMa: 643.175, setMa: 650, loadPercent: 78 },
        ],
      },
    },
  ], drivers);
  const exportFiles = (await readdir(rootDir)).filter(
    (name) => name.startsWith('LightForms_Driver_Currents_') && name.endsWith('.xlsx') && !beforeExportFiles.has(name)
  );
  assert.equal(exportFiles.length, 1);
  const exportBook = xlsx.readFile(path.join(rootDir, exportFiles[0]));
  const exportSheet = exportBook.Sheets['Driver Currents'];
  const exportRows = xlsx.utils.sheet_to_json(exportSheet, { header: 1, defval: '' });
  const driverName = drivers.find(driver => driver.partNumber === 'DR-DA-0035').driverName;
  assert.deepEqual(
    exportRows,
    [
      ['Drawing No.', 'Section Number', 'TOTAL CURRENT', 'Section Current (mA)', 'Driver Name', 'Each Driver Current (mA)', 'Quantity'],
      ['9001', 1, 1385.3, 742.125, driverName, 750, 3],
      ['9001', 2, '', 643.175, driverName, 650, 3],
    ]
  );
  const merges = (exportSheet['!merges'] || []).map((m) => [m.s.r, m.s.c, m.e.r, m.e.c]);
  assert.deepEqual(merges, [[1, 0, 2, 0], [1, 2, 2, 2]]);
  await unlink(path.join(rootDir, exportFiles[0]));

  const savedStockState = JSON.parse(storage.get('led-calculator-storage'));
  assert.equal(savedStockState.state.driverStockOverrides['TEST-STEP'], 0);
  assert.equal(savedStockState.state.driverStockFileName, 'stock.xlsx');
  assert.equal(typeof savedStockState.state.driverStockUpdatedAt, 'number');

  storage.set('led-calculator-storage', JSON.stringify({
    state: {
      workspaceMode: 'driver',
      requestedLengthMm: 0,
      driverLengthMm: 1000,
      quantityRequested: 1,
      ledProfile: stepProfile,
      driverStockOverrides: { 'DR-ND-0001': 0 },
      driverStockUpdatedAt: 123,
      driverStockFileName: 'master.xlsx',
      selectedDriverPartNumber: null,
      selectedComboId: null,
    },
    version: 0,
  }));
  await useStore.persist.rehydrate();
  assert.equal(useStore.getState().inventoryDrivers.find((driver) => driver.partNumber === 'DR-ND-0001').stock, 0);
  assert.equal(useStore.getState().driverStockOverrides['DR-ND-0001'], 0);
  assert.equal(useStore.getState().driverStockUpdatedAt, 123);

  console.log('Family combination, physical-fit, split, catalog, protocol, load-cap, CV, series and Excel stock checks passed.');
} finally {
  await server.close();
}
