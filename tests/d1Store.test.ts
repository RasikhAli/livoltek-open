import { describe, expect, it } from 'vitest';
import {
  applySyncedSettings,
  extractSyncableSettings,
  loadDailyHistory,
  loadUserSettings,
  saveUserSettings,
  upsertDailyHistoryBatch,
  userKeyForSession,
  type D1Database,
  type D1PreparedStatement,
} from '../cloudflare/d1Store';
import { createEmptySession } from '../cloudflare/session';

/** Tiny in-memory D1 double covering user_settings and daily_history queries. */
function makeMockD1(): D1Database {
  const settings = new Map<string, { settings_json: string; updated_at: number }>();
  const daily = new Map<string, Record<string, unknown>>();

  const db: D1Database = {
    async exec() {
      return {};
    },
    prepare(query: string): D1PreparedStatement {
      let args: unknown[] = [];
      const stmt: D1PreparedStatement = {
        bind(...values: unknown[]) {
          args = values;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          if (query.includes('FROM user_settings')) {
            const row = settings.get(String(args[0]));
            return (row ?? null) as T | null;
          }
          return null;
        },
        async all<T = Record<string, unknown>>() {
          if (query.includes('FROM daily_history')) {
            const [userKey, since] = args as [string, string];
            const results = Array.from(daily.values())
              .filter((r) => r.user_key === userKey && String(r.date_key) >= since)
              .sort((a, b) => String(a.date_key).localeCompare(String(b.date_key)));
            return { results: results as T[] };
          }
          return { results: [] };
        },
        async run() {
          if (query.includes('INTO user_settings')) {
            settings.set(String(args[0]), {
              settings_json: String(args[1]),
              updated_at: Number(args[2]),
            });
          } else if (query.includes('INTO daily_history')) {
            const [uk, dk, pv, imp, exp, hImp, hExp, hPv, upd] = args;
            daily.set(`${uk}:${dk}`, {
              user_key: uk,
              date_key: dk,
              pv_yield_kwh: pv,
              grid_import_kwh: imp,
              grid_export_kwh: exp,
              hourly_import_json: hImp,
              hourly_export_json: hExp,
              hourly_pv_json: hPv,
              updated_at: upd,
            });
          }
          return { success: true };
        },
      };
      return stmt;
    },
    async batch(statements: D1PreparedStatement[]) {
      const out: unknown[] = [];
      for (const s of statements) out.push(await s.run());
      return out;
    },
  };
  return db;
}

describe('Cloudflare D1 cross-device sync store', () => {
  it('hashes userKey deterministically with SHA-256 and never leaks email or SN', async () => {
    const sess = {
      ...createEmptySession(),
      configured: true,
      portalAccount: 'Owner@Example.com',
      deviceSn: 'SN-SECRET-999',
    };
    const key1 = await userKeyForSession(sess);
    const key2 = await userKeyForSession({ ...sess, portalAccount: 'owner@example.com' });
    expect(key1).toBeTruthy();
    expect(key1).toHaveLength(64);
    expect(key1).toBe(key2);
    expect(key1).not.toContain('owner');
    expect(key1).not.toContain('SN-SECRET');
  });

  it('round-trips tariff settings cleanly across devices', async () => {
    const db = makeMockD1();
    const sess = {
      ...createEmptySession(),
      configured: true,
      portalAccount: 'alice@example.com',
      deviceSn: 'TEST-1',
      tariff: {
        ...createEmptySession().tariff,
        enabled: true,
        currency: 'PKR',
        importRate: 34,
        peakEnabled: true,
        peakRate: 47,
        peakStartHour: 17,
        peakEndHour: 22,
        billingCycleDay: 28,
        monthlyBudget: 12000,
      },
      batteryCapacityKwh: 10.24,
    };

    const uk = (await userKeyForSession(sess))!;
    await saveUserSettings(db, uk, extractSyncableSettings(sess));

    // Simulate signing in on a brand-new phone with empty cookie settings
    const freshDevice = { ...createEmptySession(), configured: true, portalAccount: 'alice@example.com', deviceSn: 'TEST-1' };
    const loaded = await loadUserSettings(db, uk);
    const hydrated = applySyncedSettings(freshDevice, loaded);

    expect(hydrated.tariff.enabled).toBe(true);
    expect(hydrated.tariff.importRate).toBe(34);
    expect(hydrated.tariff.peakRate).toBe(47);
    expect(hydrated.tariff.monthlyBudget).toBe(12000);
    expect(hydrated.batteryCapacityKwh).toBe(10.24);
  });

  it('persists and loads daily history including 24-hour peak/off-peak buckets', async () => {
    const db = makeMockD1();
    const hImp = new Array<number>(24).fill(0);
    hImp[19] = 2.5;

    await upsertDailyHistoryBatch(db, 'user-abc', [
      {
        date: '2026-12-30',
        label: 'Dec 30',
        pvYieldKwh: 10.1,
        gridImportKwh: 5.7,
        gridExportKwh: 0,
        hourlyImportKwh: hImp,
      },
    ]);

    const rows = await loadDailyHistory(db, 'user-abc', '2026-12-01');
    expect(rows).toHaveLength(1);
    expect(rows[0].gridImportKwh).toBe(5.7);
    expect(rows[0].hourlyImportKwh).toHaveLength(24);
    expect(rows[0].hourlyImportKwh![19]).toBe(2.5);
  });
});
