import { useEffect, useState } from 'react';
import { useStore } from '../store/useStore';
import type { DrawingFixtureItem } from '../types';
import { exportDriverCurrentsExcel } from '../utils/excelExport';

function FixtureQuantityInput({
  value,
  label,
  onCommit,
}: {
  value: number;
  label: string;
  onCommit: (quantity: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = () => {
    const parsed = Math.floor(Number(draft));
    const next = Number.isFinite(parsed) && parsed > 0 ? Math.min(1000, parsed) : value;
    setDraft(String(next));
    if (next !== value) onCommit(next);
  };

  return (
    <input
      type="number"
      min={1}
      max={1000}
      step={1}
      inputMode="numeric"
      aria-label={label}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
      className="w-16 bg-surface-950 border border-surface-700 text-amber-300 font-bold text-xs rounded px-2 py-0.5 font-mono text-center focus:border-amber-500 focus:outline-none"
    />
  );
}

function driverCurrentLabel(row: DrawingFixtureItem): string {
  if (row.driverCombo) {
    const units = row.driverCombo.units || [];
    return row.driverCombo.members
      .map((member) => {
        const setpoints = units.length > 0
          ? [
              ...new Set(
                units
                  .filter((unit) => unit.partNumber === member.partNumber)
                  .map((unit) => unit.setMa)
                  .filter((value) => value > 0)
              ),
            ]
          : member.setMa > 0
            ? [member.setMa]
            : [];
        const setpoint = setpoints.length > 0 ? ` @ ${setpoints.join('/')} mA` : '';
        return `${member.count}× ${member.partNumber}${setpoint}`;
      })
      .join(' + ');
  }
  if (!row.selectedDriverPartNumber) return 'No driver selected';
  const splitCount = row.splitCount || 1;
  // Split rows store the highest per-driver setpoint in totalCurrent_mA.
  const perDriverMa = row.totalCurrent_mA || null;
  return `${splitCount}× ${row.selectedDriverPartNumber}${perDriverMa ? ` @ ${perDriverMa} mA max` : ''}`;
}

export default function DrawingTable() {
  const {
    drawingFixtures,
    inventoryDrivers,
    removeDrawingFixture,
    clearDrawingFixtures,
    addCurrentToDrawingTable,
    updateDrawingFixtureDriver,
    updateDrawingFixtureQuantity,
    driverCalculationStatus,
  } = useStore();

  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);

  const driverRows = drawingFixtures.filter((f) => f.source !== 'led' && !f.sessionLogId);
  const shortNameByPart = new Map(inventoryDrivers.map((driver) => [driver.partNumber, driver.shortName]));

  // Aggregate Bill of Materials (BOM) for Drivers
  const driverBom: Record<
    string,
    {
      partNumber: string;
      driverName: string;
      controlType: string;
      stock: number;
      ratedPower: number | null;
      voltageRaw: string | null;
      currentMaxRaw: string | null;
      totalDriversNeeded: number;
      trackedDeducted: number;
      trackedUnmet: number;
      untrackedUsed: number;
      fixtureCount: number;
    }
  > = {};

  // Aggregate Bill of Materials (BOM) for LED Subparts (v4)
  const subpartBom: Record<
    string,
    {
      partNumber: string;
      name: string;
      lengthMm: number;
      cct: string;
      isCutPiece: boolean;
      cutFromLengthMm?: number;
      totalPiecesNeeded: number;
      fixtureCount: number;
    }
  > = {};

  let totalFixturesCount = 0;
  let totalDrawingLengthMm = 0;

  driverRows.forEach((fix) => {
    totalFixturesCount += fix.quantity;
    totalDrawingLengthMm += (fix.fixtureLengthMm || fix.requestedLengthMm) * fix.quantity;
    const allocMap = new Map((fix.driverStockAllocations || []).map((a) => [a.partNumber, a]));

    // Driver BOM aggregation
    if (fix.driverCombo) {
      fix.driverCombo.members.forEach((member) => {
        const driverInfo = inventoryDrivers.find((d) => d.partNumber === member.partNumber);
        const alloc = allocMap.get(member.partNumber);
        const needed = member.count * fix.quantity;
        if (!driverBom[member.partNumber]) {
          driverBom[member.partNumber] = {
            partNumber: member.partNumber,
            driverName: alloc?.driverName || driverInfo?.driverName || '(Combination member)',
            controlType: driverInfo?.controlType || fix.driverCombo!.controlType,
            stock: driverInfo?.stock ?? 0,
            ratedPower: driverInfo?.ratedPower ?? null,
            voltageRaw: driverInfo?.voltageRaw ?? null,
            currentMaxRaw: driverInfo?.currentMaxRaw ?? null,
            totalDriversNeeded: 0,
            trackedDeducted: 0,
            trackedUnmet: 0,
            untrackedUsed: 0,
            fixtureCount: 0,
          };
        }
        driverBom[member.partNumber].totalDriversNeeded += needed;
        if (alloc) {
          driverBom[member.partNumber].trackedDeducted += alloc.deductedQty;
          driverBom[member.partNumber].trackedUnmet += Math.max(0, alloc.qtyNeeded - alloc.deductedQty);
        } else {
          driverBom[member.partNumber].untrackedUsed += needed;
        }
        driverBom[member.partNumber].fixtureCount += fix.quantity;
      });
    } else {
      const partNo = fix.selectedDriverPartNumber || 'UNASSIGNED';
      const driverInfo = inventoryDrivers.find((d) => d.partNumber === partNo);
      const alloc = allocMap.get(partNo);
      const driversForThisFixture = (fix.splitCount || 1) * fix.quantity;

      if (!driverBom[partNo]) {
        driverBom[partNo] = {
          partNumber: partNo,
          driverName: alloc?.driverName || driverInfo?.driverName || fix.selectedDriver?.driverName || '(No driver assigned)',
          controlType: driverInfo?.controlType || 'N/A',
          stock: driverInfo?.stock ?? 0,
          ratedPower: driverInfo?.ratedPower ?? null,
          voltageRaw: driverInfo?.voltageRaw ?? null,
          currentMaxRaw: driverInfo?.currentMaxRaw ?? null,
          totalDriversNeeded: 0,
          trackedDeducted: 0,
          trackedUnmet: 0,
          untrackedUsed: 0,
          fixtureCount: 0,
        };
      }

      driverBom[partNo].totalDriversNeeded += driversForThisFixture;
      if (alloc) {
        driverBom[partNo].trackedDeducted += alloc.deductedQty;
        driverBom[partNo].trackedUnmet += Math.max(0, alloc.qtyNeeded - alloc.deductedQty);
      } else {
        driverBom[partNo].untrackedUsed += driversForThisFixture;
      }
      driverBom[partNo].fixtureCount += fix.quantity;
    }

    // Subparts BOM aggregation
    if (fix.bom && fix.bom.length > 0) {
      fix.bom.forEach((sp) => {
        const key = `${sp.partNumber}-${sp.lengthMm}-${sp.isCutPiece ? 'cut' : 'std'}`;
        if (!subpartBom[key]) {
          subpartBom[key] = {
            partNumber: sp.partNumber,
            name: sp.name,
            lengthMm: sp.lengthMm,
            cct: sp.cct,
            isCutPiece: sp.isCutPiece,
            cutFromLengthMm: sp.cutFromLengthMm,
            totalPiecesNeeded: 0,
            fixtureCount: 0,
          };
        }
        subpartBom[key].totalPiecesNeeded += sp.count * fix.quantity;
        subpartBom[key].fixtureCount += fix.quantity;
      });
    }
  });

  const totalDrawingMeters = (totalDrawingLengthMm / 1000).toFixed(2);
  const totalDriversAllRows = Object.values(driverBom).reduce((sum, b) => sum + b.totalDriversNeeded, 0);
  const totalSubpartsAllRows = Object.values(subpartBom).reduce((sum, b) => sum + b.totalPiecesNeeded, 0);

  return (
    <div className="glass-card p-4 sm:p-5 space-y-5 border border-amber-500/20 bg-surface-900/60">
      {/* Table Header & Top Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-surface-800">
        <div>
          <h3 className="text-lg font-bold text-surface-100">Drawing manifest</h3>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          <button
            type="button"
            onClick={addCurrentToDrawingTable}
            disabled={driverCalculationStatus !== 'idle'}
            className="px-3 py-1.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-surface-950 font-bold rounded-lg shadow-sm transition-all disabled:opacity-40 disabled:cursor-not-allowed"
          >
            + Add Current Run to Table
          </button>
          {driverRows.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => exportDriverCurrentsExcel(driverRows, inventoryDrivers)}
                className="px-3 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-surface-950 rounded-lg font-bold transition-all flex items-center gap-1.5"
                title="Export each drawing section’s calculated current, driver name, set current and quantity"
              >
                <span>📊 Export Driver Currents Excel</span>
              </button>
              <button
                type="button"
                onClick={clearDrawingFixtures}
                className="px-2.5 py-1.5 text-surface-400 hover:text-rose-400 border border-surface-700 hover:border-rose-500/30 rounded-lg transition-all"
                title="Clear saved drawing selections and restore deducted driver stock"
              >
                Clear Table
              </button>
            </>
          )}
        </div>
      </div>

      {/* Driver current overview */}
      <div className="rounded-xl border border-surface-800 bg-surface-950 p-3 space-y-2 text-xs font-mono">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-surface-300">
            Driver currents
          </span>
          <span className="text-surface-400">
            {totalFixturesCount} fixtures · {totalDriversAllRows} drivers · {totalDrawingMeters} m
          </span>
        </div>
        {driverRows.length === 0 ? (
          <p className="text-surface-500">No runs saved yet.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
            {driverRows.map((row) => {
              const isSplitRow = (row.splitCount || 1) > 1 && !row.driverCombo;
              const currentLabel = isSplitRow ? 'max/driver' : 'fixture';
              const currentParts = [
                row.totalCurrent_mA ? `${row.totalCurrent_mA} mA ${currentLabel}` : null,
                row.totalPower_W
                  ? `${Number(row.totalPower_W.toFixed(1))} W ${currentLabel}`
                  : null,
                row.loadPercent ? `${row.loadPercent}% load` : null,
                row.voltageV ? `${row.voltageV} V` : null,
              ].filter(Boolean);
              return (
                <div
                  key={row.id}
                  className="rounded-lg border border-surface-800 bg-surface-900/60 px-2.5 py-2 space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-amber-300">#{row.tag}</span>
                    <span className="text-surface-400">
                      {row.quantity}× {row.fixtureLengthMm} mm
                    </span>
                  </div>
                  <div className="text-surface-100 break-words">{driverCurrentLabel(row)}</div>
                  <div className="text-surface-400">{currentParts.join(' · ')}</div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Drawing Fixture Rows Table */}
      {driverRows.length === 0 ? (
        <div className="p-8 text-center space-y-2 border border-surface-800/80 rounded-xl bg-surface-950/40">
          <p className="text-sm font-mono text-surface-400">
            No saved selections yet. Enter a Drawing No., choose your LED &amp; driver, and click <strong>+ Save to Drawing</strong> or <strong>+ Add Current Run to Table</strong>.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-surface-800 bg-surface-950">
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-surface-900 text-surface-400 uppercase text-xs tracking-wider border-b border-surface-800">
              <tr>
                <th className="py-2.5 px-3">#</th>
                <th className="py-2.5 px-3">Drawing No.</th>
                <th className="py-2.5 px-3">LED Spec</th>
                <th className="py-2.5 px-3">Target mm</th>
                <th className="py-2.5 px-3">LED / Fixture mm</th>
                <th className="py-2.5 px-3 text-center">Qty</th>
                <th className="py-2.5 px-3">Selected Driver</th>
                <th className="py-2.5 px-3 text-center">Load %</th>
                <th className="py-2.5 px-3 text-center">Driver Qty</th>
                <th className="py-2.5 px-3 text-center">Stock Left</th>
                <th className="py-2.5 px-3 text-center">BOM</th>
                <th className="py-2.5 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-800">
              {driverRows.map((row, idx) => {
                const totalDriverQtyForRow = (row.splitCount || 1) * row.quantity;
                const isExpanded = expandedRowId === row.id;

                return (
                  <tr key={row.id} className="hover:bg-surface-900/50 transition-colors">
                    <td className="py-2.5 px-3 font-bold text-amber-400">#{idx + 1}</td>
                    <td className="py-2.5 px-3 font-bold text-surface-100">
                      <span className="text-emerald-300">#{row.tag}</span>
                      <div className="text-[11px] text-surface-500 font-normal">
                        {row.cct} · {row.cri} CRI
                      </div>
                      <div className="text-[11px] text-amber-300/90 font-normal">
                        {row.driverCombo
                          ? row.driverCombo.members.map((m) => `${m.count}× ${shortNameByPart.get(m.partNumber) || m.partNumber}`).join(' + ')
                          : shortNameByPart.get(row.selectedDriverPartNumber || '') || row.selectedDriverPartNumber || 'No driver'}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      {row.ledSpec ? (
                        <div className="space-y-0.5 max-w-[220px]">
                          <div className="text-amber-300 font-bold text-xs">{row.ledSpec.partNumber}</div>
                          <div className="text-xs text-surface-300 truncate" title={row.ledSpec.name}>
                            {row.ledSpec.name}
                          </div>
                          <div className="text-xs text-surface-500">
                            {row.ledSpec.voltageV !== null ? `${row.ledSpec.voltageV} V` : '—'}
                            {row.ledSpec.operatingCurrent_mA ? ` · ${row.ledSpec.operatingCurrent_mA} mA` : ''}
                          </div>
                        </div>
                      ) : (
                        <span className="text-surface-600 text-xs">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-surface-200">{row.requestedLengthMm}mm</td>
                    <td className="py-2.5 px-3 text-surface-300">
                      {row.ledLengthMm}mm LED <span className="text-surface-500">/</span> {row.fixtureLengthMm}mm total
                    </td>
                    <td className="py-2.5 px-3 text-center font-bold text-surface-100">
                      <FixtureQuantityInput
                        value={row.quantity}
                        label={`Quantity for run ${row.tag}`}
                        onCommit={(quantity) => updateDrawingFixtureQuantity(row.id, quantity)}
                      />
                    </td>
                    <td className="py-2.5 px-3">
                      {row.driverCombo ? (
                        <div className="space-y-0.5">
                          <div className="text-amber-300 font-bold text-xs">
                            🔀 {row.driverCombo.familyLabel} · {row.driverCombo.controlType}
                          </div>
                          <div className="text-xs text-surface-200">
                            {row.driverCombo.members.map((m) => `${m.count}× ${m.partNumber}`).join(' + ')}
                          </div>
                          <div className="text-xs text-surface-500">
                            {row.driverCombo.driverCount} drivers/fixture · {row.driverCombo.ratedPowerTotal_W} W rated
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-1.5">
                            <select
                              value={row.selectedDriverPartNumber || ''}
                              onChange={(e) => updateDrawingFixtureDriver(row.id, e.target.value)}
                              className="bg-surface-950 border border-surface-700 text-amber-300 font-bold text-xs rounded px-2 py-0.5 font-mono focus:border-amber-500"
                            >
                              {row.selectedDriverPartNumber && (
                                <option value={row.selectedDriverPartNumber}>
                                  {row.selectedDriverPartNumber}
                                </option>
                              )}
                              {inventoryDrivers.filter((d) => d.partNumber !== row.selectedDriverPartNumber).slice(0, 30).map((d) => (
                                <option key={d.partNumber} value={d.partNumber}>
                                  {d.partNumber} - {d.ratedPower}W ({d.controlType || 'Non-Dim'})
                                </option>
                              ))}
                            </select>
                            {row.splitCount && row.splitCount > 1 && (
                              <span className="text-xs px-1 py-0.2 bg-amber-500/20 text-amber-300 rounded shrink-0">
                                Split ×{row.splitCount}
                              </span>
                            )}
                          </div>
                          {row.selectedDriver?.driverName && (
                            <div className="text-xs text-surface-400 truncate max-w-xs mt-0.5">
                              {row.selectedDriver.driverName}
                            </div>
                          )}
                        </>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      {row.loadPercent ? (
                        <span
                          className={`font-bold px-1.5 py-0.5 rounded text-xs ${
                            row.loadPercent > 85 ? 'bg-amber-500/20 text-amber-300' : 'bg-emerald-500/20 text-emerald-300'
                          }`}
                        >
                          {row.loadPercent}%
                        </span>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-center font-black text-amber-300">
                      {totalDriverQtyForRow} pcs
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      {row.driverStockAllocations && row.driverStockAllocations.length > 0 ? (
                        <div className="space-y-0.5 text-[11px]">
                          {row.driverStockAllocations.map((alloc) => {
                            const liveStock =
                              inventoryDrivers.find((d) => d.partNumber === alloc.partNumber)?.stock ??
                              alloc.stockAfter ??
                              0;
                            const unmet = Math.max(0, alloc.qtyNeeded - alloc.deductedQty);
                            return (
                              <div key={alloc.partNumber} className="whitespace-nowrap">
                                <span className="text-surface-400">{alloc.stockBefore}→</span>
                                <span className={liveStock > 0 ? 'text-emerald-300 font-bold' : 'text-amber-300 font-bold'}>
                                  {liveStock} left
                                </span>
                                {unmet > 0 && (
                                  <span className="ml-1 text-rose-300">(short {unmet})</span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <span className="text-surface-500">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      {row.bom && row.bom.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => setExpandedRowId(isExpanded ? null : row.id)}
                          className="px-2 py-0.5 rounded text-xs font-bold bg-surface-900 border border-surface-700 text-amber-300 hover:border-amber-500/50"
                        >
                          {row.bom.length} Parts {isExpanded ? '▲' : '▼'}
                        </button>
                      ) : (
                        <span className="text-surface-600">-</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => removeDrawingFixture(row.id)}
                        className="text-surface-500 hover:text-rose-400 font-bold px-1.5 py-0.5 rounded transition-all"
                        title="Remove row"
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Expanded Row Subpart BOM Details Modal / Panel */}
      {expandedRowId && (
        <div className="p-3 bg-surface-950 rounded-xl border border-amber-500/30 space-y-2">
          {(() => {
            const fix = driverRows.find((f) => f.id === expandedRowId);
            if (!fix || !fix.bom) return null;
            return (
              <div>
                <div className="flex items-center justify-between pb-2 border-b border-surface-800 text-xs font-mono">
                  <span className="font-bold text-amber-400">
                    BOM Subparts for Run #{fix.tag} ({fix.requestedLengthMm}mm × {fix.quantity} pcs):
                  </span>
                  <button
                    onClick={() => setExpandedRowId(null)}
                    className="text-surface-400 hover:text-white"
                  >
                    ✕ Close
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 pt-2">
                  {fix.bom.map((sp, i) => (
                    <div key={i} className="p-2 rounded bg-surface-900 border border-surface-800 text-xs font-mono">
                      <div className="font-bold text-amber-300">{sp.partNumber}</div>
                      <div className="text-xs text-surface-300">{sp.name}</div>
                      <div className="text-xs text-surface-400 flex items-center justify-between pt-1">
                        <span>Len: {sp.lengthMm}mm · CCT: {sp.cct}</span>
                        <span className="font-bold text-surface-200">
                          {sp.count} per run ({sp.count * fix.quantity} total)
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* SECTION: Total Drivers Needed by Part Number (Driver BOM) */}
      {Object.keys(driverBom).length > 0 && (
        <div className="space-y-2.5 pt-2 border-t border-surface-800">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase tracking-wider text-surface-300 flex items-center gap-1.5">
              <span>🔌</span> Summary: Total Drivers Needed by Part Number (Driver BOM)
            </h4>
            <span className="text-xs font-mono text-amber-400 font-bold">
              Total: {totalDriversAllRows} Driver Units
            </span>
          </div>

          <div className="overflow-x-auto rounded-xl border border-amber-500/30 bg-surface-950">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-surface-900 text-surface-400 uppercase text-xs tracking-wider border-b border-surface-800">
                <tr>
                  <th className="py-2.5 px-3">Driver Part #</th>
                  <th className="py-2.5 px-3">Description</th>
                  <th className="py-2.5 px-3">Control</th>
                  <th className="py-2.5 px-3">Output Specs</th>
                  <th className="py-2.5 px-3 text-center">Power</th>
                  <th className="py-2.5 px-3 text-center">Stock Before</th>
                  <th className="py-2.5 px-3 text-center font-bold text-amber-400">Used</th>
                  <th className="py-2.5 px-3 text-center font-bold text-emerald-400">Remaining Stock</th>
                  <th className="py-2.5 px-3 text-center">Stock Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-800">
                {Object.values(driverBom).map((bom) => {
                  const stockBefore = bom.stock + bom.trackedDeducted;
                  const remaining = Math.max(0, bom.stock - bom.untrackedUsed);
                  const shortage = Math.max(0, bom.trackedUnmet + bom.untrackedUsed - bom.stock);
                  const hasStock = shortage === 0;
                  return (
                    <tr key={bom.partNumber} className="hover:bg-surface-900/50 transition-colors">
                      <td className="py-2.5 px-3 font-bold text-amber-300">
                        {bom.partNumber}
                      </td>
                      <td className="py-2.5 px-3 text-surface-300 max-w-sm truncate" title={bom.driverName}>
                        {bom.driverName}
                      </td>
                      <td className="py-2.5 px-3 text-surface-400">{bom.controlType}</td>
                      <td className="py-2.5 px-3 text-surface-300">
                        {bom.voltageRaw || '-'} · {bom.currentMaxRaw || '-'}
                      </td>
                      <td className="py-2.5 px-3 text-center text-surface-200">
                        {bom.ratedPower ? `${bom.ratedPower}W` : '-'}
                      </td>
                      <td className="py-2.5 px-3 text-center text-surface-400">
                        {stockBefore} pcs
                      </td>
                      <td className="py-2.5 px-3 text-center font-black text-amber-300 text-sm">
                        {bom.totalDriversNeeded} pcs
                      </td>
                      <td className="py-2.5 px-3 text-center font-black text-emerald-300 text-sm">
                        {remaining} pcs
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <span
                          className={`px-2 py-0.5 rounded text-xs font-bold ${
                            hasStock
                              ? 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/30'
                              : 'bg-rose-500/10 text-rose-300 border border-rose-500/30'
                          }`}
                        >
                          {hasStock ? '✓ Stock OK' : `⚠️ Short by ${shortage}`}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SECTION: Total LED Subparts & Cut Pieces Needed (Subparts BOM) */}
      {Object.keys(subpartBom).length > 0 && (
        <div className="space-y-2.5 pt-2 border-t border-surface-800">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase tracking-wider text-surface-300 flex items-center gap-1.5">
              <span>🧩</span> Summary: Total LED Subparts & Cuts Needed (Subparts BOM)
            </h4>
            <span className="text-xs font-mono text-emerald-400 font-bold">
              Total: {totalSubpartsAllRows} Board Pieces
            </span>
          </div>

          <div className="overflow-x-auto rounded-xl border border-emerald-500/30 bg-surface-950">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-surface-900 text-surface-400 uppercase text-xs tracking-wider border-b border-surface-800">
                <tr>
                  <th className="py-2.5 px-3">Resolved Part Number</th>
                  <th className="py-2.5 px-3">Description</th>
                  <th className="py-2.5 px-3 text-center">Length</th>
                  <th className="py-2.5 px-3 text-center">CCT</th>
                  <th className="py-2.5 px-3 text-center">Type</th>
                  <th className="py-2.5 px-3 text-center font-bold text-emerald-400">Total Pieces Needed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-800">
                {Object.values(subpartBom).map((sb) => (
                  <tr key={`${sb.partNumber}-${sb.lengthMm}`} className="hover:bg-surface-900/50 transition-colors">
                    <td className="py-2.5 px-3 font-bold text-amber-300">
                      {sb.partNumber}
                    </td>
                    <td className="py-2.5 px-3 text-surface-300">
                      {sb.name}
                    </td>
                    <td className="py-2.5 px-3 text-center text-surface-200">
                      {sb.lengthMm} mm
                    </td>
                    <td className="py-2.5 px-3 text-center font-bold text-amber-400">
                      {sb.cct}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      {sb.isCutPiece ? (
                        <span className="px-2 py-0.5 rounded text-xs font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                          Cut (from {sb.cutFromLengthMm}mm)
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded text-xs font-bold bg-surface-800 text-surface-300 border border-surface-700">
                          Standard Piece
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-center font-black text-emerald-400 text-sm">
                      {sb.totalPiecesNeeded} pcs
                    </td>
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
