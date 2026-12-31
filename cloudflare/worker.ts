import { LivoltekClient, resolveServerUrl } from '../server/livoltekClient';
import {
  buildDashboardSnapshot,
  buildPortalSnapshot,
  buildUnconfiguredSnapshot,
  dateKeyWithOffset,
  formatShortDate,
  formatTimeLabelWithOffset,
  ianaTimezoneOffsetMin,
  parsePortalDaySample,
  type IntegratedPortalEnergy,
  type RawDeviceParameters,
} from '../server/normalizer';
import {
  checkPortalEnvelope,
  LivoltekPortalClient,
  PortalCaptchaRequiredError,
  resolvePortalUrl,
  type StationDaySample,
} from '../server/portalClient';
import type {
  ConnectionState,
  DailyHistoryPoint,
  DashboardSnapshot,
  PowerCurvePoint,
  RawLivoltekBundle,
  SaveConfigInput,
  ServerRegion,
} from '../server/types';
import { WeatherService } from '../server/weatherService';
import {
  applySyncedSettings,
  extractSyncableSettings,
  loadDailyHistory,
  loadUserSettings,
  saveUserSettings,
  upsertDailyHistoryBatch,
  userKeyForSession,
  type D1Database,
} from './d1Store';
import { md5Hex } from './md5';
import {
  buildSetCookie,
  createEmptySession,
  decodeCookieValue,
  encodeCookieValue,
  parseCookies,
  SESSION_COOKIE_NAME,
  sessionToAppConfig,
  sessionToPublicConfig,
  TEMP_PORTAL_TOKEN_COOKIE,
  type WorkerSession,
} from './session';

export interface Env {
  ASSETS: { fetch(req: Request): Promise<Response> };
  SESSION_SECRET?: string;
  DB?: D1Database;
}

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

function jsonResp(data: unknown, status = 200, extraHeaders?: HeadersInit): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
  });
  if (extraHeaders) {
    new Headers(extraHeaders).forEach((v, k) => headers.append(k, v));
  }
  return new Response(JSON.stringify(data), { status, headers });
}

function csvSafe(val: unknown): string {
  const s = String(val ?? '').replace(/[\r\n]+/g, ' ');
  const neutralized = /^[=+\-@\t]/.test(s) ? `'${s}` : s;
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

function isAllowedCustomUrl(raw?: string): boolean {
  if (!raw || !raw.trim()) return true;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

async function portalPostWithToken(
  baseUrl: string,
  token: string,
  path: string,
  body?: Record<string, unknown>,
  params?: Record<string, string>
): Promise<Record<string, unknown>> {
  const url = new URL(`${baseUrl.replace(/\/+$/, '')}${path}`);
  if (params) {
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  }
  const res = await fetch(url.toString(), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      language: 'en',
    },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 401) {
    throw new Error('Session expired — please sign in again.');
  }
  const parsed = await res.json();
  return checkPortalEnvelope(parsed);
}

async function fetchPortalParams(
  baseUrl: string,
  token: string,
  deviceId: string,
  sn: string
): Promise<RawDeviceParameters> {
  const params: Record<string, string> = { id: deviceId, deviceId };
  if (sn) params.sn = sn;
  const env = await portalPostWithToken(
    baseUrl,
    token,
    '/hess-ota/device/operation/point/newInfo',
    { id: deviceId, deviceId, sn },
    params
  );
  const data = env.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const out: RawDeviceParameters = {};
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (!v || typeof v !== 'object') continue;
    const rec = v as Record<string, unknown>;
    out[k] = {
      value: rec.value !== null && rec.value !== undefined ? String(rec.value) : null,
      factor: rec.factor !== null && rec.factor !== undefined ? String(rec.factor) : null,
      pointName: typeof rec.pointName === 'string' ? rec.pointName : undefined,
    };
  }
  return out;
}

async function fetchPortalDaySample(
  baseUrl: string,
  token: string,
  stationId: string,
  dateStr: string
): Promise<StationDaySample> {
  const idNum = Number(stationId);
  const env = await portalPostWithToken(baseUrl, token, '/ctrller-manager/sample/getToCSample', {
    id: Number.isFinite(idNum) ? idNum : stationId,
    startTime: `${dateStr} 00:00:00`,
    endTime: `${dateStr} 23:59:59`,
    timeType: 0,
    objectType: 1,
    full: 1,
  });
  if (!Array.isArray(env.data)) return [];
  return env.data.map((series) =>
    Array.isArray(series)
      ? series
          .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
          .map((p) => ({
            datetime: String(p.datetime ?? ''),
            original: Boolean(p.original),
            value:
              p.value === null || p.value === undefined || p.value === ''
                ? null
                : Number.isFinite(Number(p.value))
                  ? Number(p.value)
                  : null,
          }))
      : []
  );
}

function resolveRequestTzOffsetMin(request: Request, url: URL): number {
  const q = url.searchParams.get('tzOffset');
  if (q !== null && q.trim() !== '') {
    const n = Number(q);
    if (Number.isFinite(n) && n >= -720 && n <= 840) {
      return Math.round(n);
    }
  }
  const cfTz = (request as Request & { cf?: { timezone?: string } }).cf?.timezone;
  const cfOffset = ianaTimezoneOffsetMin(cfTz);
  if (cfOffset !== null) return cfOffset;
  return 0;
}

