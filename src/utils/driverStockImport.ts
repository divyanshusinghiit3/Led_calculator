import type { WorkBook } from 'xlsx';

export interface DriverStockInvalidRow {
  excelRow: number;
  partNumber: string | null;
  value: string;
  reason: 'blank-stock' | 'invalid-stock';
}

export interface DriverStockMetadata {
  driverName?: string;
  minStockLevel?: number | null;
  stockLocation?: string | null;
  stockUnit?: string | null;
  stockUpdatedOn?: string | null;
  stockNotes?: string | null;
}

export interface DriverStockImportResult {
  sheetName: string;
  rowsSeen: number;
  stockByPart: Record<string, number>;
  driverNamesByPart: Record<string, string>;
  metadataByPart: Record<string, DriverStockMetadata>;
  hasDriverNameColumn: boolean;
  detectedColumns: string[];
  unknownPartNumbers: string[];
  duplicatePartNumbers: string[];
  invalidRows: DriverStockInvalidRow[];
}

interface LocatedStockSheet {
  sheetName: string;
  headers: string[];
  rows: unknown[][];
  dataStartIndex: number;
}

function normalizedHeader(value: unknown): string {
  return String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function normalizedPartNumber(value: unknown): string {
  return String(value ?? '').trim().toUpperCase();
}

function isPartNumberHeader(header: string): boolean {
  return (
    header === 'PARTNUMBER' ||
    header === 'PARTNO' ||
    header === 'DRIVERPARTNUMBER' ||
    header === 'DRIVERPARTNO' ||
    header === 'ITEMCODE'
  );
}

function isStockHeader(header: string): boolean {
  return (
    header.startsWith('STOCK') ||
    header === 'CURRENTSTOCK' ||
    header === 'AVAILABLESTOCK' ||
    header === 'QTY' ||
    header === 'QUANTITY'
  );
}

function isDriverNameHeader(header: string): boolean {
  return (
    header === 'DRIVERNAME' ||
    header === 'PARTNAME' ||
    header === 'ITEMDESCRIPTION' ||
    header === 'DRIVERDESCRIPTION' ||
    header === 'DESCRIPTION' ||
    header === 'NAME'
  );
}

async function locateStockSheet(workbook: WorkBook): Promise<LocatedStockSheet> {
  const XLSX = await import('xlsx');
  const preferredNames = [
    ...workbook.SheetNames.filter((name) => name.toLowerCase() === 'sheet1'),
    ...workbook.SheetNames.filter((name) => name.toLowerCase() !== 'sheet1'),
  ];

  for (const sheetName of preferredNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: null,
      blankrows: true,
    });
    const headerIndex = rows.slice(0, 10).findIndex((row) => {
      const partIndex = row.findIndex((value) => isPartNumberHeader(normalizedHeader(value)));
      const stockIndex = row.findIndex((value) => isStockHeader(normalizedHeader(value)));
      return partIndex >= 0 && stockIndex >= 0;
    });
    if (headerIndex < 0) continue;

    const headers = rows[headerIndex].map((value) => String(value ?? '').trim());
    return { sheetName, headers, rows, dataStartIndex: headerIndex + 1 };
  }

  throw new Error('No sheet found with PART NUMBER and STOCK columns.');
}

function optionalText(row: unknown[], index: number): string | null {
  if (index < 0) return null;
  const raw = row[index];
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  return text ? text : null;
}

