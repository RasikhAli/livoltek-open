import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG, hashPortalPassword } from '../server/configStore';
import {
  buildPortalSnapshot,
  mapPortalWorkStatus,
  parsePortalDaySample,
  readUnitNum,
} from '../server/normalizer';
import {
  checkPortalEnvelope,
  LivoltekPortalClient,
  PortalAuthError,
  PortalCaptchaRequiredError,
  PortalTokenError,
  PortalUnknownAccountError,
} from '../server/portalClient';
import type { ConnectionState } from '../server/types';

function makeJwt(expSec: number): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ exp: expSec, sub: 'portal-test' })).toString('base64url');
  return `${header}.${payload}.sig`;
}

const okConn: ConnectionState = {
  status: 'connected',
  lastSuccessAt: Date.now(),
  lastAttemptAt: Date.now(),
  nextRetryAt: Date.now() + 30_000,
  error: null,
  tokenExpiresAt: null,
  endpointsOk: 2,
  endpointsTotal: 2,
};

describe('hashPortalPassword', () => {
  it('produces exact lowercase MD5 hex', () => {
    expect(hashPortalPassword('hello')).toBe('5d41402abc4b2a76b9719d911017c592');
  });
});

describe('checkPortalEnvelope', () => {
  it('accepts operate.success and success codes', () => {
    expect(checkPortalEnvelope({ msg_code: 'operate.success', data: { ok: 1 } })).toEqual({
      msg_code: 'operate.success',
      data: { ok: 1 },
    });
    expect(checkPortalEnvelope({ msgCode: 'success', data: [] })).toEqual({
      msgCode: 'success',
      data: [],
    });
  });

  it('maps err.password.need.verify to PortalCaptchaRequiredError', () => {
    expect(() =>
      checkPortalEnvelope({ msg_code: 'err.password.need.verify', message: 'captcha needed' })
    ).toThrow(PortalCaptchaRequiredError);
  });

  it('maps no.user to PortalUnknownAccountError', () => {
    expect(() =>
      checkPortalEnvelope({ msg_code: 'no.user', message: 'user not found' })
    ).toThrow(PortalUnknownAccountError);
  });

  it('maps token.expired to PortalTokenError', () => {
    expect(() =>
      checkPortalEnvelope({ msg_code: 'token.expired', message: 'expired' })
    ).toThrow(PortalTokenError);
  });

  it('maps err.password to PortalAuthError', () => {
    expect(() =>
      checkPortalEnvelope({ msg_code: 'err.password', message: 'wrong password' })
    ).toThrow(PortalAuthError);
  });
});

describe('LivoltekPortalClient', () => {
  it('logs in with acctount_type & device_type=0, uses Bearer token, and retries once on token.expired', async () => {
    const jwt1 = makeJwt(Math.floor(Date.now() / 1000) + 86400 * 20);
    const jwt2 = makeJwt(Math.floor(Date.now() / 1000) + 86400 * 30);

    let loginCalls = 0;
    let infoCalls = 0;
    let capturedLoginBody: Record<string, unknown> | null = null;
    let capturedAuthHeader = '';

    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/nbp/login/customer')) {
        loginCalls++;
        capturedLoginBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            msg_code: 'operate.success',
            data: { access_token: loginCalls === 1 ? jwt1 : jwt2 },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/ctrller-manager/login/login')) {
        return new Response(JSON.stringify({ msg_code: 'operate.success', data: null }), { status: 200 });
      }
      if (url.includes('/energyStorageInfo')) {
        infoCalls++;
        capturedAuthHeader = String((init?.headers as Record<string, string>)?.Authorization || '');
        if (infoCalls === 1) {
          return new Response(
            JSON.stringify({ msg_code: 'token.expired', message: 'expired' }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({ msg_code: 'operate.success', data: { pvPower: '3.45', pvPowerUnit: 'kW' } }),
          { status: 200 }
        );
      }
      return new Response('not found', { status: 404 });
    }) as unknown as typeof fetch;

    const client = new LivoltekPortalClient({
      baseUrl: 'https://www.livoltek-portal.com',
      account: 'user@example.com',
      passwordMd5: hashPortalPassword('secret'),
      fetchImpl: mockFetch,
    });

    const info = await client.getEnergyStorageInfo('12345', '44');
    expect(info.pvPower).toBe('3.45');
    expect(loginCalls).toBe(2);
    expect(infoCalls).toBe(2);
    expect(capturedLoginBody?.acctount_type).toBe('email');
    expect(capturedLoginBody?.device_type).toBe(0);
    expect(capturedAuthHeader).toBe(`Bearer ${jwt2}`);
  });
});