function computeActiveCycleStartKey(nowMs: number, tzOffsetMin: number, billingCycleDay = 1): string {
  const cycleDay = Math.max(1, Math.min(28, Math.round(billingCycleDay)));
  const shifted = new Date(nowMs + tzOffsetMin * 60_000);
  const y = shifted.getUTCFullYear();
  const m = shifted.getUTCMonth();
  const d = shifted.getUTCDate();
  const startMonth = d >= cycleDay ? m : m - 1;
  const startDt = new Date(Date.UTC(y, startMonth, cycleDay));
  return `${startDt.getUTCFullYear()}-${String(startDt.getUTCMonth() + 1).padStart(2, '0')}-${String(startDt.getUTCDate()).padStart(2, '0')}`;
}

async function fetchPortalLiveSnapshot(
  session: WorkerSession,
  includeWeek = false,
  tzOffsetMin = 0,
  db?: D1Database,
  userKey?: string | null
): Promise<DashboardSnapshot> {
  const appCfg = sessionToAppConfig(session);
  const baseUrl = resolvePortalUrl(session.serverRegion, session.customServerUrl);
  const token = session.portalToken;
  const now = Date.now();
  const todayStr = dateKeyWithOffset(now, tzOffsetMin);

  if (!token || !session.portalDeviceId) {
    return buildUnconfiguredSnapshot({
      status: 'disconnected',
      error: 'Session expired — please sign in again in Settings.',
    });
  }

  let info: Record<string, unknown> | null = null;
  let params: RawDeviceParameters | null = null;
  let alarms: Record<string, unknown>[] | null = null;
  let todayCurve: PowerCurvePoint[] = [];
  let todayIntegrated: IntegratedPortalEnergy | null = null;
  const dailyMap = new Map<string, DailyHistoryPoint>();
  const toPersist: DailyHistoryPoint[] = [];
  const errors: string[] = [];
  let okCount = 0;

  // Hydrate persisted daily history from Cloudflare D1 (up to 365 days)
  const d1Active = Boolean(db && userKey);
  if (db && userKey) {
    try {
      const sinceKey = dateKeyWithOffset(now - 365 * 86_400_000, tzOffsetMin);
      const cachedDays = await loadDailyHistory(db, userKey, sinceKey);
      for (const cd of cachedDays) {
        dailyMap.set(cd.date, cd);
      }
    } catch {
      // D1 read failure must never break live monitoring
    }
  }

  const stationId = session.portalStationId || session.siteId;

  const jobs: Array<{ key: string; run: Promise<unknown> }> = [
    {
      key: 'info',
      run: portalPostWithToken(
        baseUrl,
        token,
        '/ctrller-manager/app/energystorage/energyStorageInfo',
        { id: session.portalDeviceId, templateId: session.portalTemplateId || '' },
        { id: session.portalDeviceId, isUseChangeUnit: 'false' }
      ).then((e) => e.data),
    },
    {
      key: 'params',
      run: fetchPortalParams(baseUrl, token, session.portalDeviceId, session.deviceSn),
    },
  ];

  if (session.deviceSn) {
    const start = new Date(now - 7 * 86_400_000);
    const fmt = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, '.000Z');
    jobs.push({
      key: 'alarms',
      run: portalPostWithToken(baseUrl, token, '/ctrller-manager/alarm/findAllFilter', {
        powerStationFilter:
          stationId && Number.isFinite(Number(stationId)) ? [Number(stationId)] : [],
        level: null,
        filterTime: [fmt(start), fmt(new Date(now))],
        alarmType: null,
        pageSize: 50,
        start: 1,
        sn: session.deviceSn,
        fuzzyQueryId: true,
        showDescribe: true,
      }).then((e) => (Array.isArray(e.data) ? e.data : (e.data as { list?: unknown[] })?.list ?? [])),
    });
  }

  if (stationId) {
    jobs.push({
      key: 'daySample',
      run: fetchPortalDaySample(baseUrl, token, stationId, todayStr),
    });
  }

  const settled = await Promise.allSettled(jobs.map((j) => j.run));
  for (let i = 0; i < jobs.length; i++) {
    const r = settled[i];
    if (r.status === 'fulfilled') {
      okCount++;
      const k = jobs[i].key;
      if (k === 'info' && r.value && typeof r.value === 'object') {
        info = r.value as Record<string, unknown>;
      } else if (k === 'params' && r.value && typeof r.value === 'object') {
        params = r.value as RawDeviceParameters;
      } else if (k === 'alarms' && Array.isArray(r.value)) {
        alarms = r.value as Record<string, unknown>[];
      } else if (k === 'daySample' && Array.isArray(r.value)) {
        const parsed = parsePortalDaySample(r.value as StationDaySample, now, true, tzOffsetMin);
        if (parsed.energy.hasRealData && parsed.points.length > 0) {
          todayCurve = parsed.points;
          todayIntegrated = parsed.energy;
          const todayEntry: DailyHistoryPoint = {
            date: todayStr,
            label: formatShortDate(todayStr),
            pvYieldKwh: parsed.energy.pvYieldKwh,
            gridImportKwh: parsed.energy.gridImportKwh,
            gridExportKwh: parsed.energy.gridExportKwh,
            hourlyImportKwh: parsed.energy.hourlyImportKwh,
            hourlyExportKwh: parsed.energy.hourlyExportKwh,
            hourlyPvKwh: parsed.energy.hourlyPvKwh,
          };
          dailyMap.set(todayStr, todayEntry);
          toPersist.push(todayEntry);
        }
      }
    } else {
      errors.push(`${jobs[i].key}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`);
    }
  }

  // Backfill missing past days of the active billing cycle (and at least last 6 days).
  // Once stored in D1, past days are NEVER re-fetched. Capped at 10 days/call to stay well
  // within Cloudflare Workers free-tier subrequest limits.
  if (stationId && okCount > 0) {
    const cycleStartKey = computeActiveCycleStartKey(now, tzOffsetMin, session.tariff.billingCycleDay ?? 1);
    const lookbackStart = includeWeek
      ? dateKeyWithOffset(now - 30 * 86_400_000, tzOffsetMin)
      : dateKeyWithOffset(now - 6 * 86_400_000, tzOffsetMin);
    const earliestNeeded = cycleStartKey < lookbackStart ? cycleStartKey : lookbackStart;

    const missingDays: string[] = [];
    for (let d = 1; d <= 31; d++) {
      const ds = dateKeyWithOffset(now - d * 86_400_000, tzOffsetMin);
      if (ds < earliestNeeded) break;
      const existing = dailyMap.get(ds);
      const needsFetch = !existing || (d1Active && !existing.hourlyImportKwh);
      if (needsFetch) {
        missingDays.push(ds);
        if (missingDays.length >= 10) break;
      }
    }

    if (missingDays.length > 0 && (d1Active || includeWeek || missingDays.length <= 6)) {
      const backfillRes = await Promise.allSettled(
        missingDays.map((ds) => fetchPortalDaySample(baseUrl, token, stationId, ds))
      );
      for (let i = 0; i < missingDays.length; i++) {
        const wr = backfillRes[i];
        if (wr.status === 'fulfilled' && Array.isArray(wr.value)) {
          const parsed = parsePortalDaySample(wr.value, now, false, tzOffsetMin);
          if (parsed.energy.hasRealData) {
            const pt: DailyHistoryPoint = {
              date: missingDays[i],
              label: formatShortDate(missingDays[i]),
              pvYieldKwh: parsed.energy.pvYieldKwh,
              gridImportKwh: parsed.energy.gridImportKwh,
              gridExportKwh: parsed.energy.gridExportKwh,
              hourlyImportKwh: parsed.energy.hourlyImportKwh,
              hourlyExportKwh: parsed.energy.hourlyExportKwh,
              hourlyPvKwh: parsed.energy.hourlyPvKwh,
            };
            dailyMap.set(missingDays[i], pt);
            toPersist.push(pt);
          }
        }
      }
    }
  }

  // Persist newly fetched daily summaries + 24h peak/off-peak buckets to D1
  if (db && userKey && toPersist.length > 0) {
    try {
      await upsertDailyHistoryBatch(db, userKey, toPersist);
    } catch {
      // Non-fatal
    }
  }

  const dailyHistory = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  const conn: ConnectionState = {
    status: okCount === jobs.length ? 'connected' : okCount > 0 ? 'degraded' : 'disconnected',
    lastSuccessAt: okCount > 0 ? Date.now() : null,
    lastAttemptAt: now,
    nextRetryAt: Date.now() + (session.pollIntervalSec || 15) * 1000,
    error: errors.length > 0 ? errors[0] : null,
    tokenExpiresAt: session.portalTokenExpMs ?? null,
    endpointsOk: okCount,
    endpointsTotal: jobs.length,
  };

  const snap = buildPortalSnapshot(
    info,
    alarms,
    todayCurve,
    dailyHistory,
    appCfg,
    conn,
    todayIntegrated,
    params
  );

  // Append live energyStorageInfo reading to powerCurve so Power Timeline & KPI sparklines
  // reflect live power immediately between Livoltek's 5-minute getToCSample buckets.
  if (info) {
    let liveTs = snap.powerFlow.timestamp || now;
    if (liveTs > now + 120_000) liveTs = now;
    if (dateKeyWithOffset(liveTs, tzOffsetMin) === todayStr && now - liveTs < 30 * 60_000) {
      const signedGrid =
        snap.powerFlow.gridDirection === 'exporting'
          ? -Math.abs(snap.powerFlow.gridKw)
          : snap.powerFlow.gridDirection === 'importing'
            ? Math.abs(snap.powerFlow.gridKw)
            : 0;
      const signedBat =
        snap.powerFlow.batteryDirection === 'charging'
          ? Math.abs(snap.powerFlow.batteryKw)
          : snap.powerFlow.batteryDirection === 'discharging'
            ? -Math.abs(snap.powerFlow.batteryKw)
            : 0;
      const livePt: PowerCurvePoint = {
        ts: liveTs,
        timeLabel: formatTimeLabelWithOffset(liveTs, tzOffsetMin),
        pvKw: snap.powerFlow.pvKw,
        loadKw: snap.powerFlow.loadKw,
        gridKw: signedGrid,
        batteryKw: signedBat,
        socPct: snap.powerFlow.batterySoc,
      };
      if (todayCurve.length === 0 || liveTs > todayCurve[todayCurve.length - 1].ts + 20_000) {
        todayCurve.push(livePt);
      } else if (liveTs >= todayCurve[todayCurve.length - 1].ts) {
        todayCurve[todayCurve.length - 1] = livePt;
      }
    }
  }

  // Optional live keyless weather (only when user explicitly configured lat/lon)
  const weatherSvc = new WeatherService();
  const weather = session.weather.enabled
    ? await weatherSvc.getWeather(session.weather, now)
    : null;

  return {
    ...snap,
    weather,
    outages: [],
    recentAlerts: [],
    storage: {
      backend: d1Active ? 'd1' : 'json',
      sampleCount: todayCurve.length,
      dailyCount: dailyHistory.length,
      outageCount: 0,
      alertCount: 0,
      oldestDate: dailyHistory[0]?.date ?? null,
      newestDate: dailyHistory[dailyHistory.length - 1]?.date ?? null,
      retentionDays: d1Active ? 365 : 7,
    },
  };
}

