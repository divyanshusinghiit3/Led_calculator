import { useMemo, useState } from 'react';
import { useStore } from '../store/useStore';

function formatWhen(ts: number | null): string {
  if (!ts) return 'not yet';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return 'not yet';
  }
}

function formatExpiry(ts: number | null): string {
  if (ts === null) return 'Until released';
  const remaining = ts - Date.now();
  if (remaining <= 0) return 'Expired';
  const days = Math.round(remaining / 86_400_000);
  if (days >= 2) return `${days} days left`;
  const hours = Math.max(1, Math.round(remaining / 3_600_000));
  return `${hours} h left`;
}

const HOLD_OPTIONS = [
  { hours: 24, label: '1 day' },
  { hours: 72, label: '3 days' },
  { hours: 168, label: '1 week' },
  { hours: 336, label: '2 weeks' },
  { hours: 720, label: '30 days' },
];

export default function TeamStockPanel() {
  const {
    teamStockConfig,
    teamStockStatus,
    teamStockError,
    teamStockLastSyncAt,
    teamStockPendingCount,
    teamStockLedger,
    configureTeamStock,
    syncTeamStock,
    reserveDriverStock,
    releaseDriverReservation,
    inventoryDrivers,
    getDriverAvailability,
    quantityRequested,
    selectedDriverPartNumber,
  } = useStore();

  const [open, setOpen] = useState(false);
  const [partNumber, setPartNumber] = useState('');
  const [qty, setQty] = useState(String(Math.max(1, quantityRequested || 1)));
  const [owner, setOwner] = useState('');
  const [note, setNote] = useState('');
  const [holdHours, setHoldHours] = useState(168);
  const [formError, setFormError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const driverByPart = useMemo(
    () => new Map(inventoryDrivers.map((driver) => [driver.partNumber, driver])),
    [inventoryDrivers]
  );

  const activeReservations = useMemo(
    () =>
      [...teamStockLedger.reservations]
        .filter(
          (reservation) =>
            reservation.qty > 0 &&
            (reservation.expiresAt === null || reservation.expiresAt > Date.now())
        )
        .sort((a, b) => b.createdAt - a.createdAt),
    [teamStockLedger.reservations]
  );

  const ownReservations = activeReservations.filter(
    (reservation) => reservation.deviceId === teamStockConfig.deviceId
  );

  const totalReservedQty = activeReservations.reduce(
    (total, reservation) => total + reservation.qty,
    0
  );

  const selectedAvailability = partNumber ? getDriverAvailability(partNumber) : null;
  const selectedDriver = partNumber ? driverByPart.get(partNumber) : undefined;
  const driverOptions = useMemo(
    () =>
      [...inventoryDrivers].sort((a, b) =>
        a.driverName.localeCompare(b.driverName) || a.partNumber.localeCompare(b.partNumber)
      ),
    [inventoryDrivers]
  );

  const toggleOpen = () => {
    setOpen((value) => {
      const next = !value;
      if (next && !partNumber && selectedDriverPartNumber) {
        setPartNumber(selectedDriverPartNumber);
      }
      return next;
    });
  };

  const sharingLabel =
    teamStockStatus === 'off'
      ? 'Off'
      : teamStockStatus === 'error'
        ? 'Offline — retrying'
        : teamStockStatus === 'syncing'
          ? 'Updating…'
          : teamStockLastSyncAt
            ? 'Synced'
            : 'Connecting…';

  const statusTone =
    teamStockStatus === 'error'
      ? 'text-amber-300 border-amber-500/40 bg-amber-500/10'
      : teamStockStatus === 'syncing'
        ? 'text-surface-300 border-surface-700 bg-surface-900'
        : 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10';

  const submitReservation = () => {
    setFormError(null);
    setSuccess(null);

    const userName = teamStockConfig.userName.trim();
    if (!userName) {
      setFormError('Add your name first so the team knows who reserved the stock.');
      return;
    }
    if (!partNumber.trim()) {
      setFormError('Choose which driver you are reserving.');
      return;
    }
    const quantity = Math.round(Number(qty));
    if (!qty.trim() || !Number.isFinite(quantity) || quantity <= 0) {
      setFormError('Enter a quantity of 1 or more.');
      return;
    }

    const availability = getDriverAvailability(partNumber);
    if (!selectedDriver && availability.onHand <= 0) {
      setFormError('That driver is not in the stock list. Choose one from the list.');
      return;
    }
    if (availability.onHand <= 0) {
      setFormError('This driver has no stock on hand right now.');
      return;
    }
    if (quantity > availability.free) {
      if (availability.free <= 0) {
        setFormError(
          availability.ownReserved > 0
            ? `All ${availability.onHand} are reserved (${availability.ownReserved} by you). Release some first.`
            : `All ${availability.onHand} are reserved by others. Release a reservation first.`
        );
      } else {
        setFormError(
          `Only ${availability.free} can be reserved. ${availability.reservedByOthers} are held by others.`
        );
      }
      return;
    }

    const reservedFor = owner.trim() || userName;
    reserveDriverStock(partNumber, quantity, reservedFor, note, holdHours);
    setSuccess(`Reserved ${quantity} × ${partNumber} for ${reservedFor}.`);
    setNote('');
    setQty('1');
  };

  return (
    <div className="rounded-xl border border-surface-800 bg-surface-950/60">
      <button
        type="button"
        onClick={toggleOpen}
        className="w-full flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-left"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-sm font-bold text-surface-100">Stock reservations</span>
          <span className={`px-2 py-0.5 rounded-md border text-[11px] font-mono font-bold ${statusTone}`}>
            {sharingLabel}
          </span>
          <span className="text-[11px] font-mono text-surface-400">
            {totalReservedQty === 0 ? 'none yet' : `${totalReservedQty} units reserved`}
          </span>
        </div>
        <span className="text-[11px] font-mono text-amber-300">{open ? 'Hide' : 'Reserve stock'}</span>
      </button>

      {open && (
        <div className="px-4 pb-4 space-y-4 border-t border-surface-800 pt-4">
          <div className="flex flex-wrap items-end gap-3">
            <label className="block min-w-[12rem] flex-1">
              <span className="text-[11px] uppercase tracking-wider text-surface-400 font-mono block mb-1">
                Your name
              </span>
              <input
                type="text"
                value={teamStockConfig.userName}
                onChange={(e) => configureTeamStock({ userName: e.target.value })}
                placeholder="Shown next to your reservations"
                className="w-full min-h-10 bg-surface-950 border border-surface-700 rounded-lg px-3 py-1.5 text-sm text-surface-200 focus:outline-none focus:border-amber-500"
              />
            </label>
            <p className="flex-1 min-w-[16rem] text-xs text-surface-400 pb-2">
              {teamStockConfig.enabled
                ? 'Reservations are shared automatically with other Light Forms PCs.'
                : 'Sharing is off. Reservations stay on this PC until you turn sharing on.'}
              {teamStockPendingCount > 0 && teamStockStatus !== 'error' && (
                <span className="text-amber-300"> Saving…</span>
              )}
            </p>
            <label className="flex items-center gap-2 pb-2 text-xs text-surface-300 select-none">
              <input
                type="checkbox"
                checked={teamStockConfig.enabled}
                onChange={(e) => configureTeamStock({ enabled: e.target.checked })}
                className="h-4 w-4 accent-emerald-500"
              />
              Share with other PCs
            </label>
          </div>

          <div className="rounded-xl border border-surface-700 bg-surface-950 p-3 space-y-2">
            <h4 className="text-sm font-bold text-surface-100">Reserve stock</h4>
            <div className="flex flex-wrap items-end gap-2">
              <label className="block flex-1 min-w-[14rem]">
                <span className="text-[11px] uppercase tracking-wider text-surface-400 font-mono block mb-1">
                  Driver
                </span>
                <select
                  value={partNumber}
                  onChange={(e) => {
                    setPartNumber(e.target.value);
                    setFormError(null);
                    setSuccess(null);
                  }}
                  className="w-full min-h-10 bg-surface-950 border border-surface-700 rounded-lg px-2 py-1.5 text-sm text-surface-200 focus:outline-none focus:border-amber-500"
                >
                  <option value="">Choose a driver…</option>
                  {driverOptions.map((driver) => (
                    <option key={driver.partNumber} value={driver.partNumber}>
                      {driver.partNumber} — {driver.driverName}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block w-24">
                <span className="text-[11px] uppercase tracking-wider text-surface-400 font-mono block mb-1">
                  Qty
                </span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  className="w-full min-h-10 bg-surface-950 border border-surface-700 rounded-lg px-2 py-1.5 text-sm font-mono text-surface-200 focus:outline-none focus:border-amber-500"
                />
              </label>

              <label className="block flex-1 min-w-[11rem]">
                <span className="text-[11px] uppercase tracking-wider text-surface-400 font-mono block mb-1">
                  For whom / project
                </span>
                <input
                  type="text"
                  value={owner}
                  onChange={(e) => setOwner(e.target.value)}
                  placeholder="e.g. Rahul — Project A (optional)"
                  className="w-full min-h-10 bg-surface-950 border border-surface-700 rounded-lg px-2 py-1.5 text-sm text-surface-200 focus:outline-none focus:border-amber-500"
                />
              </label>

              <label className="block w-36">
                <span className="text-[11px] uppercase tracking-wider text-surface-400 font-mono block mb-1">
                  Keep for
                </span>
                <select
                  value={holdHours}
                  onChange={(e) => setHoldHours(Number(e.target.value))}
                  className="w-full min-h-10 bg-surface-950 border border-surface-700 rounded-lg px-2 py-1.5 text-sm text-surface-200 focus:outline-none focus:border-amber-500"
                >
                  {HOLD_OPTIONS.map((option) => (
                    <option key={option.hours} value={option.hours}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>

              <button
                type="button"
                onClick={submitReservation}
                className="min-h-10 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-surface-950 text-sm font-bold flex-1 sm:flex-none"
              >
                Reserve
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Note (optional) — e.g. order 1042"
                className="flex-1 min-w-[12rem] min-h-9 bg-surface-950 border border-surface-700 rounded-lg px-2 py-1.5 text-xs text-surface-200 focus:outline-none focus:border-amber-500"
              />
              {selectedAvailability && (
                <span className="text-[11px] font-mono text-surface-400">
                  {selectedDriver && (
                    <span className="text-surface-300 mr-2">{selectedDriver.driverName}</span>
                  )}
                  on hand {selectedAvailability.onHand} ·{' '}
                  <span className="text-amber-300">
                    {selectedAvailability.reservedByOthers} held elsewhere
                  </span>{' '}
                  · <span className="text-emerald-300">{selectedAvailability.free} free</span>
                </span>
              )}
            </div>
            {formError && <p className="text-xs font-mono text-rose-300">{formError}</p>}
            {success && <p className="text-xs font-mono text-emerald-300">{success}</p>}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-surface-100">Reserved stock</h4>
              <span className="text-[11px] font-mono text-surface-500">
                {teamStockLastSyncAt ? `Updated ${formatWhen(teamStockLastSyncAt)}` : 'Not synced yet'}
                {teamStockStatus === 'error' && (
                  <button
                    type="button"
                    onClick={() => void syncTeamStock()}
                    className="ml-2 text-amber-300 hover:text-amber-200 underline"
                  >
                    Retry
                  </button>
                )}
              </span>
            </div>

            {activeReservations.length === 0 ? (
              <p className="text-xs text-surface-400">
                No stock is reserved. Reserve a quantity above so other PCs see it as taken.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-surface-800">
                <table className="w-full text-left text-xs font-mono">
                  <thead className="bg-surface-900 text-surface-400 border-b border-surface-800">
                    <tr>
                      <th className="py-2 px-3">What</th>
                      <th className="py-2 px-3 text-center">Qty</th>
                      <th className="py-2 px-3">For whom / project</th>
                      <th className="py-2 px-3">Reserved by</th>
                      <th className="py-2 px-3">Expires</th>
                      <th className="py-2 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-800">
                    {activeReservations.map((reservation) => {
                      const driver = driverByPart.get(reservation.partNumber);
                      const isMine = reservation.deviceId === teamStockConfig.deviceId;
                      return (
                        <tr key={reservation.id}>
                          <td className="py-2 px-3">
                            <span className="font-bold text-amber-300">{reservation.partNumber}</span>
                            <span className="block text-[11px] font-normal text-surface-400">
                              {driver?.driverName || 'Driver'}
                            </span>
                            {reservation.note && (
                              <span className="block text-[11px] text-surface-500">
                                {reservation.note}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-center font-bold text-surface-100">
                            {reservation.qty}
                          </td>
                          <td className="py-2 px-3 text-surface-200">{reservation.owner || '—'}</td>
                          <td className="py-2 px-3 text-surface-400">
                            {reservation.userName || 'Someone'}
                            {isMine && <span className="ml-1 text-emerald-300">(you)</span>}
                          </td>
                          <td className="py-2 px-3 text-surface-400">
                            {formatExpiry(reservation.expiresAt)}
                          </td>
                          <td className="py-2 px-3 text-right">
                            {isMine ? (
                              <button
                                type="button"
                                onClick={() => releaseDriverReservation(reservation.id)}
                                className="px-2 py-1 rounded bg-surface-800 hover:bg-rose-500 hover:text-surface-950 text-surface-200 font-bold"
                              >
                                Release
                              </button>
                            ) : (
                              <span className="text-surface-600">Held</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {teamStockError && (
              <p className="text-[11px] font-mono text-amber-300" title={teamStockError}>
                Shared stock is offline right now. Your reservations are saved on this PC and will
                sync automatically when it reconnects.
              </p>
            )}
            {ownReservations.length > 0 && (
              <p className="text-[11px] font-mono text-surface-500">
                {ownReservations.length} of these reservations are yours. Only the PC that made a
                reservation can release it.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