export async function parseDriverStockWorkbook(
  workbook: WorkBook,
  knownPartNumbers: Iterable<string>
): Promise<DriverStockImportResult> {
  const { sheetName, headers, rows, dataStartIndex } = await locateStockSheet(workbook);
  const normHeaders = headers.map((header) => normalizedHeader(header));

  const partIndex = normHeaders.findIndex(isPartNumberHeader);
  const stockIndex = normHeaders.findIndex(isStockHeader);
  if (partIndex < 0 || stockIndex < 0) {
    throw new Error('No sheet found with PART NUMBER and STOCK columns.');
  }

  const driverNameIndex = normHeaders.findIndex(isDriverNameHeader);
  const minStockIndex = normHeaders.findIndex(
    (h) => h === 'MINSTOCK' || h === 'MINSTOCKLEVEL' || h === 'REORDERPOINT' || h === 'REORDERLEVEL'
  );
  const locationIndex = normHeaders.findIndex(
    (h) => h === 'LOCATION' || h === 'LOCATIONINSTORE' || h === 'STORELOCATION' || h === 'BIN'
  );
  const unitIndex = normHeaders.findIndex(
    (h) => h === 'UNIT' || h === 'UOM' || h === 'UNITOFMEASUREMENT'
  );
  const updatedIndex = normHeaders.findIndex(
    (h) => h === 'LASTUPDATED' || h === 'LASTUPDATEDON' || h === 'UPDATEDON' || h === 'DATE'
  );
  const notesIndex = normHeaders.findIndex(
    (h) => h === 'REMARKS' || h === 'NOTES' || h === 'COMMENT' || h === 'COMMENTS'
  );

  const canonicalParts = new Map<string, string>();
  for (const partNumber of knownPartNumbers) {
    const normalized = normalizedPartNumber(partNumber);
    if (normalized) canonicalParts.set(normalized, partNumber.trim());
  }

  const stockByPart: Record<string, number> = {};
  const driverNamesByPart: Record<string, string> = {};
  const metadataByPart: Record<string, DriverStockMetadata> = {};
  const unknown = new Set<string>();
  const duplicates = new Set<string>();
  const invalidRows: DriverStockInvalidRow[] = [];
  let rowsSeen = 0;

  for (let rowIndex = dataStartIndex; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex];
    if (!row || row.every((value) => value === null || value === undefined || String(value).trim() === '')) {
      continue;
    }

    const partNumber = String(row[partIndex] ?? '').trim();
    const normalized = normalizedPartNumber(partNumber);
    if (!normalized) continue;
    rowsSeen++;

    const canonicalPartNumber = canonicalParts.get(normalized);
    if (!canonicalPartNumber) {
      unknown.add(partNumber);
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(stockByPart, canonicalPartNumber)) {
      duplicates.add(canonicalPartNumber);
    }

    const driverName = optionalText(row, driverNameIndex);
    if (driverName) {
      driverNamesByPart[canonicalPartNumber] = driverName;
    }

    const minStockRaw = minStockIndex >= 0 ? parseStockValue(row[minStockIndex]) : null;
    const stockLocation = optionalText(row, locationIndex);
    const stockUnit = optionalText(row, unitIndex);
    const stockUpdatedOn = optionalText(row, updatedIndex);
    const stockNotes = optionalText(row, notesIndex);

    if (
      driverName ||
      (minStockRaw && minStockRaw.kind === 'valid') ||
      stockLocation ||
      stockUnit ||
      stockUpdatedOn ||
      stockNotes
    ) {
      metadataByPart[canonicalPartNumber] = {
        ...(driverName ? { driverName } : {}),
        ...(minStockRaw && minStockRaw.kind === 'valid' ? { minStockLevel: minStockRaw.value } : {}),
        ...(stockLocation ? { stockLocation } : {}),
        ...(stockUnit ? { stockUnit } : {}),
        ...(stockUpdatedOn ? { stockUpdatedOn } : {}),
        ...(stockNotes ? { stockNotes } : {}),
      };
    }

    const stock = parseStockValue(row[stockIndex]);
    if (stock.kind !== 'valid') {
      invalidRows.push({
        excelRow: rowIndex + 1,
        partNumber: canonicalPartNumber,
        value: String(row[stockIndex] ?? '').trim(),
        reason: stock.kind,
      });
      continue;
    }
    stockByPart[canonicalPartNumber] = stock.value;
  }

  return {
    sheetName,
    rowsSeen,
    stockByPart,
    driverNamesByPart,
    metadataByPart,
    hasDriverNameColumn: driverNameIndex >= 0,
    detectedColumns: headers.filter(Boolean),
    unknownPartNumbers: [...unknown],
    duplicatePartNumbers: [...duplicates],
    invalidRows,
  };
}

export async function readDriverStockFile(
  file: File,
  knownPartNumbers: Iterable<string>
): Promise<DriverStockImportResult> {
  const XLSX = await import('xlsx');
  const data = await file.arrayBuffer();
  const workbook = XLSX.read(data, { type: 'array' });
  return parseDriverStockWorkbook(workbook, knownPartNumbers);
}

function parseStockValue(value: unknown): { kind: 'valid'; value: number } | { kind: 'blank-stock' | 'invalid-stock' } {
  if (value === null || value === undefined || String(value).trim() === '') {
    return { kind: 'blank-stock' };
  }

  let numericValue: number;
  if (typeof value === 'number') {
    numericValue = value;
  } else {
    const text = String(value).replace(/,/g, '').trim();
    const match = text.match(/^([+-]?\d+(?:\.\d+)?)\s*(?:pcs?|pieces?|nos?\.?|units?)?$/i);
    if (!match) return { kind: 'invalid-stock' };
    numericValue = Number(match[1]);
  }

  if (!Number.isFinite(numericValue)) return { kind: 'invalid-stock' };
  return { kind: 'valid', value: Math.max(0, Math.trunc(numericValue)) };
}