async function fetchOpenApiLiveSnapshot(session: WorkerSession): Promise<DashboardSnapshot> {
  const appCfg = sessionToAppConfig(session);
  const client = new LivoltekClient({
    baseUrl: resolveServerUrl(session.serverRegion, session.customServerUrl),
    secuid: session.secuid || '',
    key: session.key || '',
    userToken: session.userToken || '',
  });
  const now = Date.now();
  const raw: RawLivoltekBundle = {
    powerFlow: null,
    overview: null,
    siteDetails: null,
    storage: null,
    hisPowerflow: null,
    recentSolar: null,
    recentUtility: null,
    social: null,
    deviceDetails: null,
    deviceRealtime: null,
    deviceBasic: null,
    alarms: null,
    deviceElectricity: null,
  };
  const startOfDay = new Date(now);
  startOfDay.setUTCHours(0, 0, 0, 0);
  const jobs: Array<{ k: keyof RawLivoltekBundle; p: Promise<unknown> }> = [
    { k: 'powerFlow', p: client.getCurrentPowerFlow(session.siteId) },
    { k: 'overview', p: client.getSiteOverview(session.siteId) },
    { k: 'storage', p: client.getStorageInfo(session.siteId) },
    {
      k: 'hisPowerflow',
      p: client.getHistoricalPowerFlow(session.siteId, startOfDay.getTime(), now, 0),
    },
    { k: 'recentSolar', p: client.getRecentSolarEnergy(session.siteId) },
    { k: 'recentUtility', p: client.getRecentUtilityEnergy(session.siteId) },
  ];
  if (session.deviceSn) {
    jobs.push({ k: 'deviceRealtime', p: client.getDeviceRealtime(session.siteId, session.deviceSn) });
    jobs.push({ k: 'deviceBasic', p: client.getDeviceBasicData(session.deviceSn) });
    jobs.push({ k: 'alarms', p: client.getDeviceAlarms(session.siteId, session.deviceSn, 7) });
  }
  const settled = await Promise.allSettled(jobs.map((j) => j.p));
  let okCount = 0;
  const errors: string[] = [];
  for (let i = 0; i < jobs.length; i++) {
    const r = settled[i];
    if (r.status === 'fulfilled') {
      okCount++;
      if (r.value) (raw as unknown as Record<string, unknown>)[jobs[i].k] = r.value;
    } else {
      errors.push(`${jobs[i].k}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`);
    }
  }
  const conn: ConnectionState = {
    status: okCount === jobs.length ? 'connected' : okCount > 0 ? 'degraded' : 'disconnected',
    lastSuccessAt: okCount > 0 ? Date.now() : null,
    lastAttemptAt: now,
    nextRetryAt: Date.now() + (session.pollIntervalSec || 30) * 1000,
    error: errors.length > 0 ? errors[0] : null,
    tokenExpiresAt: client.tokenExpiresAt,
    endpointsOk: okCount,
    endpointsTotal: jobs.length,
  };
  return buildDashboardSnapshot(raw, appCfg, conn);
}

