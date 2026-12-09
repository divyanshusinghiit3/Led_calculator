import fs from 'node:fs';

const drivers = JSON.parse(fs.readFileSync('src/data/drivers.json', 'utf-8'));

function calculateDriverCurrent(lengthMm, voltageV, powerDensityWm, driveType = 'CC') {
  const currentPerM = powerDensityWm / voltageV;
  const lengthM = lengthMm / 1000;
  const totalCurrent_mA = Math.round(lengthMm * currentPerM);
  const totalPower_W = Number((powerDensityWm * lengthM).toFixed(1));
  const maxLoading = driveType === 'CC' ? 1.0 : 0.8;
  const minDriverRating_W = Number((totalPower_W / maxLoading).toFixed(1));

  return {
    lengthMm,
    voltageV,
    powerDensityWm,
    currentPerM: Number(currentPerM.toFixed(3)),
    totalCurrent_mA,
    totalPower_W,
    minDriverRating_W,
  };
}

function getStockTier(stock, requiredN = 1) {
  if (stock === null || stock === undefined) return { tier: 3, label: 'unlisted' };
  if (stock >= Math.max(10, requiredN)) return { tier: 1, label: 'healthy' };
  if (stock >= requiredN) return { tier: 2, label: 'low' };
  return { tier: 4, label: 'shortage' };
}

function matchDrivers(profile, lengthMm, requiredQty = 1) {
  const calc = calculateDriverCurrent(lengthMm, profile.voltageV, profile.powerDensityWm, profile.driveType);
  const feasible = [];

  for (const d of drivers) {
    const isCV = Boolean(d.isCV || d.application?.includes('Constant Voltage'));
    if (profile.driveType === 'CC' && isCV) continue;
    if (profile.driveType === 'CV' && !isCV) continue;

    const isTrack = Boolean(d.application?.toLowerCase().includes('track') || d.rawApplication?.toLowerCase().includes('track'));
    if (isTrack) continue;

    if (profile.controlType && profile.controlType !== 'Any') {
      const cType = d.controlType || '';
      if (profile.controlType === 'DALI DT8') {
        if (!cType.includes('DT8') && !cType.toLowerCase().includes('tunable')) continue;
      } else if (profile.controlType === 'DALI') {
        if (!cType.includes('DALI') || cType.includes('DT8') || cType.toLowerCase().includes('tunable')) continue;
      } else if (profile.controlType === 'Non-Dim') {
        if (cType !== 'Non-Dim') continue;
      } else if (profile.controlType === '1-10V') {
        if (!cType.includes('1-10V') && !cType.includes('0-10V')) continue;
      } else if (profile.controlType === 'Phase-cut') {
        if (!cType.toLowerCase().includes('phase')) continue;
      } else if (profile.controlType === 'Casambi') {
        if (!cType.toLowerCase().includes('casambi')) continue;
      }
    }

    if (profile.selv && profile.selv !== 'Any') {
      if (d.selv !== profile.selv) continue;
    }

    if (profile.inStockOnly) {
      if (d.stock === null || d.stock <= 0) continue;
    }

    // Voltage check
    if (profile.driveType === 'CC') {
      const vmin = d.voltageMin ?? 0;
      const vmax = d.voltageMax ?? Infinity;
      if (calc.voltageV < vmin || calc.voltageV > vmax) continue;

      let isAtEdgeCurrent = false;
      if (d.currentMax === null) continue;
      if (d.currentMin === null) {
        if (calc.totalCurrent_mA <= d.currentMax) {
          isAtEdgeCurrent = true;
        } else continue;
      } else if (d.currentMin === d.currentMax) {
        if (calc.totalCurrent_mA >= d.currentMax * 0.95 && calc.totalCurrent_mA <= d.currentMax * 1.05) {
          // fixed current ok
        } else continue;
      } else {
        if (calc.totalCurrent_mA >= d.currentMin && calc.totalCurrent_mA <= d.currentMax) {
          if (calc.totalCurrent_mA > 0.95 * d.currentMax || calc.totalCurrent_mA < 1.05 * d.currentMin) {
            isAtEdgeCurrent = true;
          }
        } else continue;
      }

      if (!d.ratedPower || d.ratedPower <= 0) continue;
      const loadPercent = Number(((calc.totalPower_W / d.ratedPower) * 100).toFixed(1));
      if (loadPercent > 100) continue;

      feasible.push({ driver: d, loadPercent, isAtEdgeCurrent });
    } else {
      const dFixedV = d.voltageMax ?? d.voltageMin;
      if (dFixedV === null || Math.abs(calc.voltageV - dFixedV) > 0.5) continue;
      if (d.currentMax !== null && calc.totalCurrent_mA > d.currentMax) continue;
      if (!d.ratedPower || d.ratedPower <= 0) continue;
      const loadPercent = Number(((calc.totalPower_W / d.ratedPower) * 100).toFixed(1));
      if (loadPercent > 80.001) continue;
      feasible.push({ driver: d, loadPercent, isAtEdgeCurrent: false });
    }
  }

  feasible.sort((a, b) => {
    const tierA = getStockTier(a.driver.stock, requiredQty).tier;
    const tierB = getStockTier(b.driver.stock, requiredQty).tier;
    if (tierA !== tierB) return tierA - tierB;

    if (profile.driveType === 'CC') {
      const edgeA = a.isAtEdgeCurrent ? 1 : 0;
      const edgeB = b.isAtEdgeCurrent ? 1 : 0;
      if (edgeA !== edgeB) return edgeA - edgeB;
    }

    if (Math.abs(b.loadPercent - a.loadPercent) > 0.05) {
      return b.loadPercent - a.loadPercent;
    }

    const effA = a.driver.efficiency ?? -1;
    const effB = b.driver.efficiency ?? -1;
    if (effB !== effA) return effB - effA;

    const volA = a.driver.volumeMm3 ?? Infinity;
    const volB = b.driver.volumeMm3 ?? Infinity;
    if (volA !== volB) return volA - volB;

    return (b.driver.stock ?? -1) - (a.driver.stock ?? -1);
  });

  return { calc, feasible };
}

console.log('--- Case 1: 1124mm default (Stock Priority) @ 39V CC, 20 W/m ---');
const r1 = matchDrivers({ voltageV: 39, powerDensityWm: 20, driveType: 'CC', controlType: 'Any' }, 1120);
console.log(`Power needed: ${r1.calc.totalPower_W}W, Current: ${r1.calc.totalCurrent_mA}mA`);
console.log('Top 5 ranked drivers:');
r1.feasible.slice(0, 5).forEach((f, i) => {
  console.log(`  #${i+1}: ${f.driver.partNumber} (${f.driver.ratedPower}W, ${f.driver.controlType}) | Load: ${f.loadPercent}% | Stock: ${f.driver.stock} | Vol: ${f.driver.volumeMm3}`);
});

console.log('\n--- Case 2: 2520mm @ 39V CC, 20 W/m ---');
const r2 = matchDrivers({ voltageV: 39, powerDensityWm: 20, driveType: 'CC', controlType: 'Any' }, 2520);
console.log(`Power needed: ${r2.calc.totalPower_W}W, Current: ${r2.calc.totalCurrent_mA}mA`);
console.log('Top 5 ranked drivers:');
r2.feasible.slice(0, 5).forEach((f, i) => {
  console.log(`  #${i+1}: ${f.driver.partNumber} (${f.driver.ratedPower}W, ${f.driver.controlType}) | Load: ${f.loadPercent}% | Stock: ${f.driver.stock} | Vol: ${f.driver.volumeMm3}`);
});
