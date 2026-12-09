import { useStore } from '../store/useStore';
import { StockPanel } from './StockPanel';
import { VisualLedStrip } from './VisualLedStrip';
import { exportSessionDispatchPdf, exportSingleFixturePdf } from '../utils/pdfExport';
import { exportLedDispatchExcel } from '../utils/excelExport';

export default function Results() {
  const { sessionLog, undoLogEntry, clearSessionLog, setScreen, stock, moduleSizes } = useStore();

  const totalBatches = sessionLog.length;
  const totalFixturesBuilt = sessionLog.reduce(
    (sum, entry) => sum + (entry.quantity || 1),
    0
  );

  const totalModulesUsed = sessionLog.reduce(
    (sum, entry) =>
      sum + entry.selectedOption.totalModulesCount * (entry.quantity || 1),
    0
  );

  const totalLinearMm = sessionLog.reduce(
    (sum, entry) =>
      sum + entry.selectedOption.achievedLengthMm * (entry.quantity || 1),
    0
  );
  const totalLinearMeters = (totalLinearMm / 1000).toFixed(2);

  const totalStockRemaining = Object.values(stock).reduce((a, b) => a + (b || 0), 0);

  const handleClearLog = () => {
    if (sessionLog.length === 0) return;
    const confirmed = window.confirm(
      'Clear the dispatch history? This removes all logged batches and the drawing rows they created. Module stock stays deducted because production already happened.'
    );
    if (confirmed) clearSessionLog();
  };

  return (
    <div className="animate-slide-up w-full max-w-[1720px] mx-auto space-y-4">
      {/* Live Stock Panel */}
      <StockPanel />

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <SummaryCard
          label="Total Fixtures"
          value={`${totalFixturesBuilt} pcs`}
          unit={`(${totalBatches} batch${totalBatches !== 1 ? 'es' : ''})`}
          accent="text-amber-400"
          icon="⚡"
        />
        <SummaryCard
          label="Total Run Length"
          value={`${totalLinearMeters} m`}
          unit={`${totalLinearMm.toLocaleString()} mm`}
          accent="text-emerald-400"
          icon="📏"
        />
        <SummaryCard
          label="Modules Used"
          value={`${totalModulesUsed} pcs`}
          accent="text-sky-400"
          icon="📦"
        />
        <SummaryCard
          label="Stock Remaining"
          value={`${totalStockRemaining} pcs`}
          unit={moduleSizes.map((s) => `${s}:${stock[s] || 0}`).join(' · ')}
          accent="text-surface-100"
          icon="📐"
        />
      </div>

      {/* Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 glass-card">
        <div>
          <h3 className="text-base font-bold text-surface-100 flex items-center gap-2">
            <span>📋</span> Dispatched Fixtures Log · Light Forms
          </h3>
          <p className="text-xs text-surface-400 mt-0.5">
            Confirmed batches in current session in chronological order (1, 2, 3...) with live deducted stock.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {sessionLog.length > 0 && (
            <>
              {/* Primary PDF & Excel Export Buttons */}
              <button
                onClick={() => exportSessionDispatchPdf(sessionLog, stock)}
                className="px-4 py-2.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-surface-950 font-bold text-xs rounded-xl shadow-lg shadow-amber-500/20 transition-all flex items-center gap-2 font-mono"
                title="Download complete Production & Dispatch PDF"
              >
                <span>📥 Export Production & Dispatch PDF</span>
              </button>

              <button
                onClick={() => exportLedDispatchExcel(sessionLog, stock, moduleSizes)}
                className="px-4 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-surface-950 font-bold text-xs rounded-xl shadow-lg shadow-emerald-500/15 transition-all flex items-center gap-2 font-mono"
                title="Download Final Excel (.xlsx) with Drawing No., Modules Used, and Remaining Stock"
              >
                <span>📊 Export Final Excel</span>
              </button>

              <button
                onClick={handleClearLog}
                className="px-3 py-2 text-xs font-mono text-surface-400 hover:text-rose-400 border border-surface-700 hover:border-rose-500/30 rounded-lg transition-all"
              >
                Clear Log
              </button>
            </>
          )}

          <button
            onClick={() => setScreen(2)}
            className="px-4 py-2.5 bg-surface-800 hover:bg-surface-700 text-surface-100 font-bold text-xs rounded-xl border border-surface-700 transition-all flex items-center gap-1.5 font-mono"
          >
            <span>+ Add Next Fixture</span>
          </button>
        </div>
      </div>

      {/* Dispatched Log Table */}
      <div className="glass-card overflow-hidden">
        {sessionLog.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <div className="text-3xl">📋</div>
            <h4 className="text-base font-bold text-surface-200">
              No Fixtures Dispatched Yet
            </h4>
            <p className="text-xs text-surface-400 max-w-sm mx-auto">
              Calculate a fixture on Step 2 and click "Confirm & Dispatch Batch" to add it to your manifest and export the PDF report.
            </p>
            <button
              onClick={() => setScreen(2)}
              className="mt-1 px-4 py-2 bg-amber-500 text-surface-950 font-bold text-xs rounded-lg transition-all"
            >
              Go to Calculator →
            </button>
          </div>
        ) : (
          <div className="divide-y divide-surface-800">
            {/* Table Header */}
            <div className="grid grid-cols-12 gap-2 px-4 py-2.5 text-xs font-mono font-bold uppercase tracking-wider text-surface-400 bg-surface-950/80">
              <span className="col-span-1">#</span>
              <span className="col-span-2">Tag & Specs</span>
              <span className="col-span-2">Target & Qty</span>
              <span className="col-span-3">Module Breakdown</span>
              <span className="col-span-2">Achieved & Gaps</span>
              <span className="col-span-2 text-right">Actions</span>
            </div>

            {/* Log Rows - Ordered Chronologically 1, 2, 3... */}
            {[...sessionLog].sort((a, b) => (a.itemNumber || 0) - (b.itemNumber || 0)).map((entry, idx) => {
              const opt = entry.selectedOption;
              const logNum = entry.itemNumber ?? idx + 1;
              const qty = entry.quantity || 1;

              return (
                <div key={entry.id} className="p-4 hover:bg-surface-900/50 transition-colors space-y-3">
                  <div className="grid grid-cols-12 gap-2 items-center text-xs font-mono">
                    <span className="col-span-1 font-bold text-amber-400 text-sm">
                      #{logNum}
                    </span>

                    <div className="col-span-2">
                      <span className="inline-block px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 font-bold border border-amber-500/20 text-xs">
                        Tag: {entry.drawingNo || '1001'}
                      </span>
                      <span className="block text-xs text-surface-300 mt-1">
                        {entry.cct || '3000K'} · {entry.cri || '90'} CRI
                      </span>
                      {entry.ledSpec && (
                        <span
                          className="block text-xs text-surface-400 mt-1 truncate"
                          title={`${entry.ledSpec.partNumber} · ${entry.ledSpec.name}`}
                        >
                          <span className="text-amber-300/90 font-bold">{entry.ledSpec.partNumber}</span>
                          {' · '}
                          {entry.ledSpec.name}
                        </span>
                      )}
                    </div>

                    <div className="col-span-2">
                      <span className="font-bold text-surface-100">{entry.requestedLengthMm} mm</span>
                      <span className="block text-xs text-amber-400 font-bold">
                        Qty: {qty}× ({((entry.requestedLengthMm * qty) / 1000).toFixed(2)}m)
                      </span>
                    </div>

                    <div className="col-span-3 flex flex-wrap gap-1">
                      {opt.modules.map((m) => (
                        <span
                          key={m.size}
                          className="px-1.5 py-0.5 rounded bg-surface-800 text-amber-200 text-xs font-bold border border-surface-700"
                        >
                          {m.count * qty}×{m.size}mm
                          {qty > 1 && <span className="text-xs text-surface-400 ml-1">({m.count}/ea)</span>}
                        </span>
                      ))}
                    </div>

                    <div className="col-span-2">
                      <span className="font-bold text-surface-100">{opt.achievedLengthMm} mm</span>
                      <span className="block text-xs text-surface-400">
                        {opt.endGapMm !== undefined && opt.endGapMm > 0 ? `2×${opt.endGapMm}mm ends` : 'Flush ends (0mm)'}
                        {opt.totalJointGapMm > 0 && ` + ${opt.totalJointGapMm}mm jts`}
                      </span>
                      {entry.selectedDriverPartNumber && (
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 font-bold text-xs">
                            🔌 {entry.selectedDriverPartNumber}
                          </span>
                          {entry.selectedDriverLoadPercent && (
                            <span className="text-xs text-surface-400">
                              ({entry.selectedDriverLoadPercent}% load)
                            </span>
                          )}
                        </div>
                      )}
                      {entry.splitInfo && (
                        <span className="text-xs text-amber-300/80 block mt-0.5">
                          {entry.splitInfo}
                        </span>
                      )}
                    </div>

                    {/* Actions: Download Single PDF & Undo */}
                    <div className="col-span-2 flex items-center justify-end gap-1.5">
                      <button
                        onClick={() => exportSingleFixturePdf(opt, entry.requestedLengthMm, qty, entry.drawingNo, entry.cct, entry.cri, entry.stockBefore || stock, entry.ledSpec)}
                        className="px-2.5 py-1 rounded-lg bg-surface-800 hover:bg-surface-700 text-amber-300 hover:text-amber-200 text-xs border border-surface-700 transition-all font-mono flex items-center gap-1"
                        title="Download single fixture cut sheet PDF with stock status"
                      >
                        <span>📄 PDF</span>
                      </button>

                      <button
                        onClick={() => undoLogEntry(entry.id)}
                        className="px-2 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 text-xs border border-rose-500/20 transition-all font-mono"
                        title="Undo & restore batch inventory"
                      >
                        Undo
                      </button>
                    </div>
                  </div>

                  {/* Strip Visual */}
                  <VisualLedStrip option={opt} showDetails={false} />
                </div>
              );
            })}

            {/* Quick Action Directly Beneath Latest Dispatched Item */}
            <div className="p-4 sm:p-5 bg-gradient-to-r from-surface-950 via-surface-900 to-surface-950 border-t border-surface-800 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <div className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span className="text-xs font-mono font-bold text-surface-100">
                    Latest Batch #{sessionLog[sessionLog.length - 1]?.itemNumber ?? sessionLog.length} Recorded
                  </span>
                  <span className="text-xs font-mono px-2 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20 font-bold">
                    Tag: #{sessionLog[sessionLog.length - 1]?.drawingNo || '1001'}
                  </span>
                </div>
                <p className="text-xs font-mono text-surface-400 mt-1">
                  Ready to calculate the next fixture run. Stock and tags are automatically updated.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
                <button
                  onClick={() => exportSessionDispatchPdf(sessionLog, stock)}
                  className="w-full sm:w-auto px-4 py-2.5 bg-surface-800 hover:bg-surface-700 text-amber-300 font-bold text-xs rounded-xl border border-surface-700 transition-all flex items-center justify-center gap-2 font-mono"
                  title="Download complete Production & Dispatch PDF"
                >
                  <span>📥 Export Manifest PDF</span>
                </button>

                <button
                  onClick={() => exportLedDispatchExcel(sessionLog, stock, moduleSizes)}
                  className="w-full sm:w-auto px-4 py-2.5 bg-surface-800 hover:bg-surface-700 text-emerald-300 font-bold text-xs rounded-xl border border-emerald-500/30 transition-all flex items-center justify-center gap-2 font-mono"
                  title="Download Final Excel (.xlsx) with Drawing No., Modules Used, and Remaining Stock"
                >
                  <span>📊 Export Final Excel</span>
                </button>

                <button
                  onClick={() => setScreen(2)}
                  className="w-full sm:w-auto px-6 py-3 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-surface-950 font-black text-sm rounded-xl shadow-lg shadow-amber-500/25 transition-all flex items-center justify-center gap-2 font-mono group hover:scale-[1.02]"
                >
                  <span>+ Add Next Fixture</span>
                  <span className="group-hover:translate-x-1 transition-transform font-bold">→</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Module BOM & Remaining Inventory */}
      {sessionLog.length > 0 && (
        <div className="glass-card p-5 space-y-4">
          <div>
            <h4 className="text-base font-bold text-surface-100 flex items-center gap-2">
              <span>📦</span> Module Bill of Materials (BOM) & Remaining Inventory
            </h4>
            <p className="text-xs text-surface-400 mt-0.5">
              Quantity dispatched of each LED module length with current remaining stock.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs font-mono">
              <thead>
                <tr className="text-xs uppercase tracking-wider text-surface-400 border-b border-surface-800">
                  <th className="text-left py-2.5 px-3 font-bold">Module Size</th>
                  <th className="text-center py-2.5 px-3 font-bold">Quantity Dispatched</th>
                  <th className="text-center py-2.5 px-3 font-bold">Total Linear Meters</th>
                  <th className="text-center py-2.5 px-3 font-bold">Current Remaining Stock</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-800/70">
                {(() => {
                  // Calculate dispatched quantities per module size
                  const dispatched: Record<number, number> = {};
                  sessionLog.forEach((entry) => {
                    const qty = entry.quantity || 1;
                    entry.selectedOption.modules.forEach((m) => {
                      dispatched[m.size] = (dispatched[m.size] || 0) + m.count * qty;
                    });
                  });

                  // Merge all sizes from stock + dispatched
                  const allSizes = new Set<number>([
                    ...moduleSizes,
                    ...Object.keys(dispatched).map(Number),
                  ]);
                  const sortedSizes = Array.from(allSizes).sort((a, b) => b - a);

                  return sortedSizes.map((size) => {
                    const qty = dispatched[size] || 0;
                    const remaining = stock[size] || 0;
                    const linearM = ((size * qty) / 1000).toFixed(2);

                    return (
                      <tr key={size} className="hover:bg-surface-900/50 transition-colors">
                        <td className="py-2.5 px-3 font-bold text-surface-200">{size} mm LED Module</td>
                        <td className="py-2.5 px-3 text-center font-bold text-amber-300">{qty} pcs</td>
                        <td className="py-2.5 px-3 text-center text-surface-300">{linearM} m</td>
                        <td className={`py-2.5 px-3 text-center font-bold ${
                          remaining > 10
                            ? 'text-emerald-400'
                            : remaining > 0
                            ? 'text-amber-400'
                            : 'text-rose-400'
                        }`}>
                          {remaining} pcs in stock
                        </td>
                      </tr>
                    );
                  });
                })()}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Floating Add Next Fixture Button so the user can add another fixture anytime without scrolling */}
      {sessionLog.length > 0 && (
        <button
          onClick={() => setScreen(2)}
          className="fixed bottom-6 right-6 z-40 px-5 py-3 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-surface-950 font-black text-xs font-mono rounded-xl shadow-2xl shadow-amber-500/50 border border-amber-300 transition-all flex items-center gap-2 hover:scale-105 active:scale-95"
          title="Jump directly to Calculator to add next fixture"
        >
          <span>⚡ + Add Next Fixture</span>
        </button>
      )}
    </div>
  );
}

function SummaryCard({
  label,
  value,
  unit,
  accent,
  icon,
}: {
  label: string;
  value: string;
  unit?: string;
  accent: string;
  icon: string;
}) {
  return (
    <div className="glass-card p-3.5 sm:p-4">
      <div className="flex items-center gap-1.5 text-xs sm:text-xs font-bold uppercase tracking-wider text-surface-400 mb-1">
        <span>{icon}</span>
        <span>{label}</span>
      </div>
      <div className={`font-mono text-lg sm:text-2xl font-black ${accent}`}>
        {value}
        {unit && (
          <span className="block text-xs font-normal text-surface-400 mt-0.5 leading-snug break-words">
            {unit}
          </span>
        )}
      </div>
    </div>
  );
}
