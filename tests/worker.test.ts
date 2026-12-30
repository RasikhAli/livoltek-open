import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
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
});
