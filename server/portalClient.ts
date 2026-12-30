import { decodeJwtExpiry } from './livoltekClient';
import type { DiscoveredPortalDevice, ServerRegion } from './types';

export const PORTAL_SERVERS: Record<Exclude<ServerRegion, 'custom'>, string> = {
  international: 'https://www.livoltek-portal.com',
  european: 'https://evs.livoltek-portal.com',
};

const SUCCESS_CODES = new Set(['operate.success', 'success']);
const TOKEN_CODES = new Set(['token.not.set', 'token.expired', 'token.invalid']);
const CAPTCHA_CODES = new Set(['err.password.need.verify']);
const UNKNOWN_ACCOUNT_CODES = new Set(['err.user.not.exist', 'err.account.not.exist', 'no.user']);
const PASSWORD_CODES = new Set(['err.password']);
const RETRYABLE_SERVER_CODES = new Set(['service_error']);

const TOKEN_REFRESH_MARGIN_MS = 3 * 24 * 60 * 60 * 1000; // 3 days before 30-day expiry
const FALLBACK_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 25000;

export function resolvePortalUrl(region: ServerRegion, customUrl?: string): string {
  if (region === 'custom' && customUrl && customUrl.trim()) {
    return customUrl.trim().replace(/\/+$/, '');
  }
  if (region === 'european') return PORTAL_SERVERS.european;
  return PORTAL_SERVERS.international;
}

export class PortalApiError extends Error {
  msgCode?: string;
  constructor(message: string, msgCode?: string) {
    super(message);
    this.name = 'PortalApiError';
    this.msgCode = msgCode;
  }
}

export class PortalAuthError extends PortalApiError {
  constructor(message: string, msgCode?: string) {
    super(message, msgCode);
    this.name = 'PortalAuthError';
  }
}

export class PortalTokenError extends PortalApiError {
  constructor(message: string, msgCode?: string) {
    super(message, msgCode);
    this.name = 'PortalTokenError';
  }
}

export class PortalCaptchaRequiredError extends PortalAuthError {
  constructor(message: string, msgCode?: string) {
    super(message, msgCode);
    this.name = 'PortalCaptchaRequiredError';
  }
}

export class PortalUnknownAccountError extends PortalAuthError {
  constructor(message: string, msgCode?: string) {
    super(message, msgCode);
    this.name = 'PortalUnknownAccountError';
  }
}

/**
 * Every Livoltek portal endpoint returns HTTP 200 even on errors.
 * All error handling keys off `msg_code` / `msgCode`.
 */
export function checkPortalEnvelope(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new PortalApiError('Portal returned an unexpected non-object response.');
  }
  const obj = payload as Record<string, unknown>;
  const rawCode = obj.msg_code ?? obj.msgCode;
  if (typeof rawCode !== 'string' || !rawCode) {
    throw new PortalApiError('Portal response was missing msg_code.');
  }
  if (SUCCESS_CODES.has(rawCode)) {
    return obj;
  }
  const msg = typeof obj.message === 'string' && obj.message.trim()
    ? obj.message.trim()
    : typeof obj.msg === 'string' && obj.msg.trim()
      ? obj.msg.trim()
      : rawCode;

  if (CAPTCHA_CODES.has(rawCode)) {
    throw new PortalCaptchaRequiredError(
      'Livoltek requires verification code (CAPTCHA). Please type the code shown in the image.',
      rawCode
    );
  }
  if (UNKNOWN_ACCOUNT_CODES.has(rawCode)) {
    throw new PortalUnknownAccountError(
      `Account not found on this server (${msg}). Try switching between International and Europe / EMEA.`,
      rawCode
    );
  }
  if (TOKEN_CODES.has(rawCode)) {
    throw new PortalTokenError(`Session token expired (${msg}).`, rawCode);
  }
  if (PASSWORD_CODES.has(rawCode)) {
    throw new PortalAuthError(`Incorrect password or credentials (${msg}).`, rawCode);
  }
  throw new PortalApiError(msg, rawCode);
}

function asObjectList(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) {
    return data.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
  }
  if (data && typeof data === 'object') {
    const inner = (data as Record<string, unknown>).list;
    if (Array.isArray(inner)) {
      return inner.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
    }
  }
  return [];
}

function shouldRelogin(err: unknown): boolean {
  if (err instanceof PortalTokenError) return true;
  if (err instanceof PortalAuthError) return false;
  if (err instanceof PortalApiError && err.msgCode && RETRYABLE_SERVER_CODES.has(err.msgCode)) {
    return true;
  }
  return false;
}