async function fetchSessionSnapshot(
  session: WorkerSession,
  includeWeek = false,
  tzOffsetMin = 0,
  db?: D1Database,
  userKey?: string | null
): Promise<DashboardSnapshot> {
  if (!session.configured) return buildUnconfiguredSnapshot();
  if (session.authMode === 'openapi') return fetchOpenApiLiveSnapshot(session);
  return fetchPortalLiveSnapshot(session, includeWeek, tzOffsetMin, db, userKey);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;

    // Static assets & SPA routing
    if (!pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }

    const tzOffsetMin = resolveRequestTzOffsetMin(request, url);

    const cookies = parseCookies(request.headers.get('Cookie'));
    const rawSession =
      (await decodeCookieValue<WorkerSession>(cookies[SESSION_COOKIE_NAME], env.SESSION_SECRET)) ??
      createEmptySession();

    // Hydrate user preferences (tariff, battery kWh, array, weather) from Cloudflare D1 when bound
    const userKey = env.DB ? await userKeyForSession(rawSession) : null;
    let session = rawSession;
    let d1Synced = false;
    if (env.DB && userKey) {
      try {
        const synced = await loadUserSettings(env.DB, userKey);
        if (synced) {
          session = applySyncedSettings(rawSession, synced);
        }
        d1Synced = true;
      } catch {
        // Gracefully stay on cookie session if D1 is unreachable
      }
    }

    try {
      // ── Health ────────────────────────────────────────────────────────
      if (pathname === '/api/health') {
        return jsonResp({
          ok: true,
          version: '2.1.0',
          runtime: 'cloudflare-workers',
          stateless: true,
          d1Synced: Boolean(env.DB),
          configured: session.configured,
          mode: session.configured ? session.authMode : 'unconfigured',
          status: session.configured ? 'connected' : 'unconfigured',
        });
      }

      // ── Config read ───────────────────────────────────────────────────
      if (pathname === '/api/config' && request.method === 'GET') {
        return jsonResp(sessionToPublicConfig(session, d1Synced));
      }

      // ── Captcha ───────────────────────────────────────────────────────
      if (pathname === '/api/portal/captcha' && request.method === 'GET') {
        const region = (url.searchParams.get('serverRegion') || session.serverRegion) as ServerRegion;
        const customUrl = url.searchParams.get('customServerUrl') || session.customServerUrl;
        if (region === 'custom' && !isAllowedCustomUrl(customUrl)) {
          return jsonResp({ ok: false, error: 'Custom server URL must use https://' }, 400);
        }
        const client = new LivoltekPortalClient({
          baseUrl: resolvePortalUrl(region, customUrl),
          account: '',
          passwordMd5: '',
        });
        const captcha = await client.getCaptcha();
        return jsonResp({ ok: true, ...captcha });
      }

      // ── Portal Login Test (saves ONLY short-lived JWT in temp HttpOnly cookie!) ──
      if (pathname === '/api/test-portal-login' && request.method === 'POST') {
        const body = (await request.json()) as Partial<{
          serverRegion: ServerRegion;
          customServerUrl: string;
          account: string;
          accountType: 'email' | 'phone';
          password: string;
          imageId: string;
          imageCode: string;
        }>;
        const serverRegion = body.serverRegion ?? session.serverRegion;
        const customServerUrl = body.customServerUrl ?? session.customServerUrl;
        if (serverRegion === 'custom' && !isAllowedCustomUrl(customServerUrl)) {
          return jsonResp({ ok: false, error: 'Custom server URL must use https://' }, 400);
        }
        const account = body.account?.trim() || session.portalAccount;
        if (!account || !body.password) {
          return jsonResp({ ok: false, error: 'Please enter your My Livoltek email/phone and password.' }, 400);
        }
        const accountType = body.accountType ?? (account.includes('@') ? 'email' : 'phone');
        const client = new LivoltekPortalClient({
          baseUrl: resolvePortalUrl(serverRegion, customServerUrl),
          account,
          accountType,
          passwordMd5: md5Hex(body.password),
        });
        try {
          const token = await client.login(
            true,
            body.imageId && body.imageCode ? { imageId: body.imageId, imageCode: body.imageCode } : undefined
          );
          const devices = await client.listDevices();
          const tmpCookieVal = await encodeCookieValue(
            { token, expMs: client.tokenExpiresAt ?? Date.now() + 12 * 3_600_000, account, accountType, serverRegion, customServerUrl },
            env.SESSION_SECRET
          );
          const headers = new Headers();
          headers.append('Set-Cookie', buildSetCookie(TEMP_PORTAL_TOKEN_COOKIE, tmpCookieVal, request.url, 900));
          return jsonResp({ ok: true, devices }, 200, headers);
        } catch (err) {
          if (err instanceof PortalCaptchaRequiredError) {
            try {
              const cap = await client.getCaptcha();
              return jsonResp({ ok: false, captchaRequired: true, imageId: cap.imageId, imageBase64: cap.imageBase64, error: err.message }, 400);
            } catch {
              return jsonResp({ ok: false, captchaRequired: true, error: err.message }, 400);
            }
          }
          return jsonResp({ ok: false, error: err instanceof Error ? err.message : 'Portal sign-in failed' }, 400);
        }
      }

      // ── Open API Connection Test ──────────────────────────────────────
      if (pathname === '/api/test-connection' && request.method === 'POST') {
        const body = (await request.json()) as Partial<{
          serverRegion: ServerRegion;
          customServerUrl: string;
          secuid: string;
          key: string;
          userToken: string;
        }>;
        const serverRegion = body.serverRegion ?? session.serverRegion;
        const customServerUrl = body.customServerUrl ?? session.customServerUrl;
        if (serverRegion === 'custom' && !isAllowedCustomUrl(customServerUrl)) {
          return jsonResp({ ok: false, error: 'Custom server URL must use https://' }, 400);
        }
        const secuid = body.secuid?.trim() || session.secuid || '';
        const key = body.key?.trim() || session.key || '';
        const userToken = body.userToken?.trim() || session.userToken || '';
        if (!secuid || !key || !userToken) {
          return jsonResp({ ok: false, error: 'Enter secuid, API key, and userToken.' }, 400);
        }
        const client = new LivoltekClient({
          baseUrl: resolveServerUrl(serverRegion, customServerUrl),
          secuid,
          key,
          userToken,
        });
        await client.login(true);
        const sites = await client.discoverSitesAndDevices();
        return jsonResp({ ok: true, sites });
      }

      // ── Save Session Config (Cookie-only — ZERO server storage!) ──────
      if (pathname === '/api/config' && request.method === 'POST') {
        const body = (await request.json()) as SaveConfigInput;
        const tmp = await decodeCookieValue<{
          token: string;
          expMs: number;
          account: string;
          accountType: 'email' | 'phone';
          serverRegion: ServerRegion;
          customServerUrl?: string;
        }>(cookies[TEMP_PORTAL_TOKEN_COOKIE], env.SESSION_SECRET);

        let next: WorkerSession = {
          ...session,
          configured: true,
          authMode: body.authMode === 'openapi' ? 'openapi' : body.authMode === 'portal' ? 'portal' : session.authMode,
          serverRegion: body.serverRegion ?? tmp?.serverRegion ?? session.serverRegion,
          customServerUrl: body.customServerUrl ?? tmp?.customServerUrl ?? session.customServerUrl,
          portalAccount: body.portalAccount?.trim() || tmp?.account || session.portalAccount,
          portalAccountType: body.portalAccountType ?? tmp?.accountType ?? session.portalAccountType,
          portalToken: tmp?.token ?? session.portalToken,
          portalTokenExpMs: tmp?.expMs ?? session.portalTokenExpMs,
          portalDeviceId: body.portalDeviceId ?? session.portalDeviceId,
          portalStationId: body.portalStationId ?? session.portalStationId,
          portalTemplateId: body.portalTemplateId ?? session.portalTemplateId,
          secuid: body.secuid?.trim() || session.secuid,
          key: body.key?.trim() || session.key,
          userToken: body.userToken?.trim() || session.userToken,
          siteId: body.siteId ?? session.siteId,
          siteName: body.siteName ?? session.siteName,
          deviceId: body.deviceId ?? session.deviceId,
          deviceSn: body.deviceSn ?? session.deviceSn,
          deviceModel: body.deviceModel ?? session.deviceModel,
          pollIntervalSec: Math.max(10, Math.min(300, Math.round(Number(body.pollIntervalSec ?? session.pollIntervalSec) || 15))),
          batteryCapacityKwh:
            body.batteryCapacityKwh !== undefined
              ? Number(body.batteryCapacityKwh) > 0 ? Number(body.batteryCapacityKwh) : undefined
              : session.batteryCapacityKwh,
          batteryReserveSoc:
            body.batteryReserveSoc !== undefined
              ? Math.max(0, Math.min(100, Number(body.batteryReserveSoc)))
              : session.batteryReserveSoc,
          tariff: { ...session.tariff, ...body.tariff },
          alerts: {
            ...session.alerts,
            ...(body.alerts
              ? {
                  browserNotifications: body.alerts.browserNotifications ?? session.alerts.browserNotifications,
                  notifyOnOutage: body.alerts.notifyOnOutage ?? session.alerts.notifyOnOutage,
                  notifyOnLowBattery: body.alerts.notifyOnLowBattery ?? session.alerts.notifyOnLowBattery,
                  notifyOnFault: body.alerts.notifyOnFault ?? session.alerts.notifyOnFault,
                  notifyOnStale: body.alerts.notifyOnStale ?? session.alerts.notifyOnStale,
                  lowBatteryPct: body.alerts.lowBatteryPct ?? session.alerts.lowBatteryPct,
                  cooldownMin: body.alerts.cooldownMin ?? session.alerts.cooldownMin,
                  dailyDigest: body.alerts.dailyDigest ?? session.alerts.dailyDigest,
                  dailyDigestHour: body.alerts.dailyDigestHour ?? session.alerts.dailyDigestHour,
                }
              : {}),
          },
          weather: { ...session.weather, ...body.weather },
          solarArray: { ...session.solarArray, ...body.solarArray },
          savedDevices: body.savedDevices ?? session.savedDevices ?? [],
        };

        // If user sent a raw password directly in POST /api/config without test step
        if (next.authMode === 'portal' && body.portalPassword && !tmp?.token) {
          const client = new LivoltekPortalClient({
            baseUrl: resolvePortalUrl(next.serverRegion, next.customServerUrl),
            account: next.portalAccount,
            accountType: next.portalAccountType,
            passwordMd5: md5Hex(body.portalPassword),
          });
          next.portalToken = await client.login(true);
          next.portalTokenExpMs = client.tokenExpiresAt ?? undefined;
        }

        // Cross-device D1 sync: on fresh sign-in (new device), hydrate saved settings
        // without ever overwriting them with empty defaults or ConnectScreen placeholders.
        const nextUserKey = env.DB ? await userKeyForSession(next) : null;
        let nextD1Synced = false;
        if (env.DB && nextUserKey) {
          try {
            const isFreshSignIn = !session.configured;
            const explicitPositiveBatCap =
              typeof body.batteryCapacityKwh === 'number' && body.batteryCapacityKwh > 0;
            const hasExplicitSettings = Boolean(
              body.tariff ||
                body.weather ||
                body.solarArray ||
                body.batteryReserveSoc !== undefined ||
                explicitPositiveBatCap ||
                (!isFreshSignIn && body.batteryCapacityKwh !== undefined)
            );
            const existing = await loadUserSettings(env.DB, nextUserKey);
            if (isFreshSignIn && existing) {
              next = applySyncedSettings(next, existing);
              if (explicitPositiveBatCap) {
                next.batteryCapacityKwh = Number(body.batteryCapacityKwh);
              }
              if (body.tariff) next.tariff = { ...next.tariff, ...body.tariff };
              if (body.weather) next.weather = { ...next.weather, ...body.weather };
              if (body.solarArray) next.solarArray = { ...next.solarArray, ...body.solarArray };
              if (body.batteryReserveSoc !== undefined) {
                next.batteryReserveSoc = Math.max(0, Math.min(100, Number(body.batteryReserveSoc)));
              }
            }
            if (hasExplicitSettings) {
              await saveUserSettings(env.DB, nextUserKey, extractSyncableSettings(next));
            }
            nextD1Synced = true;
          } catch {
            // Non-fatal: still persist inside HttpOnly cookie
          }
        }

        const encoded = await encodeCookieValue(next, env.SESSION_SECRET);
        const headers = new Headers();
        headers.append('Set-Cookie', buildSetCookie(SESSION_COOKIE_NAME, encoded, request.url, 30 * 86400));
        headers.append('Set-Cookie', buildSetCookie(TEMP_PORTAL_TOKEN_COOKIE, '', request.url, 0));

        const snapshot = await fetchSessionSnapshot(next, false, tzOffsetMin, env.DB, nextUserKey);
        return jsonResp({ ok: true, config: sessionToPublicConfig(next, nextD1Synced), snapshot }, 200, headers);
      }

      // ── Switch Saved Device (Cookie session) ──────────────────────────
      if (pathname === '/api/devices/switch' && request.method === 'POST') {
        const { deviceId } = (await request.json()) as { deviceId?: string };
        const target = (session.savedDevices ?? []).find((d) => d.deviceId === String(deviceId || ''));
        if (!target) {
          return jsonResp({ ok: false, error: 'Saved device not found.' }, 404);
        }
        let next: WorkerSession = {
          ...session,
          portalDeviceId: target.deviceId,
          portalStationId: target.stationId,
          portalTemplateId: target.templateId || '',
          deviceId: target.deviceId,
          siteId: target.stationId,
          siteName: target.siteName,
          deviceSn: target.sn,
          deviceModel: target.model,
        };
        const nextUserKey = env.DB ? await userKeyForSession(next) : null;
        let nextD1Synced = false;
        if (env.DB && nextUserKey) {
          try {
            const existing = await loadUserSettings(env.DB, nextUserKey);
            if (existing) next = applySyncedSettings(next, existing);
            nextD1Synced = true;
          } catch {
            // Non-fatal
          }
        }
        const encoded = await encodeCookieValue(next, env.SESSION_SECRET);
        const headers = new Headers();
        headers.append('Set-Cookie', buildSetCookie(SESSION_COOKIE_NAME, encoded, request.url, 30 * 86400));
        const snapshot = await fetchSessionSnapshot(next, false, tzOffsetMin, env.DB, nextUserKey);
        return jsonResp({ ok: true, config: sessionToPublicConfig(next, nextD1Synced), snapshot }, 200, headers);
      }

      // ── Disconnect (clears cookies immediately) ───────────────────────
      if (pathname === '/api/disconnect' && request.method === 'POST') {
        const empty = createEmptySession();
        const headers = new Headers();
        headers.append('Set-Cookie', buildSetCookie(SESSION_COOKIE_NAME, '', request.url, 0));
        headers.append('Set-Cookie', buildSetCookie(TEMP_PORTAL_TOKEN_COOKIE, '', request.url, 0));
        return jsonResp(
          { ok: true, config: sessionToPublicConfig(empty, false), snapshot: buildUnconfiguredSnapshot() },
          200,
          headers
        );
      }

      // ── Live Dashboard / Manual Refresh ───────────────────────────────
      if (pathname === '/api/dashboard' || pathname === '/api/refresh') {
        const snapshot = await fetchSessionSnapshot(session, false, tzOffsetMin, env.DB, userKey);
        return jsonResp(snapshot);
      }

      // ── History (D1 365-day archive + Livoltek API fallback) ──────────
      if (pathname === '/api/history') {
        const range = url.searchParams.get('range') || 'today';
        if (!session.configured || session.authMode !== 'portal' || !session.portalToken) {
          const snap = await fetchSessionSnapshot(session, false, tzOffsetMin, env.DB, userKey);
          return jsonResp({ ok: true, range, points: snap.powerCurve, dailyHistory: snap.dailyHistory, hasData: snap.powerCurve.length > 0 });
        }
        const baseUrl = resolvePortalUrl(session.serverRegion, session.customServerUrl);
        const stationId = session.portalStationId || session.siteId;
        if (range === 'yesterday' && stationId) {
          const yDate = dateKeyWithOffset(Date.now() - 86_400_000, tzOffsetMin);
          const series = await fetchPortalDaySample(baseUrl, session.portalToken, stationId, yDate);
          const parsed = parsePortalDaySample(series, Date.now(), false, tzOffsetMin);
          return jsonResp({
            ok: true,
            range,
            points: parsed.energy.hasRealData ? parsed.points : [],
            dailyHistory: parsed.energy.hasRealData
              ? [{ date: yDate, label: formatShortDate(yDate), pvYieldKwh: parsed.energy.pvYieldKwh, gridImportKwh: parsed.energy.gridImportKwh, gridExportKwh: parsed.energy.gridExportKwh, hourlyImportKwh: parsed.energy.hourlyImportKwh, hourlyExportKwh: parsed.energy.hourlyExportKwh, hourlyPvKwh: parsed.energy.hourlyPvKwh }]
              : [],
            hasData: parsed.energy.hasRealData,
          });
        }
        const snap = await fetchSessionSnapshot(session, range !== 'today', tzOffsetMin, env.DB, userKey);
        return jsonResp({
          ok: true,
          range,
          points: snap.powerCurve,
          dailyHistory: snap.dailyHistory,
          hasData: snap.powerCurve.length > 0 || snap.dailyHistory.length > 0,
        });
      }

      // ── Stateless stubs for DB-only features (honest empty lists) ─────
      if (pathname === '/api/outages') {
        return jsonResp({ ok: true, outages: [], stateless: true });
      }
      if (pathname === '/api/alerts' && request.method === 'GET') {
        return jsonResp({ ok: true, alerts: [], stateless: true });
      }
      if (pathname === '/api/alerts/clear' && request.method === 'POST') {
        return jsonResp({ ok: true, cleared: 0 });
      }
      if (pathname === '/api/alerts/test' && request.method === 'POST') {
        return jsonResp({
          ok: true,
          event: {
            id: `test-${Date.now()}`,
            kind: 'test',
            severity: 'info',
            title: `Test Alert — ${session.siteName || 'Livoltek Open'}`,
            body: 'Browser notification test on Cloudflare Workers stateless mode.',
            ts: Date.now(),
            webhookSent: false,
          },
        });
      }
      if (pathname === '/api/storage/stats') {
        if (env.DB && userKey) {
          try {
            const sinceKey = dateKeyWithOffset(Date.now() - 365 * 86_400_000, tzOffsetMin);
            const rows = await loadDailyHistory(env.DB, userKey, sinceKey);
            return jsonResp({
              ok: true,
              stats: {
                backend: 'd1',
                sampleCount: 0,
                dailyCount: rows.length,
                outageCount: 0,
                alertCount: 0,
                oldestDate: rows[0]?.date ?? null,
                newestDate: rows[rows.length - 1]?.date ?? null,
                retentionDays: 365,
              },
            });
          } catch {
            // Fall through to stateless stub
          }
        }
        return jsonResp({
          ok: true,
          stats: { backend: 'json', sampleCount: 0, dailyCount: 0, outageCount: 0, alertCount: 0, oldestDate: null, newestDate: null, retentionDays: 7 },
        });
      }

      // ── CSV Export ────────────────────────────────────────────────────
      if (pathname === '/api/export/csv') {
        const snap = await fetchSessionSnapshot(session, true);
        const lines: string[] = [
          '# Livoltek Open Telemetry Export',
          `# Site: ${snap.site.name.replace(/[\r\n]+/g, ' ')} | Model: ${snap.device.model.replace(/[\r\n]+/g, ' ')}`,
          '',
          'Section,TimestampOrDate,PV_kW_or_kWh,Load_kW_or_kWh,Grid_kW_or_Import_kWh,Battery_kW_or_Export_kWh,SoC_Pct',
        ];
        for (const pt of snap.powerCurve) {
          lines.push(['PowerCurve', new Date(pt.ts).toISOString(), pt.pvKw, pt.loadKw, pt.gridKw, pt.batteryKw, pt.socPct ?? ''].map((c, i) => (i <= 1 ? csvSafe(c) : String(c))).join(','));
        }
        for (const d of snap.dailyHistory) {
          lines.push(['DailyEnergy', d.date, d.pvYieldKwh ?? '', '', d.gridImportKwh ?? '', d.gridExportKwh ?? '', ''].map((c, i) => (i <= 1 ? csvSafe(c) : String(c))).join(','));
        }
        return new Response(lines.join('\r\n'), {
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="livoltek-telemetry.csv"',
            'Cache-Control': 'no-store',
            ...SECURITY_HEADERS,
          },
        });
      }

      // ── Stream endpoint graceful fallback for stateless mode ──────────
      if (pathname === '/api/stream') {
        return jsonResp({ ok: false, stateless: true, error: 'SSE disabled on stateless Workers; use HTTP polling.' }, 501);
      }

      return jsonResp({ ok: false, error: 'Not found' }, 404);
    } catch (err) {
      return jsonResp(
        { ok: false, error: err instanceof Error ? err.message : 'Unexpected server error' },
        500
      );
    }
  },
};
