import { useState } from 'react';
import { useStore } from '../store/useStore';
import { PRESET_SIZE_PROFILES } from '../types';

export default function StockInput() {
  const {
    moduleSizes,
    setModuleSizes,
    addModuleSize,
    removeModuleSize,
    stock,
    updateStockCount,
    resetStock,
    setScreen,
  } = useStore();

  const [newSizeInput, setNewSizeInput] = useState<string>('');
  const [newCountInput, setNewCountInput] = useState<string>('10');
  const [showAddForm, setShowAddForm] = useState<boolean>(false);

  const handleAddSize = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const size = parseInt(newSizeInput, 10);
    const count = parseInt(newCountInput, 10) || 10;
    if (size > 0 && !moduleSizes.includes(size)) {
      addModuleSize(size, count);
      setNewSizeInput('');
      setNewCountInput('10');
      setShowAddForm(false);
    }
  };

  const handleApplyPreset = (preset: 'default' | 'high' | 'clear') => {
    if (preset === 'default') {
      resetStock();
    } else if (preset === 'high') {
      moduleSizes.forEach((sz) => updateStockCount(sz, sz <= 100 ? 100 : 50));
    } else if (preset === 'clear') {
      moduleSizes.forEach((sz) => updateStockCount(sz, 0));
    }
  };

  const totalModuleCount = Object.values(stock).reduce((a, b) => a + (b || 0), 0);
  const totalLinearMeters = (
    moduleSizes.reduce((sum, sz) => sum + (stock[sz] || 0) * sz, 0) / 1000
  ).toFixed(2);

  const canContinue = totalModuleCount > 0;
  const largestSize = moduleSizes[0] || 1;

  return (
    <div className="animate-slide-up max-w-3xl mx-auto space-y-5">
      {/* Main Stock Card */}
      <div className="glass-card p-5 sm:p-7">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5 pb-4 border-b border-surface-800">
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-surface-100 flex items-center gap-2">
              <span>📦</span> Workshop Stock & Module Sizes
            </h2>
            <p className="text-xs text-surface-400 mt-0.5">
              Configure available LED module sizes and current inventory counts on hand.
            </p>
          </div>

          {/* Quick Presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={() => handleApplyPreset('default')}
              className="px-2.5 py-1 text-xs font-mono bg-surface-800 hover:bg-surface-700 text-surface-300 rounded-lg border border-surface-700 transition-all"
            >
              Default
            </button>
            <button
              onClick={() => handleApplyPreset('high')}
              className="px-2.5 py-1 text-xs font-mono bg-surface-800 hover:bg-surface-700 text-surface-300 rounded-lg border border-surface-700 transition-all"
            >
              Bulk Stock
            </button>
            <button
              onClick={() => handleApplyPreset('clear')}
              className="px-2.5 py-1 text-xs font-mono bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 rounded-lg border border-rose-500/20 transition-all"
            >
              Clear
            </button>
          </div>
        </div>

        {/* Profile Selector & Custom Size Button */}
        <div className="mb-5 p-3.5 bg-surface-900/80 rounded-xl border border-surface-800 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <label className="text-xs font-bold text-surface-300 uppercase tracking-wider font-mono">
              Module Size Profiles:
            </label>

            <button
              type="button"
              onClick={() => setShowAddForm(!showAddForm)}
              className="text-xs font-mono font-bold text-amber-300 hover:text-amber-200 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 px-2.5 py-1 rounded-lg transition-all flex items-center gap-1 w-fit"
            >
              <span>{showAddForm ? '✕ Close' : '+ Add Custom Size'}</span>
            </button>
          </div>

          {/* Preset Buttons */}
          <div className="flex flex-wrap gap-1.5">
            {PRESET_SIZE_PROFILES.map((prof) => {
              const isActive =
                prof.sizes.length === moduleSizes.length &&
                prof.sizes.every((s, i) => s === moduleSizes[i]);

              return (
                <button
                  key={prof.name}
                  onClick={() => setModuleSizes(prof.sizes)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-mono transition-all border ${
                    isActive
                      ? 'bg-amber-500 text-surface-950 font-bold border-amber-400 shadow-sm'
                      : 'bg-surface-800 text-surface-300 border-surface-700 hover:border-surface-600'
                  }`}
                >
                  {prof.name.split(' (')[0]}
                </button>
              );
            })}
          </div>

          {/* Add Custom Module Size Inline Form */}
          {showAddForm && (
            <form
              onSubmit={handleAddSize}
              className="pt-2 border-t border-surface-800 flex flex-wrap items-center gap-2 animate-fade-in"
            >
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-mono text-surface-400">Size:</span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  placeholder="e.g. 350"
                  value={newSizeInput}
                  onChange={(e) => setNewSizeInput(e.target.value)}
                  className="w-24 px-2.5 py-1 bg-surface-950 border border-surface-700 rounded-lg text-xs font-mono font-bold text-amber-300 focus:outline-none focus:border-amber-500"
                  autoFocus
                />
                <span className="text-xs font-mono text-surface-500">mm</span>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-xs font-mono text-surface-400">Initial Stock:</span>
                <input
                  type="number"
                  min={0}
                  step={1}
                  placeholder="10"
                  value={newCountInput}
                  onChange={(e) => setNewCountInput(e.target.value)}
                  className="w-16 px-2 py-1 bg-surface-950 border border-surface-700 rounded-lg text-xs font-mono text-surface-100 focus:outline-none focus:border-amber-500 text-center"
                />
              </div>

              <button
                type="submit"
                disabled={!newSizeInput || parseInt(newSizeInput, 10) <= 0}
                className="px-3 py-1 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-surface-950 font-bold text-xs font-mono rounded-lg transition-all"
              >
                Add Size
              </button>
            </form>
          )}
        </div>

        {/* Inventory Rows for all Active Module Sizes */}
        <div className="space-y-2.5">
          {moduleSizes.map((size) => {
            const count = stock[size] || 0;
            const ratio = size === largestSize ? 'Base' : `1/${(largestSize / size).toFixed(1).replace('.0', '')}`;

            return (
              <div
                key={size}
                className="flex flex-col sm:flex-row sm:items-center justify-between p-3 bg-surface-900/80 rounded-xl border border-surface-800 hover:border-surface-700 transition-all gap-2.5"
              >
                <div className="flex items-center gap-3">
                  <span className="text-base font-bold font-mono text-amber-300 w-20">
                    {size} mm
                  </span>
                  <span className="text-xs font-mono text-surface-400">
                    {ratio}
                  </span>
                </div>

                <div className="flex items-center gap-2 justify-between sm:justify-end">
                  {/* Step Buttons */}
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => updateStockCount(size, count - 1)}
                      disabled={count <= 0}
                      className="w-7 h-7 flex items-center justify-center rounded-lg bg-surface-800 hover:bg-surface-700 disabled:opacity-30 text-surface-300 font-bold transition-all text-xs"
                    >
                      −
                    </button>

                    <input
                      type="number"
                      min={0}
                      value={count}
                      onChange={(e) => updateStockCount(size, parseInt(e.target.value) || 0)}
                      className="w-14 px-2 py-1 bg-surface-950 border border-surface-700 rounded-lg font-mono text-sm font-bold text-surface-100 text-center focus:outline-none focus:border-amber-500 transition-all"
                    />

                    <button
                      onClick={() => updateStockCount(size, count + 1)}
                      className="w-7 h-7 flex items-center justify-center rounded-lg bg-surface-800 hover:bg-surface-700 text-surface-300 font-bold transition-all text-xs"
                    >
                      +
                    </button>
                  </div>

                  {/* Quick Adds */}
                  <div className="flex items-center gap-1 pl-2 border-l border-surface-800">
                    <button
                      onClick={() => updateStockCount(size, count + 5)}
                      className="px-1.5 py-0.5 text-[11px] font-mono rounded bg-surface-800 hover:bg-surface-700 text-surface-400 hover:text-surface-200 transition-all"
                    >
                      +5
                    </button>
                    <button
                      onClick={() => updateStockCount(size, count + 10)}
                      className="px-1.5 py-0.5 text-[11px] font-mono rounded bg-surface-800 hover:bg-surface-700 text-surface-400 hover:text-surface-200 transition-all"
                    >
                      +10
                    </button>
                  </div>

                  {/* Remove Size Button (if more than 1 size) */}
                  {moduleSizes.length > 1 && (
                    <button
                      onClick={() => removeModuleSize(size)}
                      className="w-6 h-6 flex items-center justify-center rounded text-surface-500 hover:text-rose-400 hover:bg-rose-500/10 transition-all text-xs ml-1"
                      title={`Remove ${size}mm module size`}
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Total Summary */}
        <div className="mt-5 pt-3.5 border-t border-surface-800 flex items-center justify-between text-xs font-mono text-surface-400">
          <span>Active Sizes: {moduleSizes.map((s) => `${s}mm`).join(', ')}</span>
          <span className="text-sm font-bold text-amber-300">
            {totalModuleCount} pcs ({totalLinearMeters} m)
          </span>
        </div>
      </div>

      {/* Continue Action */}
      <div className="flex justify-end">
        <button
          onClick={() => setScreen(2)}
          disabled={!canContinue}
          className="px-6 py-3 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 disabled:opacity-40 text-surface-950 font-bold rounded-xl shadow-lg shadow-amber-500/20 transition-all flex items-center gap-2"
        >
          <span>Continue to Calculator</span>
          <span>→</span>
        </button>
      </div>
    </div>
  );
}
