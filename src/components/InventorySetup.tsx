import { useState, useMemo } from 'react';
import { useStore } from '../store/useStore';
import type {
  LedSourceType,
  ArrangementMode,
  Topology,
  InventoryOverride,
} from '../types';

export default function InventorySetup() {
  const {
    inventorySpecs,
    inventoryFamilies,
    inventoryProfiles,
    inventoryDrivers,
    inventoryOverrides,
    setInventoryOverride,
    resetInventoryOverrides,
    importInventoryOverrides,
    exportInventoryOverrides,
    selectSpecGroup,
    setScreen,
  } = useStore();

  const [activeTab, setActiveTab] = useState<'leds' | 'profiles' | 'drivers'>('leds');
  const [sourceFilter, setSourceFilter] = useState<LedSourceType | 'ALL'>('ALL');
  const [voltageFilter, setVoltageFilter] = useState<number | null>(null);
  const [editableVoltageInput, setEditableVoltageInput] = useState<string>('');
  const [familyFilter, setFamilyFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ok' | 'needs_data'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Active spec for the top interactive flow card
  const [activeFlowSpecId, setActiveFlowSpecId] = useState<string>('IS-LB-0044-M01');

  // Profiles and Drivers filters
  const [profileSearch, setProfileSearch] = useState('');
  const [driverSearch, setDriverSearch] = useState('');

  // Summary counts
  const totalCount = inventorySpecs.length;
  const okCount = inventorySpecs.filter((s) => s.status === 'ok').length;
  const needsDataCount = inventorySpecs.filter((s) => s.status === 'needs_data').length;

  // Distinct voltages from inventorySpecs with counts (T3)
  const distinctVoltages = useMemo(() => {
    const map = new Map<number, number>();
    inventorySpecs.forEach((s) => {
      const v = s.voltage.vLo;
      if (v !== null && v !== undefined) {
        map.set(v, (map.get(v) || 0) + 1);
      }
    });
    return Array.from(map.entries())
      .map(([voltage, count]) => ({ voltage, count }))
      .sort((a, b) => a.voltage - b.voltage);
  }, [inventorySpecs]);

  // Distinct families
  const familyOptions = useMemo(() => {
    const fams = inventoryFamilies.map((f) => f.familyId);
    return ['ALL', ...fams.sort()];
  }, [inventoryFamilies]);

  // Filtered LEDs according to Source -> VOLTAGE -> Family -> Search Query
  const filteredLeds = useMemo(() => {
    return inventorySpecs.filter((spec) => {
      // 1. Source
      if (sourceFilter !== 'ALL' && spec.source !== sourceFilter) return false;
      // 2. Status
      if (statusFilter !== 'ALL' && spec.status !== statusFilter) return false;
      // 3. Voltage Filter (T3)
      if (voltageFilter !== null) {
        const vLo = spec.voltage.vLo;
        const vHi = spec.voltage.vHi;
        const matchesV = vLo === voltageFilter || vHi === voltageFilter;
        if (!matchesV) return false;
      }
      // 4. Family Filter
      if (familyFilter !== 'ALL') {
        const fam = inventoryFamilies.find((f) => f.familyId === familyFilter);
        const inFam = fam?.subparts.some((sp) => sp.specId === spec.partNumber || sp.partNumber === spec.partNumber);
        if (!inFam) {
          const d = spec.name.toLowerCase();
          if (familyFilter === 'GT' && !d.includes('gt-') && !d.includes('gt(')) return false;
          if (familyFilter === 'TR-LLE' && !d.includes('tr-lle')) return false;
          if (familyFilter === 'AK-FR4' && !spec.partNumber.includes('IS-LB-003')) return false;
          if (familyFilter === 'FH' && !d.includes('fh-')) return false;
        }
      }
      // 5. Search Query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const mPn = spec.partNumber.toLowerCase().includes(q);
        const mName = spec.name.toLowerCase().includes(q);
        const mUsed = (spec.usedInRaw || '').toLowerCase().includes(q);
        return mPn || mName || mUsed;
      }
      return true;
    });
  }, [inventorySpecs, inventoryFamilies, sourceFilter, statusFilter, voltageFilter, familyFilter, searchQuery]);

  // Active Flow Spec object
  const activeFlowSpec = useMemo(() => {
    return inventorySpecs.find((s) => s.partNumber === activeFlowSpecId) || filteredLeds[0] || inventorySpecs[0];
  }, [inventorySpecs, activeFlowSpecId, filteredLeds]);

  // Active Spec effective values
  const activeOvr = activeFlowSpec ? inventoryOverrides[activeFlowSpec.partNumber] || {} : {};
  const effectiveV = activeOvr.voltageV !== undefined ? activeOvr.voltageV : activeFlowSpec?.voltage.vLo || 24;
  const effectiveW = activeOvr.wPerM !== undefined ? activeOvr.wPerM : activeOvr.wPiece !== undefined ? activeOvr.wPiece : (activeFlowSpec?.power.powerBasis === 'per_m' ? activeFlowSpec.power.wPerM : activeFlowSpec?.power.wPiece) || 20;
  const effectivePitch = activeOvr.cutPitchMm !== undefined ? activeOvr.cutPitchMm : activeFlowSpec?.cutting.usedCutPitchMm;
  const effectiveMode: ArrangementMode = activeOvr.arrangementMode || activeFlowSpec?.arrangementMode || 'MODULAR+CUT';
  const effectiveTopology: Topology = activeOvr.topology || activeFlowSpec?.topology || 'parallel-add';

  // Filtered Profiles
  const filteredProfiles = useMemo(() => {
    if (!profileSearch.trim()) return inventoryProfiles;
    const q = profileSearch.toLowerCase();
    return inventoryProfiles.filter((p) =>
      p.name.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q) ||
      (p.spaceRaw || '').toLowerCase().includes(q)
    );
  }, [inventoryProfiles, profileSearch]);

  // Filtered Drivers
  const filteredDrivers = useMemo(() => {
    if (!driverSearch.trim()) return inventoryDrivers;
    const q = driverSearch.toLowerCase();
    return inventoryDrivers.filter((d) =>
      d.partNumber.toLowerCase().includes(q) ||
      d.driverName.toLowerCase().includes(q) ||
      (d.controlType || '').toLowerCase().includes(q) ||
      (d.dimensions || '').toLowerCase().includes(q)
    );
  }, [inventoryDrivers, driverSearch]);

  const handleOverrideChange = (partNumber: string, partial: Partial<InventoryOverride>) => {
    setInventoryOverride(partNumber, partial);
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const json = JSON.parse(event.target?.result as string);
        importInventoryOverrides(json);
      } catch {
        alert('Invalid JSON file');
      }
    };
    reader.readAsText(file);
  };

  const handleSelectAndGoToStudio = (partNumber: string) => {
    selectSpecGroup(partNumber);
    setScreen(2); // Navigate to Fixture Studio
  };

  return (
    <div className="animate-slide-up w-full space-y-4">
      {/* Top Header & Tab Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-surface-900/80 p-3 sm:p-4 rounded-xl border border-surface-800 backdrop-blur-md">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-surface-100 flex items-center gap-2">
            <span>⚙️</span> Inventory Setup & Component Master (v5)
          </h2>
          <p className="text-xs text-surface-400 font-mono mt-0.5">
            Configure LED specifications flow, editable voltage, power ratings, cut pitches, and arrangement topologies.
          </p>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg p-1 bg-surface-950 border border-surface-800">
            <button
              onClick={() => setActiveTab('leds')}
              className={`px-3 py-1 rounded-md text-xs font-mono font-bold transition-all ${
                activeTab === 'leds'
                  ? 'bg-amber-500 text-surface-950 shadow-sm'
                  : 'text-surface-400 hover:text-white'
              }`}
            >
              LED Specification Flow & Master ({totalCount})
            </button>
            <button
              onClick={() => setActiveTab('profiles')}
              className={`px-3 py-1 rounded-md text-xs font-mono font-bold transition-all ${
                activeTab === 'profiles'
                  ? 'bg-amber-500 text-surface-950 shadow-sm'
                  : 'text-surface-400 hover:text-white'
              }`}
            >
              Profiles ({inventoryProfiles.length})
            </button>
            <button
              onClick={() => setActiveTab('drivers')}
              className={`px-3 py-1 rounded-md text-xs font-mono font-bold transition-all ${
                activeTab === 'drivers'
                  ? 'bg-amber-500 text-surface-950 shadow-sm'
                  : 'text-surface-400 hover:text-white'
              }`}
            >
              Drivers ({inventoryDrivers.length})
            </button>
          </div>
        </div>
      </div>

      {/* ─── TAB 1: LED CATALOG & SPECIFICATION FLOW ──────────────── */}
      {activeTab === 'leds' && (
        <div className="space-y-4">
          {/* LED SPECIFICATION FLOW CARD */}
          <div className="p-4 rounded-xl bg-gradient-to-br from-surface-950 via-surface-900 to-surface-950 border border-amber-500/30 space-y-4 shadow-lg">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-surface-800/80 pb-2">
              <div className="flex items-center gap-2">
                <span className="text-amber-400 font-bold text-xs uppercase tracking-wider flex items-center gap-1.5">
                  <span>✨</span> LED Specification Flow: Source → Voltage → Family → Spec → Overrides
                </span>
                <span className="text-xs font-mono px-2 py-0.2 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20">
                  Interactive Configurator
                </span>
              </div>
              <span className="text-xs font-mono text-surface-400">
                {filteredLeds.length} specs available
              </span>
            </div>

            {/* Stepper Grid: Steps 1, 2, 3 */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs font-mono">
              {/* Step 1: Source Type Chips */}
              <div className="p-3 bg-surface-950 rounded-lg border border-surface-800 space-y-2">
                <div className="flex items-center justify-between text-surface-300 font-bold">
                  <span>1. Source Type</span>
                  <span className="text-xs text-amber-400">{sourceFilter}</span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {(['ALL', 'BOARD', 'STRIP', 'COB'] as (LedSourceType | 'ALL')[]).map((src) => (
                    <button
                      key={src}
                      type="button"
                      onClick={() => setSourceFilter(src)}
                      className={`px-2.5 py-1 rounded text-xs font-mono font-bold border transition-all ${
                        sourceFilter === src
                          ? 'bg-amber-500 text-surface-950 border-amber-400 shadow-sm'
                          : 'bg-surface-900 text-surface-400 border-surface-800 hover:text-white'
                      }`}
                    >
                      {src}
                    </button>
                  ))}
                </div>
              </div>

              {/* Step 2: VOLTAGE - Fully Editable Input + Preset Chips */}
              <div className="p-3 bg-surface-950 rounded-lg border border-surface-800 space-y-2">
                <div className="flex items-center justify-between text-surface-300 font-bold">
                  <span>2. Voltage (Editable)</span>
                  {voltageFilter !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        setVoltageFilter(null);
                        setEditableVoltageInput('');
                      }}
                      className="text-xs text-amber-400 hover:underline"
                    >
                      Clear ({voltageFilter}V)
                    </button>
                  )}
                </div>

                {/* Direct Editable Number Input for Voltage */}
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    step="0.5"
                    placeholder="Type voltage (e.g. 39, 24)..."
                    value={editableVoltageInput}
                    onChange={(e) => {
                      const valStr = e.target.value;
                      setEditableVoltageInput(valStr);
                      const v = parseFloat(valStr);
                      if (!isNaN(v)) {
                        setVoltageFilter(v);
                      } else {
                        setVoltageFilter(null);
                      }
                    }}
                    className="w-full px-2.5 py-1 bg-surface-900 border border-amber-500/50 rounded text-amber-300 font-bold text-xs font-mono focus:outline-none focus:border-amber-400"
                  />
                  <span className="text-surface-400 text-xs font-bold font-mono">V</span>
                </div>

                {/* Quick Preset Voltage Chips with counts */}
                <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto p-1 bg-surface-900/60 rounded border border-surface-800/80">
                  <button
                    type="button"
                    onClick={() => {
                      setVoltageFilter(null);
                      setEditableVoltageInput('');
                    }}
                    className={`px-1.5 py-0.5 rounded text-xs font-mono font-bold border transition-all ${
                      voltageFilter === null
                        ? 'bg-amber-500 text-surface-950 border-amber-400'
                        : 'bg-surface-950 text-surface-400 border-surface-800 hover:text-white'
                    }`}
                  >
                    All
                  </button>
                  {distinctVoltages.map(({ voltage, count }) => (
                    <button
                      key={voltage}
                      type="button"
                      onClick={() => {
                        setVoltageFilter(voltage);
                        setEditableVoltageInput(String(voltage));
                      }}
                      className={`px-1.5 py-0.5 rounded text-xs font-mono font-bold border transition-all ${
                        voltageFilter === voltage
                          ? 'bg-amber-500 text-surface-950 border-amber-400 shadow-sm'
                          : 'bg-surface-950 text-surface-300 border-surface-800 hover:border-surface-600'
                      }`}
                    >
                      {voltage}V <span className="opacity-70 text-xs">({count})</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Step 3: Family Chips */}
              <div className="p-3 bg-surface-950 rounded-lg border border-surface-800 space-y-2">
                <div className="flex items-center justify-between text-surface-300 font-bold">
                  <span>3. LED Family</span>
                  <span className="text-xs text-amber-400">{familyFilter}</span>
                </div>
                <div className="flex flex-wrap gap-1 max-h-28 overflow-y-auto p-1 bg-surface-900/60 rounded border border-surface-800/80">
                  {familyOptions.map((fam) => (
                    <button
                      key={fam}
                      type="button"
                      onClick={() => setFamilyFilter(fam)}
                      className={`px-2 py-0.5 rounded text-xs font-mono font-bold border transition-all ${
                        familyFilter === fam
                          ? 'bg-amber-500 text-surface-950 border-amber-400 shadow-sm'
                          : 'bg-surface-950 text-surface-400 border-surface-800 hover:text-white'
                      }`}
                    >
                      {fam === 'ALL' ? 'All Families' : fam}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Step 4: Spec Model Picker Cards (Click any to inspect & configure) */}
            <div className="p-3 bg-surface-950 rounded-lg border border-surface-800 space-y-2 font-mono text-xs">
              <div className="flex items-center justify-between text-surface-300 font-bold">
                <span className="text-amber-400 uppercase tracking-wide">
                  4. Select Spec Model ({filteredLeds.length} matches):
                </span>
                <span className="text-xs text-surface-500">Click a spec to view & edit details</span>
              </div>
              <div className="flex gap-2 overflow-x-auto pb-1 max-h-36 p-1 bg-surface-900/50 rounded border border-surface-800/80">
                {filteredLeds.map((spec) => {
                  const isSel = activeFlowSpecId === spec.partNumber;
                  const pwr = spec.power.wPerM ? `${spec.power.wPerM}W/m` : spec.power.wPiece ? `${spec.power.wPiece}W/pc` : 'TBD';
                  return (
                    <button
                      key={spec.partNumber}
                      type="button"
                      onClick={() => setActiveFlowSpecId(spec.partNumber)}
                      className={`flex-shrink-0 text-left p-2 rounded-lg border transition-all w-52 space-y-1 ${
                        isSel
                          ? 'bg-amber-500/20 border-amber-400 text-amber-200 shadow-md ring-1 ring-amber-400/50'
                          : 'bg-surface-950 border-surface-800 text-surface-400 hover:border-surface-600 hover:text-surface-200'
                      }`}
                    >
                      <div className="flex items-center justify-between font-bold">
                        <span className="text-amber-300">{spec.partNumber}</span>
                        <span className="text-xs px-1 py-0.2 rounded bg-surface-800 text-surface-300">
                          {spec.source}
                        </span>
                      </div>
                      <div className="text-xs line-clamp-1 text-surface-300">{spec.name}</div>
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-bold text-surface-200">{spec.voltage.display}</span>
                        <span>·</span>
                        <span className="text-surface-300">{pwr}</span>
                        <span>·</span>
                        <span className="text-purple-300">{spec.driveType}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Step 4: Active Spec Configurator Card (Stunning Card with Editable Parameters) */}
            {activeFlowSpec && (
              <div className="p-3.5 bg-surface-950 rounded-xl border border-surface-800 space-y-3 font-mono text-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-surface-800/80 pb-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-amber-400 font-bold uppercase tracking-wider text-xs">
                      Selected Spec Details & Overrides:
                    </span>
                    <strong className="text-sm font-black text-amber-300">{activeFlowSpec.partNumber}</strong>
                    <span className="px-1.5 py-0.2 rounded text-xs bg-surface-800 text-surface-300 border border-surface-700">
                      {activeFlowSpec.source}
                    </span>
                    <span className="px-1.5 py-0.2 rounded text-xs bg-amber-500/20 text-amber-300 border border-amber-500/30">
                      {activeFlowSpec.driveType}
                    </span>
                    <span className={`px-1.5 py-0.2 rounded text-xs font-bold ${
                      activeFlowSpec.status === 'ok' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                    }`}>
                      {activeFlowSpec.status === 'ok' ? '✓ Data Complete' : '⚠️ Needs Data'}
                    </span>
                  </div>

                  {/* Button to activate directly in Fixture Studio */}
                  <button
                    type="button"
                    onClick={() => handleSelectAndGoToStudio(activeFlowSpec.partNumber)}
                    className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-surface-950 font-bold text-xs transition-all shadow-md flex items-center gap-1.5"
                  >
                    <span>Use Spec in Fixture Studio →</span>
                  </button>
                </div>

                <p className="text-surface-300 text-xs">{activeFlowSpec.name}</p>

                {/* Inline Editable Fields Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 p-3 bg-surface-900/60 rounded-lg border border-surface-800">
                  {/* Editable Voltage */}
                  <div className="space-y-1">
                    <span className="text-xs text-surface-400 uppercase font-bold block">
                      Operating Voltage (V)
                    </span>
                    <input
                      type="number"
                      step="0.5"
                      value={effectiveV ?? ''}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        handleOverrideChange(activeFlowSpec.partNumber, {
                          voltageV: isNaN(val) ? undefined : val,
                        });
                      }}
                      className="w-full px-2 py-1 bg-surface-950 border border-surface-700 rounded text-amber-300 font-bold text-xs"
                    />
                    <span className="text-xs text-surface-500">Sheet: {activeFlowSpec.voltage.display}</span>
                  </div>

                  {/* Editable Rated Power */}
                  <div className="space-y-1">
                    <span className="text-xs text-surface-400 uppercase font-bold block">
                      Power ({activeFlowSpec.power.powerBasis === 'per_m' ? 'W/m' : 'W/pc'})
                    </span>
                    <input
                      type="number"
                      step="0.1"
                      value={effectiveW ?? ''}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        if (activeFlowSpec.power.powerBasis === 'per_m') {
                          handleOverrideChange(activeFlowSpec.partNumber, { wPerM: isNaN(val) ? undefined : val });
                        } else {
                          handleOverrideChange(activeFlowSpec.partNumber, { wPiece: isNaN(val) ? undefined : val });
                        }
                      }}
                      className="w-full px-2 py-1 bg-surface-950 border border-surface-700 rounded text-amber-300 font-bold text-xs"
                    />
                    <span className="text-xs text-surface-500">
                      Sheet: {activeFlowSpec.power.ratedPower ? `${activeFlowSpec.power.ratedPower}W` : 'None'}
                    </span>
                  </div>

                  {/* Editable Cut Pitch */}
                  <div className="space-y-1">
                    <span className="text-xs text-surface-400 uppercase font-bold block">
                      Cut Pitch (mm)
                    </span>
                    <input
                      type="number"
                      step="1"
                      placeholder="n/a"
                      value={effectivePitch ?? ''}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        handleOverrideChange(activeFlowSpec.partNumber, {
                          cutPitchMm: isNaN(val) ? null : val,
                        });
                      }}
                      className="w-full px-2 py-1 bg-surface-950 border border-surface-700 rounded text-amber-300 font-bold text-xs"
                    />
                    <span className="text-xs text-surface-500">
                      Sheet: {activeFlowSpec.cutting.sheetCutPitchMm ? `${activeFlowSpec.cutting.sheetCutPitchMm}mm` : 'None'}
                    </span>
                  </div>

                  {/* Editable Arrangement Mode - Button Pills (NO SELECT) */}
                  <div className="space-y-1 sm:col-span-1 lg:col-span-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-surface-400 uppercase font-bold">
                        Arrangement Mode
                      </span>
                      <span className="text-xs text-surface-500">Default: {activeFlowSpec.arrangementMode}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      {(['MODULAR+CUT', 'MODULAR', 'FIXED', 'CUT-TO-LENGTH'] as ArrangementMode[]).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => handleOverrideChange(activeFlowSpec.partNumber, { arrangementMode: mode })}
                          className={`px-1.5 py-1 rounded text-xs font-mono font-bold border transition-all text-center ${
                            effectiveMode === mode
                              ? 'bg-amber-500 text-surface-950 border-amber-400 shadow-sm'
                              : 'bg-surface-950 text-surface-400 border-surface-800 hover:text-white'
                          }`}
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Editable Topology - Button Pills (NO SELECT) */}
                  <div className="space-y-1 sm:col-span-1 lg:col-span-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-surface-400 uppercase font-bold">
                        Topology
                      </span>
                      <span className="text-xs text-surface-500">Default: {activeFlowSpec.topology}</span>
                    </div>
                    <div className="flex flex-col gap-1">
                      {(['parallel-add', 'series-add', 'single'] as Topology[]).map((topo) => (
                        <button
                          key={topo}
                          type="button"
                          onClick={() => handleOverrideChange(activeFlowSpec.partNumber, { topology: topo })}
                          className={`px-1.5 py-0.5 rounded text-xs font-mono font-bold border transition-all text-center ${
                            effectiveTopology === topo
                              ? 'bg-purple-500 text-white border-purple-400 shadow-sm'
                              : 'bg-surface-950 text-surface-400 border-surface-800 hover:text-white'
                          }`}
                        >
                          {topo}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* CCT Variants Available */}
                {activeFlowSpec.cctVariants && activeFlowSpec.cctVariants.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-xs text-surface-400 uppercase font-bold">CCT Codes:</span>
                    {activeFlowSpec.cctVariants.map((v) => (
                      <span key={v.partNumber} className="px-2 py-0.5 rounded bg-surface-900 border border-surface-800 text-xs text-surface-300">
                        {v.cct} <span className="text-xs text-surface-500">({v.partNumber})</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Audit Summary & Import/Export Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-surface-950 border border-surface-800 font-mono text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-surface-400 font-bold uppercase tracking-wider text-xs">Audit Summary:</span>
              <button
                onClick={() => setStatusFilter('ALL')}
                className={`px-2 py-0.5 rounded border transition-all ${
                  statusFilter === 'ALL'
                    ? 'bg-amber-500 text-surface-950 border-amber-400 font-bold'
                    : 'bg-surface-900 text-surface-300 border-surface-700'
                }`}
              >
                All Specs: {totalCount}
              </button>
              <button
                onClick={() => setStatusFilter('ok')}
                className={`px-2 py-0.5 rounded border transition-all ${
                  statusFilter === 'ok'
                    ? 'bg-emerald-500 text-surface-950 border-emerald-400 font-bold'
                    : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                }`}
              >
                ✓ Complete (ok): {okCount}
              </button>
              <button
                onClick={() => setStatusFilter('needs_data')}
                className={`px-2 py-0.5 rounded border transition-all ${
                  statusFilter === 'needs_data'
                    ? 'bg-amber-500 text-surface-950 border-amber-400 font-bold'
                    : 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                }`}
              >
                ⚠️ Needs Data: {needsDataCount}
              </button>
            </div>

            {/* Overrides Import / Export */}
            <div className="flex items-center gap-2">
              <label className="cursor-pointer px-2.5 py-1 rounded bg-surface-900 hover:bg-surface-800 text-surface-300 border border-surface-700 text-xs font-mono font-bold transition-all">
                📥 Import Overrides
                <input type="file" accept=".json" onChange={handleFileInput} className="hidden" />
              </label>
              <button
                onClick={exportInventoryOverrides}
                className="px-2.5 py-1 rounded bg-surface-900 hover:bg-surface-800 text-amber-300 border border-surface-700 text-xs font-mono font-bold transition-all"
              >
                📤 Export Overrides
              </button>
              {Object.keys(inventoryOverrides).length > 0 && (
                <button
                  onClick={resetInventoryOverrides}
                  className="px-2 py-1 rounded bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 text-xs font-mono transition-all"
                  title="Reset all user overrides to sheet defaults"
                >
                  ↺ Reset
                </button>
              )}
            </div>
          </div>

          {/* Quick Search Bar */}
          <div className="bg-surface-900/60 p-3 rounded-xl border border-surface-800 text-xs font-mono">
            <input
              type="text"
              placeholder="Search part #, name, luminaire..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-surface-950 border border-surface-700 rounded-lg text-surface-200 focus:outline-none focus:border-amber-500"
            />
          </div>

          {/* LEDs Master Table */}
          <div className="overflow-x-auto rounded-xl border border-surface-800 bg-surface-950">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-surface-900/90 text-surface-400 uppercase text-xs tracking-wider border-b border-surface-800">
                <tr>
                  <th className="py-2.5 px-3">Part # / Description</th>
                  <th className="py-2.5 px-3">Source</th>
                  <th className="py-2.5 px-3">Arrangement Mode</th>
                  <th className="py-2.5 px-3">Topology</th>
                  <th className="py-2.5 px-3 text-center">Voltage</th>
                  <th className="py-2.5 px-3 text-center">Rated Power</th>
                  <th className="py-2.5 px-3 text-center">Cut Pitch (mm)</th>
                  <th className="py-2.5 px-3">CCT Chips</th>
                  <th className="py-2.5 px-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-800/80">
                {filteredLeds.map((spec) => {
                  const ovr = inventoryOverrides[spec.partNumber] || {};
                  const rowMode = ovr.arrangementMode || spec.arrangementMode;
                  const rowTopo = ovr.topology || spec.topology;
                  const rowCutPitch = ovr.cutPitchMm !== undefined ? ovr.cutPitchMm : spec.cutting.usedCutPitchMm;
                  const rowV = ovr.voltageV !== undefined ? ovr.voltageV : spec.voltage.vLo;
                  const rowW = ovr.wPerM !== undefined ? ovr.wPerM : ovr.wPiece !== undefined ? ovr.wPiece : spec.power.ratedPower;
                  const isSelectedInFlow = activeFlowSpecId === spec.partNumber;

                  return (
                    <tr
                      key={spec.partNumber}
                      onClick={() => setActiveFlowSpecId(spec.partNumber)}
                      className={`hover:bg-surface-900/70 transition-colors cursor-pointer ${
                        isSelectedInFlow ? 'bg-amber-500/10 border-l-4 border-amber-500' : ''
                      }`}
                    >
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-amber-300">{spec.partNumber}</div>
                        <div className="text-xs text-surface-300 line-clamp-1">{spec.name}</div>
                        {spec.usedInRaw && (
                          <div className="text-xs text-surface-500 mt-0.5">Used in: {spec.usedInRaw}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="px-1.5 py-0.2 rounded text-xs bg-surface-900 border border-surface-800 text-surface-300 font-bold">
                          {spec.source}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const modes: ArrangementMode[] = ['MODULAR+CUT', 'MODULAR', 'FIXED', 'CUT-TO-LENGTH'];
                            const next = modes[(modes.indexOf(rowMode) + 1) % modes.length];
                            handleOverrideChange(spec.partNumber, { arrangementMode: next });
                          }}
                          className="px-2 py-0.5 rounded-full text-xs font-bold border bg-surface-900 border-surface-700 hover:border-amber-400 text-amber-300 transition-all flex items-center gap-1"
                          title="Click to cycle arrangement mode"
                        >
                          <span className="opacity-50">⇄</span> {rowMode}
                        </button>
                      </td>
                      <td className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const topos: Topology[] = ['parallel-add', 'series-add', 'single'];
                            const next = topos[(topos.indexOf(rowTopo) + 1) % topos.length];
                            handleOverrideChange(spec.partNumber, { topology: next });
                          }}
                          className="px-2 py-0.5 rounded-full text-xs font-bold border bg-surface-900 border-surface-700 hover:border-purple-400 text-purple-300 transition-all flex items-center gap-1"
                          title="Click to cycle electrical topology"
                        >
                          <span className="opacity-50">⇄</span> {rowTopo}
                        </button>
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <input
                          type="number"
                          step="0.5"
                          value={rowV ?? ''}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            handleOverrideChange(spec.partNumber, { voltageV: isNaN(val) ? undefined : val });
                          }}
                          className="w-16 px-1 py-0.5 text-center bg-surface-900 border border-surface-700 rounded text-amber-300 font-bold text-xs"
                        />
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <input
                          type="number"
                          step="0.5"
                          value={rowW ?? ''}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            if (spec.power.powerBasis === 'per_m') {
                              handleOverrideChange(spec.partNumber, { wPerM: isNaN(val) ? undefined : val });
                            } else {
                              handleOverrideChange(spec.partNumber, { wPiece: isNaN(val) ? undefined : val });
                            }
                          }}
                          className="w-16 px-1 py-0.5 text-center bg-surface-900 border border-surface-700 rounded text-amber-300 font-bold text-xs"
                        />
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <input
                          type="number"
                          step="1"
                          placeholder="n/a"
                          value={rowCutPitch ?? ''}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            handleOverrideChange(spec.partNumber, { cutPitchMm: isNaN(val) ? null : val });
                          }}
                          className="w-16 px-1 py-0.5 text-center bg-surface-900 border border-surface-700 rounded text-amber-300 font-bold text-xs"
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap gap-1 max-w-xs">
                          {spec.cctVariants?.slice(0, 5).map((v) => (
                            <span key={v.partNumber} className="px-1.5 py-0.2 rounded text-xs bg-surface-900 text-surface-300">
                              {v.cct}
                            </span>
                          ))}
                          {(spec.cctVariants?.length || 0) > 5 && (
                            <span className="text-xs text-surface-500">+{spec.cctVariants.length - 5}</span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSelectAndGoToStudio(spec.partNumber);
                          }}
                          className="px-2 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-xs font-bold transition-all"
                        >
                          Use in Studio →
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ─── TAB 2: PROFILES CATALOG ───────────────────────────────── */}
      {activeTab === 'profiles' && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 p-3 rounded-xl bg-surface-950 border border-surface-800 text-xs font-mono">
            <input
              type="text"
              placeholder="Search profiles by name, category, or dimensions..."
              value={profileSearch}
              onChange={(e) => setProfileSearch(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-surface-900 border border-surface-700 rounded-lg text-surface-200 focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="overflow-x-auto rounded-xl border border-surface-800 bg-surface-950">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-surface-900 text-surface-400 uppercase text-xs tracking-wider border-b border-surface-800">
                <tr>
                  <th className="py-2 px-3">Profile Name</th>
                  <th className="py-2 px-3">Category</th>
                  <th className="py-2 px-3">Mounting</th>
                  <th className="py-2 px-3 text-center">Outer W × H</th>
                  <th className="py-2 px-3 text-center">Inner Space</th>
                  <th className="py-2 px-3">Placement</th>
                  <th className="py-2 px-3">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-800">
                {filteredProfiles.map((p) => (
                  <tr key={p.name} className="hover:bg-surface-900/50">
                    <td className="py-2 px-3 font-bold text-amber-300">{p.name}</td>
                    <td className="py-2 px-3 text-surface-300">{p.category}</td>
                    <td className="py-2 px-3 text-surface-400">{p.mounting || '-'}</td>
                    <td className="py-2 px-3 text-center text-surface-300">
                      {p.crossSectionWidth || '-'} × {p.crossSectionHeight || '-'} mm
                    </td>
                    <td className="py-2 px-3 text-center">
                      <span className={`px-2 py-0.5 rounded text-xs font-bold ${
                        p.space ? 'bg-amber-500/10 text-amber-300 border border-amber-500/20' : 'text-surface-500'
                      }`}>
                        {p.spaceRaw || 'No space'}
                      </span>
                    </td>
                    <td className="py-2 px-3">
                      <span className={`px-1.5 py-0.5 rounded text-xs font-bold ${
                        p.effectiveLocation === 'Integral'
                          ? 'bg-emerald-500/10 text-emerald-300'
                          : 'bg-sky-500/10 text-sky-300'
                      }`}>
                        {p.effectiveLocation}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-surface-400 text-xs">{p.notes || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ─── TAB 3: DRIVERS CATALOG ────────────────────────────────── */}
      {activeTab === 'drivers' && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 p-3 rounded-xl bg-surface-950 border border-surface-800 text-xs font-mono">
            <input
              type="text"
              placeholder="Search drivers by part number, name, control, or dimensions..."
              value={driverSearch}
              onChange={(e) => setDriverSearch(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-surface-900 border border-surface-700 rounded-lg text-surface-200 focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="overflow-x-auto rounded-xl border border-surface-800 bg-surface-950">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-surface-900 text-surface-400 uppercase text-xs tracking-wider border-b border-surface-800">
                <tr>
                  <th className="py-2 px-3">Part #</th>
                  <th className="py-2 px-3">Description</th>
                  <th className="py-2 px-3">Control</th>
                  <th className="py-2 px-3">App</th>
                  <th className="py-2 px-3 text-center">Rated W</th>
                  <th className="py-2 px-3 text-center">Voltage Window</th>
                  <th className="py-2 px-3 text-center">Current Range</th>
                  <th className="py-2 px-3 text-center">Stock</th>
                  <th className="py-2 px-3">Dimensions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-800">
                {filteredDrivers.map((d) => (
                  <tr key={d.partNumber} className="hover:bg-surface-900/50">
                    <td className="py-2 px-3 font-bold text-amber-300">{d.partNumber}</td>
                    <td className="py-2 px-3 text-xs text-surface-300 line-clamp-1 max-w-sm">{d.driverName}</td>
                    <td className="py-2 px-3">
                      <span className="px-1.5 py-0.5 rounded text-xs bg-surface-900 border border-surface-800 text-surface-300">
                        {d.controlType || 'Non-Dim'}
                      </span>
                    </td>
                    <td className="py-2 px-3">
                      <span className={`px-1.5 py-0.5 rounded text-xs font-bold ${
                        d.isCV ? 'bg-sky-500/10 text-sky-300' : 'bg-amber-500/10 text-amber-300'
                      }`}>
                        {d.isCV ? 'CV' : 'CC'}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-center font-bold text-surface-200">{d.ratedPower ? `${d.ratedPower}W` : '-'}</td>
                    <td className="py-2 px-3 text-center text-surface-300">{d.voltageRaw || `${d.voltageMin}-${d.voltageMax}V`}</td>
                    <td className="py-2 px-3 text-center text-surface-300">
                      {d.currentMin && d.currentMax && d.currentMin !== d.currentMax
                        ? `${d.currentMin}-${d.currentMax} mA`
                        : `${d.currentMax || '-'} mA`}
                    </td>
                    <td className="py-2 px-3 text-center">
                      <span className={`px-1.5 py-0.5 rounded text-xs font-bold ${
                        (d.stock ?? 0) >= 10
                          ? 'text-emerald-400 bg-emerald-500/10'
                          : (d.stock ?? 0) > 0
                          ? 'text-amber-400 bg-amber-500/10'
                          : 'text-rose-400 bg-rose-500/10'
                      }`}>
                        {d.stock ?? 0}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-surface-400 text-xs">{d.dimensions || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
