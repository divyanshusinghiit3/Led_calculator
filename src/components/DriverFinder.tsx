import { Fragment, memo, useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../store/useStore';
import type { DriverCombo, DriverFinderResult, DriverMasterItem, DriverMatchCandidate, LedProfile } from '../types';

function driverLabel(driver: DriverMasterItem): string {
  return driver.shortName ? `${driver.shortName} (${driver.partNumber})` : driver.partNumber;
}

function displayNumber(value: number, decimals = 1): string {
  if (!Number.isFinite(value)) return '—';
  const rounded = Number(value.toFixed(decimals));
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(decimals).replace(/\.0+$/, '');
}

type TabId = 'best' | 'combos';

function DriverFinder(props?: {
  driverResult?: DriverFinderResult | null;
  ledProfile?: LedProfile;
}) {
  const storeState = useStore(useShallow(state => ({
    selectedDriverPartNumber: state.selectedDriverPartNumber,
    setSelectedDriverPartNumber: state.setSelectedDriverPartNumber,
    selectedComboId: state.selectedComboId,
    setSelectedComboId: state.setSelectedComboId,
    quantityRequested: state.quantityRequested,
    ledProfile: state.ledProfile,
    driverResult: state.driverResult,
    status: state.driverCalculationStatus,
    retry: state.runDriverCalculation,
  })));
  const {
    selectedDriverPartNumber,
    setSelectedDriverPartNumber,
    selectedComboId,
    setSelectedComboId,
    quantityRequested,
  } = storeState;
  const driverResult = props?.driverResult !== undefined ? props.driverResult : storeState.driverResult;
  const ledProfile = props?.ledProfile ?? storeState.ledProfile;

  const [tab, setTab] = useState<TabId>('best');
  const [comboSearch, setComboSearch] = useState('');
  const familyCombos = driverResult?.familyCombos;
  const orderedCombos = useMemo(() => [...(familyCombos ?? [])].sort((a, b) =>
    a.driverCount - b.driverCount ||
    (a.members[0].driver.familyNumber ?? Infinity) - (b.members[0].driver.familyNumber ?? Infinity)
  ), [familyCombos]);

  if (!driverResult) {
    if (storeState.status === 'calculating') return <p role="status">Calculating driver matches…</p>;
    if (storeState.status === 'error') return <button onClick={storeState.retry}>Couldn’t calculate matches. Retry</button>;
    return (
      <div className="glass-card p-5 text-center text-sm text-surface-400 border border-surface-800">
        Enter length and LED spec.
      </div>
    );
  }

  const {
    feasibleDrivers,
    bestMatch,
    splitFallback,
    calculation,
    sizeChecked,
    sizeNotCheckedReason,
  } = driverResult;

  const isCV = ledProfile.driveType === 'CV';
  const currentRunQty = Math.max(1, quantityRequested);
  const pDesign = calculation.designPower_W ?? calculation.totalPower_W;
  const exactI = Math.round(calculation.exactCurrent_mA ?? calculation.totalCurrent_mA);

  const activeSelectedCandidate =
    feasibleDrivers.find((d) => d.driver.partNumber === selectedDriverPartNumber) ||
    splitFallback?.matchingDrivers.find((d) => d.driver.partNumber === selectedDriverPartNumber) ||
    bestMatch ||
    splitFallback?.bestMatch ||
    null;

  const isSplitMode = Boolean(!bestMatch && splitFallback);
  const splitCount = activeSelectedCandidate?.splitCount ?? splitFallback?.splitCount ?? 1;
  const featuredRequiredQty = splitCount * currentRunQty;
  const candidateIsSelected = Boolean(
    bestMatch && activeSelectedCandidate?.driver.partNumber === bestMatch.driver.partNumber
  ) || (Boolean(selectedDriverPartNumber) && Boolean(activeSelectedCandidate));

  const familyCombosResolved = familyCombos ?? [];
  const chosenCombo = familyCombosResolved.find((combo) => combo.id === selectedComboId) || null;

  const normalizedComboSearch = comboSearch.trim().toLowerCase();
  const comboMatches = normalizedComboSearch
    ? orderedCombos.filter(
        (combo) =>
          combo.familyLabel.toLowerCase().includes(normalizedComboSearch) ||
          combo.controlType.toLowerCase().includes(normalizedComboSearch) ||
          combo.members.some((member) => driverLabel(member.driver).toLowerCase().includes(normalizedComboSearch))
      )
    : orderedCombos;

  const tabs: { id: TabId; label: string; count: number; hidden?: boolean }[] = [
    { id: 'best', label: 'Best match', count: bestMatch || chosenCombo ? 1 : 0 },
    {
      id: 'combos',
      label: 'Combinations',
      count: familyCombosResolved.length,
      hidden: familyCombosResolved.length === 0 && !chosenCombo,
    },
  ];

  const visibleTabs = tabs.filter((item) => !item.hidden);
  const activeTab = visibleTabs.some((item) => item.id === tab) ? tab : 'best';
  const bestSplitCount = bestMatch?.splitCount ?? 1;

  const candidatePower_W = (candidate: DriverMatchCandidate): number =>
    (candidate.candidateGroups || []).reduce((sum, group) => sum + (group.voltageV * group.setMa) / 1000, 0);

  const bestCandidatePower_W = (isSplitMode ? splitFallback?.maxPowerPerDriver_W ?? 0 : null) ?? (activeSelectedCandidate ? candidatePower_W(activeSelectedCandidate) : 0);

  // Cycle-through list: every passing single match plus CV split options, best first.
  const matchCycle = (() => {
    const seen = new Set<string>();
    const list: DriverMatchCandidate[] = [];
    for (const cand of [...feasibleDrivers, ...(splitFallback?.matchingDrivers ?? [])]) {
      if (seen.has(cand.driver.partNumber)) continue;
      seen.add(cand.driver.partNumber);
      list.push(cand);
    }
    return list;
  })();
  const currentMatchIndex = Math.max(
    0,
    matchCycle.findIndex((cand) => cand.driver.partNumber === activeSelectedCandidate?.driver.partNumber)
  );
  const stepMatch = (delta: number) => {
    if (matchCycle.length === 0) return;
    const next = (currentMatchIndex + delta + matchCycle.length) % matchCycle.length;
    setSelectedDriverPartNumber(matchCycle[next].driver.partNumber);
  };

  const reserveCandidate = activeSelectedCandidate;

  return (
    <div className="glass-card p-4 sm:p-5 space-y-4 border border-amber-500/20 bg-surface-900/60">
      {/* Header & Exact Calculation Formula Strip */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 pb-3 border-b border-surface-800">
        <div>
          <h3 className="text-lg font-bold text-surface-100">Driver matches</h3>
          <p className="text-xs text-surface-400 font-mono">
            {feasibleDrivers.length > 0
              ? `${feasibleDrivers.length} compatible ${bestSplitCount > 1 ? 'split matches' : 'drivers'}`
              : splitFallback
                ? `No single CV driver covers ${displayNumber(pDesign, 2)} W — offering ${splitFallback.splitCount} × identical CV drivers`
                : familyCombosResolved.length > 0
                  ? `No single driver fits — ${familyCombosResolved.length} same-family combination layout${familyCombosResolved.length === 1 ? '' : 's'} available`
                  : 'No driver found matching all hard filters'}
            {' · '}
            {sizeChecked ? 'Size checked per driver' : sizeNotCheckedReason || 'Size not checked'}
          </p>
          {storeState.status === 'calculating' && (
            <p role="status" className="mt-1 text-xs font-mono text-amber-300">
              Updating matches…
            </p>
          )}
          {storeState.status === 'error' && (
            <button
              type="button"
              onClick={storeState.retry}
              className="mt-1 text-xs font-mono text-rose-300 underline"
            >
              Couldn’t update matches. Retry
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
          <span className="px-2.5 py-1 rounded-lg bg-surface-950 border border-surface-700 text-surface-200 font-bold">
            {displayNumber(calculation.totalPower_W)} W · {calculation.totalCurrent_mA} mA · {displayNumber(calculation.voltageV)} V
          </span>
          {bestSplitCount > 1 && splitFallback && (
            <span className="px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300 font-bold">
              {splitFallback.splitCount} drivers / fixture
            </span>
          )}
          {chosenCombo && (
            <span className="px-2.5 py-1 rounded-lg bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 font-bold">
              {chosenCombo.familyLabel} · {chosenCombo.driverCount} drivers ·{' '}
              {displayNumber(chosenCombo.ratedPowerTotal_W, 2)} W rated
            </span>
          )}
        </div>
      </div>

      {/* Tabs */}
      {visibleTabs.length > 1 && (
        <div className="flex flex-wrap gap-1.5 rounded-xl border border-surface-800 bg-surface-950/70 p-1">
          {visibleTabs.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-2 rounded-lg text-xs font-bold transition-colors ${
                activeTab === item.id
                  ? 'bg-amber-500 text-surface-950'
                  : 'text-surface-300 hover:text-surface-100 hover:bg-surface-800'
              }`}
            >
              {item.label}
              <span
                className={`ml-1.5 font-mono ${
                  activeTab === item.id ? 'text-surface-950/70' : 'text-surface-500'
                }`}
              >
                {item.count}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* TAB 1: Best match + reservation + combination callout OR No Driver Found */}
      {activeTab === 'best' && (
        <section className="space-y-4">
          {chosenCombo ? (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-emerald-500 text-surface-950 text-[11px] font-mono font-bold uppercase">
                      Selected combination
                    </span>
                    <strong className="font-mono text-amber-300">{chosenCombo.familyLabel}</strong>
                    <span className="text-xs font-mono text-surface-300">{chosenCombo.controlType}</span>
                    <span className="text-xs font-mono text-surface-300">
                      {chosenCombo.driverCount} drivers · {displayNumber(chosenCombo.ratedPowerTotal_W, 2)} W rated ·{' '}
                      {displayNumber(chosenCombo.worstLoadPercent)}% worst load ·{' '}
                      {displayNumber((calculation.voltageV * chosenCombo.totalSet_mA) / 1000, 2)} W at set
                    </span>
                  </div>
                  <p className="text-xs text-surface-200 font-mono">
                    {chosenCombo.members.map((member) => `${member.count}× ${driverLabel(member.driver)}`).join(' + ')}
                  </p>
                  <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
                    {chosenCombo.units.map((unit, index) => {
                      const overdrive = unit.ratedMa !== undefined && unit.setMa > unit.ratedMa + 1e-9;
                      return (
                        <span
                          key={`${unit.partNumber}-${index}`}
                          className={`px-1.5 py-0.5 rounded bg-surface-900 border ${
                            overdrive ? 'border-amber-500/60 text-amber-200' : 'border-surface-700 text-surface-200'
                          }`}
                        >
                          {unit.sectionLabel} · {displayNumber(unit.sectionMm)} mm → {unit.partNumber} · need{' '}
                          {displayNumber(unit.needMa)} → set {displayNumber(unit.setMa)} mA
                          {unit.ratedMa !== undefined ? ` (rated ${displayNumber(unit.ratedMa)} mA)` : ''} ·{' '}
                          {displayNumber(unit.loadPercent)}%
                        </span>
                      );
                    })}
                  </div>
                  {chosenCombo.voltageWarnings && chosenCombo.voltageWarnings.length > 0 && (
                    <p className="text-xs font-mono text-amber-300">
                      ⚠ {chosenCombo.voltageWarnings.join(' · ')}
                    </p>
                  )}
                  {chosenCombo.hasSetpointOverdrive && (
                    <p className="text-xs font-mono text-amber-300">
                      ⚠ At least one programmed step is above its LED section rated current (within the +5% step-up allowance); check the highlighted sections.
                    </p>
                  )}
                  {chosenCombo.isUnverified && (
                    <p className="text-xs font-mono text-amber-300">
                      {chosenCombo.unverifiedReasons?.join(' · ') || 'Confirm setpoints on the driver datasheet.'}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setTab('combos')}
                    className="px-3 py-1.5 rounded-lg bg-surface-900 hover:bg-surface-800 border border-surface-700 text-surface-200 font-bold text-xs"
                  >
                    All combinations
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedComboId(null)}
                    className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-surface-950 font-bold text-xs"
                  >
                    Back to single driver
                  </button>
                </div>
              </div>
            </div>
          ) : activeSelectedCandidate ? (
            <>
              {matchCycle.length > 1 && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-surface-800 bg-surface-950/70 px-2 py-1.5 font-mono text-xs">
                  <button
                    type="button"
                    onClick={() => stepMatch(-1)}
                    className="px-3 py-1.5 rounded-lg bg-surface-900 border border-surface-700 text-surface-200 font-bold hover:border-amber-500"
                  >
                    ← Previous
                  </button>
                  <span className="text-surface-300 text-center">
                    Match <strong className="text-amber-300">{currentMatchIndex + 1}</strong> of {matchCycle.length} ·{' '}
                    <span className="text-surface-100">{activeSelectedCandidate.driver.partNumber}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => stepMatch(1)}
                    className="px-3 py-1.5 rounded-lg bg-surface-900 border border-surface-700 text-surface-200 font-bold hover:border-amber-500"
                  >
                    Next →
                  </button>
                </div>
              )}

              <DriverCard
                candidate={activeSelectedCandidate}
                isSelected={candidateIsSelected}
                maxLoadingPercent={calculation.maxLoadingPercent}
                totalPower_W={bestCandidatePower_W}
                powerLabel={isSplitMode ? 'max' : undefined}
                requiredQty={featuredRequiredQty}
                onSelect={() => setSelectedDriverPartNumber(null)}
              />

              {!isSplitMode && familyCombosResolved.length > 0 && bestCandidatePower_W > 0 && (
                <ComboCallout combos={familyCombosResolved} onView={() => setTab('combos')} />
              )}

              <ReserveBar
                candidate={reserveCandidate}
                requiredQty={featuredRequiredQty}
                suggestedOwner=""
              />
            </>
          ) : (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-rose-500/40 bg-rose-500/10 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={`text-base font-bold ${familyCombosResolved.length > 0 ? 'text-amber-200' : 'text-rose-200'}`}>
                    {familyCombosResolved.length > 0
                      ? `No single driver found — ${familyCombosResolved.length} combination layout${familyCombosResolved.length === 1 ? '' : 's'} available`
                      : 'No driver found'}
                  </span>
                  {familyCombosResolved.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setTab('combos')}
                      className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-surface-950 font-bold text-xs"
                    >
                      View combinations →
                    </button>
                  ) : null}
                </div>
                <p className="text-xs text-surface-300 font-mono">
                  {familyCombosResolved.length > 0
                    ? `No single driver for ${isCV ? 'CV' : 'CC'} ${displayNumber(calculation.voltageV)} V · ${displayNumber(pDesign, 2)} W${!isCV ? ` · ${displayNumber(exactI)} mA` : ''} · ${ledProfile.dimmingPreference || 'Any control'}. ${familyCombosResolved.length} combination layout${familyCombosResolved.length === 1 ? '' : 's'} below.`
                    : `No driver passed all filters for ${isCV ? 'CV' : 'CC'} ${displayNumber(calculation.voltageV)} V · ${displayNumber(pDesign, 2)} W${!isCV ? ` · ${displayNumber(exactI)} mA` : ''} · ${ledProfile.dimmingPreference || 'Any control'}.`}
                </p>
              </div>

            </div>
          )}
        </section>
      )}

      {/* TAB 2: Same-family combinations */}
      {activeTab === 'combos' && (
        <section className="space-y-3">
          <p className="text-xs text-surface-400">
            Need (mA) · Set (mA)
          </p>
          <p className="text-[11px] text-surface-500">
            Stock-short layouts stay visible and are marked “Stock short”.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              aria-label="Filter combinations by family or driver part number"
              placeholder="Family or driver part number"
              value={comboSearch}
              onChange={(event) => setComboSearch(event.target.value)}
              className="w-full sm:w-72 rounded-lg border border-surface-800 bg-surface-950 px-3 py-2 text-sm text-surface-100 focus:outline-none focus:border-amber-500"
            />
          </div>
          {comboMatches.length === 0 ? (
            <p className="text-sm text-surface-400">No layouts match this search.</p>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {comboMatches.map((combo, index) => (
                <Fragment key={combo.id}>
                {comboMatches[index - 1]?.driverCount !== combo.driverCount && (
                  <h3 className="col-span-full text-sm font-bold text-surface-200">{combo.driverCount} drivers</h3>
                )}
                <ComboCard
                  combo={combo}
                  batchQty={currentRunQty}
                  isActive={combo.id === chosenCombo?.id}
                  onSelect={() => {
                    setSelectedComboId(combo.id);
                    setTab('best');
                  }}
                />
                </Fragment>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

// ─── Sub-Component: Driver Card ──────────────────────────────────────

function DriverCard({
  candidate,
  isSelected,
  maxLoadingPercent,
  totalPower_W,
  powerLabel,
  requiredQty,
  onSelect,
}: {
  candidate: DriverMatchCandidate;
  isSelected: boolean;
  maxLoadingPercent: number;
  totalPower_W: number;
  powerLabel?: string;
  requiredQty: number;
  onSelect: () => void;
}) {
  const { driver, loadPercent, spaceUsedPercent, sizeChecked, sizeReason, fitsProfile } = candidate;
  const setValues = [...new Set((candidate.candidateGroups || []).map((group) => group.setMa))];
  const setLabel = setValues.length > 0 ? `Set ${setValues.join('/')} mA` : null;
  const flickerLabel =
    driver.flicker === 'flicker-free' ? 'Flicker-free' : driver.flicker === 'flicker' ? 'Flicker' : null;
  const loadColor = loadPercent > maxLoadingPercent ? 'bg-rose-500' : loadPercent > 80 ? 'bg-amber-500' : 'bg-emerald-500';
  const avail = driver.availableStock !== undefined ? driver.availableStock : driver.stock;
  const short = avail !== null && avail < requiredQty;
  const dims = driver.dimensionRaw || driver.dimensions || (driver.length && driver.width && driver.height ? `${driver.length} × ${driver.width} × ${driver.height} mm` : null);
  const isRemoteUnlisted = Boolean(sizeReason) && (sizeReason ?? '').toLowerCase().startsWith('remote');
  const sizeLine = sizeChecked
    ? fitsProfile
      ? `Fits${spaceUsedPercent === null ? '' : ` · cavity ${spaceUsedPercent}%`}`
      : 'Does not fit cavity'
    : 'Size not checked';
  const sizeText = driver.sizeKnown && dims ? `${dims} · ${sizeLine}` : isRemoteUnlisted ? `Remote · size unlisted` : 'Size unlisted · check datasheet';

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') onSelect();
      }}
      className={`w-full p-4 rounded-xl border text-left transition-all cursor-pointer ${
        isSelected ? 'bg-surface-950 border-amber-500/60 ring-1 ring-amber-500/30' : 'bg-surface-950 border-surface-800 hover:border-amber-500/50'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-lg font-bold text-amber-300">{driver.partNumber}</span>
            <span className="text-xs font-mono text-surface-300 px-1.5 py-0.5 rounded bg-surface-900 border border-surface-800">
              Family {driver.familyNumber ?? '—'}
            </span>
            <span className="text-xs font-mono text-surface-300">{driver.controlType || 'Non-Dim'}</span>
            {flickerLabel && <span className="text-xs font-mono text-surface-400">{flickerLabel}</span>}
            {driver.selv && <span className="text-xs font-mono text-surface-400">{driver.selv}</span>}
          </div>
          <p className="text-sm text-surface-200">{driver.driverName}</p>
          <p className="text-xs font-mono text-surface-400">{sizeText}</p>
          {candidate.voltageEdgeWarning && (
            <p className="text-xs font-mono text-amber-300">⚠ {candidate.voltageEdgeWarning}</p>
          )}
          {candidate.isUnverified && (
            <p className="text-xs font-mono text-amber-300">
              ⚠ {candidate.unverifiedReasons?.[0] || 'Programming step unverified.'}
            </p>
          )}
        </div>

        <div className="text-right space-y-1">
          <span className={`block text-xs font-mono font-bold ${short ? 'text-rose-300' : 'text-emerald-300'}`}>
            {avail === null ? 'Stock unlisted' : `Available ${avail} · need ${requiredQty}`}
          </span>
          {driver.reservedQty && driver.reservedQty > 0 ? (
            <span className="block text-[11px] font-mono text-amber-300">{driver.reservedQty} held by others</span>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-3 text-xs font-mono">
        <div>
          <span className="block text-surface-400">Current</span>
          <strong className="text-base text-surface-100">
            {driver.currentMin ?? '—'} – {driver.currentMax ?? '—'} mA
          </strong>
          {setLabel && <span className="block text-[11px] text-amber-300">{setLabel}</span>}
          {candidate.setpointOvershootPercent !== null && candidate.setpointOvershootPercent !== undefined &&
            candidate.setpointOvershootPercent > 0.05 && (
              <span className="block text-[11px] text-surface-400">
                +{displayNumber(candidate.setpointOvershootPercent, 2)}% above need
              </span>
            )}
          {driver.currentStepRaw && driver.currentStepRaw !== 'N/A' && (
            <span className="block text-[11px] text-surface-400">Step {driver.currentStepRaw}</span>
          )}
        </div>

        <div>
          <span className="block text-surface-400">Voltage</span>
          <strong className="text-base text-surface-100">
            {driver.voltageRaw || `${driver.voltageMin}–${driver.voltageMax} V`}
          </strong>
          {candidate.voltageMarginPercent !== null && candidate.voltageMarginPercent !== undefined && (
            <span className={`block text-[11px] ${candidate.voltageEdgeWarning ? 'text-amber-300' : 'text-surface-400'}`}>
              {displayNumber(candidate.voltageMarginPercent)}% headroom
            </span>
          )}
        </div>

        <div>
          <span className="block text-surface-400">Rated</span>
          <strong className="text-base text-amber-300">{driver.ratedPower} W</strong>
        </div>

        <div>
          <span className="block text-surface-400">Load</span>
          <strong className={`text-base ${loadPercent > maxLoadingPercent ? 'text-rose-300' : 'text-emerald-300'}`}>
            {loadPercent}%
          </strong>
        </div>
      </div>

      <div className="mt-2 h-2 rounded-full bg-surface-900 overflow-hidden">
        <div className={`h-full rounded-full ${loadColor}`} style={{ width: `${Math.min(100, loadPercent)}%` }} />
      </div>

      <p className="mt-1 text-xs font-mono text-surface-400">
        {powerLabel ? `${powerLabel} ` : ''}
        {displayNumber(totalPower_W, 2)} W at set ÷ {displayNumber(candidate.effectiveMaxPowerW ?? driver.ratedPower ?? 0, 1)} W max
      </p>
    </div>
  );
}

// ─── Sub-Component: Reservation bar ──────────────────────────────────

function ReserveBar({
  candidate,
  requiredQty,
  suggestedOwner,
}: {
  candidate: DriverMatchCandidate | null;
  requiredQty: number;
  suggestedOwner: string;
}) {
  const {
    teamStockConfig,
    configureTeamStock,
    getDriverAvailability,
    reserveDriverStock,
    releaseDriverReservation,
    teamStockLedger,
  } = useStore();
  const [qty, setQty] = useState(requiredQty);
  const [owner, setOwner] = useState(suggestedOwner);
  const [myName, setMyName] = useState(teamStockConfig.userName);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    setMyName(teamStockConfig.userName);
  }, [teamStockConfig.userName]);
  const availability = candidate ? getDriverAvailability(candidate.driver.partNumber) : getDriverAvailability('');
  const ownReservation = teamStockLedger.reservations.find(
    (reservation) =>
      reservation.partNumber === candidate?.driver.partNumber &&
      reservation.deviceId === teamStockConfig.deviceId &&
      (reservation.expiresAt === null || reservation.expiresAt > Date.now())
  );

  const reserve = () => {
    setMessage(null);
    const quantity = Math.max(1, Math.round(qty));
    if (!myName.trim()) {
      setMessage('Add your name so others know who reserved it.');
      return;
    }
    if (quantity > availability.free) {
      setMessage(
        availability.free > 0
          ? `Only ${availability.free} can be reserved right now.`
          : 'This stock is already fully reserved.'
      );
      return;
    }
    if (myName.trim() !== teamStockConfig.userName) {
      configureTeamStock({ userName: myName.trim() });
    }
    const reservedFor = owner.trim() || myName.trim();
    reserveDriverStock(
      candidate?.driver.partNumber ?? '',
      quantity,
      reservedFor,
      '',
      teamStockConfig.defaultReserveHours
    );
    setMessage(`Reserved ${quantity} for ${reservedFor}.`);
  };

  return (
    <div className="rounded-xl border border-surface-700 bg-surface-950 p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-wider text-surface-400">Reserve this driver</span>
        <span className="text-[11px] font-mono text-surface-400">
          On hand {availability.onHand} ·{' '}
          <span className="text-amber-300">{availability.reservedByOthers} held elsewhere</span> ·{' '}
          <span className="text-emerald-300">{availability.free} free</span>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={myName}
          onChange={(e) => setMyName(e.target.value)}
          placeholder="Your name"
          className="w-32 min-h-9 bg-surface-950 border border-surface-700 rounded-lg px-2 py-1 text-sm text-surface-200 focus:outline-none focus:border-amber-500"
        />
        <input
          type="text"
          value={owner}
          onChange={(e) => setOwner(e.target.value)}
          placeholder="For whom / project"
          className="flex-1 min-w-[9rem] min-h-9 bg-surface-950 border border-surface-700 rounded-lg px-2 py-1 text-sm text-surface-200 focus:outline-none focus:border-amber-500"
        />
        <label className="text-xs font-mono text-surface-400">
          Qty
          <input
            type="number"
            min={1}
            value={qty}
            onChange={(e) => setQty(Math.max(1, Number(e.target.value)))}
            className="ml-1 w-16 min-h-9 bg-surface-950 border border-surface-700 rounded-lg px-2 py-1 text-sm font-mono text-surface-100 focus:outline-none focus:border-amber-500"
          />
        </label>
        <button
          type="button"
          onClick={reserve}
          disabled={availability.free <= 0}
          className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed text-surface-950 text-xs font-bold"
        >
          Reserve
        </button>
        {ownReservation && (
          <button
            type="button"
            onClick={() => releaseDriverReservation(ownReservation.id)}
            className="px-3 py-1.5 rounded-lg bg-surface-800 hover:bg-rose-500 hover:text-surface-950 text-surface-200 text-xs font-bold"
          >
            Release mine ({ownReservation.qty})
          </button>
        )}
      </div>
      {message && (
        <p className={`text-xs font-mono ${message.startsWith('Reserved') ? 'text-emerald-300' : 'text-amber-300'}`}>
          {message}
        </p>
      )}
    </div>
  );
}

// ─── Sub-Component: Combination Callout ─────────────────────────────

function ComboCallout({ combos, onView }: { combos: DriverCombo[]; onView: () => void }) {
  const best = combos[0];
  return (
    <button
      type="button"
      onClick={onView}
      className="w-full text-left rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/15 px-3.5 py-2.5 font-mono text-xs transition-colors"
    >
      <span className="block font-bold text-emerald-200">
        {combos.length} same-family combination layout{combos.length === 1 ? '' : 's'} available
      </span>
      <span className="block text-surface-300">
        Best: {best.members.map((member) => `${member.count}× ${driverLabel(member.driver)}`).join(' + ')} ·{' '}
        {best.driverCount} sections · {displayNumber(best.ratedPowerTotal_W, 1)} W rated ·{' '}
        {displayNumber(best.worstLoadPercent)}% worst load
      </span>
      <span className="block text-amber-300 font-bold">View combinations →</span>
    </button>
  );
}

// ─── Sub-Component: Combination Card ─────────────────────────────────

function ComboCard({
  combo,
  batchQty,
  isActive,
  onSelect,
}: {
  combo: DriverCombo;
  batchQty: number;
  isActive: boolean;
  onSelect: () => void;
}) {
  const shortMembers = combo.members.filter(
    (member) => member.stockAvailable !== null && member.stockAvailable < member.stockNeed
  );

  return (
    <button
      type="button"
      onClick={onSelect}
      className={`w-full p-3 rounded-xl border text-left transition-all space-y-2 font-mono ${
        isActive ? 'bg-surface-950 border-emerald-500/60 ring-1 ring-emerald-500/30' : 'bg-surface-950 border-surface-800 hover:border-emerald-500/50'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <strong className="font-mono text-sm text-amber-300">{combo.familyLabel}</strong>
          <span className="text-xs font-mono text-surface-400">{combo.controlType}</span>
          <span className="text-xs font-mono text-surface-300">{displayNumber(combo.ratedPowerTotal_W, 1)} W rated</span>
          {combo.isUnverified && <span className="text-xs font-mono text-amber-300">Step unverified</span>}
        </div>
        <span className={`text-xs font-mono font-bold ${combo.stockOk ? 'text-emerald-300' : 'text-rose-300'}`}>
          {combo.stockOk ? 'Stock OK' : 'Stock short'} · {combo.driverCount * batchQty} total
        </span>
      </div>

      <p className="text-xs text-surface-200">
        {combo.members.map((member) => `${member.count}× ${driverLabel(member.driver)}`).join(' + ')}
      </p>

      <div className="space-y-1">
        {combo.units.map((unit, index) => {
          const member = combo.members.find(m => m.driver.partNumber === unit.partNumber);
          const overdrive = unit.ratedMa !== undefined && unit.setMa > unit.ratedMa + 1e-9;
          return (
            <div
              key={`${unit.partNumber}-${index}`}
              className={`flex flex-wrap items-center justify-between gap-1 rounded px-2 py-1 text-[11px] ${
                overdrive ? 'bg-amber-500/10 border border-amber-500/40' : 'bg-surface-900'
              }`}
            >
              <span className="text-surface-200">
                {displayNumber(unit.sectionMm, 2)} mm → {unit.partNumber}
              </span>
              <span className={overdrive ? 'text-amber-200' : 'text-surface-200'}>
                need {displayNumber(unit.needMa)} mA · set {displayNumber(unit.setMa)} mA
                {unit.ratedMa !== undefined ? ` · rated ${displayNumber(unit.ratedMa)} mA` : ''} · range{' '}
                {member?.driver.currentMin ?? '—'} – {member?.driver.currentMax ?? '—'} mA · {displayNumber(unit.loadPercent)}%
              </span>
            </div>
          );
        })}
      </div>

      {combo.voltageWarnings && combo.voltageWarnings.length > 0 && (
        <p className="text-[11px] text-amber-300">⚠ {combo.voltageWarnings.join(' · ')}</p>
      )}
      {combo.hasSetpointOverdrive && (
        <p className="text-[11px] text-amber-300">
          ⚠ At least one programmed step is above its LED section rated current (within the +5% step-up allowance).
        </p>
      )}

      <div className="flex items-center justify-between text-xs font-mono">
        <span className="text-surface-400">
          {!combo.members[0]?.driver.isCV && <>
            Need {displayNumber(combo.totalNeed_mA)} mA · set {displayNumber(combo.totalSet_mA)} mA
            {combo.totalSet_mA > combo.totalNeed_mA + 0.05 ? ` (+${displayNumber(combo.totalSet_mA - combo.totalNeed_mA)} mA)` : ''}
          </>}
        </span>
        <span className={isActive ? 'text-emerald-300 font-bold' : 'text-surface-300 font-bold'}>
          {isActive ? 'Selected' : 'Select'}
        </span>
      </div>

      {shortMembers.length > 0 && (
        <p className="text-[11px] text-rose-300">
          Short: {shortMembers.map((member) => `${member.driver.partNumber} (${member.stockAvailable ?? 'unknown'}/${member.stockNeed})`).join(' · ')}
        </p>
      )}
    </button>
  );
}

export default memo(DriverFinder);