export interface LivoltekPortalClientOptions {
  baseUrl: string;
  account: string;
  accountType?: 'email' | 'phone';
  passwordMd5: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface PortalCaptcha {
  imageId: string;
  imageBase64: string;
}

export interface PortalSamplePoint {
  datetime: string;
  original: boolean;
  value: number | null;
}

export type StationDaySample = PortalSamplePoint[][];

export class LivoltekPortalClient {
  private readonly baseUrl: string;
  private readonly account: string;
  private readonly accountType: 'email' | 'phone';
  private readonly passwordMd5: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  private token: string | null = null;
  private expiresAtMs = 0;
  private refreshPromise: Promise<string> | null = null;

  constructor(opts: LivoltekPortalClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.account = opts.account.trim();
    this.accountType = opts.accountType ?? (this.account.includes('@') ? 'email' : 'phone');
    this.passwordMd5 = opts.passwordMd5;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  get tokenExpiresAt(): number | null {
    return this.expiresAtMs > 0 ? this.expiresAtMs : null;
  }

  invalidateToken(): void {
    this.token = null;
    this.expiresAtMs = 0;
  }

  private timeoutSignal(): AbortSignal | undefined {
    return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(this.timeoutMs)
      : undefined;
  }

  async getCaptcha(): Promise<PortalCaptcha> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}/nbp/image/code`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: this.timeoutSignal(),
      });
    } catch (err) {
      throw new PortalApiError(
        `Could not reach ${this.baseUrl} to load verification image. (${err instanceof Error ? err.message : String(err)})`
      );
    }
    const text = await res.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new PortalApiError('Portal returned invalid JSON for CAPTCHA image.');
    }
    const env = checkPortalEnvelope(parsed);
    const data = env.data as Record<string, unknown> | undefined;
    if (!data || !data.id) {
      throw new PortalApiError('Portal CAPTCHA response carried no id.');
    }
    return {
      imageId: String(data.id),
      imageBase64: String(data.image ?? ''),
    };
  }

  private async doLogin(captcha?: { imageId?: string; imageCode?: string }): Promise<string> {
    const body: Record<string, unknown> = {
      language: 'en',
      login_account: this.account,
      password: this.passwordMd5,
      // Wire protocol misspells this key verbatim:
      acctount_type: this.accountType,
      device_name: 'Livoltek Open',
      device_type: 0,
    };
    if (captcha?.imageId && captcha?.imageCode) {
      body.image_id = captcha.imageId;
      body.image_code = captcha.imageCode;
    }

    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}/nbp/login/customer`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          language: 'en',
        },
        body: JSON.stringify(body),
        signal: this.timeoutSignal(),
      });
    } catch (err) {
      throw new PortalApiError(
        `Could not reach ${this.baseUrl} — check server region (International vs Europe / EMEA) and network. (${err instanceof Error ? err.message : String(err)})`
      );
    }

    const text = await res.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new PortalApiError(`Portal login returned non-JSON response (HTTP ${res.status}).`);
    }

    const env = checkPortalEnvelope(parsed);
    const data = env.data as Record<string, unknown> | undefined;
    const accessToken = data?.access_token;
    if (typeof accessToken !== 'string' || !accessToken) {
      throw new PortalAuthError('Portal login succeeded but returned no access_token.');
    }

    this.token = accessToken;
    const jwtExpSec = decodeJwtExpiry(accessToken);
    if (jwtExpSec) {
      this.expiresAtMs = jwtExpSec * 1000;
    } else if (typeof data?.session_expiry_time === 'number' && data.session_expiry_time > 0) {
      this.expiresAtMs = data.session_expiry_time;
    } else {
      this.expiresAtMs = Date.now() + FALLBACK_TOKEN_TTL_MS;
    }

    // Best-effort session registration required by some portal endpoints (e.g. alarms)
    try {
      await this.fetchImpl(`${this.baseUrl}/ctrller-manager/login/login`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          language: 'en',
        },
        body: JSON.stringify({}),
        signal: this.timeoutSignal(),
      });
    } catch {
      // Non-fatal
    }

    return this.token;
  }

  async login(
    force = false,
    captcha?: { imageId?: string; imageCode?: string }
  ): Promise<string> {
    if (!force && this.token && this.expiresAtMs > Date.now() + TOKEN_REFRESH_MARGIN_MS) {
      return this.token;
    }
    if (this.refreshPromise && !captcha) {
      return this.refreshPromise;
    }
    const p = this.doLogin(captcha).finally(() => {
      if (this.refreshPromise === p) this.refreshPromise = null;
    });
    this.refreshPromise = p;
    return p;
  }

  private async post(
    path: string,
    body?: Record<string, unknown>,
    params?: Record<string, string>,
    retryOnAuth = true
  ): Promise<Record<string, unknown>> {
    const token = await this.login(false);

    const url = new URL(`${this.baseUrl}${path}`);
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        url.searchParams.set(k, v);
      }
    }

    let res: Response;
    try {
      res = await this.fetchImpl(url.toString(), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          language: 'en',
        },
        body: JSON.stringify(body ?? {}),
        signal: this.timeoutSignal(),
      });
    } catch (err) {
      throw new PortalApiError(
        `Portal request failed for ${path}: ${err instanceof Error ? err.message : String(err)}`
      );
    }

    if (res.status === 401 && retryOnAuth) {
      this.invalidateToken();
      await this.login(true);
      return this.post(path, body, params, false);
    }

    const text = await res.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new PortalApiError(`Portal returned invalid JSON for ${path} (HTTP ${res.status}).`);
    }

    try {
      return checkPortalEnvelope(parsed);
    } catch (err) {
      if (retryOnAuth && shouldRelogin(err)) {
        this.invalidateToken();
        await this.login(true);
        return this.post(path, body, params, false);
      }
      throw err;
    }
  }

  async listDevices(): Promise<DiscoveredPortalDevice[]> {
    // Primary route: findAllByCustomer (returns numeric device id directly)
    let devices: DiscoveredPortalDevice[] = [];
    try {
      const env = await this.post('/ctrller-manager/energystorage/findAllByCustomer', {});
      let entries = asObjectList(env.data);
      const total = typeof env.total === 'number' ? env.total : entries.length;
      if (total > entries.length) {
        const paged = await this.post('/ctrller-manager/energystorage/findAllByCustomer', {
          start: 0,
          pageSize: total,
        });
        const pagedEntries = asObjectList(paged.data);
        if (pagedEntries.length > entries.length) entries = pagedEntries;
      }

      devices = entries
        .map((e) => {
          const rawId = e.id;
          const sn = typeof e.inverter_sn === 'string'
            ? e.inverter_sn
            : typeof e.inverterSn === 'string'
              ? e.inverterSn
              : typeof e.sn === 'string'
                ? e.sn
                : '';
          if (rawId === undefined || rawId === null || !sn) return null;
          return {
            deviceId: String(rawId),
            stationId: e.powerStation !== undefined && e.powerStation !== null
              ? String(e.powerStation)
              : e.powerStationId !== undefined && e.powerStationId !== null
                ? String(e.powerStationId)
                : e.power_station_id !== undefined && e.power_station_id !== null
                  ? String(e.power_station_id)
                  : '',
            stationName: typeof e.powerStationName === 'string' && e.powerStationName
              ? e.powerStationName
              : typeof e.stationName === 'string' && e.stationName
                ? e.stationName
                : 'Livoltek Site',
            sn,
            name: typeof e.name === 'string' && e.name ? e.name : sn,
            model: typeof e.productTypeName === 'string' && e.productTypeName
              ? e.productTypeName
              : 'Livoltek Inverter',
            templateId: e.template !== undefined && e.template !== null ? String(e.template) : '',
          } satisfies DiscoveredPortalDevice;
        })
        .filter((d): d is DiscoveredPortalDevice => d !== null);
    } catch {
      devices = [];
    }

    if (devices.length > 0) return devices;

    // Fallback route: getAllStationInfoToC -> inverterSelect
    const stationsEnv = await this.post('/ctrller-manager/powerstation/getAllStationInfoToC', {});
    const stations = asObjectList(stationsEnv.data);
    for (const st of stations) {
      const stationId = st.id ?? st.powerStationId;
      if (stationId === undefined || stationId === null) continue;
      const stationName = typeof st.powerStationName === 'string' && st.powerStationName
        ? st.powerStationName
        : typeof st.name === 'string' && st.name
          ? st.name
          : `Site ${stationId}`;
      try {
        const invEnv = await this.post('/ctrller-manager/powerstation/inverterSelect', {
          id: Number(stationId) || stationId,
          seriesGroup: null,
        });
        const invs = asObjectList(invEnv.data);
        for (const inv of invs) {
          const rawId = inv.id ?? inv.deviceId;
          const sn = String(inv.inverterSn ?? inv.inverter_sn ?? inv.sn ?? '').trim();
          if (rawId === undefined || rawId === null || !sn) continue;
          devices.push({
            deviceId: String(rawId),
            stationId: String(stationId),
            stationName,
            sn,
            name: String(inv.name ?? sn),
            model: String(inv.productTypeName ?? inv.productType ?? 'Livoltek Inverter'),
            templateId: inv.template !== undefined && inv.template !== null ? String(inv.template) : '',
          });
        }
      } catch {
        // Continue checking remaining stations
      }
    }

    return devices;
  }

  async getEnergyStorageInfo(
    deviceId: string,
    templateId?: string
  ): Promise<Record<string, unknown>> {
    const body = { id: deviceId, templateId: templateId || '' };
    const params = { id: deviceId, isUseChangeUnit: 'false' };
    try {
      const env = await this.post(
        '/ctrller-manager/app/energystorage/energyStorageInfo',
        body,
        params
      );
      if (env.data && typeof env.data === 'object' && !Array.isArray(env.data)) {
        return env.data as Record<string, unknown>;
      }
    } catch (err) {
      if (err instanceof PortalAuthError) throw err;
      // Fall back to web endpoint
    }
    const env = await this.post(
      '/ctrller-manager/energystorage/energyStorageInfo',
      body,
      params
    );
    return env.data && typeof env.data === 'object' && !Array.isArray(env.data)
      ? (env.data as Record<string, unknown>)
      : {};
  }

  async getAlarms(
    stationId: string,
    sn: string,
    days = 7
  ): Promise<Record<string, unknown>[]> {
    const now = new Date();
    const start = new Date(now.getTime() - days * 86_400_000);
    const fmt = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, '.000Z');
    const body = {
      powerStationFilter: stationId && Number.isFinite(Number(stationId)) ? [Number(stationId)] : [],
      level: null,
      filterTime: [fmt(start), fmt(now)],
      alarmType: null,
      pageSize: 50,
      start: 1,
      sn,
      fuzzyQueryId: true,
      showDescribe: true,
    };
    const env = await this.post('/ctrller-manager/alarm/findAllFilter', body);
    return asObjectList(env.data);
  }

  /**
   * Fetches 5-minute station power & SoC curve for a calendar day (YYYY-MM-DD).
   * Verified series layout on Livoltek portal:
   *   [0] Battery power (kW, + charge, - discharge)
   *   [1] PV power (kW)
   *   [2] Home load power (kW)
   *   [3] Grid power (kW, + import, - export)
   *   [6] Battery SoC (%)
   */
  async getStationDaySample(stationId: string, dateStr: string): Promise<StationDaySample> {
    const idNum = Number(stationId);
    const env = await this.post('/ctrller-manager/sample/getToCSample', {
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

  /**
   * Read-only fetch of inverter configuration registers (/hess-ota/device/operation/point/newInfo).
   * Returns real protection thresholds (e.g., on-grid discharge cutoff SoC, off-grid OP1 & hard
   * cutoff SoC, recovery SoC, voltage limits). Never executes any write/control command.
   */
  async getDeviceParameters(
    deviceId: string,
    sn: string,
    retryOnAuth = true
  ): Promise<Record<string, { value: string | null; factor: string | null; pointName?: string }>> {
    const token = await this.login(false);
    const url = new URL(`${this.baseUrl}/hess-ota/device/operation/point/newInfo`);
    url.searchParams.set('id', deviceId);
    url.searchParams.set('deviceId', deviceId);
    if (sn) url.searchParams.set('sn', sn);

    let res: Response;
    try {
      res = await this.fetchImpl(url.toString(), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          language: 'en',
        },
        body: JSON.stringify({ id: deviceId, deviceId, sn }),
        signal: this.timeoutSignal(),
      });
    } catch (err) {
      throw new PortalApiError(
        `Portal parameter request failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }

    if (res.status === 401 && retryOnAuth) {
      this.invalidateToken();
      await this.login(true);
      return this.getDeviceParameters(deviceId, sn, false);
    }

    const text = await res.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new PortalApiError(`Portal returned invalid JSON for device parameters (HTTP ${res.status}).`);
    }

    try {
      const env = checkPortalEnvelope(parsed);
      const data = env.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
      const out: Record<string, { value: string | null; factor: string | null; pointName?: string }> = {};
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
    } catch (err) {
      if (retryOnAuth && shouldRelogin(err)) {
        this.invalidateToken();
        await this.login(true);
        return this.getDeviceParameters(deviceId, sn, false);
      }
      throw err;
    }
  }
}
