// scripts/verify-cob-current.mjs
// Regression check for the COB operating-current rule:
//   I_op = (W / V) x 0.85 PF, kept exact (no 50 mA snapping).
// The driver grid decides the final programmed setpoint.
// Runs the real arrangement + driver-matching engines over every catalog COB.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import xlsx from 'xlsx';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({
  configFile: false,
  root: rootDir,
  appType: 'custom',
  server: { middlewareMode: true, hmr: false },
});

let failures = 0;
const fail = (message) => {
  failures++;
  console.error('  FAIL:', message);
};

try {
  const {
    calculateArrangement,
    COB_POWER_FACTOR,
    cobOperatingCurrentMa,
  } = await server.ssrLoadModule('/src/algorithm/arrangementEngine.ts');
  const { lowerStepGapMa } = await server.ssrLoadModule('/src/algorithm/combinationEngine.ts');
  const { matchDrivers, DEFAULT_LED_PROFILE, ALL_PROFILES, ALL_DRIVERS } =
    await server.ssrLoadModule('/src/algorithm/driverCalculator.ts');
  const { FIXED_I_TOL } = await server.ssrLoadModule('/src/types.ts');
  const leds = JSON.parse(await readFile(path.join(rootDir, 'src/data/leds.json'), 'utf8'));
  const specs = leds.specs;

  assert.equal(COB_POWER_FACTOR, 0.85);

  // ── 1. Exact helper: (W / V) x 1000 x 0.85, no snapping ────────────────
  const opCases = [
    [21.6, 36], [10.4, 36], [43.2, 36], [18.8, 36],
    [18, 36], [61.2, 36], [15.5, 45.2], [10.8, 36], [39.6, 36],
  ];
  for (const [w, v] of opCases) {
    const expected = (w / v) * 1000 * COB_POWER_FACTOR;
    const got = cobOperatingCurrentMa(w, v);
    if (Math.abs(got - expected) > 1e-9) fail(`cobOperatingCurrentMa(${w}, ${v}) = ${got}, expected ${expected}`);
  }

  // ── 2. Every catalog COB through the real engine ───────────────────────
  const cobs = specs.filter((s) => s.source === 'COB');
  console.log(`COBs: ${cobs.length} (with power data: ${cobs.filter((c) => c.power.wPiece).length})`);

  // ── 2a. Supplier names preserved verbatim; Voltage column is authoritative ─
  const workbook = xlsx.readFile(path.join(rootDir, 'LightForms_Part_Numbering_System.xlsx'));
  const combinedRows = xlsx.utils.sheet_to_json(workbook.Sheets['Combined Parts'], { defval: null });
  const combinedByPn = new Map(
    combinedRows
      .filter((row) => row['Base Part Number'])
      .map((row) => [String(row['Base Part Number']).trim(), row])
  );
  for (const spec of cobs) {
    const expectedV = spec.partNumber === 'IS-CB-0068' ? 45.2 : 36;
    const wbRow = combinedByPn.get(spec.partNumber);
    if (!wbRow) {
      fail(`${spec.partNumber}: missing from Combined Parts sheet`);
      continue;
    }
    const wbName = String(wbRow['Part Name / Item Description'] || '').replace(/\r\n/g, '\n').trim();
    if (spec.name !== wbName) {
      fail(`${spec.partNumber}: name altered ("${spec.name}" != "${wbName}")`);
    }
    if (spec.voltage?.vLo !== expectedV || spec.voltage?.vHi !== expectedV) {
      fail(`${spec.partNumber}: voltage ${spec.voltage?.display} != ${expectedV}V`);
    }
    if (spec.flags.some((flag) => /Name shows|master column rates/i.test(flag))) {
      fail(`${spec.partNumber}: stale name/column conflict flag: ${spec.flags.join(' | ')}`);
    }
  }

  const remoteProfile = ALL_PROFILES.find((p) => p.effectiveLocation === 'Remote');
  const rows = [];
  let zeroDriverCobs = [];

  for (const spec of cobs) {
    if (!spec.power.wPiece) continue;
    const arrangement = calculateArrangement({
      spec,
      targetLengthMm: 1000,
      selectedCct: spec.cctVariants[0]?.cct || 'Std',
      availableLeds: specs,
    });
    const { current_mA, power_W, voltageV, calculationTrace } = arrangement;
    const cob = calculationTrace.cobCurrent;
    const isEdge = spec.partNumber === 'IS-CB-0068';
    const expectedV = isEdge ? 45.2 : 36;

    if (voltageV !== expectedV) fail(`${spec.partNumber}: voltage ${voltageV}, expected ${expectedV}`);
    if (!cob) {
      fail(`${spec.partNumber}: no cobCurrent trace`);
    } else {
      const expected = cobOperatingCurrentMa(spec.power.wPiece, voltageV);
      if (Math.abs(current_mA - expected) > 1e-9) fail(`${spec.partNumber}: ${current_mA} mA, expected ${expected}`);
      if (Math.abs(current_mA - spec.operatingCurrent_mA) > 0.01) {
        fail(`${spec.partNumber}: engine ${current_mA} mA != leds.json operatingCurrent_mA ${spec.operatingCurrent_mA}`);
      }
      if (Math.abs(cob.ceilingMa - expected) > 1e-9) fail(`${spec.partNumber}: ceiling ${cob.ceilingMa} != ${expected}`);
      if (current_mA > cob.ceilingMa + 1e-9) fail(`${spec.partNumber}: ${current_mA} exceeds ceiling ${cob.ceilingMa}`);
      if (current_mA > cob.nameplateMa) fail(`${spec.partNumber}: ${current_mA} exceeds nameplate ${cob.nameplateMa}`);
    }
    if (Math.abs(power_W - (voltageV * current_mA) / 1000) > 1e-6) {
      fail(`${spec.partNumber}: power ${power_W} W does not equal V x I / 1000`);
    }
    if (!calculationTrace.invariantsPassed) fail(`${spec.partNumber}: invariants failed: ${calculationTrace.invariantErrors}`);
    if (calculationTrace.bindingConstraint !== 'cob_derate') {
      fail(`${spec.partNumber}: binding constraint ${calculationTrace.bindingConstraint}, expected cob_derate`);
    }
    const group = calculationTrace.groups[0];
    if (group.currentNeed_mA !== current_mA) fail(`${spec.partNumber}: group need ${group.currentNeed_mA} != ${current_mA}`);
    if (group.currentRated_mA !== cob?.ceilingMa) fail(`${spec.partNumber}: group rated ${group.currentRated_mA} != ceiling`);

    // Matching policy: programmable drivers take the smallest real step at or
    // above the need, so a step grid may overshoot by up to 5%. Fixed drivers
    // may sit within ±5% of the need. Neither may exceed the COB nameplate.
    const profile = {
      ...DEFAULT_LED_PROFILE,
      ledTypeMode: 'catalog',
      selectedSpecId: spec.partNumber,
      selectedLedId: spec.partNumber,
      selectedProfileId: remoteProfile?.name,
      selectedProfile: remoteProfile,
      driverLocation: 'Remote',
      voltageV: voltageV,
      voltageVHi: voltageV,
      driveType: 'CC',
    };
    const result = matchDrivers(profile, 1000, 1000, ALL_DRIVERS, 1, true, null, arrangement);
    const candidates = [...result.feasibleDrivers, ...(result.unverifiedDrivers || [])];
    const tolerance = FIXED_I_TOL + 0.0001;
    for (const cand of candidates) {
      const set = cand.candidateGroups?.[0]?.setMa ?? cand.setMa;
      if (set === undefined) continue;
      const fixed = (cand.driver.currentMin || 0) === (cand.driver.currentMax || 0);

      if (fixed) {
        const deviation = Math.abs(set - current_mA) / current_mA;
        if (deviation > tolerance) {
          fail(`${spec.partNumber}: ${cand.driver.partNumber} fixed ${set} mA deviates ${(deviation * 100).toFixed(1)}% from ${current_mA} mA`);
        }
      } else {
        const toleranceBelow = lowerStepGapMa(cand.driver.currentStepsMa);
        if (set < current_mA - toleranceBelow - 1e-9) {
          fail(`${spec.partNumber}: ${cand.driver.partNumber} set ${set} mA is more than ${toleranceBelow} mA below need ${current_mA} mA`);
        }
        if (set > current_mA * (1 + tolerance) + 1e-6) {
          fail(`${spec.partNumber}: ${cand.driver.partNumber} set ${set} mA overshoots need ${current_mA} mA by more than 5%`);
        }
        const steps = (cand.driver.currentStepsMa || []).filter((step) => step > 0);
        if (steps.length > 0) {
          const min = cand.driver.currentMin ?? 0;
          const max = cand.driver.currentMax ?? Infinity;
          const onGrid = steps.some((step) => {
            const count = (set - min) / step;
            return Math.abs(count - Math.round(count)) < 1e-6;
          });
          // User-requested: the stated min/max on the datasheet are valid
          // setpoints even when they don't fall on the step lattice from the
          // minimum (e.g. 130–250 mA with 50 mA steps; 250 is the maximum
          // and must be selectable).
          const minOrMaxIsValid = set === min || set === max;
          if (!onGrid && !minOrMaxIsValid) fail(`${spec.partNumber}: ${cand.driver.partNumber} set ${set} mA is not on its programming grid`);
        }
      }

      if (set > (spec.ratedCurrent_mA ?? Infinity) + 1e-9) {
        fail(`${spec.partNumber}: ${cand.driver.partNumber} set ${set} mA above nameplate ${spec.ratedCurrent_mA} mA`);
      }
      if (set > current_mA + 0.05 && !(cand.setpointOvershootPercent > 0)) {
        fail(`${spec.partNumber}: ${cand.driver.partNumber} overdrive at ${set} mA is not flagged`);
      }
    }
    if (result.feasibleDrivers.length === 0) zeroDriverCobs.push(spec.partNumber);

    rows.push({
      pn: spec.partNumber,
      w: spec.power.wPiece,
      v: voltageV,
      rated: cob?.nameplateMa,
      raw: cob ? Number(cob.rawMa.toFixed(1)) : null,
      op: current_mA,
      p: power_W,
      feasible: result.feasibleDrivers.length,
      best: result.bestMatch ? `${result.bestMatch.driver.partNumber} @ ${result.bestMatch.candidateGroups?.[0]?.setMa} mA` : '—',
    });
  }

  console.log('\nPN           W      V     rated  raw    op   P(W)   drivers  best');
  for (const r of rows) {
    console.log(
      `${r.pn.padEnd(12)} ${String(r.w).padStart(5)} ${String(r.v).padStart(5)}  ${String(r.rated).padStart(5)}  ${String(r.raw).padStart(5)}  ${String(r.op).padStart(4)}  ${String(r.p).padStart(5)}   ${String(r.feasible).padStart(4)}    ${r.best}`,
    );
  }
  if (zeroDriverCobs.length) {
    console.log('\nCOBs with no feasible driver (remote mounting, in-stock not required):', zeroDriverCobs.join(', '));
  } else {
    console.log('\nEvery COB has at least one feasible driver.');
  }

  // ── 3. Typed drive level: PF applies on top, exact current ─────────────
  const cb1 = specs.find((s) => s.partNumber === 'IS-CB-0001');
  const typed = calculateArrangement({ spec: cb1, targetLengthMm: 1000, driveLevelW: 10, availableLeds: specs });
  const typedExpected = (10 / 36) * 1000 * COB_POWER_FACTOR;
  if (Math.abs(typed.current_mA - typedExpected) > 1e-9) fail(`IS-CB-0001 typed 10 W: ${typed.current_mA} mA, expected ${typedExpected}`);
  if (Math.abs(typed.power_W - 8.5) > 1e-9) fail(`IS-CB-0001 typed 10 W: ${typed.power_W} W, expected 8.5`);
  if (typed.calculationTrace.bindingConstraint !== 'drive_level') fail('typed drive level should stay the binding constraint');
  const full = calculateArrangement({ spec: cb1, targetLengthMm: 1000, driveLevelW: 21.6, availableLeds: specs });
  if (Math.abs(full.current_mA - 510) > 1e-9) fail(`IS-CB-0001 typed nameplate: ${full.current_mA} mA, expected 510`);
  const over = calculateArrangement({ spec: cb1, targetLengthMm: 1000, driveLevelW: 40, availableLeds: specs });
  if (Math.abs(over.current_mA - 510) > 1e-9) fail(`IS-CB-0001 typed above nameplate: ${over.current_mA} mA, expected clamp to 510`);

  // ── 4. Non-COB specs are untouched by the rule ─────────────────────────
  for (const spec of specs.filter((s) => s.source !== 'COB' && s.status === 'ok')) {
    const arr = calculateArrangement({
      spec,
      targetLengthMm: spec.dimensions.lengthMm || 1000,
      selectedCct: spec.cctVariants[0]?.cct || 'Std',
      availableLeds: specs,
    });
    if (arr.calculationTrace.cobCurrent) fail(`${spec.partNumber}: non-COB has cobCurrent`);
    const plain = Math.round((arr.power_W / arr.voltageV) * 1000);
    if (arr.topology !== 'series-add' && arr.current_mA !== plain) {
      fail(`${spec.partNumber}: non-COB current ${arr.current_mA} != ${plain}`);
    }
  }

  // ── 5. Build script and engine agree ───────────────────────────────────
  const issues = await readFile(path.join(rootDir, 'data_issues.md'), 'utf8');
  const ruleSection = issues.includes('### COB Operating Current Rule')
    ? issues.slice(issues.indexOf('### COB Operating Current Rule'))
    : issues;
  for (const r of rows) {
    const row = ruleSection
      .split('\n')
      .find((line) => line.startsWith(`| \`${r.pn}\` |`));
    if (!row) {
      fail(`${r.pn}: data_issues.md operating-current table row missing`);
      continue;
    }
    const cells = row.split('|').map((cell) => cell.trim());
    const listed = Number(cells[cells.length - 2]);
    if (!Number.isFinite(listed) || Math.abs(listed - r.op) > 0.01) {
      fail(`${r.pn}: data_issues.md lists ${cells[cells.length - 2]} mA, engine says ${r.op} mA`);
    }
  }
} catch (error) {
  failures++;
  console.error(error);
} finally {
  await server.close();
}

console.log(failures === 0 ? '\nCOB current rule: all checks passed.' : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
