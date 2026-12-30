import { describe, expect, it, vi } from 'vitest';
import {
  decodeJwtExpiry,
  getField,
  LivoltekClient,
  normalizeApiKey,
  normalizeEnvelope,
} from '../server/livoltekClient';

function makeJwt(expSec: number): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ exp: expSec, sub: 'livoltek-test' })).toString('base64url');
  return `${header}.${payload}.sig`;
}

describe('normalizeApiKey', () => {
  it('appends real CRLF to a stripped key', () => {
    expect(normalizeApiKey('abc123')).toBe('abc123\r\n');
  });

  it('normalizes existing real CRLF without doubling', () => {
    expect(normalizeApiKey('  abc123\r\n  ')).toBe('abc123\r\n');
  });

  it('replaces literal escaped \\r\\n or \\n suffixes with real CRLF', () => {
    expect(normalizeApiKey('abc123\\r\\n')).toBe('abc123\r\n');
    expect(normalizeApiKey('abc123\\n')).toBe('abc123\r\n');
    expect(normalizeApiKey('abc123\\r\\n\\n')).toBe('abc123\r\n');
  });
});

describe('normalizeEnvelope', () => {
  it('handles Shape 1 (nested login response)', () => {
    const out = normalizeEnvelope({
      code: '200',
      message: 'SUCCESS',
      data: { msgCode: 'operate.success', data: 'jwt-token-xyz' },
    });
    expect(out).toEqual({ msgCode: 'operate.success', message: null, data: 'jwt-token-xyz' });
  });

  it('handles Shape 2 (standard data envelope)', () => {
    const out = normalizeEnvelope({
      code: '200',
      message: 'SUCCESS',
      data: { pvPower: 3.2 },
    });
    expect(out).toEqual({ msgCode: 'operate.success', message: 'SUCCESS', data: { pvPower: 3.2 } });
  });

  it('handles Shape 3 (flat msgCode envelope)', () => {
    const out = normalizeEnvelope({
      msgCode: 'token.expiried',
      message: 'token expired',
      data: null,
    });
    expect(out).toEqual({ msgCode: 'token.expiried', message: 'token expired', data: null });
  });

  it('preserves transport error codes', () => {
    const out = normalizeEnvelope({
      code: '401',
      message: 'Please login',
      data: null,
    });
    expect(out.msgCode).toBe('401');
    expect(out.message).toBe('Please login');
  });
});

describe('decodeJwtExpiry', () => {
  it('decodes exp from a valid JWT', () => {
    const future = Math.floor(Date.now() / 1000) + 7200;
    expect(decodeJwtExpiry(makeJwt(future))).toBe(future);
  });

  it('returns null for malformed tokens', () => {
    expect(decodeJwtExpiry('not-a-jwt')).toBeNull();
    expect(decodeJwtExpiry('')).toBeNull();
  });
});

describe('getField', () => {
  it('matches keys with stray whitespace and case differences', () => {
    const obj = {
      ' BMSCapacity ': '200',
      ' powerGeneration ': '18.4',
      negetive: '6.2',
      girdFrequency: '50.01',
    };
    expect(getField(obj, 'BMSCapacity')).toBe('200');
    expect(getField(obj, 'powerGeneration')).toBe('18.4');
    expect(getField(obj, 'negative', 'negetive')).toBe('6.2');
    expect(getField(obj, 'gridFrequency', 'girdFrequency')).toBe('50.01');
  });
});

describe('LivoltekClient reactive re-login', () => {
  it('automatically re-logs in once when API returns token.expiried', async () => {
    const validJwt1 = makeJwt(Math.floor(Date.now() / 1000) + 7200);
    const validJwt2 = makeJwt(Math.floor(Date.now() / 1000) + 14400);

    let loginCount = 0;
    let pfCount = 0;

    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/hess/api/login')) {
        loginCount++;
        const tok = loginCount === 1 ? validJwt1 : validJwt2;
        return new Response(
          JSON.stringify({ code: '200', message: 'SUCCESS', data: { msgCode: 'operate.success', data: tok } }),
          { status: 200 }
        );
      }
      if (url.includes('/curPowerflow')) {
        pfCount++;
        if (pfCount === 1) {
          return new Response(
            JSON.stringify({ msgCode: 'token.expiried', message: 'Token expired', data: null }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({ code: '200', message: 'SUCCESS', data: { pvPower: 4.2 } }),
          { status: 200 }
        );
      }
      return new Response('Not found', { status: 404 });
    }) as unknown as typeof fetch;

    const client = new LivoltekClient({
      baseUrl: 'https://api.livoltek-portal.com:8081',
      secuid: 'sec1',
      key: 'key1',
      userToken: 'tok1',
      fetchImpl: mockFetch,
    });

    const res = await client.getCurrentPowerFlow('123');
    expect(res).toEqual({ pvPower: 4.2 });
    expect(loginCount).toBe(2);
    expect(pfCount).toBe(2);
  });

  it('automatically re-logs in once on HTTP 401', async () => {
    const validJwt = makeJwt(Math.floor(Date.now() / 1000) + 7200);
    let loginCount = 0;
    let pfCount = 0;

    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/hess/api/login')) {
        loginCount++;
        return new Response(
          JSON.stringify({ code: '200', message: 'SUCCESS', data: { msgCode: 'operate.success', data: validJwt } }),
          { status: 200 }
        );
      }
      pfCount++;
      if (pfCount === 1) {
        return new Response('Unauthorized', { status: 401 });
      }
      return new Response(
        JSON.stringify({ code: '200', message: 'SUCCESS', data: { pvPower: 2.5 } }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const client = new LivoltekClient({
      baseUrl: 'https://api.livoltek-portal.com:8081',
      secuid: 'sec1',
      key: 'key1',
      userToken: 'tok1',
      fetchImpl: mockFetch,
    });

    const res = await client.getCurrentPowerFlow('123');
    expect(res).toEqual({ pvPower: 2.5 });
    expect(loginCount).toBe(2);
  });

  it('invokes globalThis.fetch with globalThis as this (Cloudflare Workers safe)', async () => {
    const validJwt = makeJwt(Math.floor(Date.now() / 1000) + 7200);
    const origFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = function (this: unknown, input: string | URL | Request) {
      if (this !== globalThis) {
        throw new TypeError('Illegal invocation: function called with incorrect `this` reference.');
      }
      calls++;
      const url = String(input);
      if (url.endsWith('/hess/api/login')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ code: '200', message: 'SUCCESS', data: { msgCode: 'operate.success', data: validJwt } }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ code: '200', message: 'SUCCESS', data: { pvPower: 1.5 } }), {
          status: 200,
        })
      );
    } as typeof fetch;
    try {
      const client = new LivoltekClient({
        baseUrl: 'https://api.livoltek-portal.com:8081',
        secuid: 'sec1',
        key: 'key1',
        userToken: 'tok1',
      });
      const res = await client.getCurrentPowerFlow('123');
      expect(res).toEqual({ pvPower: 1.5 });
      expect(calls).toBe(2);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
