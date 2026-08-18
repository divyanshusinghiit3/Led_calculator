import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { FixtureOption, SessionLogEntry, StockInventory, ModuleSize } from '../types';

/**
 * Generates and downloads a professional Dispatch Manifest PDF for all session entries.
 */
export function exportSessionDispatchPdf(
  sessionLog: SessionLogEntry[],
  currentStock: StockInventory
) {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const now = new Date();
  const dateStr = now.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const jobId = `DISP-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;

  const totalFixtures = sessionLog.reduce((sum, e) => sum + (e.quantity || 1), 0);
  const totalLengthMm = sessionLog.reduce(
    (sum, e) => sum + e.selectedOption.achievedLengthMm * (e.quantity || 1),
    0
  );
  const totalMeters = (totalLengthMm / 1000).toFixed(2);

  // Compute total BOM used in session across all dynamic sizes
  const allSizesSet = new Set<ModuleSize>();
  Object.keys(currentStock).forEach((k) => allSizesSet.add(Number(k)));

  const totalBOM: Record<ModuleSize, number> = {};
  let totalJoints = 0;

  sessionLog.forEach((entry) => {
    const qty = entry.quantity || 1;
    totalJoints += entry.selectedOption.totalJointsCount * qty;
    entry.selectedOption.modules.forEach((m) => {
      allSizesSet.add(m.size);
      totalBOM[m.size] = (totalBOM[m.size] || 0) + m.count * qty;
    });
  });

  const allSizesSorted = Array.from(allSizesSet).sort((a, b) => b - a);
  allSizesSorted.forEach((sz) => {
    if (totalBOM[sz] === undefined) totalBOM[sz] = 0;
  });

  const totalModulesUsed = Object.values(totalBOM).reduce((a, b) => a + b, 0);

  // ─── Header Styling ───
  doc.setFillColor(15, 23, 42); // slate-900
  doc.rect(0, 0, 210, 38, 'F');

  doc.setFillColor(245, 158, 11); // amber-500
  doc.rect(0, 38, 210, 2, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('LED FIXTURE PRODUCTION & DISPATCH MANIFEST', 14, 18);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(203, 213, 225); // slate-300
  doc.text('Workshop Cut Sheet, Joint Specifications & Inventory Report', 14, 25);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(251, 191, 36); // amber-400
  doc.text(`Job Ref: ${jobId}`, 196, 17, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(`Generated: ${dateStr} at ${timeStr}`, 196, 24, { align: 'right' });
  doc.text(`Status: DISPATCH CONFIRMED`, 196, 30, { align: 'right' });

  // ─── Executive Summary KPI Cards ───
  let startY = 48;
  const kpiWidth = 43;
  const kpiHeight = 18;
  const kpis = [
    { label: 'TOTAL FIXTURES', value: `${totalFixtures} pcs`, sub: `(${sessionLog.length} batches)` },
    { label: 'TOTAL RUN LENGTH', value: `${totalMeters} m`, sub: `${totalLengthMm.toLocaleString()} mm` },
    { label: 'MODULES DEDUCTED', value: `${totalModulesUsed} pcs`, sub: `${totalJoints} physical joints` },
    { label: 'END GAPS APPLIED', value: `4 mm / unit`, sub: `(2mm start + 2mm end)` },
  ];

  kpis.forEach((kpi, idx) => {
    const x = 14 + idx * (kpiWidth + 4);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, startY, kpiWidth, kpiHeight, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(kpi.label, x + 4, startY + 5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(kpi.value, x + 4, startY + 11.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(148, 163, 184);
    doc.text(kpi.sub, x + 4, startY + 15.5);
  });

  // ─── Table 1: Itemized Dispatch Manifest ───
  startY += 24;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('1. Itemized Fixture Production & Cut Specifications', 14, startY);

  const tableRows = sessionLog.map((entry, idx) => {
    const opt = entry.selectedOption;
    const qty = entry.quantity || 1;
    const moduleStr = opt.modules.map((m) => `${m.count}×${m.size}mm`).join(' + ');
    const jointStr =
      opt.totalJointGapMm > 0
        ? `${opt.totalJointsCount} jts (${opt.gapPerJointMm}mm/jt = ${opt.totalJointGapMm}mm)`
        : `${opt.totalJointsCount} jts (0mm)`;
    const runTotalM = ((opt.achievedLengthMm * qty) / 1000).toFixed(2);
    const deltaStr =
      opt.deltaMm === 0
        ? 'Exact'
        : opt.deltaMm > 0
        ? `+${opt.deltaMm}mm`
        : `${opt.deltaMm}mm`;

    return [
      `#${sessionLog.length - idx}`,
      `${entry.requestedLengthMm} mm`,
      `${qty}×`,
      `${opt.achievedLengthMm} mm`,
      deltaStr,
      moduleStr,
      `2×${opt.endGapMm || 2}mm (4mm)`,
      jointStr,
      `${runTotalM} m`,
    ];
  });

  autoTable(doc, {
    startY: startY + 3,
    head: [
      [
        'Item',
        'Target',
        'Qty',
        'Achieved',
        'Delta',
        'Module Combination (per unit)',
        'End Gaps',
        'Joint Gaps',
        'Total Run',
      ],
    ],
    body: tableRows,
    theme: 'grid',
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontSize: 7.5,
      fontStyle: 'bold',
      halign: 'center',
    },
    bodyStyles: {
      fontSize: 7.5,
      textColor: [30, 41, 59],
      cellPadding: 2,
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 12, fontStyle: 'bold' },
      1: { halign: 'center', cellWidth: 18 },
      2: { halign: 'center', cellWidth: 12, fontStyle: 'bold' },
      3: { halign: 'center', cellWidth: 18, fontStyle: 'bold' },
      4: { halign: 'center', cellWidth: 15 },
      5: { halign: 'left', cellWidth: 50 },
      6: { halign: 'center', cellWidth: 20 },
      7: { halign: 'left', cellWidth: 25 },
      8: { halign: 'center', cellWidth: 16, fontStyle: 'bold' },
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    margin: { left: 14, right: 14 },
  });

  // Get table end Y position
  const finalY = (doc as any).lastAutoTable ? (doc as any).lastAutoTable.finalY + 8 : 150;

  // ─── Table 2: Module Bill of Materials (BOM) & Inventory Status ───
  if (finalY < 230) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('2. Module Bill of Materials (BOM) & Remaining Inventory', 14, finalY);

    const bomRows = allSizesSorted.map((sz) => {
      const used = totalBOM[sz] || 0;
      const remaining = currentStock[sz] || 0;
      const lengthUsedM = ((used * sz) / 1000).toFixed(2);
      return [`${sz} mm LED Module`, `${used} pcs`, `${lengthUsedM} m`, `${remaining} pcs in stock`];
    });

    autoTable(doc, {
      startY: finalY + 3,
      head: [['Module Size', 'Quantity Dispatched', 'Total Linear Meters', 'Current Remaining Stock']],
      body: bomRows,
      theme: 'grid',
      headStyles: {
        fillColor: [71, 85, 105],
        textColor: [255, 255, 255],
        fontSize: 7.5,
        fontStyle: 'bold',
        halign: 'center',
      },
      bodyStyles: {
        fontSize: 7.5,
        textColor: [30, 41, 59],
        cellPadding: 2,
        halign: 'center',
      },
      columnStyles: {
        0: { halign: 'left', fontStyle: 'bold', cellWidth: 50 },
        1: { halign: 'center', cellWidth: 40 },
        2: { halign: 'center', cellWidth: 40 },
        3: { halign: 'center', fontStyle: 'bold', cellWidth: 52 },
      },
      margin: { left: 14, right: 14 },
    });
  }

  // ─── Quality Control & Dispatch Sign-Off ───
  const signY = 262;
  doc.setDrawColor(203, 213, 225);
  doc.line(14, signY, 196, signY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('WORKSHOP QUALITY & DISPATCH SIGN-OFF', 14, signY + 4.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(71, 85, 105);

  doc.text('Assembly Completed By: __________________________', 14, signY + 12);
  doc.text('QC Checked & Verified: __________________________', 80, signY + 12);
  doc.text('Dispatched Date: ___________________', 145, signY + 12);

  doc.setFontSize(6.5);
  doc.setTextColor(148, 163, 184);
  doc.text(
    'Standard specification notes: All modules soldered with physical joint spacing as indicated. 2mm predefined end gap on both sides (4mm total).',
    14,
    signY + 19
  );

  // Download PDF
  const filename = `LED_Dispatch_Manifest_${jobId}.pdf`;
  doc.save(filename);
}

/**
 * Generates and downloads a single Fixture Specification Cut Sheet PDF.
 */
export function exportSingleFixturePdf(
  option: FixtureOption,
  requestedLengthMm: number,
  quantityRequested: number = 1
) {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const now = new Date();
  const dateStr = now.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const specId = `SPEC-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${Math.random().toString(36).substring(2, 5).toUpperCase()}`;

  // Header Banner
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, 36, 'F');

  doc.setFillColor(245, 158, 11);
  doc.rect(0, 36, 210, 2, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text('LED FIXTURE SPECIFICATION CUT SHEET', 14, 18);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(203, 213, 225);
  doc.text('Single Fixture Engineering & Assembly Blueprint', 14, 25);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(251, 191, 36);
  doc.text(`Doc Ref: ${specId}`, 196, 17, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(`${dateStr} · ${timeStr}`, 196, 24, { align: 'right' });

  // Key Dimensions Box
  let y = 46;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(14, y, 182, 38, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('TARGET EXTRUSION LENGTH', 22, y + 8);
  doc.text('ACHIEVED FIXTURE LENGTH', 78, y + 8);
  doc.text('LENGTH TOLERANCE / DELTA', 138, y + 8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(`${requestedLengthMm} mm`, 22, y + 18);

  doc.setTextColor(217, 119, 6); // amber-600
  doc.text(`${option.achievedLengthMm} mm`, 78, y + 18);

  const delta = option.deltaMm;
  const deltaColor = delta === 0 ? [22, 163, 74] : delta > 0 ? [217, 119, 6] : [71, 85, 105];
  doc.setTextColor(deltaColor[0], deltaColor[1], deltaColor[2]);
  const deltaText = delta === 0 ? 'Exact Match (0mm)' : delta > 0 ? `+${delta} mm (Over)` : `${delta} mm (Under)`;
  doc.text(deltaText, 138, y + 18);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(`Quantity: ${quantityRequested} unit${quantityRequested > 1 ? 's' : ''}`, 22, y + 27);
  doc.text(`Total Batch Length: ${((option.achievedLengthMm * quantityRequested) / 1000).toFixed(2)} m`, 78, y + 27);
  doc.text(`Option Selected: ${option.title}`, 138, y + 27);

  // Detailed Breakdown Table
  y += 46;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('Module & Gap Architecture', 14, y);

  const breakdownRows = [
    [
      'Predefined End Gaps',
      `2 × ${option.endGapMm || 2} mm (${option.totalEndGapMm || 4} mm total)`,
      'Predefined 2mm on start + 2mm on end of fixture',
    ],
    [
      'LED Module Sum',
      `${option.moduleSumMm} mm`,
      option.modules.map((m) => `${m.count} × ${m.size}mm`).join(' + '),
    ],
    [
      'Internal Joint Gaps',
      option.totalJointGapMm > 0
        ? `${option.totalJointGapMm} mm total (${option.gapPerJointMm} mm/joint)`
        : '0 mm (Flush modules)',
      `${option.totalJointsCount} joint${option.totalJointsCount !== 1 ? 's' : ''} between modules`,
    ],
    [
      'Total Achieved Fixture',
      `${option.achievedLengthMm} mm`,
      `End gaps (${option.totalEndGapMm || 4}mm) + Modules (${option.moduleSumMm}mm) + Joints (${option.totalJointGapMm}mm)`,
    ],
  ];

  autoTable(doc, {
    startY: y + 3,
    head: [['Section', 'Dimension / Spec', 'Description']],
    body: breakdownRows,
    theme: 'grid',
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontSize: 8,
      fontStyle: 'bold',
    },
    bodyStyles: {
      fontSize: 8,
      textColor: [30, 41, 59],
      cellPadding: 3,
    },
    columnStyles: {
      0: { fontStyle: 'bold', cellWidth: 45 },
      1: { fontStyle: 'bold', cellWidth: 50 },
      2: { cellWidth: 87 },
    },
    margin: { left: 14, right: 14 },
  });

  // Module Requirements Table
  const table2Y = (doc as any).lastAutoTable ? (doc as any).lastAutoTable.finalY + 10 : 150;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(`Required Stock for ${quantityRequested} Unit${quantityRequested > 1 ? 's' : ''}`, 14, table2Y);

  const stockRows = option.modules.map((m) => [
    `${m.size} mm LED Module`,
    `${m.count} pcs`,
    `${m.count * quantityRequested} pcs`,
    `${((m.size * m.count * quantityRequested) / 1000).toFixed(2)} m`,
  ]);

  autoTable(doc, {
    startY: table2Y + 3,
    head: [['Module Size', 'Per Unit', 'Total Batch Qty', 'Total Linear Run']],
    body: stockRows,
    theme: 'grid',
    headStyles: {
      fillColor: [71, 85, 105],
      textColor: [255, 255, 255],
      fontSize: 8,
      fontStyle: 'bold',
      halign: 'center',
    },
    bodyStyles: {
      fontSize: 8,
      textColor: [30, 41, 59],
      cellPadding: 2.5,
      halign: 'center',
    },
    columnStyles: {
      0: { halign: 'left', fontStyle: 'bold', cellWidth: 55 },
      1: { halign: 'center', cellWidth: 35 },
      2: { halign: 'center', fontStyle: 'bold', cellWidth: 45 },
      3: { halign: 'center', cellWidth: 47 },
    },
    margin: { left: 14, right: 14 },
  });

  // Download PDF
  const filename = `Fixture_Spec_${option.achievedLengthMm}mm_${specId}.pdf`;
  doc.save(filename);
}