describe('readUnitNum & buildPortalSnapshot', () => {
  it('rescales MWh, Wh, W, mV cleanly', () => {
    expect(readUnitNum({ x: '2.08', xUnit: 'MWh' }, 'x', 'kWh')).toBeCloseTo(2080, 4);
    expect(readUnitNum({ x: '1500', xUnit: 'Wh' }, 'x', 'kWh')).toBeCloseTo(1.5, 4);
    expect(readUnitNum({ x: '3200', xUnit: 'W' }, 'x', 'kW')).toBeCloseTo(3.2, 4);
    expect(readUnitNum({ x: '3350', xUnit: 'mV' }, 'x', 'V')).toBeCloseTo(3.35, 4);
  });

  it('normalizes real portal energyStorageInfo fixture fields', () => {
    const info = {
      inverterSn: 'HP1TEST0001',
      productTypeName: 'Hyper-6000',
      pvPower: '4.12',
      pvPowerUnit: 'kW',
      pvFieldToday: '19.4',
      pvFieldTodayUnit: 'kWh',
      pvFieldTotal: '2.08',
      pvFieldTotalUnit: 'MWh',
      girdPower: '-1.35',
      girdPowerUnit: 'kW',
      girdImportedToday: '3.2',
      girdImportedTodayUnit: 'kWh',
      girdExportedToday: '8.4',
      girdExportedTodayUnit: 'kWh',
      girdVoltage: '231.5',
      girdCurrent: '5.8',
      girdFrequency: '50.01',
      loadActivePower: '1.77',
      loadConsumptionToday: '14.2',
      batteryActivePower: '1.0',
      batteryStatus: '1',
      batteryRestSoc: '86',
      batteryVoltage: '53.2',
      batteryCapacityKwh: '5.12',
      batteryMaxTemperature: '28.5',
      batteryMinTemperature: '26.1',
      vCellMax: '3.35',
      vCellMin: '3.34',
      temperature: '42',
      armVersion: 'V1.1.2',
      bMSVersion: 'V5.0.58',
      wifiVersion: 'V1.00.41',
      p1Voltage: '340',
      p1Current: '6.2',
      epsVoltage: '230.1',
      epsActivePower: '0.45',
      updateTime: Date.now(),
      workStatus: 0,
    };

    const snap = buildPortalSnapshot(
      info,
      [],
      [],
      [],
      { ...DEFAULT_CONFIG, configured: true, authMode: 'portal', portalDeviceId: '99' },
      okConn
    );

    expect(snap.configured).toBe(true);
    expect(snap.mode).toBe('portal');
    expect(snap.powerFlow.pvKw).toBe(4.12);
    expect(snap.powerFlow.gridDirection).toBe('exporting');
    expect(snap.powerFlow.gridKw).toBe(1.35);
    expect(snap.powerFlow.batteryDirection).toBe('charging');
    expect(snap.powerFlow.batterySoc).toBe(86);
    expect(snap.energyToday.pvYieldKwh).toBe(19.4);
    expect(snap.energyToday.loadConsumptionKwh).toBe(14.2);
    expect(snap.energyToday.gridExportKwh).toBe(8.4);
    expect(snap.energyToday.gridImportKwh).toBe(3.2);
    expect(snap.energyTotals.lifetimeKwh).toBe(2080);
    expect(snap.device.inverterTempC).toBe(42);
    expect(snap.device.bmsVersion).toBe('V5.0.58');
    expect(snap.battery.maxTempC).toBe(28.5);
    expect(snap.battery.cellMaxV).toBe(3.35);
    expect(snap.eps.activePowerKw).toBe(0.45);
    expect(snap.pvStrings[0].powerW).toBe(2108);
    expect(snap.acGrid.phases[0].voltageV).toBe(231.5);
  });

  it('maps portal workStatus 303 cleanly to Off-Grid (EPS) or Normal (never raw 303)', () => {
    expect(mapPortalWorkStatus(303, 0, 229.7, 1.24, true)).toBe('Off-Grid (EPS)');
    expect(mapPortalWorkStatus(303, 230.2, 230.0, 0, true)).toBe('Normal');
    expect(mapPortalWorkStatus(303, null, null, null, true)).toBe('Normal');
    expect(mapPortalWorkStatus(2, 230, 0, 0, true)).toBe('Fault');
    expect(mapPortalWorkStatus(3, 0, 0, 0, false)).toBe('Offline');
  });

  it('parses 8-series getToCSample and integrates real 5-min kWh totals', () => {
    const nowMs = Date.parse('2026-12-29T19:30:00');
    const series = [
      // [0] Battery (+ charge, - discharge)
      [
        { datetime: '2026-12-29 16:00:00', original: true, value: 1.2 },
        { datetime: '2026-12-29 17:00:00', original: true, value: -1.2 },
      ],
      // [1] PV
      [
        { datetime: '2026-12-29 16:00:00', original: true, value: 2.4 },
        { datetime: '2026-12-29 17:00:00', original: true, value: 0.0 },
      ],
      // [2] Load
      [
        { datetime: '2026-12-29 16:00:00', original: true, value: 1.2 },
        { datetime: '2026-12-29 17:00:00', original: true, value: 1.2 },
      ],
      // [3] Grid (+ import, - export)
      [
        { datetime: '2026-12-29 16:00:00', original: true, value: -1.2 },
        { datetime: '2026-12-29 17:00:00', original: true, value: 2.4 },
      ],
      [],
      [],
      // [6] SoC
      [
        { datetime: '2026-12-29 16:00:00', original: true, value: 60 },
        { datetime: '2026-12-29 17:00:00', original: true, value: 52 },
      ],
      [],
    ];

    const parsed = parsePortalDaySample(series, nowMs, true);
    expect(parsed.energy.hasRealData).toBe(true);
    expect(parsed.energy.pvYieldKwh).toBeCloseTo(0.2, 2); // 2.4 * 5/60
    expect(parsed.energy.loadConsumptionKwh).toBeCloseTo(0.2, 2);
    expect(parsed.energy.gridExportKwh).toBeCloseTo(0.1, 2);
    expect(parsed.energy.gridImportKwh).toBeCloseTo(0.2, 2);
    expect(parsed.energy.batteryChargeKwh).toBeCloseTo(0.1, 2);
    expect(parsed.energy.batteryDischargeKwh).toBeCloseTo(0.1, 2);
    expect(parsed.points[0].socPct).toBe(60);
  });

  it('uses integrated daily energy fallback, masterDSPVersion, null 0/0 battery temp, and readable alarms', () => {
    const info = {
      inverterSn: 'GF10000TEST00001',
      productTypeName: 'GF1-6K248S3',
      pvPower: '0',
      pvFieldToday: '0',
      loadConsumptionToday: '0',
      girdImportedToday: '0',
      girdExportedToday: '0',
      girdVoltage: '0',
      epsVoltage: '229.7',
      epsActivePower: '1.241',
      batteryMaxTemperature: '0',
      batteryMinTemperature: '0',
      vCellMax: null,
      vCellMin: null,
      armVersion: null,
      masterDSPVersion: '7000_A6240604v1',
      wifiVersion: 'V10.1.6',
      workStatus: 303,
      updateTime: Date.now(),
    };
    const alarms = [
      {
        alarmCode: 'bit0',
        content: 'Zero crossing loss of mains power',
        describe: '',
        level: 'Alarm',
        actionId: 0,
        originTime: 1768504648000,
        originTimeString: '2026-01-15 19:17:28 UTC',
      },
    ];
    const integrated = {
      hasRealData: true,
      pvYieldKwh: 1.46,
      loadConsumptionKwh: 4.93,
      gridImportKwh: 4.91,
      gridExportKwh: 0,
      batteryChargeKwh: 4.0,
      batteryDischargeKwh: 2.58,
    };

    const snap = buildPortalSnapshot(
      info,
      alarms,
      [],
      [],
      { ...DEFAULT_CONFIG, configured: true, authMode: 'portal', portalDeviceId: '99999' },
      okConn,
      integrated
    );

    expect(snap.device.runningStatus).toBe('Off-Grid (EPS)');
    expect(snap.device.firmware).toBe('7000_A6240604v1');
    expect(snap.battery.minTempC).toBeNull();
    expect(snap.battery.maxTempC).toBeNull();
    expect(snap.energyToday.pvYieldKwh).toBe(1.46);
    expect(snap.energyToday.loadConsumptionKwh).toBe(4.93);
    expect(snap.energyToday.gridImportKwh).toBe(4.91);
    expect(snap.alarms.records[0].name).toBe('Zero crossing loss of mains power');
    expect(snap.alarms.records[0].time).toBe('2026-01-15 19:17:28 UTC');
    expect(snap.alarms.records[0].status).toBe('Active');
  });

  it('invokes globalThis.fetch with globalThis as this (Cloudflare Workers safe)', async () => {
    const origFetch = globalThis.fetch;
    let calledWithGlobalThis = false;
    globalThis.fetch = function (this: unknown) {
      if (this !== globalThis) {
        throw new TypeError('Illegal invocation: function called with incorrect `this` reference.');
      }
      calledWithGlobalThis = true;
      return Promise.resolve(
        new Response(JSON.stringify({ msg_code: 'operate.success', data: { id: 'img-1', image: 'abc' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    } as typeof fetch;
    try {
      const client = new LivoltekPortalClient({
        baseUrl: 'https://evs.livoltek-portal.com',
        account: 'test@example.com',
        passwordMd5: '0'.repeat(32),
      });
      const captcha = await client.getCaptcha();
      expect(calledWithGlobalThis).toBe(true);
      expect(captcha.imageId).toBe('img-1');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
