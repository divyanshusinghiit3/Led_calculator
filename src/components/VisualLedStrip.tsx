import React, { memo } from 'react';
import type { FixtureOption, ModuleSize } from '../types';

interface VisualLedStripProps {
  option: FixtureOption;
  showDetails?: boolean;
  className?: string;
}

export const VisualLedStrip: React.FC<VisualLedStripProps> = memo(({
  option,
  showDetails = true,
  className = '',
}) => {
  const {
    modules,
    totalJointsCount,
    achievedLengthMm,
    requestedLengthMm,
    gapPerJointMm,
    totalJointGapMm,
    endGapMm = 2,
  } = option;

  // Flatten modules into individual items
  const flattenedModules: ModuleSize[] = [];
  for (const mod of modules) {
    for (let i = 0; i < mod.count; i++) {
      flattenedModules.push(mod.size);
    }
  }

  const moduleSum = option.moduleSumMm;
  const isDense = flattenedModules.length > 25;
  const minModuleWidth = flattenedModules.length > 50 ? '20px' : flattenedModules.length > 25 ? '28px' : '36px';

  return (
    <div className={`space-y-2.5 ${className}`}>
      {/* Strip Track Container */}
      <div className="relative p-3 bg-surface-950/95 rounded-xl border border-surface-800 shadow-inner overflow-hidden">
        {/* Track Guide Lines */}
        <div className="absolute inset-x-0 top-2 h-0.5 bg-amber-500/15" />
        <div className="absolute inset-x-0 bottom-2 h-0.5 bg-amber-500/15" />

        {/* Scaled LED Track with Smooth Horizontal Scroll for Long Runs */}
        <div className="relative flex items-center h-14 w-full rounded-lg bg-surface-900 overflow-x-auto overflow-y-hidden border border-amber-500/30 shadow-md">
          {/* 1. Left End Gap (2mm) */}
          {endGapMm > 0 && (
            <div
              className="relative h-full flex flex-col items-center justify-center bg-amber-500/15 border-r border-dashed border-amber-400/70 px-1.5 shrink-0"
              style={{ width: '38px' }}
              title={`Left End Gap: ${endGapMm}mm`}
            >
              <span className="text-xs font-mono font-bold text-amber-300 uppercase leading-none">
                {endGapMm}mm
              </span>
              <span className="text-xs text-surface-400 font-mono mt-0.5">End</span>
            </div>
          )}

          {/* 2. Scaled LED Modules Container */}
          <div className="relative flex items-center h-full flex-1">
            {flattenedModules.map((size, idx) => {
              const widthPct = (size / Math.max(1, moduleSum)) * 100;
              const hasRightJoint = idx < flattenedModules.length - 1;
              const dotCount = isDense
                ? Math.min(3, Math.max(1, Math.floor(size / 300)))
                : Math.min(16, Math.max(2, Math.floor(size / 70)));

              return (
                <React.Fragment key={`${size}-${idx}`}>
                  {/* Module Block */}
                  <div
                    className="relative h-full flex flex-col justify-between p-1 bg-gradient-to-b from-surface-800 via-surface-850 to-surface-900 border-r border-surface-700/50 group transition-all shrink-0"
                    style={{ width: `${widthPct}%`, minWidth: minModuleWidth }}
                  >
                    {/* Copper trace top */}
                    <div className="w-full h-0.5 bg-amber-600/40 rounded-full" />

                    {/* LED Emitter Dots Row */}
                    <div className="flex items-center justify-around w-full px-1 my-auto">
                      {Array.from({ length: dotCount }).map((_, dIdx) => (
                        <div
                          key={dIdx}
                          className="w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full bg-gradient-to-br from-amber-300 via-yellow-400 to-amber-500 shadow-glow-amber transition-transform group-hover:scale-110"
                        />
                      ))}
                    </div>

                    {/* Module Size Label */}
                    <div className="flex items-center justify-center sm:justify-between w-full text-xs font-mono font-bold text-amber-200/90 truncate px-0.5">
                      <span>{widthPct < 10 && !isDense ? `${size}` : `${size}mm`}</span>
                      {widthPct > 22 && !isDense && (
                        <span className="text-xs text-surface-400 font-normal">
                          M{idx + 1}
                        </span>
                      )}
                    </div>

                    {/* Copper trace bottom */}
                    <div className="w-full h-0.5 bg-amber-600/40 rounded-full" />
                  </div>

                  {/* Physical Joint & Gap Line between modules */}
                  {hasRightJoint && (
                    <div
                      className="relative flex items-center justify-center h-full bg-amber-500/20 border-x border-amber-400/60 shrink-0"
                      style={{
                        width: totalJointGapMm > 0 ? `${Math.max(5, gapPerJointMm * 3.5)}px` : '2px',
                      }}
                      title={`Joint #${idx + 1}: ${gapPerJointMm > 0 ? `${gapPerJointMm}mm` : '0mm'}`}
                    >
                      {gapPerJointMm > 0 && (
                        <div className="w-full h-full bg-amber-400/30 animate-pulse" />
                      )}
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>

          {/* 3. Right End Gap (2mm) */}
          {endGapMm > 0 && (
            <div
              className="relative h-full flex flex-col items-center justify-center bg-amber-500/15 border-l border-dashed border-amber-400/70 px-1.5 shrink-0"
              style={{ width: '38px' }}
              title={`Right End Gap: ${endGapMm}mm`}
            >
              <span className="text-xs font-mono font-bold text-amber-300 uppercase leading-none">
                {endGapMm}mm
              </span>
              <span className="text-xs text-surface-400 font-mono mt-0.5">End</span>
            </div>
          )}
        </div>

        {/* Clean Dimension Notes */}
        {showDetails && (
          <div className="flex flex-wrap items-center justify-between text-xs font-mono pt-2 px-0.5 text-surface-400 gap-2">
            <div className="flex items-center gap-2">
              <span className="text-surface-200 font-bold">
                Total: {achievedLengthMm}mm
              </span>
              {achievedLengthMm !== requestedLengthMm && (
                <span className="text-amber-400 text-xs">
                  ({achievedLengthMm > requestedLengthMm ? '+' : ''}
                  {achievedLengthMm - requestedLengthMm}mm vs {requestedLengthMm}mm target)
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 text-xs">
              <span className="text-amber-300">
                End Gaps: 2×{endGapMm}mm
              </span>
              <span>•</span>
              <span>
                Modules: {moduleSum}mm ({flattenedModules.length} pcs)
              </span>
              {totalJointsCount > 0 && (
                <>
                  <span>•</span>
                  <span className={totalJointGapMm > 0 ? 'text-amber-400' : 'text-surface-400'}>
                    Joints: {totalJointGapMm > 0 ? `${totalJointGapMm}mm (${gapPerJointMm}mm/jt)` : '0mm'}
                  </span>
                </>
              )}
              {option.minAchievableMm !== undefined && option.maxAchievableMm !== undefined && (
                <>
                  <span>•</span>
                  <span className="text-amber-300 font-semibold">
                    Span: {option.minAchievableMm}mm (min) – {option.maxAchievableMm}mm (max)
                  </span>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
