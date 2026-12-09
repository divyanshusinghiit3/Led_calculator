import React from 'react';
import { useStore } from '../store/useStore';

interface StockPanelProps {
  className?: string;
}

export const StockPanel: React.FC<StockPanelProps> = ({ className = '' }) => {
  const { stock, moduleSizes, updateStockCount, resetStock } = useStore();

  return (
    <div className={`glass-card p-3.5 sm:p-4 border-surface-800/80 ${className}`}>
      <div className="flex items-center justify-between mb-2.5">
        <div className="flex items-center gap-2">
          <div className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          <h3 className="text-xs font-bold uppercase tracking-wider text-surface-200">
            Live Inventory ({moduleSizes.length} sizes active)
          </h3>
        </div>
        <button
          onClick={resetStock}
          className="text-xs text-surface-400 hover:text-amber-300 transition-colors font-mono"
          title="Reset to default stock quantities"
        >
          ↺ Reset
        </button>
      </div>

      {/* Dynamic Stock Cards Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2 sm:gap-2.5">
        {moduleSizes.map((size) => {
          const count = stock[size] || 0;

          let statusStyle = 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20';
          let statusText = 'OK';
          if (count === 0) {
            statusStyle = 'text-rose-400 bg-rose-500/10 border-rose-500/20';
            statusText = 'Out';
          } else if (count <= 3) {
            statusStyle = 'text-amber-400 bg-amber-500/10 border-amber-500/20';
            statusText = 'Low';
          }

          return (
            <div
              key={size}
              className="p-2.5 bg-surface-900/70 rounded-xl border border-surface-800/80 flex flex-col justify-between hover:border-surface-700 transition-all"
            >
              <div className="flex items-center justify-between text-xs font-mono mb-1.5">
                <span className="font-bold text-surface-200">{size}mm</span>
                <span className={`px-1.5 py-0.2 rounded text-xs font-semibold border ${statusStyle}`}>
                  {statusText}
                </span>
              </div>

              {/* Quantity Counter */}
              <div className="flex items-center justify-between gap-1">
                <button
                  onClick={() => updateStockCount(size, count - 1)}
                  disabled={count <= 0}
                  className="w-6 h-6 flex items-center justify-center rounded-lg bg-surface-800 hover:bg-surface-700 disabled:opacity-25 text-surface-300 text-xs font-bold transition-all"
                >
                  −
                </button>

                <div className="text-center">
                  <input
                    type="number"
                    min={0}
                    value={count}
                    onChange={(e) => updateStockCount(size, parseInt(e.target.value) || 0)}
                    onWheel={(e) => e.currentTarget.blur()}
                    className="w-10 text-center bg-transparent font-mono text-sm font-bold text-surface-100 focus:outline-none focus:ring-1 focus:ring-amber-500/40 rounded"
                  />
                </div>

                <button
                  onClick={() => updateStockCount(size, count + 1)}
                  className="w-6 h-6 flex items-center justify-center rounded-lg bg-surface-800 hover:bg-surface-700 text-surface-300 text-xs font-bold transition-all"
                >
                  +
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
