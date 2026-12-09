import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { FixtureOption, SessionLogEntry, StockInventory, ModuleSize, LedSpecSnapshot, DrawingFixtureItem, DriverMasterItem } from '../types';

/**
 * Generates and downloads a professional Dispatch Manifest PDF for all session entries.
 * Includes complete itemized schedule, plus a dedicated LED Module Inventory Balance Sheet
 * with exact columns for each LED length showing how many were used and how many remain in stock.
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
  const jobId = `LF-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;

  // Ensure items are ordered sequentially 1, 2, 3... (chronological order)
  const orderedEntries = [...sessionLog].sort((a, b) => {
    if (a.itemNumber && b.itemNumber) return a.itemNumber - b.itemNumber;
    return 0;
  });

  const totalFixtures = orderedEntries.reduce((sum, e) => sum + (e.quantity || 1), 0);
  const totalLengthMm = orderedEntries.reduce(
    (sum, e) => sum + e.selectedOption.achievedLengthMm * (e.quantity || 1),
    0
  );
  const totalMeters = (totalLengthMm / 1000).toFixed(2);

  const uniqueEndGaps = [...new Set(
    orderedEntries.map((entry) => entry.selectedOption.endGapMm ?? entry.endGapMm ?? 0)
  )];
  const endGapValue = uniqueEndGaps.length === 1
    ? `${uniqueEndGaps[0] * 2} mm / unit`
    : uniqueEndGaps.length === 0
    ? '—'
    : 'Varies by run';
  const endGapSub = uniqueEndGaps.length === 1
    ? uniqueEndGaps[0] > 0
      ? `(2×${uniqueEndGaps[0]} mm start + end)`
      : '(flush ends)'
    : `${uniqueEndGaps.length} gap settings in this dispatch`;

  // Compute total BOM used in session across all dynamic sizes
  const allSizesSet = new Set<ModuleSize>();
  Object.keys(currentStock).forEach((k) => allSizesSet.add(Number(k)));

  const totalBOM: Record<ModuleSize, number> = {};
  let totalJoints = 0;

  orderedEntries.forEach((entry) => {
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
  const bannerHeight = 32;
  doc.setFillColor(15, 23, 42); // slate-900
  doc.rect(0, 0, 210, bannerHeight, 'F');

  doc.setFillColor(245, 158, 11); // amber-500 accent stripe
  doc.rect(0, bannerHeight, 210, 2, 'F');

  // Company Name
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(245, 158, 11); // amber-500
  doc.text('LIGHT FORMS', 14, 13);

  // Main Heading: LED FIXTURE PRODUCTION AND DISPATCH
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(255, 255, 255);
  doc.text('LED FIXTURE PRODUCTION AND DISPATCH', 14, 23);

  // Date on Right
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(`${dateStr} · ${timeStr}`, 196, 23, { align: 'right' });

  // ─── Executive Summary KPI Cards ───
  let startY = 42;
  const kpiWidth = 43;
  const kpiHeight = 17;
  const kpis = [
    { label: 'TOTAL FIXTURES', value: `${totalFixtures} pcs`, sub: `(${orderedEntries.length} batches)` },
    { label: 'TOTAL RUN LENGTH', value: `${totalMeters} m`, sub: `${totalLengthMm.toLocaleString()} mm` },
    { label: 'MODULES DEDUCTED', value: `${totalModulesUsed} pcs`, sub: `${totalJoints} physical joints` },
    { label: 'END GAPS APPLIED', value: endGapValue, sub: endGapSub },
  ];

  kpis.forEach((kpi, idx) => {
    const x = 14 + idx * (kpiWidth + 4);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, startY, kpiWidth, kpiHeight, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(kpi.label, x + 4, startY + 4.8);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(kpi.value, x + 4, startY + 11);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(148, 163, 184);
    doc.text(kpi.sub, x + 4, startY + 14.8);
  });

  // ─── Table 1: Itemized Dispatch Manifest ───
  startY += 23;

  const uniqueLedSpecs = orderedEntries.reduce<LedSpecSnapshot[]>((acc, entry) => {
    if (entry.ledSpec && !acc.some((spec) => spec.partNumber === entry.ledSpec!.partNumber)) {
      acc.push(entry.ledSpec);
    }
    return acc;
  }, []);

  if (uniqueLedSpecs.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text('LED Specification', 14, startY);
    startY += 4;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    const visibleLedSpecs = uniqueLedSpecs.slice(0, 6);
    visibleLedSpecs.forEach((spec) => {
      const parts = [
        spec.partNumber,
        spec.name,
        spec.voltageV !== null ? `${spec.voltageV} V` : null,
        spec.driveType,
        spec.operatingCurrent_mA ? `${spec.operatingCurrent_mA} mA` : null,
        spec.ratedPower ? `${spec.ratedPower} ${spec.powerUnit || ''}`.trim() : null,
      ].filter(Boolean);
      const lines = doc.splitTextToSize(`• ${parts.join(' · ')}`, 184);
      doc.text(lines, 16, startY);
      startY += lines.length * 3.6;
    });
    if (uniqueLedSpecs.length > visibleLedSpecs.length) {
      doc.text(`• +${uniqueLedSpecs.length - visibleLedSpecs.length} more LED specification(s)`, 16, startY);
      startY += 3.6;
    }
    startY += 2;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Fixture Production & Dispatch Schedule', 14, startY);

  const tableRows = orderedEntries.map((entry, idx) => {
    const opt = entry.selectedOption;
    const qty = entry.quantity || 1;
    const moduleStr = opt.modules.map((m) => `${m.count}×${m.size}mm`).join(' + ');
    const jointStr =
      opt.totalJointGapMm > 0
        ? `${opt.totalJointsCount} jts (${opt.gapPerJointMm}mm)`
        : `${opt.totalJointsCount} jts (0mm)`;
    const runTotalM = ((opt.achievedLengthMm * qty) / 1000).toFixed(2);
    const deltaStr =
      opt.deltaMm === 0
        ? 'Exact'
        : opt.deltaMm > 0
        ? `+${opt.deltaMm}mm`
        : `${opt.deltaMm}mm`;

    return [
      `#${entry.itemNumber ?? idx + 1}`,
      `${entry.drawingNo || '—'}`,
      `${entry.cct || '—'}`,
      `${entry.cri || '—'}`,
      `${entry.requestedLengthMm} mm`,
      `${qty}×`,
      `${opt.achievedLengthMm} mm`,
      deltaStr,
      moduleStr,
      (opt.endGapMm ?? 2) > 0 ? `2×${opt.endGapMm ?? 2}mm` : '0mm',
      jointStr,
      `${runTotalM} m`,
    ];
  });

  autoTable(doc, {
    startY: startY + 3,
    head: [
      [
        'Item',
        'Drawing No.',
        'CCT',
        'CRI',
        'Target',
        'Qty',
        'Achieved',
        'Delta',
        'Module Combination (per unit)',
        'End Gaps',
        'Joints',
        'Total Run',
      ],
    ],
    body: tableRows,
    theme: 'grid',
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontSize: 7,
      fontStyle: 'bold',
      halign: 'center',
    },
    bodyStyles: {
      fontSize: 7,
      textColor: [30, 41, 59],
      cellPadding: 1.8,
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 9, fontStyle: 'bold' },
      1: { halign: 'center', cellWidth: 14, fontStyle: 'bold' },
      2: { halign: 'center', cellWidth: 14 },
      3: { halign: 'center', cellWidth: 12 },
      4: { halign: 'center', cellWidth: 16 },
      5: { halign: 'center', cellWidth: 10, fontStyle: 'bold' },
      6: { halign: 'center', cellWidth: 16, fontStyle: 'bold' },
      7: { halign: 'center', cellWidth: 13 },
      8: { halign: 'left', cellWidth: 42 },
      9: { halign: 'center', cellWidth: 15 },
      10: { halign: 'center', cellWidth: 15 },
      11: { halign: 'center', cellWidth: 14, fontStyle: 'bold' },
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    margin: { left: 10, right: 10 },
  });

  // Get table end Y position
  let currentY = (doc as any).lastAutoTable ? (doc as any).lastAutoTable.finalY + 8 : 150;

  // ─── Table 2: Dedicated LED Module Inventory Balance Sheet ───
  // If not enough room on this page, start a fresh page so it is NEVER skipped!
  if (currentY > 200) {
    doc.addPage();
    currentY = 20;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('LED Module Inventory Balance Sheet (Used vs Remaining in Stock)', 10, currentY);

  const initialStockBySize: Partial<Record<ModuleSize, number>> = {};
  allSizesSorted.forEach((sz) => {
    const firstEntryWithSize = orderedEntries.find(
      (entry) => entry.stockBefore && Object.prototype.hasOwnProperty.call(entry.stockBefore, sz)
    );
    initialStockBySize[sz] = firstEntryWithSize
      ? firstEntryWithSize.stockBefore[sz] || 0
      : (totalBOM[sz] || 0) + (currentStock[sz] || 0);
  });

  const bomRows = allSizesSorted.map((sz) => {
    const used = totalBOM[sz] || 0;
    const remaining = currentStock[sz] || 0;
    const initial = initialStockBySize[sz] ?? (used + remaining);
    const lengthUsedM = ((used * sz) / 1000).toFixed(2);

    return [
      `${sz} mm LED Module`,
      `${used} pcs used`,
      `${remaining} pcs remaining`,
      `${initial} pcs initial`,
      `${lengthUsedM} m`,
    ];
  });

  autoTable(doc, {
    startY: currentY + 3,
    head: [
      [
        'LED Module Length',
        'Quantity Used in Production',
        'Remaining in Stock',
        'Initial Stock Available',
        'Total Linear Meters Used',
      ],
    ],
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
      cellPadding: 2.2,
      halign: 'center',
    },
    columnStyles: {
      0: { halign: 'left', fontStyle: 'bold', cellWidth: 48 },
      1: { halign: 'center', fontStyle: 'bold', cellWidth: 40, textColor: [180, 83, 9] },
      2: { halign: 'center', fontStyle: 'bold', cellWidth: 40, textColor: [22, 101, 52] },
      3: { halign: 'center', cellWidth: 32 },
      4: { halign: 'center', cellWidth: 30 },
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    margin: { left: 10, right: 10 },
  });

  // ─── Driver Requirements Summary ───
  const driverTotals: Record<string, {
    partNumber: string;
    name: string;
    qty: number;
    loadWeighted: number;
    loadWeight: number;
  }> = {};

  const addDriverTotal = (
    partNumber: string,
    name: string,
    loadPercent: number,
    qty: number,
    weight: number
  ) => {
    if (!partNumber || qty <= 0) return;
    if (!driverTotals[partNumber]) {
      driverTotals[partNumber] = {
        partNumber,
        name,
        qty: 0,
        loadWeighted: 0,
        loadWeight: 0,
      };
    }
    const row = driverTotals[partNumber];
    row.qty += qty;
    if (!row.name && name) row.name = name;
    row.loadWeighted += loadPercent * weight;
    row.loadWeight += weight;
  };

  orderedEntries.forEach((e) => {
    const entryQty = e.quantity || 1;
    const combo = e.driverCombo;
    if (combo && combo.members.length > 0) {
      combo.members.forEach((member) => {
        const qty = member.count * entryQty;
        addDriverTotal(
          member.partNumber,
          e.selectedDriverName || `${combo.familyLabel} ${combo.controlType} family combination`,
          e.selectedDriverLoadPercent || 0,
          qty,
          qty
        );
      });
    } else if (e.selectedDriverPartNumber) {
      const qty = e.selectedDriverQty || entryQty;
      addDriverTotal(
        e.selectedDriverPartNumber,
        e.selectedDriverName || '',
        e.selectedDriverLoadPercent || 0,
        qty,
        qty
      );
    }
  });

  const driverKeys = Object.keys(driverTotals);
  if (driverKeys.length > 0) {
    let driverY = (doc as any).lastAutoTable ? (doc as any).lastAutoTable.finalY + 8 : currentY + 40;
    if (driverY > 230) {
      doc.addPage();
      driverY = 20;
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Recommended Driver Allocation & BOM', 10, driverY);

    const driverRows = driverKeys.map((k) => {
      const total = driverTotals[k];
      const avgLoad = total.loadWeight > 0 ? (total.loadWeighted / total.loadWeight) : 0;
      return [
        total.partNumber,
        total.name,
        `${avgLoad.toFixed(1)}%`,
        `${total.qty} pcs`,
      ];
    });

    autoTable(doc, {
      startY: driverY + 3,
      head: [['Part Number', 'Driver Description', 'Weighted Avg Load %', 'Total Required']],
      body: driverRows,
      theme: 'grid',
      headStyles: {
        fillColor: [30, 41, 59],
        textColor: [255, 255, 255],
        fontSize: 7.5,
        fontStyle: 'bold',
      },
      bodyStyles: { fontSize: 7.5, cellPadding: 2 },
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: 35 },
        1: { cellWidth: 105 },
        2: { halign: 'center', cellWidth: 25 },
        3: { halign: 'center', fontStyle: 'bold', cellWidth: 25 },
      },
      margin: { left: 10, right: 10 },
    });
  }

  // ─── Quality Control & Dispatch Sign-Off ───
  let signY = (doc as any).lastAutoTable ? (doc as any).lastAutoTable.finalY + 12 : 262;
  if (signY > 265) {
    doc.addPage();
    signY = 240;
  }

  doc.setDrawColor(203, 213, 225);
  doc.line(10, signY, 200, signY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('LIGHT FORMS · WORKSHOP QUALITY ASSURANCE & DISPATCH SIGN-OFF', 10, signY + 4.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(71, 85, 105);

  doc.text('Assembly Completed By: __________________________', 10, signY + 12);
  doc.text('QC Checked & Verified: __________________________', 80, signY + 12);
  doc.text('Dispatched Date: ___________________', 145, signY + 12);

  doc.setFontSize(6.5);
  doc.setTextColor(148, 163, 184);
  doc.text(
    'Light Forms specification notes: All modules soldered with physical joint spacing as indicated. Predefined end gaps applied.',
    10,
    signY + 19
  );

  // Download PDF
  const filename = `LightForms_LED_Fixture_Production_and_Dispatch_${jobId}.pdf`;
  doc.save(filename);
}

/**
 * Generates and downloads a single Fixture Specification Cut Sheet PDF.
 * Includes complete architectural details and stock consumption columns for each LED length.
 */
