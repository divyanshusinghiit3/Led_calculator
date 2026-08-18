import { useState, useEffect } from 'react';
import { useStore } from '../store/useStore';
import { StockPanel } from './StockPanel';
import { VisualLedStrip } from './VisualLedStrip';
import { exportSingleFixturePdf } from '../utils/pdfExport';
import type { FixtureOption } from '../types';

export default function RequirementsInput() {
  const {
    requestedLengthMm,
    setRequestedLengthMm,
    quantityRequested,
    setQuantityRequested,
    optimizationMode,
    setOptimizationMode,
    gapToleranceMm,
    setGapToleranceMm,
    calculationResult,
    runCalculation,
    selectedOptionId,
    setSelectedOptionId,
    confirmAndDeduct,
    setScreen,
    stock,
    moduleSizes,
  } = useStore();

  const [customSelectedOption, setCustomSelectedOption] = useState<FixtureOption | null>(null);
  const [showStockModal, setShowStockModal] = useState<boolean>(false);

  useEffect(() => {
    if (requestedLengthMm > 0 && !calculationResult) {
      runCalculation();
    }
  }, [moduleSizes]);

  // Generate intelligent presets based on active module sizes
  const baseSize = moduleSizes[0] || 1120;
  const lengthPresets = Array.from(
    new Set([
      baseSize + 4,
      Math.round(baseSize / 2) + 4,
      baseSize,
      Math.round(baseSize * 1.5) + 4,
      baseSize * 2 + 4,
      moduleSizes[moduleSizes.length - 1] + 4,
    ])
  ).filter((l) => l > 0);

  const quantityPresets = [1, 2, 5, 10, 25];

  const result = calculationResult;

  const getSelectedOption = (): FixtureOption | undefined => {
    if (customSelectedOption) return customSelectedOption;
    if (!result) return undefined;
    if (selectedOptionId === result.atOrBelow.id) return result.atOrBelow;
    if (selectedOptionId === result.atOrAbove.id) return result.atOrAbove;
    return result.closest;
  };

  const currentSelectedOption = getSelectedOption();

  // Reset customSelectedOption when inputs change
  useEffect(() => {
    setCustomSelectedOption(null);
  }, [requestedLengthMm, quantityRequested, optimizationMode, selectedOptionId]);

  return (
    <div className="animate-slide-up max-w-5xl mx-auto space-y-5">
      {/* Live Stock Panel */}
      <StockPanel />

      {/* Input Form */}
      <div className="glass-card p-5 sm:p-7 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-surface-800">
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-surface-100 flex items-center gap-2">
              <span>⚡</span> Fixture Length Calculator
            </h2>
            <p className="text-xs text-surface-400 mt-0.5">
              Enter target extrusion length to calculate optimal module breakdown, joints, and end gaps.
            </p>
          </div>

          {/* Quick Parameters Badge */}
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-surface-400 bg-surface-900 px-3 py-1.5 rounded-lg border border-surface-800">
            <span className="text-amber-300 font-bold">Sizes: {moduleSizes.map((s) => `${s}mm`).join(', ')}</span>
            <span>•</span>
            <span>2mm End Gaps</span>
            <span>•</span>
            <span className="text-surface-200 capitalize">{optimizationMode.replace('-', ' ')}</span>
          </div>
        </div>

        {/* Inputs Grid */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-end">
          {/* 1. Target Length */}
          <div className="md:col-span-5 space-y-2">
            <label className="text-xs font-bold uppercase tracking-wider text-surface-300 flex items-center justify-between">
              <span>Extrusion Length (mm)</span>
              <span className="text-amber-400 font-mono text-[11px]">Required</span>
            </label>
            <div className="relative">
              <input
                type="number"
                min={1}
                step={1}
                value={requestedLengthMm || ''}
                onChange={(e) => setRequestedLengthMm(parseInt(e.target.value) || 0)}
                placeholder="e.g. 1124"
                className="w-full px-4 py-3 bg-surface-900 border border-surface-700 rounded-xl font-mono text-lg sm:text-xl font-bold text-amber-300 placeholder-surface-600 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 transition-all"
              />
              <span className="absolute right-4 top-3.5 font-mono text-sm font-bold text-surface-500">
                mm
              </span>
            </div>

            {/* Presets */}
            <div className="flex flex-wrap items-center gap-1 pt-1">
              <span className="text-[10px] font-mono text-surface-500 uppercase mr-1">
                Presets:
              </span>
              {lengthPresets.map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setRequestedLengthMm(val)}
                  className={`px-2 py-0.5 text-xs font-mono rounded-lg border transition-all ${
                    requestedLengthMm === val
                      ? 'bg-amber-500 text-surface-950 font-bold border-amber-400'
                      : 'bg-surface-800 text-surface-300 border-surface-700 hover:border-surface-600'
                  }`}
                >
                  {val}mm
                </button>
              ))}
            </div>
          </div>

          {/* 2. Quantity */}
          <div className="md:col-span-3 space-y-2">
            <label className="text-xs font-bold uppercase tracking-wider text-surface-300 flex items-center justify-between">
              <span>Quantity (Qty)</span>
              <span className="text-surface-400 font-mono text-[11px]">Max: 100</span>
            </label>

            <div className="flex items-center bg-surface-900 border border-surface-700 rounded-xl p-1">
              <button
                type="button"
                onClick={() => setQuantityRequested(quantityRequested - 1)}
                disabled={quantityRequested <= 1}
                className="w-9 h-9 flex items-center justify-center rounded-lg bg-surface-800 hover:bg-surface-700 disabled:opacity-30 text-surface-200 font-bold text-base transition-all"
              >
                −
              </button>
              <input
                type="number"
                min={1}
                max={100}
                value={quantityRequested === 0 ? '' : quantityRequested}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === '') setQuantityRequested(0);
                  else {
                    const val = parseInt(raw, 10);
                    if (!isNaN(val)) setQuantityRequested(Math.max(0, Math.min(100, val)));
                  }
                }}
                onBlur={() => {
                  if (quantityRequested <= 0) setQuantityRequested(1);
                }}
                className="w-full text-center bg-transparent font-mono text-lg font-bold text-amber-300 focus:outline-none py-1"
              />
              <button
                type="button"
                onClick={() => setQuantityRequested(quantityRequested + 1)}
                disabled={quantityRequested >= 100}
                className="w-9 h-9 flex items-center justify-center rounded-lg bg-surface-800 hover:bg-surface-700 disabled:opacity-30 text-surface-200 font-bold text-base transition-all"
              >
                +
              </button>
            </div>

            {/* Quick Qty Buttons */}
            <div className="flex items-center gap-1 pt-1 justify-center">
              {quantityPresets.map((qVal) => (
                <button
                  key={qVal}
                  type="button"
                  onClick={() => setQuantityRequested(qVal)}
                  className={`px-2 py-0.5 text-xs font-mono rounded border transition-all ${
                    quantityRequested === qVal
                      ? 'bg-amber-500 text-surface-950 font-bold border-amber-400'
                      : 'bg-surface-800 text-surface-400 border-surface-700 hover:border-surface-600'
                  }`}
                >
                  {qVal}×
                </button>
              ))}
            </div>
          </div>

          {/* 3. Joint Gap Setting */}
          <div className="md:col-span-4 p-3 bg-surface-900 rounded-xl border border-surface-800 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label className="font-bold text-surface-300">Max Joint Gap:</label>
              <span className="font-mono font-bold text-amber-300 text-sm">
                {gapToleranceMm} mm
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={5}
              step={0.5}
              value={gapToleranceMm}
              onChange={(e) => setGapToleranceMm(parseFloat(e.target.value))}
              className="w-full h-2 bg-surface-800 rounded-lg appearance-none cursor-pointer accent-amber-500"
            />
            <div className="flex justify-between text-[9px] font-mono text-surface-500">
              <span>0mm (flush)</span>
              <span>3mm (standard)</span>
              <span>5mm</span>
            </div>
          </div>
        </div>

        {/* Calculation Modes */}
        <div className="space-y-2.5 pt-3 border-t border-surface-800">
          <label className="text-xs font-bold uppercase tracking-wider text-surface-300">
            Calculation Mode:
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Mode 1: Stock Priority */}
            <button
              type="button"
              onClick={() => setOptimizationMode('stock-specific')}
              className={`p-3.5 rounded-xl border text-left transition-all ${
                optimizationMode === 'stock-specific'
                  ? 'bg-amber-500/10 border-amber-500/60 ring-1 ring-amber-500/30'
                  : 'bg-surface-900/70 border-surface-800 hover:border-surface-700'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="font-bold text-sm text-surface-100 flex items-center gap-1.5">
                  <span>📦</span> Stock Priority Mode
                </span>
                {optimizationMode === 'stock-specific' && (
                  <span className="px-2 py-0.2 rounded text-[10px] font-bold bg-amber-400 text-surface-950 font-mono">
                    ACTIVE
                  </span>
                )}
              </div>
              <p className="text-xs text-surface-400 leading-snug">
                Prioritizes largest modules (1120mm first) to minimize cuts and waste.
              </p>
            </button>

            {/* Mode 2: Precision Extrusion Mode */}
            <button
              type="button"
              onClick={() => setOptimizationMode('client-specific')}
              className={`p-3.5 rounded-xl border text-left transition-all ${
                optimizationMode === 'client-specific'
                  ? 'bg-amber-500/10 border-amber-500/60 ring-1 ring-amber-500/30'
                  : 'bg-surface-900/70 border-surface-800 hover:border-surface-700'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="font-bold text-sm text-surface-100 flex items-center gap-1.5">
                  <span>🎯</span> Exact Extrusion Mode
                </span>
                {optimizationMode === 'client-specific' && (
                  <span className="px-2 py-0.2 rounded text-[10px] font-bold bg-amber-400 text-surface-950 font-mono">
                    ACTIVE
                  </span>
                )}
              </div>
              <p className="text-xs text-surface-400 leading-snug">
                Adjusts module combinations and joint gaps to match target extrusion length exactly.
              </p>
            </button>
          </div>
        </div>
      </div>

      {/* Results Section */}
      {result && (
        <div className="space-y-4">
          {result.warningMessage && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-mono flex items-center gap-2">
              <span>⚠️</span>
              <span>{result.warningMessage}</span>
            </div>
          )}

          {/* Section Heading */}
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-surface-100 flex items-center gap-2">
              <span>📊</span> Achievable Options for {requestedLengthMm}mm ({quantityRequested}×)
            </h3>
            <span className="text-xs font-mono text-surface-400">
              Select an option below to preview & dispatch
            </span>
          </div>

          {/* 3 Result Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            <OptionCard
              option={result.closest}
              badgeColor="amber"
              isSelected={selectedOptionId === result.closest.id && !customSelectedOption}
              onSelect={() => {
                setCustomSelectedOption(null);
                setSelectedOptionId(result.closest.id);
              }}
            />

            <OptionCard
              option={result.atOrBelow}
              badgeColor="emerald"
              isSelected={selectedOptionId === result.atOrBelow.id && !customSelectedOption}
              onSelect={() => {
                setCustomSelectedOption(null);
                setSelectedOptionId(result.atOrBelow.id);
              }}
            />

            <OptionCard
              option={result.atOrAbove}
              badgeColor="blue"
              isSelected={selectedOptionId === result.atOrAbove.id && !customSelectedOption}
              onSelect={() => {
                setCustomSelectedOption(null);
                setSelectedOptionId(result.atOrAbove.id);
              }}
            />
          </div>

          {/* Selected Option Detail & Action Box */}
          {currentSelectedOption && (
            <div className="glass-card p-5 border-amber-500/30 bg-surface-900/90 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono uppercase tracking-wider text-amber-400 font-bold">
                      {currentSelectedOption.title}
                    </span>
                    <span className="text-xs text-surface-400 font-mono">
                      ({quantityRequested}× unit{quantityRequested > 1 ? 's' : ''})
                    </span>
                  </div>

                  <h4 className="text-xl font-black text-surface-100 font-mono mt-0.5">
                    {currentSelectedOption.achievedLengthMm} mm Achieved
                    {quantityRequested > 1 && (
                      <span className="text-xs font-normal text-surface-400 ml-2">
                        (Total: {((currentSelectedOption.achievedLengthMm * quantityRequested) / 1000).toFixed(2)}m)
                      </span>
                    )}
                  </h4>

                  <p className="text-xs text-surface-300 font-mono mt-1">
                    Modules: {currentSelectedOption.modules.map((m) => `${m.count}×${m.size}mm`).join(' + ')} · 2×2mm end gaps
                    {currentSelectedOption.totalJointGapMm > 0
                      ? ` · ${currentSelectedOption.totalJointGapMm}mm joint gap (${currentSelectedOption.gapPerJointMm}mm/jt)`
                      : ' · 0mm joint gap'}
                  </p>
                </div>

                {/* Actions: Export PDF & Confirm Batch */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {/* Single Fixture PDF Export Button */}
                  <button
                    onClick={() =>
                      exportSingleFixturePdf(
                        currentSelectedOption,
                        requestedLengthMm,
                        quantityRequested
                      )
                    }
                    className="px-3.5 py-2.5 bg-surface-800 hover:bg-surface-700 text-amber-300 hover:text-amber-200 border border-surface-700 hover:border-amber-500/40 rounded-xl text-xs font-mono font-bold transition-all flex items-center gap-1.5"
                    title="Export Single Fixture Cut Sheet PDF"
                  >
                    <span>📄 Export Spec (PDF)</span>
                  </button>

                  {/* Confirm & Dispatch Button */}
                  <button
                    onClick={() => {
                      if (currentSelectedOption.hasEnoughStockForBatch) {
                        confirmAndDeduct(currentSelectedOption);
                      } else {
                        setShowStockModal(true);
                      }
                    }}
                    className={`px-5 py-2.5 font-bold text-xs rounded-xl shadow-lg transition-all flex items-center gap-1.5 ${
                      currentSelectedOption.hasEnoughStockForBatch
                        ? 'bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-400 hover:to-emerald-500 text-surface-950 shadow-emerald-500/20'
                        : 'bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-surface-950 shadow-amber-500/20 ring-1 ring-amber-400/50'
                    }`}
                  >
                    {currentSelectedOption.hasEnoughStockForBatch ? (
                      <span>✓ Confirm & Dispatch Batch</span>
                    ) : (
                      <span>⚠️ Stock Shortage ({currentSelectedOption.quantityFulfillable}/{quantityRequested})</span>
                    )}
                  </button>
                </div>
              </div>

              {/* Module Breakdown Alternatives */}
              {((currentSelectedOption.alternativeBreakdowns && currentSelectedOption.alternativeBreakdowns.length > 0) || customSelectedOption) && (
                <div className="p-3 bg-surface-950 rounded-xl border border-surface-800/80 space-y-2">
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-amber-300 font-bold">
                      Module Size Combinations:
                    </span>
                    <span className="text-[10px] text-surface-400">
                      Switch module breakdown
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <button
                      onClick={() => setCustomSelectedOption(null)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold border transition-all ${
                        !customSelectedOption
                          ? 'bg-amber-500 text-surface-950 border-amber-400'
                          : 'bg-surface-900 text-surface-300 border-surface-700 hover:border-surface-600'
                      }`}
                    >
                      {result[selectedOptionId === result.atOrBelow.id ? 'atOrBelow' : selectedOptionId === result.atOrAbove.id ? 'atOrAbove' : 'closest'].modules
                        .map((m) => `${m.count}×${m.size}mm`)
                        .join(' + ')}
                    </button>

                    {(result[selectedOptionId === result.atOrBelow.id ? 'atOrBelow' : selectedOptionId === result.atOrAbove.id ? 'atOrAbove' : 'closest'].alternativeBreakdowns || []).map((altOpt, altIdx) => {
                      const isThisAlt = customSelectedOption?.id === altOpt.id;
                      return (
                        <button
                          key={altOpt.id || altIdx}
                          onClick={() => setCustomSelectedOption(altOpt)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold border transition-all ${
                            isThisAlt
                              ? 'bg-amber-500 text-surface-950 border-amber-400'
                              : 'bg-surface-900 text-surface-300 border-surface-700 hover:border-surface-600'
                          }`}
                        >
                          {altOpt.modules.map((m) => `${m.count}×${m.size}mm`).join(' + ')}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Strip Visual for Selected Option */}
              <VisualLedStrip option={currentSelectedOption} showDetails={true} />
            </div>
          )}
        </div>
      )}

      {/* Stock Shortage Modal */}
      {showStockModal && currentSelectedOption && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-surface-950/80 backdrop-blur-md animate-fade-in">
          <div className="glass-card max-w-md w-full p-5 sm:p-6 border-amber-500/50 shadow-2xl space-y-4 bg-surface-900">
            <div className="flex items-start justify-between pb-3 border-b border-surface-800">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-base">
                  ⚠️
                </div>
                <div>
                  <h3 className="text-sm font-bold text-surface-100 font-mono">
                    Stock Insufficient for Full Batch
                  </h3>
                  <p className="text-xs text-surface-400 font-mono">
                    Requested {quantityRequested}× ({currentSelectedOption.achievedLengthMm}mm)
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowStockModal(false)}
                className="w-7 h-7 rounded-lg bg-surface-800 hover:bg-surface-700 text-surface-400 text-xs font-mono flex items-center justify-center"
              >
                ✕
              </button>
            </div>

            {/* Shortage Breakdown */}
            <div className="space-y-1.5 font-mono text-xs">
              {currentSelectedOption.modules.map((m) => {
                const needed = m.count * quantityRequested;
                const available = stock[m.size] || 0;
                const shortage = Math.max(0, needed - available);

                return (
                  <div
                    key={m.size}
                    className="flex items-center justify-between p-2 rounded-lg bg-surface-950 border border-surface-800"
                  >
                    <span>{m.size}mm ({needed} pcs needed):</span>
                    <span className={shortage > 0 ? 'text-rose-400 font-bold' : 'text-emerald-400'}>
                      {shortage > 0 ? `Short by ${shortage} pcs` : `OK (${available} in stock)`}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Modal Actions */}
            <div className="pt-3 border-t border-surface-800 flex items-center justify-between gap-2">
              <button
                onClick={() => setScreen(1)}
                className="px-3 py-2 bg-surface-800 hover:bg-surface-700 text-surface-300 text-xs font-mono rounded-lg transition-all"
              >
                Adjust Inventory
              </button>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => setShowStockModal(false)}
                  className="px-3 py-2 bg-surface-800 text-surface-400 text-xs font-mono rounded-lg"
                >
                  Cancel
                </button>
                {currentSelectedOption.quantityFulfillable > 0 && (
                  <button
                    onClick={() => {
                      confirmAndDeduct(currentSelectedOption, currentSelectedOption.quantityFulfillable);
                      setShowStockModal(false);
                    }}
                    className="px-3 py-2 bg-amber-500 hover:bg-amber-400 text-surface-950 font-bold text-xs font-mono rounded-lg transition-all"
                  >
                    Dispatch {currentSelectedOption.quantityFulfillable}× Available
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Option Card Component ─────────────────────────────────────────

interface OptionCardProps {
  option: FixtureOption;
  badgeColor: 'amber' | 'emerald' | 'blue';
  isSelected: boolean;
  onSelect: () => void;
}

function OptionCard({ option, badgeColor, isSelected, onSelect }: OptionCardProps) {
  const badgeStyles = {
    amber: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
    emerald: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30',
    blue: 'bg-blue-500/20 text-blue-300 border-blue-500/30',
  };

  const delta = option.deltaMm;
  const deltaStr =
    delta === 0
      ? 'Exact target length'
      : delta > 0
      ? `+${delta}mm over target`
      : `${delta}mm under target`;

  const qty = option.quantityRequested;

  return (
    <div
      onClick={onSelect}
      className={`p-4 rounded-xl border cursor-pointer transition-all flex flex-col justify-between space-y-3 ${
        isSelected
          ? 'bg-surface-850 border-amber-500 ring-2 ring-amber-500/30 shadow-md shadow-amber-500/10'
          : 'bg-surface-900/80 border-surface-800 hover:border-surface-700 hover:bg-surface-850/70'
      }`}
    >
      <div>
        {/* Header */}
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className={`px-2 py-0.5 rounded text-[10px] font-bold border font-mono ${badgeStyles[badgeColor]}`}>
            {option.title}
          </span>
          <span
            className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border ${
              option.hasEnoughStockForBatch
                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                : option.quantityFulfillable > 0
                ? 'bg-amber-500/10 text-amber-400 border-amber-500/20'
                : 'bg-rose-500/10 text-rose-400 border-rose-500/20'
            }`}
          >
            {option.hasEnoughStockForBatch
              ? 'Stock OK'
              : option.quantityFulfillable > 0
              ? `${option.quantityFulfillable}/${qty} avail`
              : 'Out of Stock'}
          </span>
        </div>

        {/* Achieved Length */}
        <div className="font-mono text-xl sm:text-2xl font-black text-surface-100">
          {option.achievedLengthMm} <span className="text-xs text-surface-400">mm</span>
        </div>
        <div className="text-[11px] font-mono text-surface-400 mb-2.5">
          {deltaStr}
        </div>

        {/* Module Badges */}
        <div className="flex flex-wrap gap-1 mb-2.5">
          {option.modules.map((m) => (
            <span
              key={m.size}
              className="px-1.5 py-0.5 rounded bg-surface-800 text-surface-200 text-xs font-mono border border-surface-700 font-bold"
            >
              {m.count}×{m.size}mm
            </span>
          ))}
          <span className="px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 text-xs font-mono border border-amber-500/20">
            2×2mm ends
          </span>
        </div>

        {/* Specs */}
        <div className="text-[11px] font-mono text-surface-400 bg-surface-950/60 p-2 rounded-lg border border-surface-800 space-y-0.5">
          <div className="flex justify-between">
            <span>Joint Spacing:</span>
            <span className={option.totalJointGapMm > 0 ? 'text-amber-300' : 'text-surface-300'}>
              {option.totalJointGapMm > 0 ? `${option.gapPerJointMm}mm (${option.totalJointsCount} jts)` : '0mm'}
            </span>
          </div>
          <div className="flex justify-between">
            <span>Module Total:</span>
            <span className="text-surface-200">{option.moduleSumMm} mm</span>
          </div>
        </div>
      </div>
    </div>
  );
}
