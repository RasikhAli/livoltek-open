import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { formatShortDate, formatTimeLabel, localDateKey } from './normalizer';
import type {
  AlertEvent,
  DailyHistoryPoint,
  OutageEvent,
  PowerCurvePoint,
  StorageStats,
} from './types';

const DEFAULT_DB_DIR = path.resolve(process.cwd(), 'data');
const DEFAULT_DB_PATH = path.join(DEFAULT_DB_DIR, 'livoltek-history.db');
const RETENTION_DAYS = 365;

type SqliteDb = import('node:sqlite').DatabaseSync;

function tryOpenSqlite(dbPath: string): SqliteDb | null {
  try {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const req = createRequire(import.meta.url);
    const mod = req('node:sqlite') as { DatabaseSync: new (p: string) => SqliteDb };
    const db = new mod.DatabaseSync(dbPath);
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
    db.exec(`
      CREATE TABLE IF NOT EXISTS power_samples (
        device_id TEXT NOT NULL,
        date_key TEXT NOT NULL,
        ts INTEGER NOT NULL,
        pv_kw REAL NOT NULL,
        load_kw REAL NOT NULL,
        grid_kw REAL NOT NULL,
        battery_kw REAL NOT NULL,
        soc_pct REAL,
        PRIMARY KEY (device_id, ts)
      );
      CREATE INDEX IF NOT EXISTS idx_power_samples_date
        ON power_samples (device_id, date_key, ts);

      CREATE TABLE IF NOT EXISTS daily_energy (
        device_id TEXT NOT NULL,
        date_key TEXT NOT NULL,
        pv_yield_kwh REAL,
        grid_import_kwh REAL,
        grid_export_kwh REAL,
        PRIMARY KEY (device_id, date_key)
      );

      CREATE TABLE IF NOT EXISTS outage_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        min_soc_pct REAL,
        max_load_kw REAL,
        active INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS idx_outages_device
        ON outage_events (device_id, started_at DESC);

      CREATE TABLE IF NOT EXISTS alert_events (
        id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        severity TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        ts INTEGER NOT NULL,
        webhook_sent INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_alerts_device
        ON alert_events (device_id, ts DESC);
    `);
    return db;
  } catch {
    return null;
  }
}

export class HistoryStore {
  private db: SqliteDb | null;
  private memOutages: OutageEvent[] = [];
  private memAlerts: AlertEvent[] = [];
  private lastPruneAt = 0;

  constructor(dbPath: string = DEFAULT_DB_PATH) {
    this.db = tryOpenSqlite(dbPath);
    if (this.db) {
      this.pruneOld(Date.now());
    }
  }

  get backend(): 'sqlite' | 'json' {
    return this.db ? 'sqlite' : 'json';
  }

  upsertPowerSample(deviceId: string, pt: PowerCurvePoint): void {
    if (!deviceId || !Number.isFinite(pt.ts)) return;
    if (!this.db) return;
    const dateKey = localDateKey(new Date(pt.ts));
    this.db
      .prepare(
        `INSERT INTO power_samples (device_id, date_key, ts, pv_kw, load_kw, grid_kw, battery_kw, soc_pct)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(device_id, ts) DO UPDATE SET
           pv_kw = excluded.pv_kw,
           load_kw = excluded.load_kw,
           grid_kw = excluded.grid_kw,
           battery_kw = excluded.battery_kw,
           soc_pct = excluded.soc_pct`
      )
      .run(deviceId, dateKey, pt.ts, pt.pvKw, pt.loadKw, pt.gridKw, pt.batteryKw, pt.socPct);
    this.maybePrune();
  }

  upsertPowerSamplesBatch(deviceId: string, points: PowerCurvePoint[]): void {
    if (!deviceId || !this.db || points.length === 0) return;
    const stmt = this.db.prepare(
      `INSERT INTO power_samples (device_id, date_key, ts, pv_kw, load_kw, grid_kw, battery_kw, soc_pct)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(device_id, ts) DO UPDATE SET
         pv_kw = excluded.pv_kw,
         load_kw = excluded.load_kw,
         grid_kw = excluded.grid_kw,
         battery_kw = excluded.battery_kw,
         soc_pct = excluded.soc_pct`
    );
    this.db.exec('BEGIN TRANSACTION;');
    try {
      for (const pt of points) {
        if (!Number.isFinite(pt.ts)) continue;
        stmt.run(
          deviceId,
          localDateKey(new Date(pt.ts)),
          pt.ts,
          pt.pvKw,
          pt.loadKw,
          pt.gridKw,
          pt.batteryKw,
          pt.socPct
        );
      }
      this.db.exec('COMMIT;');
    } catch {
      this.db.exec('ROLLBACK;');
    }
    this.maybePrune();
  }

