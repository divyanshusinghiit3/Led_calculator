import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../store/useStore';
import { ALL_PROFILES, VALID_CV_VOLTAGES } from '../algorithm/driverCalculator';
import { cobOperatingCurrentMa } from '../algorithm/arrangementEngine';
import DriverFinder from './DriverFinder';
import DriverStockUpdater from './DriverStockUpdater';
import DrawingTable from './DrawingTable';
import { MAX_EXTRUSION_LENGTH_MM, isDaliDimming, DALI_FLICKER_PREFERENCE } from '../types';
import type { DimmingPreference, DriveType, FlickerPreference, LedSourceType, SelvType } from '../types';

const DIMMING_OPTIONS: DimmingPreference[] = [
  'Any control',
  'Non-Dim',
  'DALI',
  'DALI DT8',
  '1-10V',
  'Phase-cut',
  'Casambi',
];

const SELV_OPTIONS: SelvType[] = ['Any', 'SELV', 'Non-SELV'];
const FLICKER_OPTIONS: FlickerPreference[] = ['Any', 'Flicker-free', 'Flicker'];
const LED_SOURCES: LedSourceType[] = ['COB', 'BOARD', 'STRIP'];

const LOCATIONS = ['Auto', 'Integral', 'Remote'] as const;

function displayNumber(value: number): number {
  return Number(value.toPrecision(15));
}

/** Exact current to 0.01 mA; never re-snaps a COB to a driver step. */
function exactCurrentLabel(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return String(Number(value.toFixed(2)));
}

function specPowerWPerM(spec: { power: { wPerM: number | null; wPiece: number | null }; dimensions: { lengthMm: number | null } }): number {
  if (spec.power.wPerM && spec.power.wPerM > 0) return spec.power.wPerM;
  if (spec.power.wPiece && spec.dimensions.lengthMm) {
    return (spec.power.wPiece * 1000) / spec.dimensions.lengthMm;
  }
  return 0;
}

