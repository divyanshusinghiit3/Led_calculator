import { useStore } from '../store/useStore';
import { StockPanel } from './StockPanel';
import { VisualLedStrip } from './VisualLedStrip';
import { exportSessionDispatchPdf, exportSingleFixturePdf } from '../utils/pdfExport';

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

  return (
    <div className="animate-slide-up max-w-5xl mx-auto space-y-5">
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
          unit={`(${moduleSizes.slice(0, 3).map((s) => `${s}:${stock[s] || 0}`).join(' ')}${moduleSizes.length > 3 ? '...' : ''})`}
          accent="text-surface-100"
          icon="📐"
        />
      </div>

      {/* Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 glass-card">
        <div>
          <h3 className="text-base font-bold text-surface-100 flex items-center gap-2">
            <span>📋</span> Dispatched Fixtures Log
          </h3>
          <p className="text-xs text-surface-400 mt-0.5">
            Confirmed batches in current session with live deducted stock.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {sessionLog.length > 0 && (
            <>
              {/* Primary PDF Export Button */}
              <button
                onClick={() => exportSessionDispatchPdf(sessionLog, stock)}
                className="px-4 py-2.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-surface-950 font-bold text-xs rounded-xl shadow-lg shadow-amber-500/20 transition-all flex items-center gap-2 font-mono"
                title="Download complete Dispatch Manifest PDF"
              >
                <span>📥 Export Dispatch PDF</span>
              </button>

              <button
                onClick={clearSessionLog}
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
            <div className="grid grid-cols-12 gap-2 px-4 py-2.5 text-[11px] font-mono font-bold uppercase tracking-wider text-surface-400 bg-surface-950/80">
              <span className="col-span-1">#</span>
              <span className="col-span-2">Target & Qty</span>
              <span className="col-span-4">Module Breakdown</span>
              <span className="col-span-2">Achieved & Gaps</span>
              <span className="col-span-3 text-right">Actions</span>
            </div>

            {/* Log Rows */}
            {sessionLog.map((entry, idx) => {
              const opt = entry.selectedOption;
              const logNum = sessionLog.length - idx;
              const qty = entry.quantity || 1;

              return (
                <div key={entry.id} className="p-4 hover:bg-surface-900/50 transition-colors space-y-3">
                  <div className="grid grid-cols-12 gap-2 items-center text-xs font-mono">
                    <span className="col-span-1 font-bold text-amber-400">
                      #{logNum}
                    </span>

                    <div className="col-span-2">
                      <span className="font-bold text-surface-100">{entry.requestedLengthMm} mm</span>
                      <span className="block text-[10px] text-amber-400 font-bold">
                        Qty: {qty}× ({((entry.requestedLengthMm * qty) / 1000).toFixed(2)}m)
                      </span>
                    </div>

                    <div className="col-span-4 flex flex-wrap gap-1">
                      {opt.modules.map((m) => (
                        <span
                          key={m.size}
                          className="px-1.5 py-0.5 rounded bg-surface-800 text-amber-200 text-[11px] font-bold border border-surface-700"
                        >
                          {m.count * qty}×{m.size}mm
                          {qty > 1 && <span className="text-[9px] text-surface-400 ml-1">({m.count}/ea)</span>}
                        </span>
                      ))}
                    </div>

                    <div className="col-span-2">
                      <span className="font-bold text-surface-100">{opt.achievedLengthMm} mm</span>
                      <span className="block text-[10px] text-surface-400">
                        2×{opt.endGapMm || 2}mm ends
                        {opt.totalJointGapMm > 0 && ` + ${opt.totalJointGapMm}mm jts`}
                      </span>
                    </div>

                    {/* Actions: Download Single PDF & Undo */}
                    <div className="col-span-3 flex items-center justify-end gap-1.5">
                      <button
                        onClick={() => exportSingleFixturePdf(opt, entry.requestedLengthMm, qty)}
                        className="px-2.5 py-1 rounded-lg bg-surface-800 hover:bg-surface-700 text-amber-300 hover:text-amber-200 text-[11px] border border-surface-700 transition-all font-mono flex items-center gap-1"
                        title="Download single fixture cut sheet PDF"
                      >
                        <span>📄 PDF</span>
                      </button>

                      <button
                        onClick={() => undoLogEntry(entry.id)}
                        className="px-2 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 text-[11px] border border-rose-500/20 transition-all font-mono"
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
          </div>
        )}
      </div>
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
      <div className="flex items-center gap-1.5 text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-surface-400 mb-1">
        <span>{icon}</span>
        <span>{label}</span>
      </div>
      <div className={`font-mono text-lg sm:text-2xl font-black ${accent} truncate`}>
        {value}
        {unit && <span className="text-[10px] sm:text-xs font-normal text-surface-400 ml-1 block sm:inline">{unit}</span>}
      </div>
    </div>
  );
}
