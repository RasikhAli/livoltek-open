import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  saveUserSettings,
  userKeyForSession,
  type D1Database,
  type D1PreparedStatement,
} from '../cloudflare/d1Store';
import { md5Hex } from '../cloudflare/md5';
import {
  createEmptySession,
  decodeCookieValue,
  encodeCookieValue,
  parseCookies,
} from '../cloudflare/session';
import worker from '../cloudflare/worker';

describe('Cloudflare Worker MD5 helper', () => {
  it('matches Node crypto MD5 byte-for-byte', () => {
    const samples = ['', 'a', 'abc', 'message digest', 'Livoltek@2026!✨', 'x'.repeat(200)];
    for (const s of samples) {
      const expected = crypto.createHash('md5').update(s, 'utf8').digest('hex');
      expect(md5Hex(s)).toBe(expected);
    }
  });
});

describe('Cloudflare Worker session cookies', () => {
  it('round-trips both plain and AES-GCM encrypted cookies', async () => {
    const sess = { ...createEmptySession(), configured: true, portalAccount: 'alice@example.com' };

    const plain = await encodeCookieValue(sess);
    expect(plain.startsWith('p1.')).toBe(true);
    expect(await decodeCookieValue<typeof sess>(plain)).toEqual(sess);

    const secret = 'this-is-a-strong-32-byte-secret-key!!';
    const enc = await encodeCookieValue(sess, secret);
    expect(enc.startsWith('e1.')).toBe(true);
    expect(await decodeCookieValue<typeof sess>(enc, secret)).toEqual(sess);
    expect(await decodeCookieValue<typeof sess>(enc, 'wrong-secret-must-fail-cleanly')).toBeNull();
  });

  it('parses cookie headers reliably', () => {
    expect(parseCookies('a=1; lo_session=p1.xyz; b=2')).toEqual({
      a: '1',
      lo_session: 'p1.xyz',
      b: '2',
    });
  });
});

describe('Cloudflare Worker fetch handler', () => {
  const makeEnv = () => ({
    ASSETS: {
      fetch: vi.fn(async () => new Response('STATIC_OK', { status: 200 })),
    },
  });

  it('serves static assets for non-/api/* routes', async () => {
    const env = makeEnv();
    const res = await worker.fetch(new Request('https://example.workers.dev/'), env);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('STATIC_OK');
    expect(env.ASSETS.fetch).toHaveBeenCalledTimes(1);
  });

  it('reports stateless health and security headers', async () => {
    const env = makeEnv();
    const res = await worker.fetch(new Request('https://example.workers.dev/api/health'), env);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.stateless).toBe(true);
    expect(json.runtime).toBe('cloudflare-workers');
  });

  it('returns unconfigured public config without leaking secrets', async () => {
    const env = makeEnv();
    const res = await worker.fetch(new Request('https://example.workers.dev/api/config'), env);
    expect(res.status).toBe(200);
    const cfg = (await res.json()) as Record<string, unknown>;
    expect(cfg.configured).toBe(false);
    expect(cfg.portalPasswordMd5).toBeUndefined();
  });

  it('returns honest 501 for /api/stream and clears cookies on /api/disconnect', async () => {
    const env = makeEnv();
    const streamRes = await worker.fetch(new Request('https://example.workers.dev/api/stream'), env);
    expect(streamRes.status).toBe(501);

    const discRes = await worker.fetch(
      new Request('https://example.workers.dev/api/disconnect', { method: 'POST' }),
      env
    );
    expect(discRes.status).toBe(200);
    expect(discRes.headers.get('set-cookie')).toContain('Max-Age=0');

    const clearRes = await worker.fetch(
      new Request('https://example.workers.dev/api/alerts/clear', { method: 'POST' }),
      env
    );
    expect(clearRes.status).toBe(200);
    const clearJson = (await clearRes.json()) as { ok: boolean; cleared: number };
    expect(clearJson.ok).toBe(true);
    expect(clearJson.cleared).toBe(0);
  });

  it('hydrates D1 tariff settings on fresh sign-in without overwriting with ConnectScreen defaults', async () => {
    const settings = new Map<string, string>();
    const db: D1Database = {
      async exec() { return {}; },
      prepare(query: string): D1PreparedStatement {
        let args: unknown[] = [];
        const stmt: D1PreparedStatement = {
          bind(...vals: unknown[]) { args = vals; return stmt; },
          async first<T = Record<string, unknown>>() {
            if (query.includes('FROM user_settings')) {
              const raw = settings.get(String(args[0]));
              return (raw ? { settings_json: raw } : null) as T | null;
            }
            return null;
          },
          async all<T = Record<string, unknown>>() { return { results: [] as T[] }; },
          async run() {
            if (query.includes('INTO user_settings')) {
              settings.set(String(args[0]), String(args[1]));
            }
            return { success: true };
          },
        };
        return stmt;
      },
      async batch(stmts: D1PreparedStatement[]) {
        const out: unknown[] = [];
        for (const s of stmts) out.push(await s.run());
        return out;
      },
    };

    const existingSession = {
      ...createEmptySession(),
      configured: true,
      authMode: 'portal' as const,
      serverRegion: 'international' as const,
      portalAccount: 'alice@example.com',
      deviceSn: 'SN-TEST-1',
      portalDeviceId: 'dev-1',
      portalStationId: 'st-1',
    };
    const uk = (await userKeyForSession(existingSession))!;
    await saveUserSettings(db, uk, {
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
        monthlyBudget: 15000,
      },
      batteryCapacityKwh: 10.24,
    });

    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ msg_code: 'operate.success', data: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    ) as unknown as typeof fetch;

    try {
      const env = { ...makeEnv(), DB: db };
      // Simulate fresh device with NO session cookie sending batteryCapacityKwh: 0
      const res = await worker.fetch(
        new Request('https://example.workers.dev/api/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            authMode: 'portal',
            serverRegion: 'international',
            portalAccount: 'alice@example.com',
            portalDeviceId: 'dev-1',
            portalStationId: 'st-1',
            deviceSn: 'SN-TEST-1',
            batteryCapacityKwh: 0,
          }),
        }),
        env
      );
      expect(res.status).toBe(200);
      const data = (await res.json()) as { ok: boolean; config: { d1Synced: boolean; batteryCapacityKwh: number; tariff: { enabled: boolean; importRate: number; peakRate: number; monthlyBudget: number } } };
      expect(data.ok).toBe(true);
      expect(data.config.d1Synced).toBe(true);
      expect(data.config.tariff.enabled).toBe(true);
      expect(data.config.tariff.importRate).toBe(34);
      expect(data.config.tariff.peakRate).toBe(47);
      expect(data.config.tariff.monthlyBudget).toBe(15000);
      expect(data.config.batteryCapacityKwh).toBe(10.24);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
