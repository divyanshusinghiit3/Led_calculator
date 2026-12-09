import { useRef, useState } from 'react';
import { useStore } from '../store/useStore';
import { readDriverStockFile } from '../utils/driverStockImport';
import { exportDriverStockTemplate } from '../utils/excelExport';

interface ImportMessage {
  tone: 'success' | 'warning' | 'error';
  text: string;
}

export default function DriverStockUpdater() {
  const {
    inventoryDrivers,
    driverStockOverrides,
    driverStockUpdatedAt,
    driverStockFileName,
    refreshDriverStock,
  } = useStore();
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [message, setMessage] = useState<ImportMessage | null>(null);

  const importFile = async (file: File) => {
    if (!/\.(xlsx|xls|csv)$/i.test(file.name)) {
      setMessage({ tone: 'error', text: 'Please select an Excel (.xlsx / .xls) or CSV stock file.' });
      return;
    }

    setIsImporting(true);
    setMessage(null);
    try {
      const parsed = await readDriverStockFile(
        file,
        inventoryDrivers.map((driver) => driver.partNumber)
      );
      const matchedCount = Object.keys(parsed.stockByPart).length;
      if (matchedCount === 0) {
        throw new Error('No matching driver part numbers were found in this Excel sheet.');
      }

      const summary = refreshDriverStock(parsed.stockByPart, file.name, parsed.metadataByPart);
      const skippedCount = parsed.invalidRows.length;
      const warnings = [
        parsed.unknownPartNumbers.length > 0 ? `${parsed.unknownPartNumbers.length} unlisted parts skipped` : '',
        skippedCount > 0 ? `${skippedCount} blank/invalid stock rows unchanged` : '',
      ].filter(Boolean);

      setMessage({
        tone: warnings.length > 0 ? 'warning' : 'success',
        text: [
          `Updated ${summary.changed} stock ${summary.changed === 1 ? 'entry' : 'entries'} (${summary.matched} drivers matched)`,
          ...warnings,
        ].join(' · '),
      });
    } catch (error) {
      setMessage({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Could not update driver stock from this Excel file.',
      });
    } finally {
      setIsImporting(false);
    }
  };

  const lastUpdated = driverStockUpdatedAt
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(driverStockUpdatedAt)
    : null;
  const hasOverrides = Object.keys(driverStockOverrides).length > 0;

  return (
    <section
      className={`rounded-xl border p-3.5 transition-colors ${
        isDragging ? 'border-amber-500 bg-amber-500/10' : 'border-surface-800 bg-surface-950/60'
      }`}
      onDragOver={(event) => {
        event.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setIsDragging(false);
        const file = event.dataTransfer.files[0];
        if (file && !isImporting) void importFile(file);
      }}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <svg className="w-4 h-4 text-amber-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 16V4m0 0L8 8m4-4 4 4M5 16v4h14v-4" />
            </svg>
            <h3 className="text-sm font-bold text-surface-200">Driver Stock</h3>
            {hasOverrides && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                Live
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-surface-400">
            Upload your Excel sheet (Part Number, Driver Name, Stock) or download the template to update quantities.
          </p>
          {lastUpdated && (
            <p className="mt-1 text-[11px] font-mono text-surface-500 truncate" title={driverStockFileName || undefined}>
              Last updated: {lastUpdated}{driverStockFileName ? ` · ${driverStockFileName}` : ''}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => exportDriverStockTemplate(inventoryDrivers)}
            className="min-h-10 px-3 rounded-lg border border-surface-700 hover:border-surface-600 bg-surface-900 hover:bg-surface-800 text-xs font-medium text-surface-200 transition-colors"
            title="Download pre-filled Excel stock sheet (Part Number, Driver Name, Stock, Min Stock, Location, Remarks)"
          >
            Download Excel
          </button>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={isImporting}
            className="min-h-10 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-xs sm:text-sm font-bold text-surface-950 transition-colors"
          >
            {isImporting ? 'Updating…' : 'Upload Excel'}
          </button>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          className="hidden"
          aria-label="Upload driver stock Excel"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file && !isImporting) void importFile(file);
          }}
        />
      </div>

      {message && (
        <p className={`mt-2 text-xs font-mono ${message.tone === 'error' ? 'text-red-300' : message.tone === 'warning' ? 'text-amber-300' : 'text-emerald-300'}`} role="status">
          {message.text}
        </p>
      )}
    </section>
  );
}