  upsertDailyEnergy(deviceId: string, entry: DailyHistoryPoint): void {
    if (!deviceId || !this.db || !entry.date) return;
    this.db
      .prepare(
        `INSERT INTO daily_energy (device_id, date_key, pv_yield_kwh, grid_import_kwh, grid_export_kwh)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(device_id, date_key) DO UPDATE SET
           pv_yield_kwh = COALESCE(excluded.pv_yield_kwh, daily_energy.pv_yield_kwh),
           grid_import_kwh = COALESCE(excluded.grid_import_kwh, daily_energy.grid_import_kwh),
           grid_export_kwh = COALESCE(excluded.grid_export_kwh, daily_energy.grid_export_kwh)`
      )
      .run(deviceId, entry.date, entry.pvYieldKwh, entry.gridImportKwh, entry.gridExportKwh);
  }

  getDailyHistory(deviceId: string, limitDays = 365): DailyHistoryPoint[] {
    if (!deviceId || !this.db) return [];
    const rows = this.db
      .prepare(
        `SELECT date_key, pv_yield_kwh, grid_import_kwh, grid_export_kwh
         FROM daily_energy
         WHERE device_id = ?
         ORDER BY date_key DESC
         LIMIT ?`
      )
      .all(deviceId, Math.max(1, Math.min(365, limitDays)));
    return rows
      .reverse()
      .map((r) => {
        const d = String(r.date_key);
        return {
          date: d,
          label: formatShortDate(d),
          pvYieldKwh: r.pv_yield_kwh === null ? null : Number(r.pv_yield_kwh),
          gridImportKwh: r.grid_import_kwh === null ? null : Number(r.grid_import_kwh),
          gridExportKwh: r.grid_export_kwh === null ? null : Number(r.grid_export_kwh),
        };
      });
  }

  getPowerCurveForDate(deviceId: string, dateKey: string): PowerCurvePoint[] {
    if (!deviceId || !this.db) return [];
    const rows = this.db
      .prepare(
        `SELECT ts, pv_kw, load_kw, grid_kw, battery_kw, soc_pct
         FROM power_samples
         WHERE device_id = ? AND date_key = ?
         ORDER BY ts ASC`
      )
      .all(deviceId, dateKey);
    return rows.map((r) => {
      const ts = Number(r.ts);
      return {
        ts,
        timeLabel: formatTimeLabel(ts),
        pvKw: Number(r.pv_kw),
        loadKw: Number(r.load_kw),
        gridKw: Number(r.grid_kw),
        batteryKw: Number(r.battery_kw),
        socPct: r.soc_pct === null ? null : Number(r.soc_pct),
      };
    });
  }

