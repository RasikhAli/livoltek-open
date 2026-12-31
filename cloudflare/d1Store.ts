import { formatShortDate } from '../server/normalizer';
import type {
  ArrayConfig,
  DailyHistoryPoint,
  SavedDeviceEntry,
  TariffConfig,
  WeatherConfig,
} from '../server/types';
import type { WorkerSession } from './session';

/** Minimal structural type for Cloudflare D1 (avoids requiring @cloudflare/workers-types). */
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean }>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<unknown[]>;
  exec(query: string): Promise<unknown>;
}

export interface SyncedUserSettings {
  tariff?: TariffConfig;
  batteryCapacityKwh?: number;
  batteryReserveSoc?: number;
  weather?: WeatherConfig;
  solarArray?: ArrayConfig;
  savedDevices?: SavedDeviceEntry[];
}

const schemaReadySet = new WeakSet<D1Database>();

/**
 * Creates D1 tables automatically on first use — zero manual SQL migration needed.
 * Stores ONLY user preferences & aggregated daily kWh summaries (never passwords,
 * MD5 hashes, API keys, or Livoltek JWT tokens).
 */
export async function ensureD1Schema(db: D1Database): Promise<void> {
  if (schemaReadySet.has(db)) return;
  await db.exec(
    `CREATE TABLE IF NOT EXISTS user_settings (
      user_key TEXT PRIMARY KEY,
      settings_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );`
  );
  await db.exec(
    `CREATE TABLE IF NOT EXISTS daily_history (
      user_key TEXT NOT NULL,
      date_key TEXT NOT NULL,
      pv_yield_kwh REAL,
      grid_import_kwh REAL,
      grid_export_kwh REAL,
      hourly_import_json TEXT,
      hourly_export_json TEXT,
      hourly_pv_json TEXT,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_key, date_key)
    );`
  );
  await db.exec(
    `CREATE INDEX IF NOT EXISTS idx_daily_history_user_date
     ON daily_history (user_key, date_key);`
  );
  schemaReadySet.add(db);
}

/**
 * Derives a non-reversible SHA-256 hex key from the authenticated session identity.
 * Plaintext email, phone, and device serial numbers are NEVER written to D1.
 */
