/**
 * Team stock ledger — shared on-hand quantities + reservations.
 *
 * The web app talks to its local app server (`/api/stock-ledger`). The server
 * only performs atomic read / compare-and-swap writes on a JSON file. All
 * stock semantics live here so every client applies exactly the same rules.
 */

import type {
  DriverMasterItem,
  StockDispatchRecord,
  StockOp,
  StockReservation,
  TeamStockConfig,
  TeamStockLedger,
  TeamStockSnapshot,
} from '../types';

export const TEAM_STOCK_CONFIG_KEY = 'lightforms_team_stock_config_v2';
const TEAM_STOCK_QUEUE_KEY = 'lightforms_team_stock_queue_v2';
const TEAM_STOCK_CACHE_KEY = 'lightforms_team_stock_ledger_v2';
const MAX_APPLIED_OPS = 2500;
/** Keep expired reservations for a day so small clock differences between PCs cannot erase them early. */
const EXPIRY_GRACE_MS = 24 * 60 * 60 * 1000;

const API_PATH = '/api/stock-ledger';

export function newId(prefix = 'op'): string {
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${uuid}`;
}

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Quota / private mode: the app still works in-memory.
  }
}

export function defaultTeamStockConfig(): TeamStockConfig {
  return {
    // Sharing is automatic: the desktop server stores the ledger in the
    // user's OneDrive folder, so every PC signed into the same account sees it.
    enabled: true,
    ledgerPath: '',
    hubUrl: '',
    userName: '',
    deviceId: newId('dev'),
    defaultReserveHours: 168,
  };
}

export function loadTeamStockConfig(): TeamStockConfig {
  const stored = safeRead<Partial<TeamStockConfig> | null>(TEAM_STOCK_CONFIG_KEY, null);
  const base = defaultTeamStockConfig();
  if (!stored || typeof stored !== 'object') {
    // Persist on first run so this device keeps the same identity across reloads.
    saveTeamStockConfig(base);
    return base;
  }
  const resolved: TeamStockConfig = {
    ...base,
    ...stored,
    enabled: Boolean(stored.enabled),
    ledgerPath: typeof stored.ledgerPath === 'string' ? stored.ledgerPath : '',
    hubUrl: typeof stored.hubUrl === 'string' ? stored.hubUrl : '',
    userName: typeof stored.userName === 'string' ? stored.userName : '',
    deviceId: typeof stored.deviceId === 'string' && stored.deviceId ? stored.deviceId : base.deviceId,
    defaultReserveHours:
      typeof stored.defaultReserveHours === 'number' && stored.defaultReserveHours > 0
        ? Math.min(720, Math.round(stored.defaultReserveHours))
        : base.defaultReserveHours,
  };
  saveTeamStockConfig(resolved);
  return resolved;
}

export function saveTeamStockConfig(config: TeamStockConfig): void {
  safeWrite(TEAM_STOCK_CONFIG_KEY, config);
}

export function emptyLedger(): TeamStockLedger {
  return {
    revision: 0,
    updatedAt: 0,
    updatedBy: '',
    onHand: {},
    reservations: [],
    dispatches: [],
    appliedOps: [],
  };
}

function finiteQty(value: unknown): number {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.round(number)) : 0;
}

function sanitizeOnHand(value: unknown): Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: Record<string, number> = {};
  for (const [partNumber, qty] of Object.entries(value as Record<string, unknown>)) {
    if (!partNumber) continue;
    result[partNumber] = finiteQty(qty);
  }
  return result;
}

function sanitizeReservation(value: unknown): StockReservation | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Partial<StockReservation>;
  if (!raw.id || !raw.partNumber) return null;
  return {
    id: String(raw.id),
    partNumber: String(raw.partNumber),
    qty: finiteQty(raw.qty),
    owner: typeof raw.owner === 'string' ? raw.owner : '',
    note: typeof raw.note === 'string' ? raw.note : '',
    createdAt: Number.isFinite(raw.createdAt) ? Number(raw.createdAt) : Date.now(),
    expiresAt:
      raw.expiresAt === null || raw.expiresAt === undefined
        ? null
        : Number.isFinite(raw.expiresAt)
          ? Number(raw.expiresAt)
          : null,
    deviceId: typeof raw.deviceId === 'string' ? raw.deviceId : '',
    userName: typeof raw.userName === 'string' ? raw.userName : '',
  };
}

function sanitizeDispatch(value: unknown): StockDispatchRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Partial<StockDispatchRecord>;
  if (!raw.id || !raw.partNumber) return null;
  return {
    id: String(raw.id),
    partNumber: String(raw.partNumber),
    qty: finiteQty(raw.qty),
    tag: typeof raw.tag === 'string' ? raw.tag : '',
    owner: typeof raw.owner === 'string' ? raw.owner : '',
    createdAt: Number.isFinite(raw.createdAt) ? Number(raw.createdAt) : Date.now(),
    deviceId: typeof raw.deviceId === 'string' ? raw.deviceId : '',
  };
}

export function normalizeLedger(value: unknown): TeamStockLedger {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyLedger();
  const raw = value as Partial<TeamStockLedger>;
  const expiryFloor = Date.now() - EXPIRY_GRACE_MS;
  const reservations = Array.isArray(raw.reservations)
    ? raw.reservations
        .map(sanitizeReservation)
        .filter(
          (item): item is StockReservation =>
            item !== null &&
            item.qty > 0 &&
            (item.expiresAt === null || item.expiresAt > expiryFloor)
        )
    : [];
  const dispatches = Array.isArray(raw.dispatches)
    ? raw.dispatches.map(sanitizeDispatch).filter((item): item is StockDispatchRecord => item !== null)
    : [];
  const appliedOps = Array.isArray(raw.appliedOps)
    ? raw.appliedOps.filter((id): id is string => typeof id === 'string').slice(-MAX_APPLIED_OPS)
    : [];
  return {
    revision: Number.isFinite(raw.revision) ? Number(raw.revision) : 0,
    updatedAt: Number.isFinite(raw.updatedAt) ? Number(raw.updatedAt) : 0,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : '',
    onHand: sanitizeOnHand(raw.onHand),
    reservations,
    dispatches,
    appliedOps,
  };
}

export function applyStockOp(ledger: TeamStockLedger, op: StockOp): TeamStockLedger {
  if (!op || typeof op.id !== 'string') return ledger;
  if (ledger.appliedOps.includes(op.id)) return ledger;

  const next: TeamStockLedger = {
    ...ledger,
    onHand: { ...ledger.onHand },
    reservations: [...ledger.reservations],
    dispatches: [...ledger.dispatches],
    appliedOps: [...ledger.appliedOps, op.id].slice(-MAX_APPLIED_OPS),
    updatedAt: Date.now(),
  };

  switch (op.type) {
    case 'seed': {
      for (const [partNumber, qty] of Object.entries(op.onHand || {})) {
        if (next.onHand[partNumber] === undefined) {
          next.onHand[partNumber] = finiteQty(qty);
        }
      }
      break;
    }
    case 'setOnHand': {
      for (const [partNumber, qty] of Object.entries(op.items || {})) {
        next.onHand[partNumber] = finiteQty(qty);
      }
      break;
    }
    case 'reserve': {
      const reservation = sanitizeReservation(op.reservation);
      if (reservation && !next.reservations.some((item) => item.id === reservation.id)) {
        next.reservations.push(reservation);
      }
      break;
    }
    case 'release': {
      next.reservations = next.reservations.filter((item) => item.id !== op.reservationId);
      break;
    }
    case 'consume': {
      const qty = finiteQty(op.qty);
      if (qty <= 0) break;
      const onHand = finiteQty(next.onHand[op.partNumber]);
      next.onHand[op.partNumber] = Math.max(0, onHand - qty);
      // Release this device's holds for the consumed part, oldest first. A
      // single dispatch may span several reservations, so reduce them all
      // instead of leaving phantom holds behind.
      const now = Date.now();
      const targets = next.reservations
        .filter(
          (reservation) =>
            reservation.partNumber === op.partNumber &&
            reservation.qty > 0 &&
            (reservation.expiresAt === null || reservation.expiresAt > now) &&
            (op.deviceId
              ? reservation.deviceId === op.deviceId
              : reservation.id === op.reservationId)
        )
        .sort((a, b) => a.createdAt - b.createdAt);
      let toRelease = qty;
      const removeIds = new Set<string>();
      const reducedQty = new Map<string, number>();
      for (const reservation of targets) {
        if (toRelease <= 0) break;
        const used = Math.min(reservation.qty, toRelease);
        toRelease -= used;
        const remaining = reservation.qty - used;
        if (remaining <= 0) removeIds.add(reservation.id);
        else reducedQty.set(reservation.id, remaining);
      }
      if (removeIds.size > 0 || reducedQty.size > 0) {
        next.reservations = next.reservations
          .filter((reservation) => !removeIds.has(reservation.id))
          .map((reservation) =>
            reducedQty.has(reservation.id)
              ? { ...reservation, qty: reducedQty.get(reservation.id) as number }
              : reservation
          );
      }
      const dispatch = sanitizeDispatch(op.dispatch);
      if (dispatch && !next.dispatches.some((item) => item.id === dispatch.id)) {
        next.dispatches.push(dispatch);
      }
      break;
    }
    case 'restore': {
      const qty = finiteQty(op.qty);
      if (qty <= 0) break;
      next.onHand[op.partNumber] = finiteQty(next.onHand[op.partNumber]) + qty;
      if (op.dispatchId) {
        next.dispatches = next.dispatches.filter((item) => item.id !== op.dispatchId);
      }
      break;
    }
    default:
      break;
  }

  next.dispatches = next.dispatches.slice(-MAX_APPLIED_OPS);
  return next;
}

export function applyStockOps(ledger: TeamStockLedger, ops: StockOp[]): TeamStockLedger {
  return ops.reduce((current, op) => applyStockOp(current, op), ledger);
}

// ─── Pending op queue (survives reloads / offline moments) ──────────

export function loadPendingOps(): StockOp[] {
  const raw = safeRead<unknown>(TEAM_STOCK_QUEUE_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter((op): op is StockOp => Boolean(op && typeof op === 'object' && typeof (op as StockOp).id === 'string'));
}

export function savePendingOps(ops: StockOp[]): void {
  safeWrite(TEAM_STOCK_QUEUE_KEY, ops.slice(-500));
}

export function enqueueStockOps(ops: StockOp[]): void {
  if (ops.length === 0) return;
  savePendingOps([...loadPendingOps(), ...ops]);
}

export function pendingOpCount(): number {
  return loadPendingOps().length;
}

export function loadCachedLedger(): TeamStockLedger {
  return normalizeLedger(safeRead<unknown>(TEAM_STOCK_CACHE_KEY, null));
}

export function saveCachedLedger(ledger: TeamStockLedger): void {
  safeWrite(TEAM_STOCK_CACHE_KEY, ledger);
}

// ─── HTTP API (served by the desktop exe / portable server / Vite dev) ─

export function apiOrigin(config: TeamStockConfig): string {
  const hub = config.hubUrl.trim().replace(/\/+$/, '');
  if (hub) return hub;
  if (typeof window !== 'undefined' && window.location?.origin) return window.location.origin;
  return '';
}

function ledgerEndpoint(config: TeamStockConfig): string {
  const params = new URLSearchParams();
  if (config.ledgerPath.trim()) params.set('path', config.ledgerPath.trim());
  const query = params.toString();
  return `${apiOrigin(config)}${API_PATH}${query ? `?${query}` : ''}`;
}

export interface LedgerEnvelope {
  revision: number;
  ledger: TeamStockLedger;
}

async function fetchWithTimeout(url: string, init?: RequestInit, timeoutMs = 12000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal, cache: 'no-store' });
  } finally {
    clearTimeout(timer);
  }
}

function revisionFrom(response: Response, fallback: number): number {
  const header = response.headers.get('X-Ledger-Revision');
  const parsed = header === null ? NaN : Number(header);
  return Number.isFinite(parsed) ? parsed : fallback;
}

async function readLedgerBody(response: Response): Promise<TeamStockLedger> {
  const text = await response.text();
  if (!text.trim()) return emptyLedger();
  try {
    return normalizeLedger(JSON.parse(text));
  } catch {
    return emptyLedger();
  }
}

export async function fetchLedger(config: TeamStockConfig): Promise<LedgerEnvelope> {
  const response = await fetchWithTimeout(ledgerEndpoint(config), { headers: { Accept: 'application/json' } });
  if (!response.ok) {
    throw new Error(
      response.status === 404
        ? 'Stock server has no ledger endpoint. Update the app/server to enable team stock.'
        : `Stock server returned ${response.status}.`
    );
  }
  const parsed = await readLedgerBody(response);
  const revision = revisionFrom(response, parsed.revision);
  return { revision, ledger: { ...parsed, revision } };
}

export async function commitLedger(
  config: TeamStockConfig,
  expectedRevision: number,
  ledger: TeamStockLedger
): Promise<{ conflict: true; revision: number; ledger: TeamStockLedger } | { conflict: false; revision: number; ledger: TeamStockLedger }> {
  const response = await fetchWithTimeout(ledgerEndpoint(config), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'If-Match': String(expectedRevision) },
    body: JSON.stringify(ledger),
  });
  const incoming = await readLedgerBody(response);
  const revision = revisionFrom(response, incoming.revision);
  const nextLedger = { ...incoming, revision };
  if (response.status === 409) {
    return { conflict: true, revision, ledger: nextLedger };
  }
  if (!response.ok) {
    throw new Error(
      response.status === 404
        ? 'Stock server has no ledger endpoint. Update the app/server to enable team stock.'
        : `Stock server returned ${response.status}.`
    );
  }
  return { conflict: false, revision, ledger: nextLedger };
}

export interface FlushResult {
  ledger: TeamStockLedger;
  revision: number;
  pushed: number;
  remaining: number;
}

/**
 * Push locally queued operations, retrying on concurrent-write conflicts.
 * Ops are idempotent, so replaying them after a conflict is safe.
 */
export async function flushPendingOps(config: TeamStockConfig): Promise<FlushResult | null> {
  const queued = loadPendingOps();
  if (queued.length === 0) return null;

  let last: LedgerEnvelope | null = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const envelope = await fetchLedger(config);
    last = envelope;
    let merged = applyStockOps(envelope.ledger, queued);
    merged = { ...merged, updatedBy: config.userName || config.deviceId };
    const result = await commitLedger(config, envelope.revision, merged);
    if (!result.conflict) {
      // Remove only the ops that were part of this push. New ops may have
      // been queued while the request was in flight.
      const pushedIds = new Set(queued.map((op) => op.id));
      savePendingOps(loadPendingOps().filter((op) => !pushedIds.has(op.id)));
      saveCachedLedger(result.ledger);
      return {
        ledger: result.ledger,
        revision: result.revision,
        pushed: queued.length,
        remaining: loadPendingOps().length,
      };
    }
    last = { revision: result.revision, ledger: result.ledger };
  }

  if (last) saveCachedLedger(last.ledger);
  return last
    ? { ledger: last.ledger, revision: last.revision, pushed: 0, remaining: loadPendingOps().length }
    : null;
}

export async function pullLedger(config: TeamStockConfig): Promise<FlushResult> {
  const flushed = await flushPendingOps(config);
  const envelope = await fetchLedger(config);
  const ledger = flushed && flushed.revision > envelope.revision ? flushed.ledger : envelope.ledger;
  saveCachedLedger(ledger);
  return {
    ledger,
    revision: Math.max(envelope.revision, ledger.revision),
    pushed: flushed?.pushed ?? 0,
    remaining: loadPendingOps().length,
  };
}

// ─── Reservations & availability ─────────────────────────────────────

export function isReservationActive(reservation: StockReservation, now = Date.now()): boolean {
  return reservation.qty > 0 && (reservation.expiresAt === null || reservation.expiresAt > now);
}

export function reservationsForPart(
  ledger: TeamStockLedger,
  partNumber: string,
  now = Date.now()
): StockReservation[] {
  return ledger.reservations.filter(
    (reservation) => reservation.partNumber === partNumber && isReservationActive(reservation, now)
  );
}

export interface DriverStockAvailability {
  onHand: number;
  reservedByOthers: number;
  ownReserved: number;
  /** On-hand minus reservations held by other devices (what this user can use). */
  available: number;
  /** On-hand minus every active reservation (fully uncommitted). */
  free: number;
  reservations: StockReservation[];
}

export function buildDriverStockIndex(
  drivers: DriverMasterItem[],
  ledger: TeamStockLedger,
  config: TeamStockConfig,
  now = Date.now()
): Map<string, DriverStockAvailability> {
  const index = new Map<string, DriverStockAvailability>();
  for (const driver of drivers) {
    const active = reservationsForPart(ledger, driver.partNumber, now);
    let reservedByOthers = 0;
    let ownReserved = 0;
    for (const reservation of active) {
      if (reservation.deviceId === config.deviceId) ownReserved += reservation.qty;
      else reservedByOthers += reservation.qty;
    }
    const onHand = ledger.onHand[driver.partNumber] ?? driver.stock ?? 0;
    index.set(driver.partNumber, {
      onHand,
      reservedByOthers,
      ownReserved,
      available: Math.max(0, onHand - reservedByOthers),
      free: Math.max(0, onHand - reservedByOthers - ownReserved),
      reservations: active,
    });
  }
  return index;
}

export function withStockAvailability(
  drivers: DriverMasterItem[],
  index: Map<string, DriverStockAvailability>
): DriverMasterItem[] {
  return drivers.map((driver) => {
    const availability = index.get(driver.partNumber);
    if (!availability) return driver;
    return {
      ...driver,
      stock: availability.onHand,
      availableStock: availability.available,
      reservedQty: availability.reservedByOthers,
      ownReservedQty: availability.ownReserved,
    };
  });
}

// ─── Op builders ─────────────────────────────────────────────────────

export function makeSeedOp(config: TeamStockConfig, drivers: DriverMasterItem[]): StockOp {
  const onHand: Record<string, number> = {};
  for (const driver of drivers) {
    if (typeof driver.stock === 'number' && Number.isFinite(driver.stock)) {
      onHand[driver.partNumber] = driver.stock;
    }
  }
  return { id: newId('seed'), at: Date.now(), type: 'seed', onHand, deviceId: config.deviceId };
}

export function makeSetOnHandOp(config: TeamStockConfig, items: Record<string, number>): StockOp {
  return { id: newId('set'), at: Date.now(), type: 'setOnHand', items, deviceId: config.deviceId };
}

export function makeReserveOp(
  config: TeamStockConfig,
  partNumber: string,
  qty: number,
  owner: string,
  note: string,
  hours: number
): StockOp {
  const reservation: StockReservation = {
    id: newId('res'),
    partNumber,
    qty: finiteQty(qty),
    owner: owner.trim() || config.userName || 'Team',
    note: note.trim(),
    createdAt: Date.now(),
    expiresAt: Date.now() + Math.max(1, hours) * 60 * 60 * 1000,
    deviceId: config.deviceId,
    userName: config.userName || '',
  };
  return { id: newId('reserve'), at: Date.now(), type: 'reserve', reservation, deviceId: config.deviceId };
}

export function makeReleaseOp(config: TeamStockConfig, reservationId: string): StockOp {
  return { id: newId('release'), at: Date.now(), type: 'release', reservationId, deviceId: config.deviceId };
}

export function makeConsumeOp(
  config: TeamStockConfig,
  partNumber: string,
  qty: number,
  options: { reservationId?: string; tag?: string; owner?: string } = {}
): Extract<StockOp, { type: 'consume' }> {
  const dispatch: StockDispatchRecord = {
    id: newId('disp'),
    partNumber,
    qty: finiteQty(qty),
    tag: options.tag || '',
    owner: options.owner || config.userName || '',
    createdAt: Date.now(),
    deviceId: config.deviceId,
  };
  return {
    id: newId('consume'),
    at: Date.now(),
    type: 'consume',
    partNumber,
    qty: finiteQty(qty),
    reservationId: options.reservationId,
    dispatch,
    deviceId: config.deviceId,
  };
}

export function makeRestoreOp(
  config: TeamStockConfig,
  partNumber: string,
  qty: number,
  dispatchId?: string
): StockOp {
  return {
    id: newId('restore'),
    at: Date.now(),
    type: 'restore',
    partNumber,
    qty: finiteQty(qty),
    dispatchId,
    deviceId: config.deviceId,
  };
}

export function snapshotFromLedger(ledger: TeamStockLedger): TeamStockSnapshot {
  return {
    onHand: ledger.onHand,
    reservations: ledger.reservations,
    dispatches: ledger.dispatches,
    revision: ledger.revision,
    updatedAt: ledger.updatedAt,
  };
}