export default function DriverStudio() {
  const {
    driverLengthMm,
    setDriverLengthMm,
    quantityRequested,
    setQuantityRequested,
    driverDrawingNo,
    setDriverDrawingNo,
    inventoryFamilies,
    inventorySpecGroups,
    inventorySpecs,
    ledProfile,
    updateLedProfile,
    selectFamily,
    selectSpecGroup,
    selectProfileItem,
    setDriverLocationMode,
    runDriverCalculation,
    addCurrentToDrawingTable,
    driverResult,
    driverCalculationStatus,
    drawingFixtures,
  } = useStore();
  const [specQuery, setSpecQuery] = useState('');
  const [voltageDraft, setVoltageDraft] = useState(String(ledProfile.voltageV));
  const [isVoltageEditing, setIsVoltageEditing] = useState(false);
  const [lengthDraft, setLengthDraft] = useState(String(driverLengthMm));
  const [isLengthEditing, setIsLengthEditing] = useState(false);
  const [fixturesDraft, setFixturesDraft] = useState(String(quantityRequested));
  const [isFixturesEditing, setIsFixturesEditing] = useState(false);
  const [outputTab, setOutputTab] = useState<'matches' | 'drawing'>('matches');

  useEffect(() => {
    const state = useStore.getState();
    if (!state.driverResult && state.driverCalculationStatus === 'idle') runDriverCalculation();
  }, [runDriverCalculation]);

  useEffect(() => {
    if (!isVoltageEditing) setVoltageDraft(String(ledProfile.voltageV));
  }, [isVoltageEditing, ledProfile.voltageV]);

  useEffect(() => {
    if (!isLengthEditing) setLengthDraft(String(driverLengthMm));
  }, [driverLengthMm, isLengthEditing]);

  useEffect(() => {
    if (!isFixturesEditing) setFixturesDraft(String(quantityRequested));
  }, [isFixturesEditing, quantityRequested]);

  // Commit while the operator types, but only after a short pause. The input
  // itself stays a free-form draft, so it can be cleared and retyped without
  // being snapped back to 1 on every keystroke.
  useEffect(() => {
    if (!isLengthEditing) return;
    const parsed = Number(lengthDraft);
    if (!Number.isFinite(parsed) || parsed < 1) return;
    const next = Math.max(1, Math.min(MAX_EXTRUSION_LENGTH_MM, Math.round(parsed)));
    if (next === driverLengthMm) return;
    const timer = window.setTimeout(() => setDriverLengthMm(next), 250);
    return () => window.clearTimeout(timer);
  }, [driverLengthMm, isLengthEditing, lengthDraft, setDriverLengthMm]);

  useEffect(() => {
    if (!isFixturesEditing) return;
    const parsed = Number(fixturesDraft);
    if (!Number.isFinite(parsed) || parsed < 1) return;
    const next = Math.max(1, Math.min(100, Math.floor(parsed)));
    if (next === quantityRequested) return;
    const timer = window.setTimeout(() => setQuantityRequested(next), 250);
    return () => window.clearTimeout(timer);
  }, [fixturesDraft, isFixturesEditing, quantityRequested, setQuantityRequested]);

  const activeSpec = useMemo(
    () =>
      ledProfile.ledTypeMode === 'catalog'
        ? inventorySpecs.find(
            (spec) =>
              spec.partNumber === ledProfile.selectedSpecId ||
              spec.cctVariants.some((variant) => variant.partNumber === ledProfile.selectedSpecId)
          ) || null
        : null,
    [inventorySpecs, ledProfile.ledTypeMode, ledProfile.selectedSpecId]
  );
  const effectiveDriveType = activeSpec?.driveType || ledProfile.driveType;
  const voltageLocked = effectiveDriveType === 'CV';
  const maxVoltageV = activeSpec
    ? Math.max(activeSpec.voltage.vLo || 0, activeSpec.voltage.vHi || 0)
    : Infinity;
  const commitVoltageDraft = () => {
    if (voltageLocked) {
      setVoltageDraft(String(ledProfile.voltageV));
      setIsVoltageEditing(false);
      return;
    }
    const parsed = Number(voltageDraft);
    const nextVoltageV = Number.isFinite(parsed) && parsed > 0
      ? Math.min(parsed, maxVoltageV)
      : ledProfile.voltageV;
    const boundedVoltageV = Math.max(1, nextVoltageV);
    if (boundedVoltageV !== ledProfile.voltageV || voltageDraft !== String(boundedVoltageV)) {
      updateLedProfile({
        voltageV: boundedVoltageV,
        voltageVHi: boundedVoltageV,
        voltageOverrideV: boundedVoltageV,
      });
    }
    setVoltageDraft(String(boundedVoltageV));
    setIsVoltageEditing(false);
  };

  const activeGroup = useMemo(() => {
    if (ledProfile.ledTypeMode !== 'catalog') return null;
    if (ledProfile.selectedCatalogGroupId) {
      return inventorySpecGroups.find((group) => group.specId === ledProfile.selectedCatalogGroupId) || null;
    }
    if (ledProfile.selectedFamilyId) return null;
    const specId = activeSpec?.partNumber || ledProfile.selectedSpecId;
    return inventorySpecGroups.find(
      (group) => group.primaryPartNumber === specId || group.memberPartNumbers.includes(specId || '')
    ) || null;
  }, [activeSpec, inventorySpecGroups, ledProfile.ledTypeMode, ledProfile.selectedCatalogGroupId, ledProfile.selectedFamilyId, ledProfile.selectedSpecId]);

  const activeProtocol: DimmingPreference =
    !ledProfile.dimmingPreference || ledProfile.dimmingPreference === 'Not needed'
      ? 'Any control'
      : ledProfile.dimmingPreference;
  const daliLocked = isDaliDimming(activeProtocol);
  const flickerValue: FlickerPreference = daliLocked
    ? DALI_FLICKER_PREFERENCE
    : (ledProfile.flickerPreference || 'Any');

  const isFixedPiece = Boolean(activeSpec && activeSpec.arrangementMode === 'FIXED' && activeSpec.topology === 'single');
  const powerUnit = isFixedPiece ? 'W/pc' : 'W/m';
  const ratedPower = isFixedPiece
    ? activeSpec?.power.wPiece || activeSpec?.power.ratedPower || ledProfile.ratingValue || 45
    : activeSpec
    ? specPowerWPerM(activeSpec) || ledProfile.ratingValue || 45
    : ledProfile.ratingValue || 45;
  const datasheetPower = ratedPower;

  const typedPower =
    ledProfile.maxAllowedPower_W !== null && ledProfile.maxAllowedPower_W !== undefined
      ? ledProfile.maxAllowedPower_W
      : null;

  const activeSource = ledProfile.selectedSource || 'ALL';
  const browseSpecs = useMemo(() => {
    const query = specQuery.trim().toLowerCase();
    return inventorySpecs.filter((spec) => {
      if (activeSource !== 'ALL' && spec.source !== activeSource) return false;
      if (!query) return true;
      return `${spec.partNumber} ${spec.name} ${spec.voltage.display} ${spec.driveType}`
        .toLowerCase()
        .includes(query);
    });
  }, [inventorySpecs, activeSource, specQuery]);

  const visibleFamilies = useMemo(() => {
    const query = specQuery.trim().toLowerCase();
    return inventoryFamilies.filter((family) => {
      if (activeSource !== 'ALL' && family.source !== activeSource) return false;
      if (!query) return true;
      return `${family.familyName} ${family.subparts.map((part) => `${part.specId} ${part.partNumber}`).join(' ')}`
        .toLowerCase()
        .includes(query);
    });
  }, [inventoryFamilies, activeSource, specQuery]);

  const modularPartNumbers = useMemo(
    () => new Set(inventoryFamilies.flatMap((family) => family.subparts.flatMap((part) => [part.specId, part.partNumber]))),
    [inventoryFamilies]
  );

  const specByPartNumber = useMemo(
    () => new Map(inventorySpecs.map((spec) => [spec.partNumber, spec])),
    [inventorySpecs]
  );

  const browseGroups = useMemo(() => {
    const query = specQuery.trim().toLowerCase();
    return inventorySpecGroups.filter((group) => {
      if (activeSource !== 'ALL' && group.source !== activeSource) return false;
      if (modularPartNumbers.has(group.primaryPartNumber)) return false;
      if (!query) return true;
      const primaryName = specByPartNumber.get(group.primaryPartNumber)?.name || '';
      return `${group.specName} ${primaryName} ${group.primaryPartNumber} ${group.voltageDisplay} ${group.driveType} ${group.cctOptions.join(' ')}`
        .toLowerCase()
        .includes(query);
    });
  }, [inventorySpecGroups, activeSource, modularPartNumbers, specByPartNumber, specQuery]);

  const activeGroupOption = Boolean(activeGroup && !modularPartNumbers.has(activeGroup.primaryPartNumber));
  const activeCatalogValue = activeGroupOption && activeGroup
    ? `group:${activeGroup.specId}`
    : ledProfile.selectedFamilyId
    ? `family:${ledProfile.selectedFamilyId}`
    : '';
  const selectSource = (source: LedSourceType | 'ALL') => {
    updateLedProfile({ selectedSource: source });
    if (source === 'ALL' || activeSpec?.source === source) return;
    const first = inventorySpecs.find((spec) => spec.source === source);
    if (first) selectSpecGroup(first.partNumber);
  };

  const calc = driverResult?.calculation || null;

  const applyPower = (value: number | null) => {
    updateLedProfile({ maxAllowedPower_W: value });
  };

  const commitLengthDraft = () => {
    const parsed = Number(lengthDraft);
    const next = Number.isFinite(parsed) && parsed > 0
      ? Math.max(1, Math.min(MAX_EXTRUSION_LENGTH_MM, Math.round(parsed)))
      : driverLengthMm;
    setLengthDraft(String(next));
    if (next !== driverLengthMm) setDriverLengthMm(next);
    setIsLengthEditing(false);
  };

  const commitFixturesDraft = () => {
    const parsed = Number(fixturesDraft);
    const next = Number.isFinite(parsed) && parsed > 0
      ? Math.max(1, Math.min(100, Math.floor(parsed)))
      : quantityRequested;
    setFixturesDraft(String(next));
    if (next !== quantityRequested) setQuantityRequested(next);
    setIsFixturesEditing(false);
  };

  return (
    <div className="space-y-4">
      <div className="glass-card p-4 sm:p-5 space-y-4 border border-amber-500/20">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 pb-3 border-b border-surface-800">
          <h2 className="text-lg font-bold text-surface-100">Driver Selection</h2>
        </div>

        <DriverStockUpdater />

        {/* 1 · Drawing + Length + family */}
        <div className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-[12rem_10rem_7rem_auto] gap-3 items-end">
            <label className="block">
              <span className="text-xs uppercase tracking-wider text-surface-400 font-mono block mb-1.5">
                Drawing No.
              </span>
              <input
                type="text"
                value={driverDrawingNo}
                onChange={(e) => setDriverDrawingNo(e.target.value)}
                placeholder="e.g. 1001"
                className="w-full min-h-11 bg-surface-950 border border-surface-700 rounded-lg px-3 py-2 text-base font-mono font-bold text-emerald-300 focus:outline-none focus:border-amber-500"
              />
            </label>

            <label className="block">
              <span className="text-xs uppercase tracking-wider text-surface-400 font-mono block mb-1.5">
                LED length (mm)
              </span>
              <input
                type="number"
                min={1}
                max={MAX_EXTRUSION_LENGTH_MM}
                step={1}
                inputMode="numeric"
                value={lengthDraft}
                onFocus={(e) => {
                  setLengthDraft(String(driverLengthMm));
                  setIsLengthEditing(true);
                  e.currentTarget.select();
                }}
                onChange={(e) => {
                  setLengthDraft(e.target.value);
                  setIsLengthEditing(true);
                }}
                onBlur={commitLengthDraft}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.currentTarget.blur();
                  }
                }}
                className="w-full min-h-11 bg-surface-950 border border-surface-700 rounded-lg px-3 py-2 text-base font-mono font-bold text-amber-300 focus:outline-none focus:border-amber-500"
              />
            </label>

            <label className="block">
              <span className="text-xs uppercase tracking-wider text-surface-400 font-mono block mb-1.5">
                Fixtures
              </span>
              <input
                type="number"
                min={1}
                max={100}
                step={1}
                inputMode="numeric"
                value={fixturesDraft}
                onFocus={(e) => {
                  setFixturesDraft(String(quantityRequested));
                  setIsFixturesEditing(true);
                  e.currentTarget.select();
                }}
                onChange={(e) => {
                  setFixturesDraft(e.target.value);
                  setIsFixturesEditing(true);
                }}
                onBlur={commitFixturesDraft}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.currentTarget.blur();
                  }
                }}
                className="w-full min-h-11 bg-surface-950 border border-surface-700 rounded-lg px-3 py-2 text-base font-mono font-bold text-surface-200 focus:outline-none focus:border-amber-500"
              />
            </label>

            <button
              type="button"
              onClick={addCurrentToDrawingTable}
              disabled={!driverResult || driverCalculationStatus !== 'idle'}
              className="min-h-11 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-surface-950 text-xs sm:text-sm font-bold transition-colors justify-self-start"
              title="Save this LED + selected driver to the Drawing Manifest and deduct driver stock"
            >
              + Save to Drawing
            </button>
          </div>

          <div className="rounded-xl border border-surface-800 bg-surface-950/60 p-3 sm:p-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="text-xs uppercase tracking-wider text-surface-400 font-mono block mb-1.5">LED data</span>
                <select
                  value={ledProfile.ledTypeMode}
                  onChange={(e) => updateLedProfile({ ledTypeMode: e.target.value as 'catalog' | 'custom' })}
                  className="w-full min-h-11 bg-surface-950 border border-surface-700 rounded-lg px-3 py-2 text-sm font-mono text-surface-200 focus:outline-none focus:border-amber-500"
                >
                  <option value="catalog">Catalog / datasheet</option>
                  <option value="custom">Custom LED</option>
                </select>
              </label>

              {ledProfile.ledTypeMode === 'catalog' && (
                <label className="block">
                  <span className="text-xs uppercase tracking-wider text-surface-400 font-mono block mb-1.5">Source</span>
                  <select
                    value={activeSource}
                    onChange={(e) => selectSource(e.target.value as LedSourceType | 'ALL')}
                    className="w-full min-h-11 bg-surface-950 border border-surface-700 rounded-lg px-3 py-2 text-sm font-mono text-surface-200 focus:outline-none focus:border-amber-500"
                  >
                    <option value="ALL">All sources</option>
                    {LED_SOURCES.map((source) => <option key={source} value={source}>{source}</option>)}
                  </select>
                </label>
              )}
            </div>

            {ledProfile.ledTypeMode === 'catalog' && (
              <div className="grid grid-cols-1 lg:grid-cols-[14rem_minmax(0,1fr)_minmax(0,1fr)] gap-3">
                <label className="block">
                  <span className="text-xs uppercase tracking-wider text-surface-500 font-mono block mb-1.5">Find spec</span>
                  <input
                    type="search"
                    value={specQuery}
                    onChange={(e) => setSpecQuery(e.target.value)}
                    placeholder="Family or part #"
                    className="w-full min-h-11 bg-surface-950 border border-surface-700 rounded-lg px-3 py-2 text-sm font-mono text-surface-200 focus:outline-none focus:border-amber-500"
                  />
                </label>
                <label className="min-w-0 flex-1">
                  <span className="text-xs uppercase tracking-wider text-surface-500 font-mono block mb-1">
                    Family / series
                  </span>
                  <select
                    value={specQuery ? '' : activeCatalogValue}
                    onChange={(e) => {
                      const [kind, id] = e.target.value.split(':');
                      if (kind === 'family') selectFamily(id);
                      if (kind === 'group') {
                        const group = inventorySpecGroups.find((item) => item.specId === id);
                        if (group) selectSpecGroup(group.primaryPartNumber);
                      }
                      setSpecQuery('');
                    }}
                    className="w-full min-h-11 bg-surface-950 border border-surface-700 rounded-lg px-3 py-2 text-sm font-mono text-surface-200 focus:outline-none focus:border-amber-500"
                  >
                    <option value="">
                      {visibleFamilies.length + browseGroups.length} family / series options
                    </option>
                    {visibleFamilies.length > 0 && (
                      <optgroup label="Modular board families">
                        {visibleFamilies.map((family) => {
                          const voltages = [...new Set(family.subparts.map((part) => part.voltageV).filter((value): value is number => typeof value === 'number'))];
                          const densities = [...new Set(family.subparts.map((part) => part.wPerM).filter((value): value is number => typeof value === 'number'))];
                          const piecePowers = [...new Set(family.subparts.map((part) => part.wPiece).filter((value): value is number => typeof value === 'number'))];
                          const powerLabel = densities.length > 0
                            ? `${densities.join('/')} W/m`
                            : piecePowers.length > 0
                            ? `${piecePowers.join('/')} W/pc`
                            : 'power n/a';
                          return (
                            <option key={family.familyId} value={`family:${family.familyId}`}>
                              {family.familyName} · {voltages.join('/') || '—'}V · {powerLabel}
                            </option>
                          );
                        })}
                      </optgroup>
                    )}
                    {LED_SOURCES.map((source) => {
                      const groups = browseGroups.filter((group) => group.source === source);
                      if (groups.length === 0) return null;
                      return (
                        <optgroup key={source} label={`${source} series`}>
                          {groups.map((group) => {
                            const primaryName = specByPartNumber.get(group.primaryPartNumber)?.name || group.specName;
                            return (
                              <option key={group.specId} value={`group:${group.specId}`} title={primaryName}>
                                {primaryName} · {group.voltageDisplay} · {group.driveType}
                                {group.cctOptions.length > 1 ? ` · ${group.cctOptions.length} CCT` : ''}
                              </option>
                            );
                          })}
                        </optgroup>
                      );
                    })}
                  </select>
                </label>
                <label className="min-w-0 flex-1">
                  <span className="text-xs uppercase tracking-wider text-surface-500 font-mono block mb-1">
                    Exact spec
                  </span>
                  <select
                    value={specQuery ? '' : activeSpec?.partNumber || ''}
                    onChange={(e) => {
                      if (e.target.value) selectSpecGroup(e.target.value);
                      setSpecQuery('');
                    }}
                    className="w-full min-h-11 bg-surface-950 border border-surface-700 rounded-lg px-3 py-2 text-sm font-mono text-surface-200 focus:outline-none focus:border-amber-500"
                  >
                    <option value="">{browseSpecs.length} LED specs</option>
                    {browseSpecs.map((spec) => (
                      <option key={spec.partNumber} value={spec.partNumber} title={spec.name}>
                        {spec.partNumber} · {spec.voltage.display} · {spec.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}

            {ledProfile.ledTypeMode === 'catalog' && activeSpec && (
              <div className="rounded-lg border border-surface-700 bg-surface-950/70 px-3 py-2.5 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                  <span className="uppercase tracking-wider text-surface-500">Selected LED</span>
                  <strong className="text-amber-300">{activeSpec.partNumber}</strong>
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-bold">
                    {activeSpec.voltage.display}
                  </span>
                  <span className="text-surface-400">
                    {activeSpec.driveType} · {ratedPower} {powerUnit}
                    {activeSpec.operatingCurrent_mA
                      ? ` · ${
                          activeSpec.source === 'COB' && activeSpec.power.wPiece
                            ? exactCurrentLabel(cobOperatingCurrentMa(activeSpec.power.wPiece, activeSpec.voltage.vLo || activeSpec.voltage.vHi || 0))
                            : activeSpec.operatingCurrent_mA
                        } mA operating`
                      : ''}
                  </span>
                </div>
                <p className="text-xs text-surface-300 break-words" title={activeSpec.name}>
                  {activeSpec.name}
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block">
                <span className="text-xs uppercase tracking-wider text-surface-400 font-mono block mb-1.5">Voltage (V)</span>
                <input
                  type="number"
                  min={1}
                  max={Number.isFinite(maxVoltageV) ? maxVoltageV : undefined}
                  step="any"
                  inputMode="decimal"
                  value={voltageDraft}
                  placeholder={activeSpec ? String(activeSpec.voltage.vLo) : undefined}
                  readOnly={voltageLocked}
                  title={voltageLocked ? 'CV voltage is fixed by the LED profile' : activeSpec ? `Editable operating voltage · datasheet ${activeSpec.voltage.display}` : 'Editable operating voltage'}
                  onFocus={() => {
                    if (voltageLocked) return;
                    setVoltageDraft(String(ledProfile.voltageV));
                    setIsVoltageEditing(true);
                  }}
                  onChange={(e) => {
                    if (voltageLocked) return;
                    setVoltageDraft(e.target.value);
                  }}
                  onBlur={commitVoltageDraft}
                  onKeyDown={(e) => {
                    if (voltageLocked) return;
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      e.currentTarget.blur();
                    }
                  }}
                  className="w-full min-h-11 bg-surface-950 border border-surface-700 rounded-lg px-3 py-2 text-base font-mono font-bold text-amber-300 focus:outline-none focus:border-amber-500 read-only:text-surface-200 read-only:border-surface-800 read-only:cursor-not-allowed"
                />
              </label>

              <label className="block">
                <span className="text-xs uppercase tracking-wider text-surface-400 font-mono block mb-1.5">Drive type</span>
                <select
                  value={effectiveDriveType}
                  disabled={ledProfile.ledTypeMode === 'catalog'}
                  onChange={(e) => {
                    const driveType = e.target.value as DriveType;
                    updateLedProfile({
                      driveType,
                      ...(driveType === 'CV'
                        ? {
                            maxAllowedPower_W: null,
                            ...(!VALID_CV_VOLTAGES.includes(ledProfile.voltageV)
                              ? { voltageV: 24, voltageVHi: 24 }
                              : {}),
                          }
                        : {}),
                    });
                  }}
                  className="w-full min-h-11 bg-surface-950 border border-surface-700 rounded-lg px-3 py-2 text-base font-mono font-bold text-surface-200 disabled:text-surface-200 focus:outline-none focus:border-amber-500"
                >
                  {(['CC', 'CV'] as DriveType[]).map((driveType) => (
                    <option key={driveType} value={driveType}>{driveType}</option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="text-xs uppercase tracking-wider text-surface-400 font-mono block mb-1.5">Rated power ({powerUnit})</span>
                <input
                  type="number"
                  min={1}
                  step="0.5"
                  value={activeSpec ? ratedPower : ledProfile.ratingValue}
                  readOnly={ledProfile.ledTypeMode === 'catalog' || effectiveDriveType === 'CV'}
                  onChange={(e) => {
                    const value = Number(e.target.value);
                    if (!Number.isFinite(value) || value <= 0) return;
                    updateLedProfile({
                      ratingValue: value,
                      powerDensityWm: value,
                      driveLevel: value,
                      maxAllowedPower_W: null,
                    });
                  }}
                  className="w-full min-h-11 bg-surface-950 border border-surface-700 rounded-lg px-3 py-2 text-base font-mono font-bold text-amber-300 read-only:text-surface-200 focus:outline-none focus:border-amber-500"
                />
              </label>
            </div>
          </div>
        </div>

        {calc && (
          <div className="rounded-xl border border-amber-500/25 bg-surface-950/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-800 pb-2">
              <h3 className="text-sm font-bold text-surface-200">Live sizing</h3>
              <span className="text-xs font-mono text-surface-400">
                {calc.lengthMm} mm ({calc.lengthM.toFixed(3)} m) · {calc.voltageV} V · {effectiveDriveType}
              </span>
            </div>

            {(() => {
              const pCalc = calc.calculatedPower_W ?? calc.totalPower_W;
              const pDesign = calc.designPower_W ?? calc.totalPower_W;
              const exactI = calc.exactCurrent_mA ?? calc.totalCurrent_mA;
              const isCv = effectiveDriveType === 'CV';
              const isCapped = calc.driveReductionPercent !== null && calc.driveReductionPercent !== undefined;

              return (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 font-mono">
                    <div className="p-3 rounded-lg bg-surface-900/70 border border-amber-500/30 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs uppercase text-surface-400">
                        <span>LED power</span>
                        {!isCv && typedPower !== null && (
                          <button
                            type="button"
                            onClick={() => applyPower(null)}
                            className="text-xs text-amber-400 hover:underline normal-case"
                          >
                            Datasheet
                          </button>
                        )}
                      </div>
                      {isCv ? (
                        <div className="flex items-baseline gap-2">
                          <span className="text-3xl font-black text-amber-300">
                            {displayNumber(Number(datasheetPower.toFixed(2)))}
                          </span>
                          <span className="text-xs text-surface-400">{powerUnit}</span>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-2">
                            <input
                              type="number"
                              min={1}
                              step={0.5}
                              value={typedPower ?? ''}
                              placeholder={String(datasheetPower)}
                              onChange={(e) => {
                                const raw = e.target.value;
                                const val = Number(raw);
                                applyPower(raw === '' || !Number.isFinite(val) || val <= 0 ? null : val);
                              }}
                              className="w-full min-w-0 px-2 py-1 bg-surface-950 border border-amber-500/50 rounded text-amber-300 font-black text-xl focus:outline-none focus:border-amber-500"
                            />
                            <span className="text-xs text-surface-400">{powerUnit}</span>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {[1, 0.9, 0.75, 0.5].map((factor) => {
                              const value = datasheetPower * factor;
                              const isOn = typedPower !== null && Math.abs(typedPower - value) < 0.05;
                              return (
                                <button
                                  key={factor}
                                  type="button"
                                  onClick={() => applyPower(value)}
                                  className={`px-2 py-1 rounded text-xs font-bold border ${
                                    isOn
                                      ? 'bg-amber-500 text-surface-950 border-amber-400'
                                      : 'bg-surface-950 text-surface-400 border-surface-800 hover:border-surface-500'
                                  }`}
                                >
                                  {Math.round(factor * 100)}%
                                </button>
                              );
                            })}
                          </div>
                        </>
                      )}
                    </div>

                    <div className="p-3 rounded-lg bg-surface-900/70 border border-amber-500/30 space-y-2">
                      <span className="text-xs uppercase text-surface-400">
                        {effectiveDriveType === 'CV' ? 'Load current' : 'Current needed'}
                      </span>
                      <div className="text-3xl font-black text-amber-300" title={`${exactI} mA exact`}>
                        {exactCurrentLabel(exactI)} <span className="text-sm font-normal text-surface-400">mA</span>
                      </div>
                      {(activeSpec?.source === 'COB' || ledProfile.selectedSource === 'COB') && (
                        <p className="text-[11px] font-mono text-surface-400">
                          COB exact current = (W ÷ V) × 0.85 · setpoint follows the driver grid
                        </p>
                      )}
                    </div>

                    <div className="p-3 rounded-lg bg-surface-900/70 border border-emerald-500/30 space-y-2">
                      <span className="text-xs uppercase text-surface-400">Fixture load</span>
                      <div className="text-3xl font-black text-emerald-300">
                        {displayNumber(Number(pDesign.toFixed(2)))} <span className="text-sm font-normal text-surface-400">W</span>
                      </div>
                    </div>
                  </div>

                  {isCapped && (
                    <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-mono text-amber-200">
                      Power cap warning: LED will be driven at {calc.driveReductionPercent!.toFixed(1)}% (
                      {displayNumber(Number(pDesign.toFixed(2)))} W of {displayNumber(Number(pCalc.toFixed(2)))} W calculated).
                    </p>
                  )}

                  {typedPower !== null && typedPower > datasheetPower + 0.05 && (
                    <p className="text-xs font-mono text-amber-300">
                      Datasheet limit {displayNumber(datasheetPower)} {powerUnit} applied.
                    </p>
                  )}
                </>
              );
            })()}
          </div>
        )}

        <div className="pt-4 border-t border-surface-800/70 space-y-3">
          <h3 className="text-sm font-bold text-surface-200">Driver filters</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <label className="block">
                <span className="text-xs uppercase tracking-wider text-surface-400 font-mono block mb-1.5">Control protocol</span>
                <select
                  value={activeProtocol}
                  onChange={(e) => updateLedProfile({ dimmingPreference: e.target.value as DimmingPreference })}
                  className="w-full min-h-11 bg-surface-950 border border-surface-700 rounded-lg px-3 py-2 text-sm font-mono text-surface-200 focus:outline-none focus:border-amber-500"
                >
                  {DIMMING_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
              </label>
            </div>

            <label className="block">
              <span className="text-xs uppercase tracking-wider text-surface-400 font-mono block mb-1.5">SELV</span>
              <select
                value={ledProfile.selv || 'SELV'}
                onChange={(e) => updateLedProfile({ selv: e.target.value as SelvType })}
                className="w-full min-h-11 bg-surface-950 border border-surface-700 rounded-lg px-3 py-2 text-sm font-mono text-surface-200 focus:outline-none focus:border-amber-500"
              >
                {SELV_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
              </select>
            </label>

            <label className="block">
              <span className="text-xs uppercase tracking-wider text-surface-400 font-mono block mb-1.5">Stock</span>
              <select
                value={ledProfile.inStockOnly ? 'in-stock' : 'all'}
                onChange={(e) => updateLedProfile({ inStockOnly: e.target.value === 'in-stock' })}
                className="w-full min-h-11 bg-surface-950 border border-surface-700 rounded-lg px-3 py-2 text-sm font-mono text-surface-200 focus:outline-none focus:border-amber-500"
              >
                <option value="in-stock">In stock</option>
                <option value="all">Including out of stock</option>
              </select>
            </label>

            <label className="block">
              <span className="text-xs uppercase tracking-wider text-surface-400 font-mono block mb-1.5">Flicker</span>
              <select
                value={flickerValue}
                disabled={daliLocked}
                onChange={(e) => {
                  if (daliLocked) return;
                  updateLedProfile({ flickerPreference: e.target.value as FlickerPreference });
                }}
                title={daliLocked ? 'DALI / DALI DT8 is always flicker-free' : undefined}
                className="w-full min-h-11 bg-surface-950 border border-surface-700 rounded-lg px-3 py-2 text-sm font-mono text-surface-200 disabled:text-surface-400 disabled:border-surface-800 focus:outline-none focus:border-amber-500"
              >
                {FLICKER_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
              </select>
              {daliLocked && (
                <span className="mt-1 block text-[11px] font-mono text-emerald-300/90">
                  DALI / DALI DT8 → flicker-free locked
                </span>
              )}
            </label>


            <label className="block">
              <span className="text-xs uppercase tracking-wider text-surface-400 font-mono block mb-1.5">Mounting location</span>
              <select
                value={ledProfile.driverLocation || 'Auto'}
                onChange={(e) => setDriverLocationMode(e.target.value as typeof LOCATIONS[number])}
                className="w-full min-h-11 bg-surface-950 border border-surface-700 rounded-lg px-3 py-2 text-sm font-mono text-surface-200 focus:outline-none focus:border-amber-500"
              >
                <option value="Auto">Auto{driverResult?.effectiveLocation ? ` → ${driverResult.effectiveLocation}` : ''}</option>
                <option value="Integral">Integral — must fit profile</option>
                <option value="Remote">Remote — size not checked</option>
              </select>
            </label>

            <label className="block sm:col-span-2 lg:col-span-3">
              <span className="text-xs uppercase tracking-wider text-surface-400 font-mono block mb-1.5">Cavity profile</span>
              <select
                value={ledProfile.selectedProfileId || ''}
                onChange={(e) => {
                  const prof = ALL_PROFILES.find((p) => p.name === e.target.value);
                  if (prof) selectProfileItem(prof);
                }}
                className="w-full min-h-11 bg-surface-950 border border-surface-700 rounded-lg px-3 py-2 text-sm font-mono text-surface-200 focus:outline-none focus:border-amber-500"
              >
                {ALL_PROFILES.map((profile) => (
                  <option key={profile.name} value={profile.name}>
                    {profile.name}{profile.space ? ` · ${profile.spaceRaw}` : profile.bodySpaceRaw ? ` · body/cutout ${profile.bodySpaceRaw}` : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {driverResult && (
            <p className="text-xs font-mono text-surface-400">
              {driverResult.sizeChecked
                ? `Profile fit active: ${driverResult.effectiveSpace?.join(' × ') ?? '—'} mm${driverResult.activeClearanceMm > 0 ? ` (−${driverResult.activeClearanceMm} mm clearance)` : ''}`
                : driverResult.sizeNotCheckedReason || 'Size not checked'}
            </p>
          )}
        </div>

      </div>

      <div className="flex flex-wrap gap-1.5 rounded-xl border border-surface-800 bg-surface-950/70 p-1">
        <button
          type="button"
          onClick={() => setOutputTab('matches')}
          className={`px-3 py-2 rounded-lg text-xs font-bold transition-colors ${
            outputTab === 'matches'
              ? 'bg-amber-500 text-surface-950'
              : 'text-surface-300 hover:text-surface-100 hover:bg-surface-800'
          }`}
        >
          Driver matches
          <span className={`ml-1.5 font-mono ${outputTab === 'matches' ? 'text-surface-950/70' : 'text-surface-500'}`}>
            {driverResult?.feasibleDrivers.length ?? 0}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setOutputTab('drawing')}
          className={`px-3 py-2 rounded-lg text-xs font-bold transition-colors ${
            outputTab === 'drawing'
              ? 'bg-amber-500 text-surface-950'
              : 'text-surface-300 hover:text-surface-100 hover:bg-surface-800'
          }`}
        >
          Drawing &amp; dispatch
          <span className={`ml-1.5 font-mono ${outputTab === 'drawing' ? 'text-surface-950/70' : 'text-surface-500'}`}>
            {drawingFixtures.filter((fixture) => fixture.source !== 'led' && !fixture.sessionLogId).length}
          </span>
        </button>
      </div>

      {outputTab === 'drawing' ? <DrawingTable /> : <DriverFinder />}

      {/* Bottom action bar: save/dispatch without scrolling back to the top. */}
      <div className="sticky bottom-2 z-20 mt-2 flex flex-col gap-2 rounded-xl border border-emerald-500/30 bg-surface-950/95 p-2.5 shadow-lg shadow-black/30 backdrop-blur sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[11px] font-mono text-surface-400">
          {outputTab === 'drawing'
            ? 'Save the current run again or dispatch the saved drawing.'
            : 'Driver selected — save this run to the Drawing & dispatch tab.'}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={addCurrentToDrawingTable}
            disabled={!driverResult || driverCalculationStatus !== 'idle'}
            className="min-h-10 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-surface-950 text-xs sm:text-sm font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            title="Save this LED + selected driver to the Drawing Manifest and deduct driver stock"
          >
            + Save to Drawing
          </button>
          {outputTab === 'matches' && (
            <button
              type="button"
              onClick={() => setOutputTab('drawing')}
              className="min-h-10 px-3 rounded-lg border border-surface-700 text-surface-200 hover:bg-surface-800 text-xs font-bold transition-colors"
            >
              Drawing &amp; dispatch ({drawingFixtures.filter((fixture) => fixture.source !== 'led' && !fixture.sessionLogId).length})
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