export async function userKeyForSession(session: WorkerSession): Promise<string | null> {
  if (!session.configured) return null;
  const accountPart =
    session.authMode === 'portal'
      ? session.portalAccount.trim().toLowerCase()
      : (session.secuid || '').trim();
  const devicePart = (
    session.deviceSn ||
    session.portalDeviceId ||
    session.deviceId ||
    session.siteId ||
    ''
  ).trim();
  if (!accountPart || !devicePart) return null;
  const raw = `${session.serverRegion}:${session.authMode}:${accountPart}:${devicePart}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function loadUserSettings(
  db: D1Database,
  userKey: string
): Promise<SyncedUserSettings | null> {
  await ensureD1Schema(db);
  const row = await db
    .prepare('SELECT settings_json FROM user_settings WHERE user_key = ?')
    .bind(userKey)
    .first<{ settings_json: string }>();
  if (!row?.settings_json) return null;
  try {
    return JSON.parse(row.settings_json) as SyncedUserSettings;
  } catch {
    return null;
  }
}

export async function saveUserSettings(
  db: D1Database,
  userKey: string,
  settings: SyncedUserSettings
): Promise<void> {
  await ensureD1Schema(db);
  await db
    .prepare(
      `INSERT INTO user_settings (user_key, settings_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(user_key) DO UPDATE SET
         settings_json = excluded.settings_json,
         updated_at = excluded.updated_at`
    )
    .bind(userKey, JSON.stringify(settings), Date.now())
    .run();
}

function parseHourlyJson(raw: string | null | undefined): number[] | undefined {
  if (!raw) return undefined;
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr) || arr.length !== 24) return undefined;
    return arr.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0));
  } catch {
    return undefined;
  }
}

export async function loadDailyHistory(
  db: D1Database,
  userKey: string,
  sinceDateKey: string
): Promise<DailyHistoryPoint[]> {
  await ensureD1Schema(db);
  const res = await db
    .prepare(
      `SELECT date_key, pv_yield_kwh, grid_import_kwh, grid_export_kwh,
              hourly_import_json, hourly_export_json, hourly_pv_json
       FROM daily_history
       WHERE user_key = ? AND date_key >= ?
       ORDER BY date_key ASC`
    )
    .bind(userKey, sinceDateKey)
    .all<{
      date_key: string;
      pv_yield_kwh: number | null;
      grid_import_kwh: number | null;
      grid_export_kwh: number | null;
      hourly_import_json: string | null;
      hourly_export_json: string | null;
      hourly_pv_json: string | null;
    }>();

  return (res.results ?? []).map((r) => ({
    date: r.date_key,
    label: formatShortDate(r.date_key),
    pvYieldKwh: r.pv_yield_kwh,
    gridImportKwh: r.grid_import_kwh,
    gridExportKwh: r.grid_export_kwh,
    hourlyImportKwh: parseHourlyJson(r.hourly_import_json),
    hourlyExportKwh: parseHourlyJson(r.hourly_export_json),
    hourlyPvKwh: parseHourlyJson(r.hourly_pv_json),
  }));
}

export async function upsertDailyHistoryBatch(
  db: D1Database,
  userKey: string,
  days: DailyHistoryPoint[]
): Promise<void> {
  if (days.length === 0) return;
  await ensureD1Schema(db);
  const now = Date.now();
  const stmt = db.prepare(
    `INSERT INTO daily_history (
       user_key, date_key, pv_yield_kwh, grid_import_kwh, grid_export_kwh,
       hourly_import_json, hourly_export_json, hourly_pv_json, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_key, date_key) DO UPDATE SET
       pv_yield_kwh = COALESCE(excluded.pv_yield_kwh, daily_history.pv_yield_kwh),
       grid_import_kwh = COALESCE(excluded.grid_import_kwh, daily_history.grid_import_kwh),
       grid_export_kwh = COALESCE(excluded.grid_export_kwh, daily_history.grid_export_kwh),
       hourly_import_json = COALESCE(excluded.hourly_import_json, daily_history.hourly_import_json),
       hourly_export_json = COALESCE(excluded.hourly_export_json, daily_history.hourly_export_json),
       hourly_pv_json = COALESCE(excluded.hourly_pv_json, daily_history.hourly_pv_json),
       updated_at = excluded.updated_at`
  );
  const batch = days.map((d) =>
    stmt.bind(
      userKey,
      d.date,
      d.pvYieldKwh,
      d.gridImportKwh,
      d.gridExportKwh,
      d.hourlyImportKwh ? JSON.stringify(d.hourlyImportKwh) : null,
      d.hourlyExportKwh ? JSON.stringify(d.hourlyExportKwh) : null,
      d.hourlyPvKwh ? JSON.stringify(d.hourlyPvKwh) : null,
      now
    )
  );
  await db.batch(batch);
}

export function extractSyncableSettings(session: WorkerSession): SyncedUserSettings {
  return {
    tariff: session.tariff,
    batteryCapacityKwh: session.batteryCapacityKwh,
    batteryReserveSoc: session.batteryReserveSoc,
    weather: session.weather,
    solarArray: session.solarArray,
    savedDevices: session.savedDevices ?? [],
  };
}

export function applySyncedSettings(
  session: WorkerSession,
  synced: SyncedUserSettings | null
): WorkerSession {
  if (!synced) return session;
  return {
    ...session,
    tariff: synced.tariff ? { ...session.tariff, ...synced.tariff } : session.tariff,
    batteryCapacityKwh:
      synced.batteryCapacityKwh !== undefined ? synced.batteryCapacityKwh : session.batteryCapacityKwh,
    batteryReserveSoc:
      synced.batteryReserveSoc !== undefined ? synced.batteryReserveSoc : session.batteryReserveSoc,
    weather: synced.weather ? { ...session.weather, ...synced.weather } : session.weather,
    solarArray: synced.solarArray ? { ...session.solarArray, ...synced.solarArray } : session.solarArray,
    savedDevices: Array.isArray(synced.savedDevices) && synced.savedDevices.length > 0
      ? synced.savedDevices
      : session.savedDevices,
  };
}
