import type * as XLSXTypes from 'xlsx';
import type {
  DrawingFixtureItem,
  DriverMasterItem,
  ModuleSize,
  SessionLogEntry,
  StockInventory,
} from '../types';

function dateStamp(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function setColumnWidths(sheet: XLSXTypes.WorkSheet, widths: number[]) {
  sheet['!cols'] = widths.map((wch) => ({ wch }));
}

function driverStockRows(drivers: DriverMasterItem[]): Record<string, string | number>[] {
  const today = dateStamp();
  return drivers.map((driver) => ({
    'Part Number': driver.partNumber,
    'Driver Name': driver.driverName || '',
    'Control Type': driver.controlType || 'Non-Dim',
    'Voltage Range': driver.voltageRaw || (driver.voltageMin !== null ? `${driver.voltageMin}-${driver.voltageMax}V` : ''),
    'Current Range':
      driver.currentMinRaw && driver.currentMaxRaw
        ? `${driver.currentMinRaw} - ${driver.currentMaxRaw}`
        : driver.currentMaxRaw || '',
    'Rated Power (W)': driver.ratedPower ?? '',
    Stock: driver.stock ?? 0,
    'Min Stock Level': driver.minStockLevel ?? '',
    Location: driver.stockLocation ?? '',
    Unit: driver.stockUnit ?? 'Nos.',
    'Last Updated': driver.stockUpdatedOn ?? today,
    Remarks: driver.stockNotes ?? '',
  }));
}

/**
 * Exports a clean, pre-filled driver stock Excel workbook with Part Number,
 * Driver Name, Stock, and helpful stock/spec columns ready for editing and re-upload.
 */
export async function exportDriverStockTemplate(drivers: DriverMasterItem[]) {
  const XLSX = await import('xlsx');
  const workbook = XLSX.utils.book_new();
  const rows = driverStockRows(drivers);
  const sheet = XLSX.utils.json_to_sheet(rows);
  setColumnWidths(sheet, [15, 58, 18, 14, 18, 15, 10, 16, 16, 8, 14, 24]);
  XLSX.utils.book_append_sheet(workbook, sheet, 'Sheet1');
  XLSX.writeFile(workbook, `LightForms_Driver_Stock_${dateStamp()}.xlsx`);
}

/**
 * Exports the Final Driver Selection Report (.xlsx) showing:
 * - Selections by Drawing (which drawing, which LED & driver selected, stock before & remaining)
 * - Driver Stock Summary (used vs remaining stock per driver)
 * - LED Subparts BOM
 * - Updated Driver Stock (full inventory sheet ready for future uploads)
 */
export async function exportDriverSelectionExcel(
  drawingFixtures: DrawingFixtureItem[],
  inventoryDrivers: DriverMasterItem[]
) {
  const XLSX = await import('xlsx');
  const workbook = XLSX.utils.book_new();
  const driverMap = new Map(inventoryDrivers.map((d) => [d.partNumber, d]));

  const selectionRows: Record<string, string | number>[] = [];
  const driverSummaryMap = new Map<
    string,
    {
      partNumber: string;
      driverName: string;
      controlType: string;
      ratedPower: number | string;
      totalUsed: number;
      trackedDeducted: number;
      trackedUnmet: number;
      untrackedUsed: number;
      currentRemaining: number | null;
      minStockLevel: number | null;
      stockLocation: string;
    }
  >();
  const subpartSummaryMap = new Map<
    string,
    {
      partNumber: string;
      name: string;
      lengthMm: number;
      cct: string;
      type: string;
      totalPieces: number;
    }
  >();

  drawingFixtures.forEach((fix, idx) => {
    const qty = fix.quantity || 1;
    const led = fix.ledSpec;
    const allocations = fix.driverStockAllocations || [];
    const allocByPart = new Map(allocations.map((a) => [a.partNumber, a]));

    const memberEntries: {
      partNumber: string;
      driverName: string;
      controlType: string;
      driversPerFixture: number;
      totalUsed: number;
      deductedQty: number;
      unmetQty: number;
      untrackedQty: number;
      loadPercent: number | string;
      stockBefore: number | string;
      stockAfter: number | string;
      note: string;
    }[] = [];

    if (fix.driverCombo && fix.driverCombo.members.length > 0) {
      fix.driverCombo.members.forEach((member) => {
        const info = driverMap.get(member.partNumber);
        const alloc = allocByPart.get(member.partNumber);
        const totalUsed = member.count * qty;
        const deductedQty = alloc ? alloc.deductedQty : 0;
        const unmetQty = alloc ? Math.max(0, alloc.qtyNeeded - alloc.deductedQty) : 0;
        const untrackedQty = alloc ? 0 : totalUsed;
        const remaining = alloc?.stockAfter ?? info?.stock ?? '';
        const before = alloc?.stockBefore ?? info?.stock ?? '';

        memberEntries.push({
          partNumber: member.partNumber,
          driverName: alloc?.driverName || info?.driverName || '(Combination driver)',
          controlType: info?.controlType || fix.driverCombo!.controlType || 'N/A',
          driversPerFixture: member.count,
          totalUsed,
          deductedQty,
          unmetQty,
          untrackedQty,
          loadPercent: fix.loadPercent ?? '',
          stockBefore: before ?? '',
          stockAfter: remaining ?? '',
          note: `${fix.driverCombo!.familyLabel} (${fix.driverCombo!.members.map((m) => `${m.count}x ${m.partNumber}`).join(' + ')})`,
        });
      });
    } else {
      const partNo = fix.selectedDriverPartNumber || 'UNASSIGNED';
      const info = driverMap.get(partNo);
      const alloc = allocByPart.get(partNo);
      const perFix = fix.splitCount || 1;
      const totalUsed = perFix * qty;
      const deductedQty = alloc ? alloc.deductedQty : 0;
      const unmetQty = alloc ? Math.max(0, alloc.qtyNeeded - alloc.deductedQty) : 0;
      const untrackedQty = alloc ? 0 : totalUsed;
      const remaining = alloc?.stockAfter ?? info?.stock ?? '';
      const before = alloc?.stockBefore ?? info?.stock ?? '';

      memberEntries.push({
        partNumber: partNo,
        driverName: alloc?.driverName || info?.driverName || fix.selectedDriver?.driverName || '(No driver assigned)',
        controlType: info?.controlType || fix.selectedDriver?.controlType || 'N/A',
        driversPerFixture: perFix,
        totalUsed,
        deductedQty,
        unmetQty,
        untrackedQty,
        loadPercent: fix.loadPercent ?? '',
        stockBefore: before ?? '',
        stockAfter: remaining ?? '',
        note: perFix > 1 ? `Split x${perFix}` : 'Single driver',
      });
    }

    memberEntries.forEach((entry) => {
      const info = driverMap.get(entry.partNumber);
      const currentRemaining = info?.stock ?? null;
      const shortage =
        entry.unmetQty > 0
          ? entry.unmetQty
          : typeof entry.stockBefore === 'number' && entry.totalUsed > entry.stockBefore
          ? entry.totalUsed - entry.stockBefore
          : 0;

      selectionRows.push({
        'Run #': idx + 1,
        'Drawing No.': fix.tag || '1001',
        Timestamp: fix.timestamp || '',
        'LED Part Number': led?.partNumber || '',
        'LED Part Name': led?.name || '',
        'LED Voltage (V)': fix.voltageV ?? led?.voltageV ?? '',
        'LED Length (mm)': fix.ledLengthMm || fix.requestedLengthMm,
        'Fixture Qty': qty,
        'Selected Driver Part #': entry.partNumber,
        'Driver Name': entry.driverName,
        'Control Type': entry.controlType,
        'Load %': entry.loadPercent,
        'Drivers / Fixture': entry.driversPerFixture,
        'Total Drivers Used': entry.totalUsed,
        'Stock Before': entry.stockBefore,
        'Remaining Stock': entry.stockAfter,
        'Stock Status': shortage > 0 ? `Short by ${shortage}` : 'OK',
        Notes: entry.note,
      });

      const existing = driverSummaryMap.get(entry.partNumber);
      if (!existing) {
        driverSummaryMap.set(entry.partNumber, {
          partNumber: entry.partNumber,
          driverName: entry.driverName,
          controlType: entry.controlType,
          ratedPower: info?.ratedPower ?? '',
          totalUsed: entry.totalUsed,
          trackedDeducted: entry.deductedQty,
          trackedUnmet: entry.unmetQty,
          untrackedUsed: entry.untrackedQty,
          currentRemaining,
          minStockLevel: info?.minStockLevel ?? null,
          stockLocation: info?.stockLocation ?? '',
        });
      } else {
        existing.totalUsed += entry.totalUsed;
        existing.trackedDeducted += entry.deductedQty;
        existing.trackedUnmet += entry.unmetQty;
        existing.untrackedUsed += entry.untrackedQty;
      }
    });

    (fix.bom || []).forEach((sp) => {
      const key = `${sp.partNumber}-${sp.lengthMm}-${sp.isCutPiece ? 'cut' : 'std'}`;
      const existing = subpartSummaryMap.get(key);
      if (!existing) {
        subpartSummaryMap.set(key, {
          partNumber: sp.partNumber,
          name: sp.name,
          lengthMm: sp.lengthMm,
          cct: sp.cct,
          type: sp.isCutPiece ? `Cut (from ${sp.cutFromLengthMm} mm)` : 'Standard Module',
          totalPieces: sp.count * qty,
        });
      } else {
        existing.totalPieces += sp.count * qty;
      }
    });
  });

  const selectionSheet = XLSX.utils.json_to_sheet(
    selectionRows.length > 0
      ? selectionRows
      : [{ 'Drawing No.': 'No selections recorded yet' }]
  );
  setColumnWidths(selectionSheet, [8, 14, 12, 16, 48, 14, 15, 11, 18, 48, 16, 10, 15, 16, 13, 15, 14, 24]);
  XLSX.utils.book_append_sheet(workbook, selectionSheet, 'Selections by Drawing');

  const summaryRows = [...driverSummaryMap.values()].map((item) => {
    const remaining = item.currentRemaining;
    const stockBefore = remaining !== null ? remaining + item.trackedDeducted : '';
    const stockAfter = remaining !== null ? Math.max(0, remaining - item.untrackedUsed) : null;
    const shortage = Math.max(
      0,
      item.trackedUnmet + item.untrackedUsed - (remaining ?? 0)
    );
    const status =
      stockAfter === null
        ? 'Unlisted'
        : shortage > 0
        ? `Short by ${shortage}`
        : item.minStockLevel !== null && stockAfter <= item.minStockLevel
        ? `Low (<= ${item.minStockLevel})`
        : stockAfter === 0
        ? 'Empty (0 left)'
        : 'OK';

    return {
      'Part Number': item.partNumber,
      'Driver Name': item.driverName,
      'Control Type': item.controlType,
      'Rated Power (W)': item.ratedPower,
      'Stock Before': stockBefore,
      'Total Used': item.totalUsed,
      'Remaining Stock': stockAfter ?? '',
      'Min Stock Level': item.minStockLevel ?? '',
      Location: item.stockLocation,
      Status: status,
    };
  });

  const summarySheet = XLSX.utils.json_to_sheet(
    summaryRows.length > 0
      ? summaryRows
      : [{ 'Part Number': 'No drivers selected' }]
  );
  setColumnWidths(summarySheet, [16, 52, 18, 14, 13, 12, 15, 14, 16, 16]);
  XLSX.utils.book_append_sheet(workbook, summarySheet, 'Driver Stock Summary');

  if (subpartSummaryMap.size > 0) {
    const subpartRows = [...subpartSummaryMap.values()].map((s) => ({
      'Part Number': s.partNumber,
      Description: s.name,
      'Length (mm)': s.lengthMm,
      CCT: s.cct,
      Type: s.type,
      'Total Pieces Needed': s.totalPieces,
    }));
    const subpartSheet = XLSX.utils.json_to_sheet(subpartRows);
    setColumnWidths(subpartSheet, [18, 52, 14, 10, 22, 18]);
    XLSX.utils.book_append_sheet(workbook, subpartSheet, 'LED Subparts BOM');
  }

  const fullInventorySheet = XLSX.utils.json_to_sheet(driverStockRows(inventoryDrivers));
  setColumnWidths(fullInventorySheet, [15, 58, 18, 14, 18, 15, 10, 16, 16, 8, 14, 24]);
  XLSX.utils.book_append_sheet(workbook, fullInventorySheet, 'Updated Driver Stock');

  XLSX.writeFile(workbook, `LightForms_Driver_Selection_Report_${dateStamp()}.xlsx`);
}

/**
 * Exports the Final LED Calculator Dispatch Report (.xlsx) showing:
 * - Selections by Drawing (Drawing No., modules selected, length, qty)
 * - Remaining Module Stock (Initial, Used, Remaining Stock per module size)
 */
export async function exportLedDispatchExcel(
  sessionLog: SessionLogEntry[],
  currentStock: StockInventory,
  moduleSizes: ModuleSize[]
) {
  const XLSX = await import('xlsx');
  const workbook = XLSX.utils.book_new();
  const orderedEntries = [...sessionLog].sort((a, b) => (a.itemNumber || 0) - (b.itemNumber || 0));

  const drawingRows = orderedEntries.map((entry, idx) => {
    const opt = entry.selectedOption;
    const qty = entry.quantity || 1;
    const modulesPerUnit = opt.modules.map((m) => `${m.count}x ${m.size}mm`).join(' + ');
    const totalModules = opt.modules.map((m) => `${m.count * qty}x ${m.size}mm`).join(' + ');

    return {
      'Batch #': entry.itemNumber ?? idx + 1,
      'Drawing No.': entry.drawingNo || '1001',
      Timestamp: entry.timestamp || '',
      CCT: entry.cct || '3000K',
      CRI: entry.cri || '90',
      'Target Length (mm)': entry.requestedLengthMm,
      'Achieved Length (mm)': opt.achievedLengthMm,
      'Delta (mm)': opt.deltaMm,
      'Fixture Qty': qty,
      'Modules Per Unit': modulesPerUnit,
      'Total Modules Used': totalModules,
      'Total Run (m)': Number(((opt.achievedLengthMm * qty) / 1000).toFixed(2)),
      'End Gaps (mm)': (opt.endGapMm ?? entry.endGapMm ?? 2) * 2,
      'Joint Gaps (mm)': opt.totalJointGapMm,
    };
  });

  const drawingSheet = XLSX.utils.json_to_sheet(
    drawingRows.length > 0
      ? drawingRows
      : [{ 'Drawing No.': 'No fixtures dispatched yet' }]
  );
  setColumnWidths(drawingSheet, [9, 14, 12, 10, 8, 18, 19, 12, 12, 28, 28, 14, 14, 15]);
  XLSX.utils.book_append_sheet(workbook, drawingSheet, 'Selections by Drawing');

  const usedBySize: Record<number, number> = {};
  const sizeSet = new Set<number>([...moduleSizes, ...Object.keys(currentStock).map(Number)]);
  orderedEntries.forEach((entry) => {
    const qty = entry.quantity || 1;
    entry.selectedOption.modules.forEach((m) => {
      sizeSet.add(m.size);
      usedBySize[m.size] = (usedBySize[m.size] || 0) + m.count * qty;
    });
  });

  const sortedSizes = [...sizeSet].sort((a, b) => b - a);
  const stockRows = sortedSizes.map((size) => {
    const used = usedBySize[size] || 0;
    const remaining = currentStock[size] || 0;
    const firstWithSize = orderedEntries.find(
      (entry) => entry.stockBefore && Object.prototype.hasOwnProperty.call(entry.stockBefore, size)
    );
    const initial = firstWithSize ? firstWithSize.stockBefore[size] || 0 : used + remaining;

    return {
      'Module Size (mm)': size,
      'Initial Stock (pcs)': initial,
      'Quantity Used (pcs)': used,
      'Remaining Stock (pcs)': remaining,
      'Linear Meters Used (m)': Number(((used * size) / 1000).toFixed(2)),
      'Remaining Linear (m)': Number(((remaining * size) / 1000).toFixed(2)),
    };
  });

  const stockSheet = XLSX.utils.json_to_sheet(stockRows);
  setColumnWidths(stockSheet, [18, 18, 20, 22, 22, 22]);
  XLSX.utils.book_append_sheet(workbook, stockSheet, 'Remaining Module Stock');

  XLSX.writeFile(workbook, `LightForms_LED_Dispatch_Report_${dateStamp()}.xlsx`);
}

/**
 * Exports a clean, user-friendly Driver Currents workbook.
 * Single sheet: Driver Currents with the actual per-driver setpoint for every
 * section, so combination and split rows are not collapsed into one total.
 */
export async function exportDriverCurrentsExcel(
  drawingFixtures: DrawingFixtureItem[],
  inventoryDrivers: DriverMasterItem[]
) {
  const XLSX = await import('xlsx');
  const workbook = XLSX.utils.book_new();

  const dateStr = dateStamp();

  const rows: (string | number)[][] = [[
    'Drawing No.',
    'Section Number',
    'TOTAL CURRENT',
    'Section Current (mA)',
    'Driver Name',
    'Each Driver Current (mA)',
    'Quantity',
  ]];
  const names = new Map(inventoryDrivers.map(driver => [driver.partNumber, driver.driverName]));

  const merges: { s: { r: number; c: number }; e: { r: number; c: number } }[] = [];

  drawingFixtures.forEach((fix) => {
    const qty = Math.max(1, fix.quantity || 1);
    const combo = fix.driverCombo;
    const startRow = rows.length;

    const add = (
      section: number | string,
      part: string | undefined,
      totalSetMa: number | undefined,
      needMa: number | undefined,
      setMa: number | undefined,
      driverQty = 1,
    ) => {
      const name = fix.driverStockAllocations?.find((row) => row.partNumber === part)?.driverName
        || (part && fix.selectedDriver?.partNumber === part && fix.selectedDriver.driverName)
        || (part && names.get(part))
        || part
        || '—';
      const total = typeof totalSetMa === 'number' && Number.isFinite(totalSetMa) ? Number(totalSetMa.toFixed(3)) : '';
      const need = typeof needMa === 'number' && Number.isFinite(needMa) ? Number(needMa.toFixed(3)) : '';
      const set = typeof setMa === 'number' && Number.isFinite(setMa) ? Number(setMa.toFixed(3)) : '';
      rows.push([fix.tag || '—', section, total, need, name, set, part ? qty * driverQty : 0]);
    };

    if (combo?.units?.length) {
      const totalNeed = combo.units.reduce((sum, unit) => sum + (unit.needMa || 0), 0);
      combo.units.forEach((unit, index) => {
        add(index + 1, unit.partNumber, index === 0 ? totalNeed : undefined, unit.needMa, unit.setMa, 1);
      });
    } else if (combo?.members?.length) {
      // Older grouped snapshots do not store per-section need; show set total as fallback.
      const totalSet = combo.members.reduce((sum, member) => sum + (member.setMa || 0) * (member.count || 1), 0);
      combo.members.forEach((member, index) => {
        add(member.sectionLabel || member.partNumber, member.partNumber, index === 0 ? (totalSet || undefined) : undefined, undefined, member.setMa, member.count || 1);
      });
    } else if (fix.driverCurrents?.length) {
      const totalNeed = fix.driverCurrents.reduce((sum, group) => sum + (group.needMa || 0), 0);
      fix.driverCurrents.forEach((group, index) => {
        add(index + 1, fix.selectedDriverPartNumber, index === 0 ? totalNeed : undefined, group.needMa, group.setMa, 1);
      });
    } else if (fix.selectedDriverPartNumber) {
      const splitCount = Math.max(1, fix.splitCount || 1);
      if (splitCount === 1) {
        add(1, fix.selectedDriverPartNumber, fix.totalCurrent_mA, fix.totalCurrent_mA, undefined, 1);
      } else {
        for (let index = 0; index < splitCount; index++) {
          add(index + 1, fix.selectedDriverPartNumber, index === 0 ? fix.totalCurrent_mA : undefined, undefined, undefined, 1);
        }
      }
    } else {
      rows.push([fix.tag || '—', '—', fix.totalCurrent_mA ?? '', fix.totalCurrent_mA ?? '', '—', '', 0]);
    }

    const endRow = rows.length - 1;
    if (endRow > startRow) {
      // Merge Drawing No. and Total Curr We Got for combination/split rows.
      for (const col of [0, 2]) {
        merges.push({ s: { r: startRow, c: col }, e: { r: endRow, c: col } });
      }
    }
  });

  const sheet = XLSX.utils.aoa_to_sheet(rows);
  for (let i = 2; i <= rows.length; i++) {
    for (const column of ['C', 'D', 'F']) {
      const cell = sheet[`${column}${i}`];
      if (cell?.t === 'n') cell.z = '0.##';
    }
  }
  if (merges.length > 0) sheet['!merges'] = merges;
  XLSX.utils.book_append_sheet(workbook, sheet, 'Driver Currents');

  const widths = [16, 16, 22, 22, 50, 22, 12];
  sheet['!cols'] = widths.map((w) => ({ wch: w }));

  XLSX.writeFile(workbook, `LightForms_Driver_Currents_${dateStr}.xlsx`);
}
