import { useState, useEffect } from 'react';
import { useStore } from '../store/useStore';
import { StockPanel } from './StockPanel';
import { VisualLedStrip } from './VisualLedStrip';
import { exportSingleFixturePdf } from '../utils/pdfExport';
import type { FixtureOption } from '../types';
import { MAX_EXTRUSION_LENGTH_MM } from '../types';

export default function RequirementsInput() {
  const {
    drawingNo,
    setDrawingNo,
    cct,
    setCct,
    cri,
    setCri,
    requestedLengthMm,
    setRequestedLengthMm,
    quantityRequested,
    setQuantityRequested,
    optimizationMode,
    setOptimizationMode,
    gapToleranceMm,
    setGapToleranceMm,
    endGapMm,
    setEndGapMm,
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
  }, [requestedLengthMm, calculationResult, runCalculation]);

  // Generate intelligent presets based on active module sizes & configured end gaps
  const baseSize = moduleSizes[0] || 1120;
  const totalEndGap = endGapMm * 2;
  const lengthPresets = Array.from(
    new Set([
      2170,
      1124,
      1120,
      baseSize + totalEndGap,
      Math.round(baseSize / 2) + totalEndGap,
      baseSize,
      Math.round(baseSize * 1.5) + totalEndGap,
      baseSize * 2 + totalEndGap,
      1680,
      2240,
      moduleSizes[moduleSizes.length - 1] + totalEndGap,
    ])
  ).filter((l) => l > 0 && l <= MAX_EXTRUSION_LENGTH_MM);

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
  }, [requestedLengthMm, quantityRequested, optimizationMode, gapToleranceMm, endGapMm, selectedOptionId]);

  return (
    <div className="animate-slide-up w-full space-y-4">
      {/* Live Stock Panel */}
      <StockPanel />

      {/* Main Studio Two-Column Grid: Left Controls (5 cols) & Right Results/Dispatch (7 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            {/* LEFT COLUMN: Controls & Precision Parameters Form */}
            <div className="xl:col-span-5 glass-card p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-surface-800">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-surface-100 flex items-center gap-2">
                <span>⚡</span> Fixture Length Calculator
              </h2>
              <p className="text-xs text-surface-400 mt-0.5">
                Target extrusion length, tag, quantity & optical gap rules.
              </p>
            </div>

            {/* Quick Parameters Badge */}
            <div className="flex items-center gap-1.5 text-xs font-mono text-surface-400 bg-surface-900 px-2.5 py-1 rounded-lg border border-surface-800 shrink-0">
              <span className="text-amber-300 font-bold">#{drawingNo || '1001'}</span>
              <span>•</span>
              <span className="text-amber-300">{cct || '3000K'}</span>
              <span>•</span>
              <span className="text-surface-300">{endGapMm}mm ends</span>
            </div>
          </div>

          {/* 1. Target Extrusion Length */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase tracking-wider text-surface-300 flex items-center justify-between">
              <span>Extrusion Length</span>
              <span className="px-1.5 py-0.5 rounded text-xs font-mono bg-amber-500/20 text-amber-300 font-bold">
                Target mm
              </span>
            </label>
            <div className="relative">
              <input
                type="number"
                min={1}
                max={MAX_EXTRUSION_LENGTH_MM}
                step={1}
                value={requestedLengthMm || ''}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === '') {
                    setRequestedLengthMm(0);
                  } else {
                    const parsed = parseInt(raw, 10);
                    setRequestedLengthMm(isNaN(parsed) ? 0 : Math.min(MAX_EXTRUSION_LENGTH_MM, Math.max(0, parsed)));
                  }
                }}
                onWheel={(e) => e.currentTarget.blur()}
                placeholder="e.g. 2170"
                className="w-full pl-4 pr-12 py-2.5 bg-surface-900 border border-surface-700/80 hover:border-surface-600 rounded-xl font-mono text-xl font-black text-amber-300 placeholder-surface-600 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 transition-all shadow-inner"
              />
              <span className="absolute right-4 top-3 font-mono text-xs font-bold text-surface-400">
                mm
              </span>
            </div>
            <div className="flex items-center justify-between text-xs font-mono text-surface-400 pt-0.5 px-0.5">
              <span>Supports 1 to 100,000 mm</span>
              <span className="text-amber-400/90 font-bold">Max: 100,000mm (100m)</span>
            </div>

            {/* Presets */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-xs font-mono text-surface-400 uppercase tracking-wide">
                Presets:
              </span>
              {lengthPresets.slice(0, 6).map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setRequestedLengthMm(val)}
                  className={`px-2 py-0.5 text-xs font-mono rounded-md border transition-all ${
                    requestedLengthMm === val
                      ? 'bg-amber-500 text-surface-950 font-bold border-amber-400 shadow-sm'
                      : 'bg-surface-800/80 text-surface-300 border-surface-700/80 hover:border-surface-600 hover:text-white'
                  }`}
                >
                  {val}mm
                </button>
              ))}
            </div>
          </div>

          {/* 2. Drawing No. & Batch Quantity (Side-by-Side) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Drawing No. (Tag) */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-surface-300 flex items-center justify-between">
                <span>Drawing Tag #</span>
                <span className="px-1.5 py-0.5 rounded text-xs font-mono bg-surface-800 text-surface-300">
                  Tag
                </span>
              </label>
              <div className="relative">
                <div className="absolute left-3 top-2.5 w-5 h-5 rounded bg-amber-500/10 border border-amber-500/30 flex items-center justify-center pointer-events-none">
                  <span className="font-mono text-xs font-black text-amber-400">#</span>
                </div>
                <input
                  type="text"
                  value={drawingNo}
                  onChange={(e) => setDrawingNo(e.target.value)}
                  placeholder="e.g. 1001"
                  className="w-full pl-10 pr-3 py-2 bg-surface-900 border border-surface-700/80 hover:border-surface-600 rounded-xl font-mono text-base font-black text-amber-300 placeholder-surface-600 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 transition-all shadow-inner tracking-wider"
                />
              </div>
            </div>

            {/* Batch Quantity */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-surface-300 flex items-center justify-between">
                <span>Quantity</span>
                <span className="px-1.5 py-0.5 rounded text-xs font-mono bg-surface-800 text-surface-300">
                  Units
                </span>
              </label>

              <div className="flex items-center bg-surface-900 border border-surface-700/80 rounded-xl p-0.5 shadow-inner">
                <button
                  type="button"
                  onClick={() => setQuantityRequested(quantityRequested - 1)}
                  disabled={quantityRequested <= 1}
                  className="w-8 h-8 flex items-center justify-center rounded-lg bg-surface-800 hover:bg-surface-700 disabled:opacity-30 text-surface-200 font-black text-base transition-all"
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
                  onWheel={(e) => e.currentTarget.blur()}
                  onBlur={() => {
                    if (quantityRequested <= 0) setQuantityRequested(1);
                  }}
                  className="w-full text-center bg-transparent font-mono text-base font-black text-amber-300 focus:outline-none py-1"
                />
                <button
                  type="button"
                  onClick={() => setQuantityRequested(quantityRequested + 1)}
                  disabled={quantityRequested >= 100}
                  className="w-8 h-8 flex items-center justify-center rounded-lg bg-surface-800 hover:bg-surface-700 disabled:opacity-30 text-surface-200 font-black text-base transition-all"
                >
                  +
                </button>
              </div>

              {/* Quick Qty Buttons */}
              <div className="flex items-center gap-1 pt-0.5 justify-center">
                {quantityPresets.map((qVal) => (
                  <button
                    key={qVal}
                    type="button"
                    onClick={() => setQuantityRequested(qVal)}
                    className={`px-1.5 py-0.5 text-xs font-mono rounded border transition-all ${
                      quantityRequested === qVal
                        ? 'bg-amber-500 text-surface-950 font-bold border-amber-400 shadow-sm'
                        : 'bg-surface-800/80 text-surface-300 border-surface-700/80 hover:border-surface-600 hover:text-white'
                    }`}
                  >
                    {qVal}×
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 3. Optical Specs & Precision Gap Engineering (2x2 Grid) */}
          <div className="grid grid-cols-2 gap-2.5 pt-1">
            {/* Card 1: CCT */}
            <div className="p-2.5 bg-surface-900/90 rounded-xl border border-surface-800/90 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold text-surface-200">
                <span className="flex items-center gap-1">
                  <span>💡</span> CCT
                </span>
                <span className="text-xs font-mono text-amber-400 font-semibold">{cct || '3000K'}</span>
              </div>
              <input
                type="text"
                value={cct}
                onChange={(e) => setCct(e.target.value)}
                placeholder="e.g. 3000K"
                className="w-full px-2.5 py-1.5 bg-surface-950 border border-surface-700/80 hover:border-surface-600 rounded-lg text-center font-mono font-bold text-amber-300 text-sm focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500/20 shadow-inner"
              />
              <div className="grid grid-cols-3 gap-1">
                {['2700K', '3000K', '4000K'].map((kVal) => (
                  <button
                    key={kVal}
                    type="button"
                    onClick={() => setCct(kVal)}
                    className={`py-1 text-xs font-mono font-bold rounded border transition-all ${
                      cct === kVal
                        ? 'bg-amber-500 text-surface-950 border-amber-400 shadow-sm'
                        : 'bg-surface-950 text-surface-400 border-surface-800 hover:border-surface-700 hover:text-surface-200'
                    }`}
                  >
                    {kVal}
                  </button>
                ))}
              </div>
            </div>

            {/* Card 2: CRI */}
            <div className="p-2.5 bg-surface-900/90 rounded-xl border border-surface-800/90 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold text-surface-200">
                <span className="flex items-center gap-1">
                  <span>🎨</span> CRI
                </span>
                <span className="text-xs font-mono text-amber-400 font-semibold">{cri || '90'} CRI</span>
              </div>
              <input
                type="text"
                value={cri}
                onChange={(e) => setCri(e.target.value)}
                placeholder="e.g. 90"
                className="w-full px-2.5 py-1.5 bg-surface-950 border border-surface-700/80 hover:border-surface-600 rounded-lg text-center font-mono font-bold text-amber-300 text-sm focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500/20 shadow-inner"
              />
              <div className="grid grid-cols-3 gap-1">
                {['80', '90', '95'].map((rVal) => (
                  <button
                    key={rVal}
                    type="button"
                    onClick={() => setCri(rVal)}
                    className={`py-1 text-xs font-mono font-bold rounded border transition-all ${
                      cri === rVal
                        ? 'bg-amber-500 text-surface-950 border-amber-400 shadow-sm'
                        : 'bg-surface-950 text-surface-400 border-surface-800 hover:border-surface-700 hover:text-surface-200'
                    }`}
                  >
                    {rVal}
                  </button>
                ))}
              </div>
            </div>

            {/* Card 3: End Gap */}
            <div className="p-2.5 bg-surface-900/90 rounded-xl border border-surface-800/90 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold text-surface-200">
                <span className="flex items-center gap-1">
                  <span>📐</span> End Gap
                </span>
                <span className="text-xs font-mono text-amber-300 font-bold">
                  2×{endGapMm}mm
                </span>
              </div>
              <div className="relative">
                <input
                  type="number"
                  min={0}
                  max={20}
                  step={0.5}
                  value={endGapMm}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    setEndGapMm(isNaN(val) ? 0 : val);
                  }}
                  onWheel={(e) => e.currentTarget.blur()}
                  placeholder="e.g. 2"
                  className="w-full px-2.5 py-1.5 bg-surface-950 border border-surface-700/80 hover:border-surface-600 rounded-lg text-center font-mono font-bold text-amber-300 text-sm focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500/20 shadow-inner"
                />
              </div>
              <div className="grid grid-cols-5 gap-1">
                {[0, 1, 2, 3, 4].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setEndGapMm(v)}
                    className={`py-1 text-xs font-mono font-bold rounded border transition-all ${
                      endGapMm === v
                        ? 'bg-amber-500 text-surface-950 border-amber-400 shadow-sm'
                        : 'bg-surface-950 text-surface-400 border-surface-800 hover:border-surface-700 hover:text-surface-200'
                    }`}
                  >
                    {v}m
                  </button>
                ))}
              </div>
            </div>

            {/* Card 4: Max Joint Gap */}
            <div className="p-2.5 bg-surface-900/90 rounded-xl border border-surface-800/90 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold text-surface-200">
                <span className="flex items-center gap-1">
                  <span>🔗</span> Joint Gap
                </span>
                <span className="text-xs font-mono text-amber-300 font-bold">
                  {gapToleranceMm}mm max
                </span>
              </div>
              <div className="relative">
                <input
                  type="number"
                  min={0}
                  max={10}
                  step={0.5}
                  value={gapToleranceMm}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    setGapToleranceMm(isNaN(val) ? 0 : val);
                  }}
                  onWheel={(e) => e.currentTarget.blur()}
                  placeholder="e.g. 1"
                  className="w-full px-2.5 py-1.5 bg-surface-950 border border-surface-700/80 hover:border-surface-600 rounded-lg text-center font-mono font-bold text-amber-300 text-sm focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500/20 shadow-inner"
                />
              </div>
              <div className="grid grid-cols-5 gap-1">
                {[0, 1, 1.5, 2, 3].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setGapToleranceMm(v)}
                    className={`py-1 text-xs font-mono font-bold rounded border transition-all ${
                      gapToleranceMm === v
                        ? 'bg-amber-500 text-surface-950 border-amber-400 shadow-sm'
                        : 'bg-surface-950 text-surface-400 border-surface-800 hover:border-surface-700 hover:text-surface-200'
                    }`}
                  >
                    {v}m
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 4. Calculation Mode (Stock Priority vs Exact Extrusion) */}
          <div className="pt-2 border-t border-surface-800/80">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setOptimizationMode('stock-specific')}
                className={`p-2.5 rounded-xl border text-left transition-all flex items-start justify-between ${
                  optimizationMode === 'stock-specific'
                    ? 'bg-amber-500/10 border-amber-500/60 ring-1 ring-amber-500/30'
                    : 'bg-surface-900/60 border-surface-800 hover:border-surface-700'
                }`}
              >
                <div>
                  <span className="font-bold text-xs text-surface-100 flex items-center gap-1">
                    <span>📦</span> Stock Priority
                  </span>
                  <p className="text-xs text-surface-400 mt-0.5 leading-tight">
                    Minimizes cuts & solder labor.
                  </p>
                </div>
                {optimizationMode === 'stock-specific' && (
                  <span className="px-1.5 py-0.2 rounded text-xs font-bold bg-amber-400 text-surface-950 font-mono shrink-0 ml-1">
                    ACTIVE
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setOptimizationMode('client-specific')}
                className={`p-2.5 rounded-xl border text-left transition-all flex items-start justify-between ${
                  optimizationMode === 'client-specific'
                    ? 'bg-amber-500/10 border-amber-500/60 ring-1 ring-amber-500/30'
                    : 'bg-surface-900/60 border-surface-800 hover:border-surface-700'
                }`}
              >
                <div>
                  <span className="font-bold text-xs text-surface-100 flex items-center gap-1">
                    <span>🎯</span> Exact Extrusion
                  </span>
                  <p className="text-xs text-surface-400 mt-0.5 leading-tight">
                    Precision length match.
                  </p>
                </div>
                {optimizationMode === 'client-specific' && (
                  <span className="px-1.5 py-0.2 rounded text-xs font-bold bg-amber-400 text-surface-950 font-mono shrink-0 ml-1">
                    ACTIVE
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: Live Achievable Results, Visual LED Strip & Dispatch Deck */}
        <div className="xl:col-span-7 space-y-3.5">
          {result ? (
            <>
              {result.warningMessage && (
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-mono flex items-center gap-2">
                  <span>⚠️</span>
                  <span>{result.warningMessage}</span>
                </div>
              )}

              {/* Section Heading */}
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-surface-100 flex items-center gap-2">
                  <span>📊</span> Achievable Options for {requestedLengthMm}mm ({quantityRequested}×)
                </h3>
                <span className="text-xs font-mono text-surface-400">
                  Click any option to preview & dispatch
                </span>
              </div>

              {/* 3 Result Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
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

              {/* Selected Option Detail, Visual Strip & Dispatch Action Box */}
              {currentSelectedOption && (
                <div className="glass-card p-4 sm:p-5 border-amber-500/30 bg-surface-900/90 space-y-3.5 shadow-xl">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-surface-800">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-mono uppercase tracking-wider text-amber-400 font-bold">
                          {currentSelectedOption.title}
                        </span>
                        <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                          Tag #{drawingNo || '1001'}
                        </span>
                        <span className="text-xs font-mono text-surface-300 bg-surface-800 px-2 py-0.5 rounded border border-surface-700">
                          {cct || '3000K'} · {cri || '90'} CRI
                        </span>
                        <span className="text-xs text-surface-400 font-mono">
                          ({quantityRequested}× unit{quantityRequested > 1 ? 's' : ''})
                        </span>
                      </div>

                      <div className="flex items-baseline gap-2 mt-1">
                        <h4 className="text-2xl font-black text-surface-100 font-mono">
                          {currentSelectedOption.achievedLengthMm} mm
                        </h4>
                        <span className={`text-xs font-mono font-bold ${
                          currentSelectedOption.deltaMm === 0
                            ? 'text-emerald-400'
                            : currentSelectedOption.deltaMm > 0
                            ? 'text-amber-400'
                            : 'text-surface-400'
                        }`}>
                          ({currentSelectedOption.deltaMm === 0
                            ? 'Exact target length'
                            : currentSelectedOption.deltaMm > 0
                            ? `+${currentSelectedOption.deltaMm}mm over target`
                            : `${currentSelectedOption.deltaMm}mm under target`})
                        </span>
                        {quantityRequested > 1 && (
                          <span className="text-xs text-surface-400 font-mono">
                            · Total: {((currentSelectedOption.achievedLengthMm * quantityRequested) / 1000).toFixed(2)}m
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-surface-300 font-mono mt-0.5">
                        Formula: {currentSelectedOption.modules.map((m) => `${m.count}×${m.size}mm`).join(' + ')} · 2×{currentSelectedOption.endGapMm ?? endGapMm}mm ends
                        {currentSelectedOption.totalJointGapMm > 0
                          ? ` · ${currentSelectedOption.totalJointGapMm}mm joint gap (${currentSelectedOption.gapPerJointMm}mm/jt)`
                          : ' · 0mm joint gap'}
                      </p>
                      <p className="text-xs font-mono text-amber-300/90 mt-0.5">
                        Span: <span className="font-bold text-amber-200">{currentSelectedOption.minAchievableMm ?? (currentSelectedOption.moduleSumMm + currentSelectedOption.totalEndGapMm)}mm (min)</span> to <span className="font-bold text-amber-200">{currentSelectedOption.maxAchievableMm ?? (currentSelectedOption.moduleSumMm + currentSelectedOption.totalEndGapMm + currentSelectedOption.totalJointsCount * gapToleranceMm)}mm (max)</span> (0–{gapToleranceMm}mm gap limit)
                      </p>
                    </div>

                    {/* Actions: Export Spec PDF & Confirm Batch */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        onClick={() =>
                          exportSingleFixturePdf(
                            currentSelectedOption,
                            requestedLengthMm,
                            quantityRequested,
                            drawingNo,
                            cct,
                            cri,
                            stock
                          )
                        }
                        className="px-3.5 py-2.5 bg-surface-800 hover:bg-surface-700 text-amber-300 hover:text-amber-200 border border-surface-700 hover:border-amber-500/40 rounded-xl text-xs font-mono font-bold transition-all flex items-center gap-1.5"
                        title="Export Single Fixture Cut Sheet PDF"
                      >
                        <span>📄 Export Spec (PDF)</span>
                      </button>

                      <button
                        onClick={() => {
                          if (currentSelectedOption.hasEnoughStockForBatch) {
                            confirmAndDeduct(currentSelectedOption);
                          } else {
                            setShowStockModal(true);
                          }
                        }}
                        className={`px-5 py-2.5 font-black text-xs font-mono rounded-xl shadow-lg transition-all flex items-center gap-1.5 ${
                          currentSelectedOption.hasEnoughStockForBatch
                            ? 'bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-400 hover:to-emerald-500 text-surface-950 shadow-emerald-500/25 ring-1 ring-emerald-400'
                            : 'bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-surface-950 shadow-amber-500/25 ring-1 ring-amber-400'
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

                  {/* Module Breakdown Alternatives (Top choices) */}
                  {((currentSelectedOption.alternativeBreakdowns && currentSelectedOption.alternativeBreakdowns.length > 0) || customSelectedOption) && (
                    <div className="flex flex-wrap items-center gap-2 p-2.5 bg-surface-950/80 rounded-xl border border-surface-800">
                      <div className="flex items-center gap-1.5 text-surface-400 font-mono text-xs shrink-0 mr-1">
                        <span className="text-amber-400 font-bold">Combinations:</span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          onClick={() => setCustomSelectedOption(null)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold border transition-all flex items-center gap-1.5 shadow-sm ${
                            !customSelectedOption
                              ? 'bg-amber-500 text-surface-950 border-amber-400 shadow-amber-500/20'
                              : 'bg-surface-900 text-surface-300 border-surface-700 hover:border-surface-600'
                          }`}
                        >
                          <span className="text-xs px-1 py-0.2 rounded bg-surface-950/20 font-sans">Primary</span>
                          <span>
                            {result[selectedOptionId === result.atOrBelow.id ? 'atOrBelow' : selectedOptionId === result.atOrAbove.id ? 'atOrAbove' : 'closest'].modules
                              .map((m) => `${m.count}×${m.size}mm`)
                              .join(' + ')}
                          </span>
                        </button>

                        {(result[selectedOptionId === result.atOrBelow.id ? 'atOrBelow' : selectedOptionId === result.atOrAbove.id ? 'atOrAbove' : 'closest'].alternativeBreakdowns || [])
                          .slice(0, 3)
                          .map((altOpt, altIdx) => {
                            const isThisAlt = customSelectedOption?.id === altOpt.id;
                            return (
                              <button
                                key={altOpt.id || altIdx}
                                onClick={() => setCustomSelectedOption(altOpt)}
                                className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold border transition-all flex items-center gap-1.5 shadow-sm ${
                                  isThisAlt
                                    ? 'bg-amber-500 text-surface-950 border-amber-400 shadow-amber-500/20'
                                    : 'bg-surface-900 text-surface-300 border-surface-700 hover:border-surface-600'
                                }`}
                              >
                                <span className="text-xs px-1 py-0.2 rounded bg-surface-800 text-surface-400 font-sans">Alt {altIdx + 1}</span>
                                <span>{altOpt.modules.map((m) => `${m.count}×${m.size}mm`).join(' + ')}</span>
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
            </>
          ) : (
            <div className="glass-card p-12 text-center space-y-3 border-dashed border-surface-800">
              <span className="text-4xl">⚡</span>
              <h3 className="text-base font-bold text-surface-200">Enter Extrusion Length</h3>
              <p className="text-xs text-surface-400 font-mono max-w-md mx-auto">
                Type target profile millimeters on the left to immediately preview optimal LED module breakdown, gap calculations, and cut specs.
              </p>
            </div>
          )}
        </div>
      </div>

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
          <span className={`px-2 py-0.5 rounded text-xs font-bold border font-mono ${badgeStyles[badgeColor]}`}>
            {option.title}
          </span>
          <span
            className={`text-xs font-mono font-bold px-1.5 py-0.5 rounded border ${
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
        <div className="text-xs font-mono text-surface-400 mb-2.5">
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
            2×{option.endGapMm ?? 2}mm ends
          </span>
        </div>

        {/* Specs */}
        <div className="text-xs font-mono text-surface-400 bg-surface-950/60 p-2 rounded-lg border border-surface-800 space-y-1">
          <div className="flex justify-between items-center text-amber-300/90 border-b border-surface-800/80 pb-1">
            <span>Achievable Span:</span>
            <span className="font-bold text-amber-200">
              {option.minAchievableMm ?? (option.moduleSumMm + option.totalEndGapMm)}mm – {option.maxAchievableMm ?? (option.moduleSumMm + option.totalEndGapMm + option.totalJointsCount * 3)}mm
            </span>
          </div>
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
