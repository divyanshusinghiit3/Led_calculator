import { useState, useMemo } from 'react';
import { useStore } from '../store/useStore';
import type {
  DriveType,
  DriverLocationMode,
} from '../types';
import { LOAD_CC_MAX, LOAD_CV_MAX } from '../types';
import { ALL_PROFILES, VALID_CV_VOLTAGES } from '../algorithm/driverCalculator';

function displayNumber(value: number): number {
  return Number(value.toPrecision(15));
}

export default function LedProfileInput() {
  const {
    ledProfile,
    updateLedProfile,
    selectProfileItem,
    selectSpecGroup,
    setDriverLocationMode,
    savedProfiles,
    saveCurrentProfile,
    loadProfile,
    deleteProfile,
    driverResult,
    calculationResult,
    selectedOptionId,
    requestedLengthMm,
    inventorySpecs,
    inventoryFamilies,
    activeArrangement,
  } = useStore();

  const [isSaving, setIsSaving] = useState(false);
  const [profileNameInput, setProfileNameInput] = useState('');

  // LED catalog browser: source / text filters
  const [specSearch, setSpecSearch] = useState('');
  const [specSource, setSpecSource] = useState<string>('ALL');

  // Profile Extrusion Search and Filter States
  const [profileSearch, setProfileSearch] = useState('');
  const [profileCategoryFilter, setProfileCategoryFilter] = useState<string>('ALL');

  // Profile Categories
  const profileCategories = useMemo(() => {
    const set = new Set<string>();
    ALL_PROFILES.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return Array.from(set).sort();
  }, []);

  // Filtered Profiles
  const filteredProfiles = useMemo(() => {
    return ALL_PROFILES.filter((prof) => {
      if (profileCategoryFilter !== 'ALL' && prof.category !== profileCategoryFilter) return false;
      if (profileSearch.trim()) {
        const q = profileSearch.toLowerCase();
        const matchesName = prof.name.toLowerCase().includes(q);
        const matchesCat = prof.category.toLowerCase().includes(q);
        const matchesSpace = (prof.spaceRaw || '').toLowerCase().includes(q);
        return matchesName || matchesCat || matchesSpace;
      }
      return true;
    });
  }, [profileSearch, profileCategoryFilter]);

  // Active spec and family
  const activeSpec = useMemo(() => {
    const id = ledProfile.selectedSpecId || ledProfile.selectedLedId;
    return inventorySpecs.find((spec) =>
      spec.partNumber === id || spec.cctVariants.some((variant) => variant.partNumber === id)
    ) || null;
  }, [inventorySpecs, ledProfile.selectedSpecId, ledProfile.selectedLedId]);

  const activeFamily = useMemo(() => {
    if (ledProfile.selectedFamilyId) {
      return inventoryFamilies.find((f) => f.familyId === ledProfile.selectedFamilyId) || null;
    }
    if (activeSpec) {
      return inventoryFamilies.find((f) =>
        f.subparts.some((sp) => sp.specId === activeSpec.partNumber || sp.partNumber === activeSpec.partNumber)
      ) || null;
    }
    return null;
  }, [inventoryFamilies, ledProfile.selectedFamilyId, activeSpec]);

  // CCT Availability check (T8)
  const handleSaveProfile = () => {
    const profName = ledProfile.selectedProfileId || 'Profile';
    const ledName = ledProfile.selectedSpecId || ledProfile.selectedLedId || 'CustomLED';
    const name = profileNameInput.trim() || `${profName} / ${ledName} / ${requestedLengthMm} mm`;
    saveCurrentProfile(name);
    setIsSaving(false);
  };

  const selectedProfile = ledProfile.selectedProfile;
  const effectiveLocation = driverResult?.effectiveLocation || 'unknown';
  const trace = activeArrangement?.calculationTrace;
  const cobCurrent = trace?.cobCurrent ?? null;
  const isCatalog = ledProfile.ledTypeMode === 'catalog';
  const effectiveDriveType = activeSpec?.driveType || ledProfile.driveType;
  const cvVoltageLocked = effectiveDriveType === 'CV';
  const specPieceLenMm =
    activeSpec?.dimensions.lengthMm && activeSpec.dimensions.lengthMm > 0
      ? activeSpec.dimensions.lengthMm
      : null;
  const catalogWPerM = activeSpec
    ? activeSpec.power.powerBasis === 'per_m'
      ? activeSpec.power.wPerM || 20
      : activeSpec.power.wPerM && activeSpec.power.wPerM > 0
      ? activeSpec.power.wPerM
      : activeSpec.power.wPiece && specPieceLenMm
      ? (activeSpec.power.wPiece * 1000) / specPieceLenMm
      : activeSpec.power.wPiece || 20 // per-piece without length (COB): show the piece rating
    : 20;
  const ratedMaxW = isCatalog ? catalogWPerM : ledProfile.ratingValue || 20.0;

  // ── Spec browser: source → voltage → spec ──────────────────────────
  const specSources = useMemo(() => {
    const set = new Set<string>();
    inventorySpecs.forEach((s) => set.add(s.source));
    return Array.from(set);
  }, [inventorySpecs]);

  const browseSpecs = useMemo(() => {
    const q = specSearch.trim().toLowerCase();
    return inventorySpecs.filter((s) => {
      if (specSource !== 'ALL' && s.source !== specSource) return false;
      if (q) {
        const hay = `${s.partNumber} ${s.name} ${s.voltage.display} ${s.driveType}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [inventorySpecs, specSource, specSearch]);

  // ── Sizing lengths: LED board sum vs full fixture (gaps included) ──
  const targetOption = useMemo(() => {
    if (!calculationResult) return null;
    if (selectedOptionId === calculationResult.atOrBelow.id) return calculationResult.atOrBelow;
    if (selectedOptionId === calculationResult.atOrAbove.id) return calculationResult.atOrAbove;
    return calculationResult.closest;
  }, [calculationResult, selectedOptionId]);

  const ledLengthMm = targetOption?.moduleSumMm ?? activeArrangement?.achievedLengthMm ?? 0;
  const fixtureLengthMm = targetOption?.achievedLengthMm ?? driverResult?.fixtureLengthMm ?? 0;
  const isFixtureBasis = ledProfile.lengthBasis === 'fixture';

  const calc = driverResult?.calculation ?? null;
  // The current/power figures belong to the engine's electrical length (for
  // FIXED COBs the 1 m reference; for boards the requested length), never the
  // extrusion length or the BOM overrun.
  const electricalLengthMm = calc?.lengthMm || activeArrangement?.achievedLengthMm || (isFixtureBasis ? fixtureLengthMm : ledLengthMm);
  const electricalLengthM = electricalLengthMm / 1000;
  const voltageV = calc?.voltageV ?? ledProfile.voltageV;
  const totalPower_W = calc?.totalPower_W ?? 0;
  const totalCurrent_mA = calc?.exactCurrent_mA ?? calc?.totalCurrent_mA ?? 0;
  const currentDisplay_mA = Number(totalCurrent_mA.toFixed(2));
  const currentPerMeter_mA = electricalLengthM > 0 ? totalCurrent_mA / electricalLengthM : 0;
  const loadCapPercent = calc?.maxLoadingPercent ?? (effectiveDriveType === 'CV' ? LOAD_CV_MAX : LOAD_CC_MAX);
  const minRating_W = calc?.minDriverRating_W ?? (totalPower_W / (loadCapPercent / 100));
  const loadCapCeiling = effectiveDriveType === 'CV' ? LOAD_CV_MAX : LOAD_CC_MAX;
  const appliedDensityWm = electricalLengthM > 0 ? totalPower_W / electricalLengthM : 0;
  const isPowerClamped =
    !!ledProfile.maxAllowedPower_W && ledProfile.maxAllowedPower_W >= ratedMaxW - 0.05;
  const densityPresets = [50, 75, 90, 100].map((pct) => (ratedMaxW * pct) / 100);

  // COB LEDs are locked to their datasheet voltage (36 V standard, with any
  // genuine master-sheet exception such as IS-CB-0068 at 45.2 V preserved).
  const isCob = activeSpec?.source === 'COB';
  const maxCobVoltageV = Math.max(activeSpec?.voltage.vLo || 0, activeSpec?.voltage.vHi || 0) || 36;
  const maxVoltageV = isCob ? maxCobVoltageV : null;

  const voltagePresets = useMemo(() => {
    const base = effectiveDriveType === 'CV' ? [12, 24, 48] : [24, 36, 39, 48];
    const current = ledProfile.voltageV || 0;
    const all = Array.from(new Set([...base, current])).filter((v) => v > 0);
    // Cap CC presets at the COB datasheet ceiling when a COB is selected.
    const filtered = maxVoltageV != null && effectiveDriveType === 'CC'
      ? all.filter((v) => v <= maxVoltageV + 0.001)
      : all;
    return filtered.sort((a, b) => a - b);
  }, [effectiveDriveType, ledProfile.voltageV, maxVoltageV]);

  const selectSpec = (partNumber: string) => {
    selectSpecGroup(partNumber);
    setSpecSearch('');
  };

  return (
    <div className="bg-surface-900 border border-surface-800 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xl">
      {/* Header: Title, Preset Load & Save */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-surface-800">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xl">⚙️</span>
            <h2 className="text-base font-bold text-white tracking-wide">
              Fixture Studio & Driver Finder (v5)
            </h2>
          </div>
          <p className="text-xs text-surface-400 font-mono mt-0.5">
            Profile, LED spec and driver limits — matching is automatic.
          </p>
        </div>

        {/* Save / Load Profiles */}
        <div className="flex flex-wrap items-center gap-2">
          {savedProfiles.length > 0 && (
            <div className="flex items-center gap-1.5">
              <select
                value=""
                onChange={(e) => {
                  const match = savedProfiles.find((p) => p.id === e.target.value);
                  if (match) loadProfile(match);
                }}
                className="px-2.5 py-1 bg-surface-950 border border-surface-700 rounded-lg text-xs font-mono text-amber-300 focus:outline-none focus:border-amber-500"
              >
                <option value="">Load saved setup...</option>
                {savedProfiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              {savedProfiles.some((p) => p.name === ledProfile.name) && (
                <button
                  type="button"
                  onClick={() => {
                    const match = savedProfiles.find((p) => p.name === ledProfile.name);
                    if (match) deleteProfile(match.id);
                  }}
                  className="p-1 text-surface-500 hover:text-rose-400 text-xs font-mono transition-colors"
                  title="Delete current saved profile"
                >
                  🗑️
                </button>
              )}
            </div>
          )}

          {!isSaving ? (
            <button
              type="button"
              onClick={() => {
                const profName = ledProfile.selectedProfileId || 'Profile';
                const ledName = ledProfile.selectedSpecId || 'LED';
                setProfileNameInput(`${profName} / ${ledName} / ${requestedLengthMm} mm`);
                setIsSaving(true);
              }}
              className="px-2.5 py-1 text-xs font-mono text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 rounded-lg transition-all"
            >
              💾 Save Setup
            </button>
          ) : (
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={profileNameInput}
                onChange={(e) => setProfileNameInput(e.target.value)}
                placeholder="Profile setup name..."
                className="w-44 px-2 py-0.5 bg-surface-950 border border-amber-500 text-xs text-amber-300 rounded font-mono focus:outline-none"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveProfile();
                  if (e.key === 'Escape') setIsSaving(false);
                }}
              />
              <button
                type="button"
                onClick={handleSaveProfile}
                className="px-2 py-0.5 bg-amber-500 text-surface-950 text-xs font-bold rounded"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setIsSaving(false)}
                className="px-1.5 py-0.5 text-surface-400 hover:text-surface-200 text-xs"
              >
                ✕
              </button>
            </div>
          )}
        </div>
      </div>

      {/* SECTION 1: Extrusion Profile Selector */}
      <div className="p-3.5 bg-surface-950/80 rounded-xl border border-surface-800 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-amber-400 font-bold text-xs uppercase tracking-wide">
              1. Profile Extrusion (Cavity & Placement)
            </span>
            {selectedProfile && (
              <span className="px-2 py-0.2 rounded text-xs font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                {selectedProfile.name}
              </span>
            )}
          </div>

          {/* Driver Location Override Control */}
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-surface-400 font-mono">Driver Location:</span>
            <div className="inline-flex rounded-lg p-0.5 bg-surface-900 border border-surface-700">
              {(['Auto', 'Integral', 'Remote'] as DriverLocationMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setDriverLocationMode(mode)}
                  className={`px-2.5 py-0.5 rounded text-xs font-mono font-bold transition-all ${
                    ledProfile.driverLocation === mode
                      ? 'bg-amber-500 text-surface-950 shadow-sm'
                      : 'text-surface-400 hover:text-surface-200'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Profile Search & Filters (Interactive Combobox & Chips, NO SELECT) */}
        <div className="space-y-2">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <input
                type="text"
                value={profileSearch}
                onChange={(e) => setProfileSearch(e.target.value)}
                placeholder="Type extrusion name to search (e.g. LPL2, FB, TPL, Nova)..."
                className="w-full px-2.5 py-1.5 bg-surface-900 border border-surface-700 rounded-lg text-xs font-mono text-surface-200 placeholder-surface-500 focus:outline-none focus:border-amber-500"
              />
            </div>

            {/* Quick Category Chips */}
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setProfileCategoryFilter('ALL')}
                className={`px-2 py-1 rounded text-xs font-mono font-bold border transition-all ${
                  profileCategoryFilter === 'ALL'
                    ? 'bg-amber-500 text-surface-950 border-amber-400'
                    : 'bg-surface-900 text-surface-400 border-surface-800 hover:text-white'
                }`}
              >
                All ({ALL_PROFILES.length})
              </button>
              {profileCategories.slice(0, 6).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setProfileCategoryFilter(c)}
                  className={`px-2 py-1 rounded text-xs font-mono font-bold border transition-all ${
                    profileCategoryFilter === c
                      ? 'bg-amber-500 text-surface-950 border-amber-400'
                      : 'bg-surface-900 text-surface-400 border-surface-800 hover:text-white'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          {/* Profile Quick Click Pills (Top matching profiles) */}
          <div className="flex gap-1.5 overflow-x-auto pb-1 max-h-24 p-1 bg-surface-900/40 rounded border border-surface-800">
            {filteredProfiles.slice(0, 15).map((prof) => {
              const isSelected = selectedProfile?.name === prof.name;
              return (
                <button
                  key={prof.name}
                  type="button"
                  onClick={() => selectProfileItem(prof)}
                  className={`flex-shrink-0 px-2.5 py-1 rounded text-xs font-mono font-bold border transition-all text-left space-y-0.5 ${
                    isSelected
                      ? 'bg-amber-500 text-surface-950 border-amber-400 shadow-md ring-1 ring-amber-400/50'
                      : 'bg-surface-950 text-surface-300 border-surface-800 hover:border-surface-600 hover:text-white'
                  }`}
                >
                  <div className="font-bold flex items-center gap-1.5">
                    <span>{prof.name}</span>
                    <span className="text-xs opacity-75 font-normal">
                      ({prof.crossSectionWidth || '?'}×{prof.crossSectionHeight || '?'}mm)
                    </span>
                  </div>
                  <div className="text-xs opacity-80 line-clamp-1">
                    {prof.spaceRaw || 'No Cavity'} · {prof.placement || 'Remote'}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected Profile Detail Pill */}
        {selectedProfile && (
          <div className="flex flex-wrap items-center gap-2 p-2 rounded-lg bg-surface-900/60 border border-surface-800 text-xs font-mono">
            <span className="font-bold text-surface-200">{selectedProfile.name}</span>
            <span className="text-surface-500">·</span>
            <span className="text-surface-400">Outer: <strong className="text-surface-300">{selectedProfile.crossSectionWidth || '-'}×{selectedProfile.crossSectionHeight || '-'} mm</strong></span>
            <span className="text-surface-500">·</span>
            <span className="text-surface-400">
              Inner Cavity:{' '}
              <strong className={selectedProfile.space ? 'text-amber-300' : 'text-surface-400'}>
                {selectedProfile.space
                  ? `${selectedProfile.space.join('×')} mm (${selectedProfile.spaceType?.toUpperCase()})`
                  : 'Not specified'}
              </strong>
            </span>
            <span className="text-surface-500">·</span>
            <span
              className={`px-1.5 py-0.2 rounded text-xs font-bold ${
                effectiveLocation === 'Integral'
                  ? 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/30'
                  : 'bg-sky-500/10 text-sky-300 border border-sky-500/30'
              }`}
            >
              {effectiveLocation === 'Integral'
                ? '📏 Integral: Physical Size Check Active'
                : '⚡ Remote: Size Check Bypassed'}
            </span>
          </div>
        )}

      </div>

      {/* SECTION 2: LED Selection Flow (Source -> VOLTAGE -> Family -> Spec -> CCT) */}
      <div className="p-3.5 bg-surface-950/80 rounded-xl border border-surface-800 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-surface-800/80 pb-2">
          <div className="flex items-center gap-2">
            <span className="text-amber-400 font-bold text-xs uppercase tracking-wide">
              2. LED Specification Selection Flow
            </span>
            <div className="inline-flex rounded-lg p-0.5 bg-surface-900 border border-surface-700">
              <button
                type="button"
                onClick={() => updateLedProfile({ ledTypeMode: 'catalog' })}
                className={`px-2.5 py-0.5 rounded text-xs font-mono font-bold transition-all ${
                  ledProfile.ledTypeMode === 'catalog'
                    ? 'bg-amber-500 text-surface-950 shadow-sm'
                    : 'text-surface-400 hover:text-surface-200'
                }`}
              >
                📚 Catalog Specs ({inventorySpecs.length})
              </button>
              <button
                type="button"
                onClick={() => updateLedProfile({ ledTypeMode: 'custom' })}
                className={`px-2.5 py-0.5 rounded text-xs font-mono font-bold transition-all ${
                  ledProfile.ledTypeMode === 'custom'
                    ? 'bg-amber-500 text-surface-950 shadow-sm'
                    : 'text-surface-400 hover:text-surface-200'
                }`}
              >
                ✏️ Custom LED
              </button>
            </div>
          </div>

          {/* Selection path: Source → Voltage → Family → Spec */}
          <div className="flex flex-wrap items-center gap-1 text-xs font-mono">
            <span className="px-1.5 py-0.5 rounded bg-surface-900 border border-surface-800 text-surface-400">
              Source <strong className="text-surface-200">{activeSpec?.source ?? '—'}</strong>
            </span>
            <span className="text-surface-600">›</span>
            <span className="px-1.5 py-0.5 rounded bg-surface-900 border border-surface-800 text-surface-400">
              Voltage <strong className="text-surface-200">{voltageV} V</strong>
            </span>
            <span className="text-surface-600">›</span>
            <span className="px-1.5 py-0.5 rounded bg-surface-900 border border-surface-800 text-surface-400">
              Family <strong className="text-surface-200">{activeFamily?.familyName?.split(' ')[0] ?? 'single'}</strong>
            </span>
            <span className="text-surface-600">›</span>
            <span className="px-1.5 py-0.5 rounded bg-surface-900 border border-amber-500/30 text-amber-300 font-bold">
              {activeSpec?.partNumber ?? 'none'}
            </span>
          </div>
        </div>

        {ledProfile.ledTypeMode === 'catalog' ? (
          <div className="space-y-3 font-mono text-xs">
            {/* Active Spec Summary Banner with Direct Link to Inventory Setup Flow */}
            {activeSpec ? (
              <div className="p-3 rounded-xl bg-gradient-to-r from-surface-950 via-surface-900 to-surface-950 border border-amber-500/30 space-y-2 shadow-md">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-surface-800/80 pb-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-surface-400 uppercase font-bold">Active LED Spec:</span>
                    <strong className="text-sm font-black text-amber-300">{activeSpec.partNumber}</strong>
                    <span className="px-1.5 py-0.2 rounded text-xs bg-surface-800 text-surface-300 border border-surface-700">
                      {activeSpec.source}
                    </span>
                    <span className="px-1.5 py-0.2 rounded text-xs bg-amber-500/20 text-amber-300 border border-amber-500/30">
                      {activeSpec.driveType}
                    </span>
                    <span className="px-1.5 py-0.2 rounded text-xs bg-purple-500/20 text-purple-300">
                      {activeSpec.topology}
                    </span>
                    <span className="px-1.5 py-0.2 rounded text-xs bg-sky-500/20 text-sky-300">
                      {activeSpec.arrangementMode}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <p className="text-surface-300 line-clamp-1">{activeSpec.name}</p>
                  <span className="text-surface-400 text-xs flex-shrink-0">
                    Dimensions: {activeSpec.dimensions.lengthMm ? `${activeSpec.dimensions.lengthMm}×${activeSpec.dimensions.widthMm || '?'} mm` : 'Linear'}
                  </span>
                </div>

                {/* Spec browser: Source → Voltage → searchable spec list */}
                <div className="pt-1.5 border-t border-surface-800/80 space-y-2">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-xs text-surface-400 uppercase font-bold mr-1">Source:</span>
                    <button
                      type="button"
                      onClick={() => setSpecSource('ALL')}
                      className={`px-2 py-0.5 rounded text-xs font-bold border transition-all ${
                        specSource === 'ALL'
                          ? 'bg-amber-500 text-surface-950 border-amber-400'
                          : 'bg-surface-900 text-surface-400 border-surface-800 hover:text-white'
                      }`}
                    >
                      All ({inventorySpecs.length})
                    </button>
                    {specSources.map((src) => (
                      <button
                        key={src}
                        type="button"
                        onClick={() => setSpecSource(src)}
                        className={`px-2 py-0.5 rounded text-xs font-bold border transition-all ${
                          specSource === src
                            ? 'bg-amber-500 text-surface-950 border-amber-400'
                            : 'bg-surface-900 text-surface-400 border-surface-800 hover:text-white'
                        }`}
                      >
                        {src}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder="Search part # or name (e.g. 0012, GT, TR-LLE, strip)..."
                      value={specSearch}
                      onChange={(e) => setSpecSearch(e.target.value)}
                      className="w-full px-2 py-0.5 bg-surface-900 border border-surface-700 rounded text-amber-300 text-xs font-mono placeholder-surface-500 focus:outline-none focus:border-amber-400"
                    />
                    <span className="text-xs text-surface-500 flex-shrink-0">
                      {browseSpecs.length} match · click to select
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1 max-h-72 overflow-y-auto p-1 bg-surface-950 rounded border border-surface-800">
                    {browseSpecs.map((s) => {
                      const rated =
                        (s.power.powerBasis === 'per_m' ? s.power.wPerM : s.power.wPiece) || 20;
                      const isActiveSpec = s.partNumber === activeSpec?.partNumber;
                      return (
                        <div
                          key={s.partNumber}
                          role="button"
                          tabIndex={0}
                          onClick={() => selectSpec(s.partNumber)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') selectSpec(s.partNumber);
                          }}
                          className={`px-2 py-1 rounded text-left border transition-all cursor-pointer ${
                            isActiveSpec
                              ? 'bg-amber-500/15 border-amber-500/50'
                              : 'bg-surface-900 border-surface-800 hover:border-amber-400/60'
                          }`}
                          title={s.name}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <strong className={isActiveSpec ? 'text-amber-300' : 'text-surface-200'}>
                              {s.partNumber}
                            </strong>
                            <span className="text-xs px-1 rounded bg-surface-800 text-surface-300">
                              {s.driveType}
                            </span>
                          </div>
                          <div className="text-xs text-surface-400 truncate">{s.name}</div>
                          <div className="text-xs text-surface-500">
                            {s.voltage.display} · {rated} W/{s.power.powerBasis === 'per_m' ? 'm' : 'pc'} ·{' '}
                            {s.arrangementMode}
                          </div>
                        </div>
                      );
                    })}
                    {browseSpecs.length === 0 && (
                      <div className="col-span-full text-xs text-surface-500 text-center py-3">
                        No specs match these filters.
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-surface-950 border border-surface-800 text-center space-y-2">
                <p className="text-surface-400">No LED specification selected.</p>
                <button
                  type="button"
                  onClick={() => {
                    const defaultSpec = inventorySpecs.find((s) => s.partNumber === 'IS-LB-0012') || inventorySpecs[0];
                    if (defaultSpec) selectSpec(defaultSpec.partNumber);
                  }}
                  className="px-3 py-1 rounded bg-amber-500 text-surface-950 font-bold text-xs"
                >
                  Select TR-LLE default spec
                </button>
              </div>
            )}
          </div>
        ) : (
          /* Custom LED mode: electrical values are entered in Step 3 */
          <div className="p-3 rounded-xl bg-surface-950 border border-surface-800 text-xs font-mono text-surface-400">
            ✏️ Custom LED: set the operating voltage, rated W/m and drive type in{' '}
            <strong className="text-amber-300">Step 3 — LED Electrical Profile</strong>. No catalogue spec is
            used, so current and power are computed straight from those inputs.
          </div>
        )}
      </div>

      {/* SECTION 3: LED Electrical Profile — inputs, live maths, matching filters */}
      <div className="p-3.5 bg-surface-950/80 rounded-xl border border-surface-800 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 border-b border-surface-800/80 pb-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-amber-400 font-bold text-xs uppercase tracking-wide">
              3. LED Electrical Profile — Live Sizing
            </span>
            <span className="text-xs text-surface-500 font-mono">
              inputs → maths → filters, in the same order the engine runs them
            </span>
          </div>
          {trace && (
            <span className={`px-2 py-0.2 rounded text-xs font-mono font-bold ${
              trace.bindingConstraint === 'power_cap'
                ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                : trace.bindingConstraint === 'drive_level'
                ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
            }`}>
              Binding Constraint: {trace.bindingConstraint === 'power_cap' ? 'Power Cap' : trace.bindingConstraint === 'drive_level' ? 'Drive Level' : 'Rated Limit'}
            </span>
          )}
        </div>

        {/* 3a. Electrical inputs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5 text-xs font-mono">
          {/* Voltage */}
          <div className="p-2.5 rounded-lg bg-surface-900/60 border border-surface-800 space-y-1 flex flex-col">
            <div className="flex items-center justify-between text-surface-300 font-bold">
              <span>① LED Voltage (V)</span>
              <span className="text-xs font-normal text-surface-500">
                {isCatalog && activeSpec ? `datasheet ${activeSpec.voltage.display}` : 'input'}
              </span>
            </div>
            {!isCatalog && effectiveDriveType === 'CV' ? (
              <input
                type="number"
                readOnly
                value={ledProfile.voltageV}
                title="CV voltage is fixed by the LED profile and cannot be edited"
                className="w-full min-h-11 px-3 py-2 bg-surface-950 border border-surface-700 rounded text-sm text-surface-200 font-bold read-only:cursor-not-allowed"
              />
            ) : (
              <input
                type="number"
                step="0.1"
                min={1}
                max={maxVoltageV ?? undefined}
                value={activeSpec?.voltage.vLo ?? ledProfile.voltageV}
                readOnly={isCatalog}
                onChange={(e) => {
                  const raw = parseFloat(e.target.value);
                  if (!isNaN(raw) && raw > 0) {
                    const val = maxVoltageV != null ? Math.min(raw, maxVoltageV) : raw;
                    updateLedProfile({ voltageV: val, voltageVHi: val });
                  }
                }}
                className="w-full px-2 py-1 bg-surface-950 border border-amber-500/50 rounded text-amber-300 font-bold read-only:text-surface-200"
              />
            )}
            {!isCatalog && effectiveDriveType === 'CC' && (
              <div className="flex flex-wrap gap-1">
                {voltagePresets.map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => updateLedProfile({ voltageV: v, voltageVHi: v })}
                    className={`px-1.5 py-0.5 rounded text-xs font-bold border transition-all ${
                      Math.abs(ledProfile.voltageV - v) < 0.05
                        ? 'bg-amber-500 text-surface-950 border-amber-400'
                        : 'bg-surface-950 text-surface-400 border-surface-800 hover:text-white'
                    }`}
                  >
                    {v}V
                  </button>
                ))}
              </div>
            )}
            <span className="mt-auto pt-1 text-xs text-surface-500 block">
              {isCatalog
                ? isCob
                  ? `COB voltage locked to datasheet ${activeSpec?.voltage.display} (max ${maxCobVoltageV}V).`
                  : 'Datasheet voltage locked to the selected LED.'
                : cvVoltageLocked
                ? `CV: voltage fixed at ${voltageV} V.`
                : `Editable — current and power follow this voltage.${isCob ? ` Capped at ${maxCobVoltageV}V for COB.` : ''}`}
            </span>
          </div>

          {/* Drive type */}
          <div className="p-2.5 rounded-lg bg-surface-900/60 border border-surface-800 space-y-1 flex flex-col">
            <div className="flex items-center justify-between text-surface-300 font-bold">
              <span>② Drive Type</span>
              <span className="text-xs font-normal text-surface-500">
                {isCatalog && activeSpec ? `datasheet ${activeSpec.driveType}` : 'input'}
              </span>
            </div>
            <select
              value={effectiveDriveType}
              disabled={isCatalog}
              onChange={(e) => {
                const driveType = e.target.value as DriveType;
                updateLedProfile({
                  driveType,
                  ...(driveType === 'CV' && !VALID_CV_VOLTAGES.includes(ledProfile.voltageV)
                    ? { voltageV: 24, voltageVHi: 24 }
                    : {}),
                });
              }}
              className="w-full min-h-11 px-3 py-2 bg-surface-950 border border-surface-700 rounded text-sm text-white font-bold disabled:text-surface-200 disabled:cursor-not-allowed"
            >
              <option value="CC">CC — Constant Current</option>
              <option value="CV">CV — Constant Voltage</option>
            </select>
            <span className="mt-auto pt-1 text-xs text-surface-500 block">
              {effectiveDriveType === 'CC'
                ? `CC: driver current must land on the ${currentDisplay_mA || '—'} mA need (±5% fixed-current).`
                : `CV: driver voltage must match ${voltageV} V; load capped at ${loadCapCeiling}%.`}
            </span>
          </div>

          {/* Legacy custom-mode density input (catalog rated density stays datasheet-only) */}
          {!isCatalog && (
            <div className="p-2.5 rounded-lg bg-surface-900/60 border border-surface-800 space-y-1 flex flex-col">
              <div className="flex items-center justify-between text-surface-300 font-bold">
                <span>LED Rated W/m</span>
                <span className="text-amber-400 font-bold">{displayNumber(ratedMaxW)} W/m</span>
              </div>
              <input
                type="number"
                min={1}
                value={ledProfile.ratingValue}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  if (isNaN(val) || val <= 0) return;
                  updateLedProfile({
                    ratingValue: val,
                    powerDensityWm: val,
                    driveLevel: Math.min(ledProfile.driveLevel ?? val, val),
                  });
                }}
                className="w-full px-2 py-1 bg-surface-950 border border-surface-700 rounded text-amber-300 font-bold"
              />
              <span className="mt-auto pt-1 text-xs text-surface-500 block">
                Custom LED datasheet density. Drive power is set in the live step below.
              </span>
            </div>
          )}

        </div>

        {/* 3b. Length basis */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-lg bg-surface-900/60 border border-surface-800 text-xs font-mono">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-surface-300 font-bold">Length Basis:</span>
            <div className="inline-flex rounded-lg p-0.5 bg-surface-950 border border-surface-700">
              {([
                { key: 'led', label: `LED boards ${ledLengthMm || '—'} mm` },
                { key: 'fixture', label: `Fixture ${fixtureLengthMm || '—'} mm` },
              ] as const).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => updateLedProfile({ lengthBasis: opt.key })}
                  className={`px-2.5 py-0.5 rounded text-xs font-bold transition-all ${
                    ledProfile.lengthBasis === opt.key
                      ? 'bg-amber-500 text-surface-950 shadow-sm'
                      : 'text-surface-400 hover:text-surface-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <span className="text-xs text-surface-500">
              {ledProfile.lengthBasis === 'fixture'
                ? `Cascade re-run to fill the ${fixtureLengthMm || '—'} mm extrusion → ${electricalLengthMm || '—'} mm of LED boards.`
                : fixtureLengthMm > ledLengthMm && ledLengthMm > 0
                ? `LED boards ${ledLengthMm} mm; +${fixtureLengthMm - ledLengthMm} mm of joints/end gaps in the finished extrusion.`
                : 'Current and power scale with the raw LED board length.'}
            </span>
          </div>
          <span className="text-xs text-surface-400">
            Maths uses <strong className="text-amber-300">{electricalLengthMm || '—'} mm</strong>
          </span>
        </div>
        {ledProfile.lengthBasis === 'fixture' && electricalLengthMm > fixtureLengthMm + 0.5 && (
          <p className="text-xs font-mono text-amber-300 px-1">
            ⚠ The LED run ({electricalLengthMm} mm) is {electricalLengthMm - fixtureLengthMm} mm longer than the{' '}
            {fixtureLengthMm} mm extrusion — the cascade rounds the remainder up to the {activeArrangement?.cutPitchMm ?? 50} mm cut pitch.
          </p>
        )}

        {/* 3c. Live calculation steps */}
        <div className="rounded-xl border border-amber-500/25 bg-surface-950 p-3 space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
            <span className="text-xs font-bold text-surface-200 flex items-center gap-1.5">
              <span className="text-amber-400">📐</span> Live Electrical Calculation Steps
            </span>
            <span className="text-xs font-mono text-surface-500">
              L = {electricalLengthM.toFixed(3)} m · V = {voltageV} V · P = {displayNumber(totalPower_W)} W (
              {displayNumber(appliedDensityWm)} W/m
              {!cvVoltageLocked && ledProfile.maxAllowedPower_W ? (isPowerClamped ? ', capped' : ', typed') : ''}) · I = {currentDisplay_mA || '—'} mA
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2 font-mono">
            <div className="p-2.5 rounded-lg bg-surface-900/70 border border-amber-500/30 space-y-1">
              <div className="flex items-center justify-between text-xs uppercase text-surface-400">
                <span>1 · LED Power</span>
                {!cvVoltageLocked && (ledProfile.maxAllowedPower_W ? (
                  <button
                    type="button"
                    onClick={() => updateLedProfile({ maxAllowedPower_W: null })}
                    className="text-xs text-amber-400 hover:underline"
                  >
                    ↺ datasheet
                  </button>
                ) : (
                  <span className="text-amber-500/80">datasheet</span>
                ))}
              </div>
              {cvVoltageLocked ? (
                <div className="flex items-baseline gap-1">
                  <span className="text-amber-300 font-black text-base">{displayNumber(appliedDensityWm)}</span>
                  <span className="text-xs text-surface-400">W/m</span>
                </div>
              ) : (
                <>
                  <div className="flex items-baseline gap-1">
                    <input
                      type="number"
                      min={0.1}
                      step="0.1"
                      placeholder={String(displayNumber(ratedMaxW))}
                      value={ledProfile.maxAllowedPower_W ?? ''}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        updateLedProfile({ maxAllowedPower_W: isNaN(val) || val <= 0 ? null : val });
                      }}
                      className="w-full px-1.5 py-0.5 bg-surface-950 border border-amber-500/50 rounded text-amber-300 font-black text-base"
                    />
                    <span className="text-xs text-surface-400">W/m</span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {densityPresets.map((w, i) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => updateLedProfile({ maxAllowedPower_W: w })}
                        className={`px-1.5 py-0.5 rounded text-xs font-bold border transition-all ${
                          Math.abs((ledProfile.maxAllowedPower_W ?? -1) - w) < 0.05
                            ? 'bg-amber-500 text-surface-950 border-amber-400'
                            : 'bg-surface-950 text-surface-400 border-surface-800 hover:text-white'
                        }`}
                      >
                        {[50, 75, 90, 100][i]}%
                      </button>
                    ))}
                  </div>
                </>
              )}
              <div className="text-xs text-surface-500">
                {cvVoltageLocked
                  ? `CV: fixed at ${voltageV} V · ${displayNumber(ratedMaxW)} W/m.`
                  : electricalLengthMm > 0 ? (
                  ledProfile.maxAllowedPower_W ? (
                    isPowerClamped
                      ? `Datasheet ${displayNumber(ratedMaxW)} W/m · ${electricalLengthM.toFixed(3)} m = ${displayNumber(totalPower_W)} W (capped)`
                      : `${displayNumber(appliedDensityWm)} W/m × ${electricalLengthM.toFixed(3)} m = ${displayNumber(totalPower_W)} W`
                  ) : cobCurrent
                  ? `Nameplate ${displayNumber(cobCurrent.nameplateW)} W @ ${voltageV} V — 0.85 PF rule → ${displayNumber(totalPower_W)} W`
                  : `Datasheet ${displayNumber(ratedMaxW)} W/m × ${electricalLengthM.toFixed(3)} m = ${displayNumber(totalPower_W)} W — type W/m to cap it`
                ) : (
                  'Set the extrusion length to size this run.'
                )}
              </div>
            </div>

            {calc && electricalLengthMm > 0 ? (
              <>
                <div className="p-2.5 rounded-lg bg-surface-900/70 border border-surface-800">
                  <div className="flex items-center justify-between text-xs uppercase text-surface-400">
                    <span>2 · Total current needed</span>
                    <span className="text-amber-500/80 normal-case">I/m × L</span>
                  </div>
                  <div className="text-lg font-black text-amber-300">
                    {currentDisplay_mA}{' '}
                    <span className="text-xs text-surface-400">mA</span>
                  </div>
                  <div className="text-xs text-surface-500">
                    {cobCurrent
                      ? `${Number(cobCurrent.baseMa.toFixed(2))} mA × 0.85 PF = ${displayNumber(Number(cobCurrent.rawMa.toFixed(2)))} mA exact — ${displayNumber(totalPower_W)} W @ ${voltageV} V (${(totalCurrent_mA / 1000).toFixed(3)} A); driver grid picks the setpoint`
                      : `${displayNumber(currentPerMeter_mA)} mA/m × ${electricalLengthM.toFixed(3)} m = ${currentDisplay_mA} mA (${(totalCurrent_mA / 1000).toFixed(3)} A)`}
                  </div>
                </div>

                <div className="p-2.5 rounded-lg bg-surface-900/70 border border-emerald-500/30">
                  <div className="flex items-center justify-between text-xs uppercase text-surface-400">
                    <span>3 · Driver size needed</span>
                    <span className="text-emerald-500/80">P ÷ load cap</span>
                  </div>
                  <div className="text-lg font-black text-emerald-300">
                    {displayNumber(minRating_W)}{' '}
                    <span className="text-xs text-surface-400">W min</span>
                  </div>
                  <div className="text-xs text-surface-500">
                    {displayNumber(totalPower_W)} W ÷ {loadCapPercent}% = {displayNumber(minRating_W)} W
                  </div>
                </div>
              </>
            ) : (
              <div className="md:col-span-2 p-2.5 rounded-lg bg-surface-900/70 border border-surface-800 flex items-center text-xs text-surface-500">
                Set the extrusion length in Step 2 to compute total current and the driver size.
              </div>
            )}
          </div>

          {calc && electricalLengthMm > 0 && ledProfile.maxAllowedPower_W && ledProfile.maxAllowedPower_W < ratedMaxW - 0.05 && (
            <p className="text-xs font-mono text-surface-400">
              Dimmed: {displayNumber(appliedDensityWm)} W/m typed vs {displayNumber(ratedMaxW)} W/m datasheet — total{' '}
              {displayNumber(calc.totalPower_W)} W.
            </p>
          )}

          {calc && electricalLengthMm > 0 && ledProfile.maxAllowedPower_W && ledProfile.maxAllowedPower_W > ratedMaxW + 0.05 && (
            <p className="text-xs font-mono text-amber-300">
              ⚠ Typed {ledProfile.maxAllowedPower_W} W/m is above the datasheet {displayNumber(ratedMaxW)} W/m — clamped to{' '}
              {displayNumber(appliedDensityWm)} W/m ({displayNumber(calc.totalPower_W)} W) to protect the LED.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