  /**
   * Detects real grid outage transitions (Mains -> Off-Grid/EPS -> Mains).
   * Returns `{ transitioned: 'started' | 'ended' | null, event }`.
   */
  recordOutageState(
    deviceId: string,
    ts: number,
    isOffGrid: boolean,
    socPct: number | null,
    loadKw: number | null
  ): { transitioned: 'started' | 'ended' | null; event: OutageEvent | null } {
    if (!deviceId) return { transitioned: null, event: null };

    if (!this.db) {
      const active = this.memOutages.find((o) => o.active);
      if (isOffGrid) {
        if (!active) {
          const ev: OutageEvent = {
            id: Date.now(),
            startedAt: ts,
            endedAt: null,
            durationSec: 0,
            minSocPct: socPct,
            maxLoadKw: loadKw,
            active: true,
          };
          this.memOutages.unshift(ev);
          this.memOutages = this.memOutages.slice(0, 50);
          return { transitioned: 'started', event: ev };
        }
        if (socPct !== null && (active.minSocPct === null || socPct < active.minSocPct)) {
          active.minSocPct = socPct;
        }
        if (loadKw !== null && (active.maxLoadKw === null || loadKw > active.maxLoadKw)) {
          active.maxLoadKw = loadKw;
        }
        active.durationSec = Math.max(0, Math.round((ts - active.startedAt) / 1000));
        return { transitioned: null, event: active };
      }
      if (active) {
        active.endedAt = ts;
        active.active = false;
        active.durationSec = Math.max(0, Math.round((ts - active.startedAt) / 1000));
        return { transitioned: 'ended', event: active };
      }
      return { transitioned: null, event: null };
    }

    const activeRow = this.db
      .prepare(
        `SELECT id, started_at, min_soc_pct, max_load_kw
         FROM outage_events
         WHERE device_id = ? AND active = 1
         ORDER BY started_at DESC
         LIMIT 1`
      )
      .get(deviceId);

    if (isOffGrid) {
      if (!activeRow) {
        const res = this.db
          .prepare(
            `INSERT INTO outage_events (device_id, started_at, ended_at, min_soc_pct, max_load_kw, active)
             VALUES (?, ?, NULL, ?, ?, 1)`
          )
          .run(deviceId, ts, socPct, loadKw);
        return {
          transitioned: 'started',
          event: {
            id: Number(res.lastInsertRowid),
            startedAt: ts,
            endedAt: null,
            durationSec: 0,
            minSocPct: socPct,
            maxLoadKw: loadKw,
            active: true,
          },
        };
      }
      const prevMinSoc = activeRow.min_soc_pct === null ? null : Number(activeRow.min_soc_pct);
      const prevMaxLoad = activeRow.max_load_kw === null ? null : Number(activeRow.max_load_kw);
      const nextMinSoc =
        socPct === null ? prevMinSoc : prevMinSoc === null ? socPct : Math.min(prevMinSoc, socPct);
      const nextMaxLoad =
        loadKw === null ? prevMaxLoad : prevMaxLoad === null ? loadKw : Math.max(prevMaxLoad, loadKw);
      this.db
        .prepare(`UPDATE outage_events SET min_soc_pct = ?, max_load_kw = ? WHERE id = ?`)
        .run(nextMinSoc, nextMaxLoad, activeRow.id);
      const startedAt = Number(activeRow.started_at);
      return {
        transitioned: null,
        event: {
          id: Number(activeRow.id),
          startedAt,
          endedAt: null,
          durationSec: Math.max(0, Math.round((ts - startedAt) / 1000)),
          minSocPct: nextMinSoc,
          maxLoadKw: nextMaxLoad,
          active: true,
        },
      };
    }

    if (activeRow) {
      const startedAt = Number(activeRow.started_at);
      this.db
        .prepare(`UPDATE outage_events SET ended_at = ?, active = 0 WHERE id = ?`)
        .run(ts, activeRow.id);
      return {
        transitioned: 'ended',
        event: {
          id: Number(activeRow.id),
          startedAt,
          endedAt: ts,
          durationSec: Math.max(0, Math.round((ts - startedAt) / 1000)),
          minSocPct: activeRow.min_soc_pct === null ? null : Number(activeRow.min_soc_pct),
          maxLoadKw: activeRow.max_load_kw === null ? null : Number(activeRow.max_load_kw),
          active: false,
        },
      };
    }
    return { transitioned: null, event: null };
  }

  getOutages(deviceId: string, limit = 50, nowMs: number = Date.now()): OutageEvent[] {
    if (!deviceId) return [];
    if (!this.db) return this.memOutages.slice(0, limit);
    const rows = this.db
      .prepare(
        `SELECT id, started_at, ended_at, min_soc_pct, max_load_kw, active
         FROM outage_events
         WHERE device_id = ?
         ORDER BY started_at DESC
         LIMIT ?`
      )
      .all(deviceId, Math.max(1, Math.min(200, limit)));
    return rows.map((r) => {
      const startedAt = Number(r.started_at);
      const active = Number(r.active) === 1;
      const endedAt = r.ended_at === null ? null : Number(r.ended_at);
      const endRef = endedAt ?? nowMs;
      return {
        id: Number(r.id),
        startedAt,
        endedAt,
        durationSec: Math.max(0, Math.round((endRef - startedAt) / 1000)),
        minSocPct: r.min_soc_pct === null ? null : Number(r.min_soc_pct),
        maxLoadKw: r.max_load_kw === null ? null : Number(r.max_load_kw),
        active,
      };
    });
  }