export function exportSingleFixturePdf(
  option: FixtureOption,
  requestedLengthMm: number,
  quantityRequested: number = 1,
  drawingNo: string = '1001',
  cct: string = '3000K',
  cri: string = '90',
  currentStock?: StockInventory,
  ledSpec?: LedSpecSnapshot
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
  const specId = `LF-SPEC-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${Math.random().toString(36).substring(2, 5).toUpperCase()}`;

  // Header Banner
  const bannerHeight = 32;
  doc.setFillColor(15, 23, 42); // slate-900
  doc.rect(0, 0, 210, bannerHeight, 'F');

  doc.setFillColor(245, 158, 11); // amber-500 accent stripe
  doc.rect(0, bannerHeight, 210, 2, 'F');

  // Company Name
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(245, 158, 11); // amber-500
  doc.text('LIGHT FORMS', 14, 13);

  // Main Heading
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(255, 255, 255);
  doc.text('LED FIXTURE PRODUCTION AND DISPATCH', 14, 23);

  // Reference & Date on Right
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(`Ref: ${specId}`, 196, 17, { align: 'right' });
  doc.text(`${dateStr} · ${timeStr}`, 196, 23, { align: 'right' });

  // Key Dimensions Box
  let y = 42;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(14, y, 182, 44, 2, 2, 'FD');

  // Row 1: Identification & Specs
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('TAG / DRAWING NO', 22, y + 7);
  doc.text('COLOR TEMP (CCT)', 78, y + 7);
  doc.text('COLOR RENDERING (CRI)', 138, y + 7);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(245, 158, 11); // amber-500
  doc.text(drawingNo || '1001', 22, y + 14);

  doc.setTextColor(15, 23, 42);
  doc.text(cct || '3000K', 78, y + 14);
  doc.text(cri || '90', 138, y + 14);

  // Row 2: Dimensions
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('TARGET EXTRUSION LENGTH', 22, y + 23);
  doc.text('ACHIEVED FIXTURE LENGTH', 78, y + 23);
  doc.text('LENGTH TOLERANCE / DELTA', 138, y + 23);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text(`${requestedLengthMm} mm`, 22, y + 31);

  doc.setTextColor(217, 119, 6); // amber-600
  doc.text(`${option.achievedLengthMm} mm`, 78, y + 31);

  const delta = option.deltaMm;
  const deltaColor = delta === 0 ? [22, 163, 74] : delta > 0 ? [217, 119, 6] : [71, 85, 105];
  doc.setTextColor(deltaColor[0], deltaColor[1], deltaColor[2]);
  const deltaText = delta === 0 ? 'Exact Match (0mm)' : delta > 0 ? `+${delta} mm (Over)` : `${delta} mm (Under)`;
  doc.text(deltaText, 138, y + 31);

  // Row 3: Batch notes
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(`Batch Quantity: ${quantityRequested} unit${quantityRequested > 1 ? 's' : ''}`, 22, y + 39);
  doc.text(`Total Run: ${((option.achievedLengthMm * quantityRequested) / 1000).toFixed(2)} m`, 78, y + 39);
  doc.text(`Profile Option: ${option.title}`, 138, y + 39);

  // Detailed Breakdown Table
  y += 51;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Module & Gap Architecture', 14, y);

  const endGapVal = option.endGapMm ?? 2;
  const totalEndGapVal = option.totalEndGapMm ?? endGapVal * 2;

  const breakdownRows = [
    [
      'LED Specification',
      ledSpec ? ledSpec.partNumber : '—',
      ledSpec
        ? `${ledSpec.name}${ledSpec.voltageV !== null ? ` · ${ledSpec.voltageV} V` : ''}${ledSpec.operatingCurrent_mA ? ` · ${ledSpec.operatingCurrent_mA} mA` : ''}`
        : 'No catalog LED linked to this dispatch',
    ],
    [
      'Tag / Identification',
      `Tag: ${drawingNo || '1001'}`,
      `CCT: ${cct || '3000K'} | CRI: ${cri || '90'}`,
    ],
    [
      'Configured End Gaps',
      endGapVal > 0
        ? `2 × ${endGapVal} mm (${totalEndGapVal} mm total)`
        : '0 mm (Flush ends)',
      endGapVal > 0
        ? `${endGapVal}mm on start + ${endGapVal}mm on end of fixture`
        : 'Flush installation with no end gaps',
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
      `End gaps (${totalEndGapVal}mm) + Modules (${option.moduleSumMm}mm) + Joints (${option.totalJointGapMm}mm)`,
    ],
    [
      'Achievable Span (Min–Max)',
      `${option.minAchievableMm ?? (option.moduleSumMm + totalEndGapVal)} mm (min) – ${option.maxAchievableMm ?? (option.moduleSumMm + totalEndGapVal + option.totalJointsCount * 3)} mm (max)`,
      'Approximate length range under 0mm to max 3mm allowable joint spacing tolerance',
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
      fontSize: 7.5,
      fontStyle: 'bold',
    },
    bodyStyles: {
      fontSize: 7.5,
      textColor: [30, 41, 59],
      cellPadding: 2.5,
    },
    columnStyles: {
      0: { fontStyle: 'bold', cellWidth: 45 },
      1: { fontStyle: 'bold', cellWidth: 50 },
      2: { cellWidth: 87 },
    },
    margin: { left: 14, right: 14 },
  });

  // Table 2: Module Requirements & Live Stock Balance Table
  const table2Y = (doc as any).lastAutoTable ? (doc as any).lastAutoTable.finalY + 9 : 150;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `Required Stock & Inventory Balance (${quantityRequested} Unit${quantityRequested > 1 ? 's' : ''})`,
    14,
    table2Y
  );

  const stockRows = option.modules.map((m) => {
    const needed = m.count * quantityRequested;
    const initialInStock = currentStock ? currentStock[m.size] || 0 : undefined;
    const remainingInStock =
      initialInStock !== undefined ? Math.max(0, initialInStock - needed) : '—';

    return [
      `${m.size} mm LED Module`,
      `${m.count} pcs`,
      `${needed} pcs used`,
      initialInStock !== undefined ? `${remainingInStock} pcs in stock` : '—',
      initialInStock !== undefined ? `${initialInStock} pcs before` : '—',
      `${((m.size * needed) / 1000).toFixed(2)} m`,
    ];
  });

  autoTable(doc, {
    startY: table2Y + 3,
    head: [
      [
        'LED Module Length',
        'Per Unit',
        'Batch Quantity Used',
        'Remaining in Stock',
        'Stock Available Before',
        'Total Linear Run',
      ],
    ],
    body: stockRows,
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
      cellPadding: 2.2,
      halign: 'center',
    },
    columnStyles: {
      0: { halign: 'left', fontStyle: 'bold', cellWidth: 44 },
      1: { halign: 'center', cellWidth: 24 },
      2: { halign: 'center', fontStyle: 'bold', cellWidth: 32, textColor: [180, 83, 9] },
      3: { halign: 'center', fontStyle: 'bold', cellWidth: 34, textColor: [22, 101, 52] },
      4: { halign: 'center', cellWidth: 30 },
      5: { halign: 'center', cellWidth: 26 },
    },
    margin: { left: 14, right: 14 },
  });

  // Sign-off
  const signY = 262;
  doc.setDrawColor(203, 213, 225);
  doc.line(14, signY, 196, signY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('LIGHT FORMS · WORKSHOP QUALITY ASSURANCE & BLUEPRINT SIGN-OFF', 14, signY + 4.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(71, 85, 105);

  doc.text('Assembly Completed By: __________________________', 14, signY + 12);
  doc.text('QC Checked & Verified: __________________________', 80, signY + 12);
  doc.text('Dispatched Date: ___________________', 145, signY + 12);

  // Download PDF
  const filename = `LightForms_Fixture_${option.achievedLengthMm}mm_Tag_${drawingNo || '1001'}.pdf`;
  doc.save(filename);
}

/**
 * Generates and downloads a Drawing Manifest PDF for the Driver Selection workspace.
 * Includes the fixture run schedule, aggregated driver BOM and LED subparts BOM.
 * No module stock is deducted here: these rows are a planning manifest, not a dispatch.
 */
export function exportDrawingManifestPdf(
  drawingFixtures: DrawingFixtureItem[],
  inventoryDrivers: DriverMasterItem[]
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
  const jobId = `LF-DWG-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;

  // ─── Aggregate BOMs ───
  const driverBom: Record<string, {
    partNumber: string;
    driverName: string;
    controlType: string;
    ratedPower: number | null;
    stock: number;
    totalDriversNeeded: number;
    trackedDeducted: number;
    trackedUnmet: number;
    untrackedUsed: number;
  }> = {};
  const subpartBom: Record<string, {
    partNumber: string;
    name: string;
    lengthMm: number;
    cct: string;
    isCutPiece: boolean;
    cutFromLengthMm?: number;
    totalPiecesNeeded: number;
  }> = {};

  let totalFixtures = 0;
  let totalLengthMm = 0;

  drawingFixtures.forEach((fix) => {
    totalFixtures += fix.quantity;
    totalLengthMm += (fix.fixtureLengthMm || fix.requestedLengthMm) * fix.quantity;
    const allocMap = new Map((fix.driverStockAllocations || []).map((a) => [a.partNumber, a]));

    if (fix.driverCombo) {
      fix.driverCombo.members.forEach((member) => {
        const info = inventoryDrivers.find((d) => d.partNumber === member.partNumber);
        const alloc = allocMap.get(member.partNumber);
        const needed = member.count * fix.quantity;
        if (!driverBom[member.partNumber]) {
          driverBom[member.partNumber] = {
            partNumber: member.partNumber,
            driverName: alloc?.driverName || info?.driverName || '(Combination member)',
            controlType: info?.controlType || fix.driverCombo!.controlType,
            ratedPower: info?.ratedPower ?? null,
            stock: info?.stock ?? 0,
            totalDriversNeeded: 0,
            trackedDeducted: 0,
            trackedUnmet: 0,
            untrackedUsed: 0,
          };
        }
        driverBom[member.partNumber].totalDriversNeeded += needed;
        if (alloc) {
          driverBom[member.partNumber].trackedDeducted += alloc.deductedQty;
          driverBom[member.partNumber].trackedUnmet += Math.max(0, alloc.qtyNeeded - alloc.deductedQty);
        } else {
          driverBom[member.partNumber].untrackedUsed += needed;
        }
      });
    } else {
      const partNo = fix.selectedDriverPartNumber || 'UNASSIGNED';
      const info = inventoryDrivers.find((d) => d.partNumber === partNo);
      const alloc = allocMap.get(partNo);
      const needed = (fix.splitCount || 1) * fix.quantity;
      if (!driverBom[partNo]) {
        driverBom[partNo] = {
          partNumber: partNo,
          driverName: alloc?.driverName || info?.driverName || fix.selectedDriver?.driverName || '(No driver assigned)',
          controlType: info?.controlType || 'N/A',
          ratedPower: info?.ratedPower ?? null,
          stock: info?.stock ?? 0,
          totalDriversNeeded: 0,
          trackedDeducted: 0,
          trackedUnmet: 0,
          untrackedUsed: 0,
        };
      }
      driverBom[partNo].totalDriversNeeded += needed;
      if (alloc) {
        driverBom[partNo].trackedDeducted += alloc.deductedQty;
        driverBom[partNo].trackedUnmet += Math.max(0, alloc.qtyNeeded - alloc.deductedQty);
      } else {
        driverBom[partNo].untrackedUsed += needed;
      }
    }

    (fix.bom || []).forEach((sp) => {
      const key = `${sp.partNumber}-${sp.lengthMm}-${sp.isCutPiece ? 'cut' : 'std'}`;
      if (!subpartBom[key]) {
        subpartBom[key] = {
          partNumber: sp.partNumber,
          name: sp.name,
          lengthMm: sp.lengthMm,
          cct: sp.cct,
          isCutPiece: sp.isCutPiece,
          cutFromLengthMm: sp.cutFromLengthMm,
          totalPiecesNeeded: 0,
        };
      }
      subpartBom[key].totalPiecesNeeded += sp.count * fix.quantity;
    });
  });

  const totalDriversNeeded = Object.values(driverBom).reduce((sum, b) => sum + b.totalDriversNeeded, 0);
  const totalSubpartsNeeded = Object.values(subpartBom).reduce((sum, b) => sum + b.totalPiecesNeeded, 0);

  // ─── Header ───
  const bannerHeight = 32;
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, bannerHeight, 'F');
  doc.setFillColor(245, 158, 11);
  doc.rect(0, bannerHeight, 210, 2, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(245, 158, 11);
  doc.text('LIGHT FORMS', 14, 13);

  doc.setFontSize(16);
  doc.setTextColor(255, 255, 255);
  doc.text('DRIVER SELECTION DRAWING MANIFEST', 14, 23);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(`${dateStr} · ${timeStr}`, 196, 23, { align: 'right' });

  // ─── KPI Cards ───
  let startY = 42;
  const kpiWidth = 43;
  const kpiHeight = 17;
  const kpis = [
    { label: 'DRAWING RUNS', value: `${drawingFixtures.length} items`, sub: `${totalFixtures} fixtures` },
    { label: 'TOTAL RUN LENGTH', value: `${(totalLengthMm / 1000).toFixed(2)} m`, sub: `${totalLengthMm.toLocaleString()} mm` },
    { label: 'DRIVERS NEEDED', value: `${totalDriversNeeded} pcs`, sub: `${Object.keys(driverBom).length} part numbers` },
    { label: 'SUBPARTS NEEDED', value: `${totalSubpartsNeeded} pcs`, sub: `${Object.keys(subpartBom).length} part numbers` },
  ];

  kpis.forEach((kpi, idx) => {
    const x = 14 + idx * (kpiWidth + 4);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, startY, kpiWidth, kpiHeight, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(kpi.label, x + 4, startY + 4.8);

    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(kpi.value, x + 4, startY + 11);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(148, 163, 184);
    doc.text(kpi.sub, x + 4, startY + 14.8);
  });

  // ─── Table 1: Fixture Run Schedule ───
  startY += 23;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Fixture Run Schedule', 14, startY);

  const scheduleRows = drawingFixtures.map((fix, idx) => {
    const led = fix.ledSpec;
    const ledLabel = led
      ? `${led.partNumber}\n${led.name}${led.voltageV !== null ? ` · ${led.voltageV} V` : ''}`
      : '—';
    const allocSuffix =
      fix.driverStockAllocations && fix.driverStockAllocations.length > 0
        ? `\n${fix.driverStockAllocations
            .map((a) => {
              const live = inventoryDrivers.find((d) => d.partNumber === a.partNumber)?.stock ?? a.stockAfter;
              return `${a.stockBefore}→${live} left`;
            })
            .join(', ')}`
        : '';
    const driverLabel = fix.driverCombo
      ? `${fix.driverCombo.familyLabel} · ${fix.driverCombo.controlType}\n${fix.driverCombo.members.map((m) => `${m.count}× ${m.partNumber}`).join(' + ')}${allocSuffix}`
      : `${fix.selectedDriverPartNumber || 'Unassigned'}${fix.selectedDriver?.driverName ? `\n${fix.selectedDriver.driverName}` : ''}${allocSuffix}`;
    return [
      `${idx + 1}`,
      `#${fix.tag}`,
      ledLabel,
      `${fix.requestedLengthMm} mm`,
      `${fix.ledLengthMm} / ${fix.fixtureLengthMm} mm`,
      `${fix.quantity}×`,
      `${fix.cct || '—'} / ${fix.cri || '—'}`,
      driverLabel,
      fix.loadPercent ? `${fix.loadPercent}%` : '—',
      `${(fix.splitCount || 1) * fix.quantity} pcs`,
    ];
  });

  autoTable(doc, {
    startY: startY + 3,
    head: [[
      'Run', 'Drawing No.', 'LED Specification', 'Target', 'LED / Fixture', 'Qty',
      'CCT / CRI', 'Selected Driver & Stock', 'Load', 'Driver Qty',
    ]],
    body: scheduleRows,
    theme: 'grid',
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontSize: 6.8,
      fontStyle: 'bold',
      halign: 'center',
    },
    bodyStyles: {
      fontSize: 6.8,
      textColor: [30, 41, 59],
      cellPadding: 1.6,
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 9, fontStyle: 'bold' },
      1: { halign: 'center', cellWidth: 14, fontStyle: 'bold' },
      2: { cellWidth: 44 },
      3: { halign: 'center', cellWidth: 16 },
      4: { halign: 'center', cellWidth: 23 },
      5: { halign: 'center', cellWidth: 9, fontStyle: 'bold' },
      6: { halign: 'center', cellWidth: 15 },
      7: { cellWidth: 36 },
      8: { halign: 'center', cellWidth: 12 },
      9: { halign: 'center', cellWidth: 12, fontStyle: 'bold' },
    },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 10, right: 10 },
  });

  // ─── Table 2: Driver BOM ───
  const driverY = (doc as any).lastAutoTable ? (doc as any).lastAutoTable.finalY + 8 : 120;
  let driverStartY = driverY;
  if (driverStartY > 235) {
    doc.addPage();
    driverStartY = 20;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Driver Usage & Remaining Stock Summary', 10, driverStartY);

  const driverRows = Object.values(driverBom).map((b) => {
    const stockBefore = b.stock + b.trackedDeducted;
    const remaining = Math.max(0, b.stock - b.untrackedUsed);
    const shortage = Math.max(0, b.trackedUnmet + b.untrackedUsed - b.stock);
    return [
      b.partNumber,
      b.driverName,
      b.controlType,
      b.ratedPower ? `${b.ratedPower} W` : '—',
      `${stockBefore} pcs`,
      `${b.totalDriversNeeded} pcs`,
      `${remaining} pcs`,
      shortage > 0 ? `Short ${shortage}` : 'OK',
    ];
  });

  autoTable(doc, {
    startY: driverStartY + 3,
    head: [['Part Number', 'Driver Name', 'Control', 'Power', 'Before', 'Used', 'Remaining', 'Status']],
    body: driverRows.length > 0 ? driverRows : [['—', 'No drivers assigned', '—', '—', '—', '0 pcs', '—', '—']],
    theme: 'grid',
    headStyles: {
      fillColor: [71, 85, 105],
      textColor: [255, 255, 255],
      fontSize: 7.2,
      fontStyle: 'bold',
      halign: 'center',
    },
    bodyStyles: { fontSize: 7, textColor: [30, 41, 59], cellPadding: 1.8 },
    columnStyles: {
      0: { fontStyle: 'bold', cellWidth: 28 },
      1: { cellWidth: 64 },
      2: { cellWidth: 20 },
      3: { halign: 'center', cellWidth: 13 },
      4: { halign: 'center', cellWidth: 15 },
      5: { halign: 'center', cellWidth: 14, fontStyle: 'bold' },
      6: { halign: 'center', cellWidth: 18, fontStyle: 'bold' },
      7: { halign: 'center', cellWidth: 18 },
    },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 10, right: 10 },
  });

  // ─── Table 3: LED Subparts BOM ───
  const subY = (doc as any).lastAutoTable ? (doc as any).lastAutoTable.finalY + 8 : driverStartY + 30;
  let subStartY = subY;
  if (subStartY > 235) {
    doc.addPage();
    subStartY = 20;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('LED Subparts & Cut Pieces Bill of Materials', 10, subStartY);

  const subRows = Object.values(subpartBom).map((s) => [
    s.partNumber,
    s.name,
    `${s.lengthMm} mm`,
    s.cct,
    s.isCutPiece ? `Cut (from ${s.cutFromLengthMm} mm)` : 'Standard Module',
    `${s.totalPiecesNeeded} pcs`,
  ]);

  autoTable(doc, {
    startY: subStartY + 3,
    head: [['Part Number', 'Description', 'Length', 'CCT', 'Type', 'Total Pieces']],
    body: subRows.length > 0 ? subRows : [['—', 'No subparts resolved', '—', '—', '—', '0 pcs']],
    theme: 'grid',
    headStyles: {
      fillColor: [16, 94, 74],
      textColor: [255, 255, 255],
      fontSize: 7.2,
      fontStyle: 'bold',
      halign: 'center',
    },
    bodyStyles: { fontSize: 7, textColor: [30, 41, 59], cellPadding: 1.8 },
    columnStyles: {
      0: { fontStyle: 'bold', cellWidth: 34 },
      1: { cellWidth: 76 },
      2: { halign: 'center', cellWidth: 18 },
      3: { halign: 'center', cellWidth: 14, fontStyle: 'bold' },
      4: { halign: 'center', cellWidth: 28 },
      5: { halign: 'center', cellWidth: 20, fontStyle: 'bold' },
    },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 10, right: 10 },
  });

  // ─── Sign-off ───
  let signY = (doc as any).lastAutoTable ? (doc as any).lastAutoTable.finalY + 12 : 262;
  if (signY > 265) {
    doc.addPage();
    signY = 240;
  }

  doc.setDrawColor(203, 213, 225);
  doc.line(10, signY, 200, signY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('LIGHT FORMS · DRIVER SELECTION WORKING MANIFEST (NOT A DISPATCH)', 10, signY + 4.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(71, 85, 105);
  doc.text('Prepared By: __________________________', 10, signY + 12);
  doc.text('Checked By: __________________________', 80, signY + 12);
  doc.text('Date: ___________________', 145, signY + 12);

  doc.save(`LightForms_Driver_Drawing_Manifest_${jobId}.pdf`);
}

/**
 * Generates and downloads a Driver Currents PDF matching the reference format
 * (UOB_HQ_2123_Driver_Currents style):
 *   - Header banner with project info, power, voltage, LED pitch, how-it-works
 *   - Per-section current & driver split table (Driver Currents sheet)
 *   - Drivers per Drawing summary
 *   - Issues Found section
 */
export function exportDriverCurrentsPdf(
  drawingFixtures: DrawingFixtureItem[],
  _inventoryDrivers: DriverMasterItem[]
) {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const W_PER_M = 40;
  const VOLTAGE_V = 39;
  const LED_PITCH_MM = 70;

  const now = new Date();
  const dateStr = now.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const jobId = `LF-DRV-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;

  const bannerHeight = 22;
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 297, bannerHeight, 'F');
  doc.setFillColor(245, 158, 11);
  doc.rect(0, bannerHeight, 297, 2, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(245, 158, 11);
  doc.text('LIGHT FORMS', 12, 10);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(255, 255, 255);
  doc.text('DRIVER CURRENTS', 12, 19);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(203, 213, 225);
  doc.text(`Generated: ${dateStr}  ·  Power: ${W_PER_M} W/m  ·  Voltage: ${VOLTAGE_V} V  ·  LED pitch: ${LED_PITCH_MM} mm`, 285, 10, { align: 'right' });

  let y = bannerHeight + 8;

  const tableHead = [
    [
      'Sno',
      'DRG No.',
      'Qty',
      'Section',
      'Length (mm)',
      'Curr (mA)',
      'Driver Name',
      'Driver Part No.',
    ],
  ];

  const tableBody: (string | number)[][] = [];
  let sno = 1;

  drawingFixtures.forEach((fix) => {
    const qty = Math.max(1, fix.quantity || 1);
    const tag = fix.tag || '1001';
    const ledLengthMm = fix.ledLengthMm || fix.requestedLengthMm || 0;
    const roundedLedLength = Math.floor(ledLengthMm / LED_PITCH_MM) * LED_PITCH_MM;
    const currentMa = Math.round(((roundedLedLength * W_PER_M) / VOLTAGE_V));
    const calcCurrent = fix.totalCurrent_mA !== null && fix.totalCurrent_mA !== undefined
      ? fix.totalCurrent_mA
      : currentMa;

    const combo = fix.driverCombo;
    const members = combo
      ? combo.members.map((m) => ({ partNumber: m.partNumber, count: m.count, setMa: m.setMa, sectionLabel: m.sectionLabel }))
      : fix.selectedDriverPartNumber
        ? [{ partNumber: fix.selectedDriverPartNumber, count: fix.splitCount || 1, setMa: Math.round((calcCurrent / (fix.splitCount || 1))), sectionLabel: 'S1' }]
        : [];

    if (members.length === 0) {
      tableBody.push([sno++, tag, qty, '—', roundedLedLength, `${calcCurrent} mA`, '—', '—']);
      return;
    }

    members.forEach((m) => {
      const info = _inventoryDrivers.find((d) => d.partNumber === m.partNumber);
      tableBody.push([
        sno++,
        tag,
        qty,
        m.sectionLabel || 'S1',
        roundedLedLength,
        `${calcCurrent} mA`,
        info?.driverName || m.partNumber,
        m.partNumber,
      ]);
    });
  });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text('Driver Currents', 12, y);
  y += 3;

  autoTable(doc, {
    startY: y,
    head: tableHead,
    body: tableBody.length > 0 ? tableBody : [['No runs recorded yet', '', '', '', '', '', '', '']],
    theme: 'grid',
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontSize: 7,
      fontStyle: 'bold',
      halign: 'center',
    },
    bodyStyles: {
      fontSize: 7,
      textColor: [30, 41, 59],
      cellPadding: 1.6,
      halign: 'center',
    },
    columnStyles: {
      0: { cellWidth: 12 },
      1: { cellWidth: 20, fontStyle: 'bold' },
      2: { cellWidth: 12 },
      3: { cellWidth: 16 },
      4: { cellWidth: 30 },
      5: { cellWidth: 24 },
      6: { cellWidth: 50 },
      7: { cellWidth: 30 },
    },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 10, right: 10 },
  });

  const signY = (doc as any).lastAutoTable ? (doc as any).lastAutoTable.finalY + 8 : y + 60;
  doc.setDrawColor(203, 213, 225);
  doc.line(10, signY, 287, signY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text('LIGHT FORMS · DRIVER CURRENTS WORKING SHEET (NOT A DISPATCH)', 10, signY + 4);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Prepared By: __________________________', 10, signY + 10);
  doc.text('Checked By: __________________________', 100, signY + 10);
  doc.text('Date: ___________________', 200, signY + 10);

  doc.save(`LightForms_Driver_Currents_${jobId}.pdf`);
}