  recordAlert(deviceId: string, alert: AlertEvent): void {
    if (!deviceId) return;
    if (!this.db) {
      this.memAlerts.unshift(alert);
      this.memAlerts = this.memAlerts.slice(0, 100);
      return;
    }
    this.db
      .prepare(
        `INSERT OR REPLACE INTO alert_events (id, device_id, kind, severity, title, body, ts, webhook_sent)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        alert.id,
        deviceId,
        alert.kind,
        alert.severity,
        alert.title,
        alert.body,
        alert.ts,
        alert.webhookSent ? 1 : 0
      );
  }

  getAlerts(deviceId: string, limit = 40): AlertEvent[] {
    if (!deviceId) return [];
    if (!this.db) return this.memAlerts.slice(0, limit);
    const rows = this.db
      .prepare(
        `SELECT id, kind, severity, title, body, ts, webhook_sent
         FROM alert_events
         WHERE device_id = ?
         ORDER BY ts DESC
         LIMIT ?`
      )
      .all(deviceId, Math.max(1, Math.min(200, limit)));
    return rows.map((r) => ({
      id: String(r.id),
      kind: String(r.kind) as AlertEvent['kind'],
      severity: String(r.severity) as AlertEvent['severity'],
      title: String(r.title),
      body: String(r.body),
      ts: Number(r.ts),
      webhookSent: Number(r.webhook_sent) === 1,
    }));
  }

  /**
   * Clears only local app notification events (`alert_events`) for this device.
   * Never modifies `power_samples`, `daily_energy`, or `outage_events`.
   */
  clearAlerts(deviceId: string): number {
    if (!deviceId) return 0;
    if (!this.db) {
      const n = this.memAlerts.length;
      this.memAlerts = [];
      return n;
    }
    const res = this.db.prepare(`DELETE FROM alert_events WHERE device_id = ?`).run(deviceId);
    return Number(res.changes ?? 0);
  }

  getStats(deviceId: string): StorageStats {
    if (!this.db || !deviceId) {
      return {
        backend: this.backend,
        sampleCount: 0,
        dailyCount: 0,
        outageCount: this.memOutages.length,
        alertCount: this.memAlerts.length,
        oldestDate: null,
        newestDate: null,
        retentionDays: RETENTION_DAYS,
      };
    }
    const sc = this.db
      .prepare(`SELECT COUNT(*) AS cnt, MIN(date_key) AS min_d, MAX(date_key) AS max_d FROM power_samples WHERE device_id = ?`)
      .get(deviceId);
    const dc = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM daily_energy WHERE device_id = ?`)
      .get(deviceId);
    const oc = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM outage_events WHERE device_id = ?`)
      .get(deviceId);
    const ac = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM alert_events WHERE device_id = ?`)
      .get(deviceId);
    return {
      backend: 'sqlite',
      sampleCount: Number(sc?.cnt ?? 0),
      dailyCount: Number(dc?.cnt ?? 0),
      outageCount: Number(oc?.cnt ?? 0),
      alertCount: Number(ac?.cnt ?? 0),
      oldestDate: sc?.min_d ? String(sc.min_d) : null,
      newestDate: sc?.max_d ? String(sc.max_d) : null,
      retentionDays: RETENTION_DAYS,
    };
  }

  private maybePrune(): void {
    const now = Date.now();
    if (now - this.lastPruneAt < 6 * 3_600_000) return;
    this.pruneOld(now);
  }

  pruneOld(nowMs: number): void {
    if (!this.db) return;
    this.lastPruneAt = nowMs;
    const cutoffMs = nowMs - RETENTION_DAYS * 86_400_000;
    const cutoffDate = localDateKey(new Date(cutoffMs));
    this.db.prepare(`DELETE FROM power_samples WHERE ts < ?`).run(cutoffMs);
    this.db.prepare(`DELETE FROM daily_energy WHERE date_key < ?`).run(cutoffDate);
    this.db.prepare(`DELETE FROM outage_events WHERE started_at < ?`).run(cutoffMs);
    this.db.prepare(`DELETE FROM alert_events WHERE ts < ?`).run(cutoffMs);
  }

  close(): void {
    try {
      this.db?.close();
    } catch {
      // ignore
    }
    this.db = null;
  }
}
