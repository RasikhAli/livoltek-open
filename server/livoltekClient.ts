import type { DiscoveredDevice, DiscoveredSite, ServerRegion } from './types';

export const LIVOLTEK_SERVERS: Record<Exclude<ServerRegion, 'custom'>, string> = {
  international: 'https://api.livoltek-portal.com:8081',
  european: 'https://api-eu.livoltek-portal.com:8081',
};

const SUCCESS_CODE = 'operate.success';
const TRANSPORT_OK = new Set(['200', 'SUCCESS']);
const AUTH_FAIL_CODES = new Set(['login.invalid', 'token.invalid', 'user.token.invalid']);
const STALE_TOKEN_CODES = new Set(['token.expiried', 'token.expired']);
const TOKEN_REFRESH_BUFFER_SEC = 1800; // 30 minutes
const DEFAULT_TIMEOUT_MS = 20000;

export class LivoltekApiError extends Error {
  msgCode?: string;
  httpStatus?: number;
  constructor(message: string, msgCode?: string, httpStatus?: number) {
    super(message);
    this.name = 'LivoltekApiError';
    this.msgCode = msgCode;
    this.httpStatus = httpStatus;
  }
}

export class LivoltekAuthError extends LivoltekApiError {
  constructor(message: string, msgCode?: string, httpStatus?: number) {
    super(message, msgCode, httpStatus);
    this.name = 'LivoltekAuthError';
  }
}

export interface NormalizedEnvelope {
  msgCode: string | null;
  message: string | null;
  data: unknown;
}

export function resolveServerUrl(region: ServerRegion, customUrl?: string): string {
  if (region === 'custom' && customUrl && customUrl.trim()) {
    return customUrl.trim().replace(/\/+$/, '');
  }
  if (region === 'european') return LIVOLTEK_SERVERS.european;
  return LIVOLTEK_SERVERS.international;
}

/**
 * The API key exported from Livoltek portal requires trailing real CRLF (\r\n).
 * Users may paste it stripped, with real CRLF, or with literal "\\r\\n" text.
 */
export function normalizeApiKey(raw: string): string {
  let key = (raw ?? '').trim();
  while (key.endsWith('\\r\\n') || key.endsWith('\\n')) {
    if (key.endsWith('\\r\\n')) {
      key = key.slice(0, -4);
    } else if (key.endsWith('\\n')) {
      key = key.slice(0, -2);
    }
  }
  key = key.trim();
  return `${key}\r\n`;
}

function extractMessageText(payload: Record<string, unknown>): string | null {
  const val = payload.message ?? payload.msg;
  return typeof val === 'string' ? val : null;
}

/**
 * Collapses all 3 Livoltek API response shapes into a single canonical envelope:
 * 1. Login: { code: "200", data: { msgCode: "operate.success", data: "<jwt>" } }
 * 2. Data:  { code: "200", data: { ...actual data... } }
 * 3. Flat:  { msgCode: "operate.success", data: { ... } }
 */
export function normalizeEnvelope(payload: unknown): NormalizedEnvelope {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { msgCode: null, message: null, data: payload };
  }

  const obj = payload as Record<string, unknown>;

  if ('msgCode' in obj) {
    return {
      msgCode: obj.msgCode !== null && obj.msgCode !== undefined ? String(obj.msgCode) : null,
      message: extractMessageText(obj),
      data: obj.data,
    };
  }

  const code = obj.code !== null && obj.code !== undefined ? String(obj.code).trim() : '';
  const msgText = extractMessageText(obj);
  const msgUpper = (msgText ?? '').trim().toUpperCase();
  const transportOk = TRANSPORT_OK.has(code) || TRANSPORT_OK.has(msgUpper);

  if (!transportOk) {
    return {
      msgCode: code || null,
      message: msgText,
      data: obj.data,
    };
  }

  const inner = obj.data;
  if (inner && typeof inner === 'object' && !Array.isArray(inner) && 'msgCode' in inner) {
    const innerObj = inner as Record<string, unknown>;
    return {
      msgCode:
        innerObj.msgCode !== null && innerObj.msgCode !== undefined ? String(innerObj.msgCode) : null,
      message: extractMessageText(innerObj),
      data: innerObj.data,
    };
  }

  return {
    msgCode: SUCCESS_CODE,
    message: msgText,
    data: inner,
  };
}

/**
 * Decodes the JWT `exp` claim (epoch seconds) without signature verification.
 */
export function decodeJwtExpiry(token: string): number | null {
  try {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length < 2) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const decoded = Buffer.from(padded, 'base64').toString('utf8');
    const json = JSON.parse(decoded) as Record<string, unknown>;
    const exp = Number(json.exp);
    return Number.isFinite(exp) && exp > 0 ? exp : null;
  } catch {
    return null;
  }
}

/**
 * Tolerant field lookup for Livoltek JSON quirks:
 * handles stray spaces (" BMSCapacity "), casing differences, and API typos ("negetive", "girdFrequency").
 */
export function getField(obj: Record<string, unknown> | null | undefined, ...names: string[]): unknown {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const name of names) {
    if (name in obj && obj[name] !== undefined) {
      return obj[name];
    }
  }
  const wanted = new Set(names.map((n) => n.trim().toLowerCase()));
  for (const [k, v] of Object.entries(obj)) {
    if (wanted.has(k.trim().toLowerCase()) && v !== undefined) {
      return v;
    }
  }
  return undefined;
}

export interface LivoltekClientOptions {
  baseUrl: string;
  secuid: string;
  key: string;
  userToken: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class LivoltekClient {
  private readonly baseUrl: string;
  private readonly secuid: string;
  private readonly key: string;
  private readonly userToken: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  private authToken: string | null = null;
  private tokenExpirySec: number | null = null;
  private refreshPromise: Promise<string> | null = null;

  constructor(opts: LivoltekClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.secuid = opts.secuid.trim();
    this.key = opts.key;
    this.userToken = opts.userToken.trim();
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  get tokenExpiresAt(): number | null {
    return this.tokenExpirySec ? this.tokenExpirySec * 1000 : null;
  }

  private async doLogin(): Promise<string> {
    const url = `${this.baseUrl}/hess/api/login`;
    const body = {
      secuid: this.secuid,
      key: normalizeApiKey(this.key),
    };

    const signal =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(this.timeoutMs)
        : undefined;

    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (err) {
      throw new LivoltekApiError(
        `Could not reach ${this.baseUrl} — check server region (International vs EMEA) and internet access. (${err instanceof Error ? err.message : String(err)})`
      );
    }

    const rawText = await res.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new LivoltekAuthError(
        `Login returned non-JSON response (HTTP ${res.status}): ${rawText.slice(0, 200)}`,
        undefined,
        res.status
      );
    }

    const env = normalizeEnvelope(parsed);
    if (env.msgCode !== SUCCESS_CODE) {
      const msg = env.message || env.msgCode || `HTTP ${res.status}`;
      throw new LivoltekAuthError(
        `Login failed (${msg}). Double-check your Security ID, API Key, and server region (International vs EMEA).`,
        env.msgCode ?? undefined,
        res.status
      );
    }

    if (typeof env.data !== 'string' || !env.data) {
      throw new LivoltekAuthError('Login succeeded but no JWT token was returned.');
    }

    this.authToken = env.data;
    this.tokenExpirySec = decodeJwtExpiry(env.data);
    return this.authToken;
  }

  async login(force = false): Promise<string> {
    if (!force && this.authToken && this.tokenExpirySec) {
      const nowSec = Math.floor(Date.now() / 1000);
      if (this.tokenExpirySec > nowSec + TOKEN_REFRESH_BUFFER_SEC) {
        return this.authToken;
      }
    }

    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = this.doLogin().finally(() => {
      this.refreshPromise = null;
    });
    return this.refreshPromise;
  }

  async request<T = unknown>(
    path: string,
    params?: Record<string, string | number | undefined>,
    retryOnAuth = true
  ): Promise<T> {
    await this.login(false);

    const url = new URL(`${this.baseUrl}${path}`);
    url.searchParams.set('userToken', this.userToken);
    url.searchParams.set('userType', '0');
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && v !== '') {
          url.searchParams.set(k, String(v));
        }
      }
    }

    const signal =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(this.timeoutMs)
        : undefined;

    let res: Response;
    try {
      res = await this.fetchImpl(url.toString(), {
        method: 'GET',
        headers: {
          Authorization: this.authToken ?? '',
          Accept: 'application/json',
        },
        signal,
      });
    } catch (err) {
      throw new LivoltekApiError(
        `Request failed for ${path}: ${err instanceof Error ? err.message : String(err)}`
      );
    }

    if (res.status === 401 && retryOnAuth) {
      this.tokenExpirySec = 0;
      await this.login(true);
      return this.request<T>(path, params, false);
    }

    const rawText = await res.text();
    if (res.status >= 400) {
      throw new LivoltekApiError(
        `${path} returned HTTP ${res.status}: ${rawText.slice(0, 200)}`,
        undefined,
        res.status
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new LivoltekApiError(`${path} returned invalid JSON`);
    }

    const env = normalizeEnvelope(parsed);
    if (env.msgCode !== SUCCESS_CODE) {
      const msgCode = env.msgCode ?? '';
      const rawObj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
      const rawCode = rawObj.code !== undefined ? String(rawObj.code) : '';
      const msgLower = (env.message ?? '').toLowerCase();

      const looksStale =
        STALE_TOKEN_CODES.has(msgCode) ||
        msgLower === 'please login' ||
        rawCode === '401' ||
        rawCode === '403';

      if (looksStale && retryOnAuth) {
        this.tokenExpirySec = 0;
        await this.login(true);
        return this.request<T>(path, params, false);
      }

      if (AUTH_FAIL_CODES.has(msgCode)) {
        throw new LivoltekAuthError(
          `Authentication error on ${path}: ${env.message || msgCode}. Verify your User Token (userToken).`,
          msgCode
        );
      }

      throw new LivoltekApiError(
        `API error on ${path}: ${env.message || msgCode || 'unknown error'}`,
        msgCode
      );
    }

    return env.data as T;
  }

  async getSites(page = 1, size = 100): Promise<Record<string, unknown>[]> {
    const data = await this.request<unknown>('/hess/api/userSites/list', { page, size });
    if (Array.isArray(data)) return data as Record<string, unknown>[];
    if (data && typeof data === 'object') {
      const list = (data as Record<string, unknown>).list;
      if (Array.isArray(list)) return list as Record<string, unknown>[];
    }
    return [];
  }

  async getDevices(siteId: string, page = 1, size = 100): Promise<Record<string, unknown>[]> {
    const data = await this.request<unknown>(`/hess/api/device/${encodeURIComponent(siteId)}/list`, {
      page,
      size,
    });
    if (Array.isArray(data)) return data as Record<string, unknown>[];
    if (data && typeof data === 'object') {
      const list = (data as Record<string, unknown>).list;
      if (Array.isArray(list)) return list as Record<string, unknown>[];
    }
    return [];
  }

  async discoverSitesAndDevices(): Promise<DiscoveredSite[]> {
    const siteList = await this.getSites(1, 50);
    const results: DiscoveredSite[] = [];
    for (const s of siteList) {
      const id = String(getField(s, 'powerStationId', 'siteId', 'id') ?? '').trim();
      if (!id) continue;
      const name = String(getField(s, 'powerStationName', 'name') ?? `Site ${id}`);
      const type = String(getField(s, 'powerStationType') ?? '');
      const status = String(getField(s, 'powerStationStatus') ?? '');
      const capRaw = Number(getField(s, 'pvCapacity'));
      const pvCapacity = Number.isFinite(capRaw) ? capRaw : null;

      let devices: DiscoveredDevice[] = [];
      try {
        const rawDevices = await this.getDevices(id, 1, 50);
        devices = rawDevices
          .map((d) => ({
            id: String(getField(d, 'id', 'deviceId') ?? ''),
            sn: String(getField(d, 'inverterSn', 'sn', 'deviceSn') ?? ''),
            model: String(getField(d, 'productType', 'model', 'deviceType') ?? 'Livoltek Inverter'),
          }))
          .filter((d) => d.sn || d.id);
      } catch {
        devices = [];
      }

      results.push({ id, name, type, status, pvCapacity, devices });
    }
    return results;
  }

  getCurrentPowerFlow(siteId: string): Promise<Record<string, unknown> | null> {
    return this.request<Record<string, unknown> | null>(
      `/hess/api/site/${encodeURIComponent(siteId)}/curPowerflow`
    );
  }

  getSiteOverview(siteId: string): Promise<Record<string, unknown> | null> {
    return this.request<Record<string, unknown> | null>(
      `/hess/api/site/${encodeURIComponent(siteId)}/overview`
    );
  }

  getSiteDetails(siteId: string): Promise<Record<string, unknown> | null> {
    return this.request<Record<string, unknown> | null>(
      `/hess/api/site/${encodeURIComponent(siteId)}/details`
    );
  }

  getStorageInfo(siteId: string): Promise<Record<string, unknown> | null> {
    return this.request<Record<string, unknown> | null>(
      `/hess/api/site/${encodeURIComponent(siteId)}/ESS`
    );
  }

  getHistoricalPowerFlow(
    siteId: string,
    startTimeMs: number,
    endTimeMs: number,
    pointInterval = 0
  ): Promise<Record<string, unknown> | null> {
    return this.request<Record<string, unknown> | null>(
      `/hess/api/site/${encodeURIComponent(siteId)}/HisPowerflow`,
      { pointInterval, startTime: startTimeMs, endTime: endTimeMs }
    );
  }

  getRecentSolarEnergy(siteId: string): Promise<unknown[] | null> {
    return this.request<unknown[] | null>(
      `/hess/api/site/${encodeURIComponent(siteId)}/recentSolarEnergy`
    );
  }

  getRecentUtilityEnergy(siteId: string): Promise<unknown[] | null> {
    return this.request<unknown[] | null>(
      `/hess/api/site/${encodeURIComponent(siteId)}/recentUtilityEnergy`
    );
  }

  getSocialContribution(siteId: string): Promise<Record<string, unknown> | null> {
    return this.request<Record<string, unknown> | null>(
      `/hess/api/site/${encodeURIComponent(siteId)}/socialContr`
    );
  }

  getDeviceDetails(siteId: string, sn: string): Promise<Record<string, unknown> | null> {
    return this.request<Record<string, unknown> | null>(
      `/hess/api/device/${encodeURIComponent(siteId)}/${encodeURIComponent(sn)}/details`
    );
  }

  async getDeviceRealtime(siteId: string, sn: string): Promise<Record<string, unknown> | null> {
    const data = await this.request<Record<string, unknown> | null>(
      `/hess/api/device/${encodeURIComponent(siteId)}/${encodeURIComponent(sn)}/realTime`
    );
    if (!data || typeof data !== 'object') return null;

    let latestTs: number | null = null;
    let latestEntry: Record<string, unknown> | null = null;

    for (const [tsKey, entries] of Object.entries(data)) {
      const tsVal = Number(tsKey);
      if (!Number.isFinite(tsVal) || !Array.isArray(entries) || entries.length === 0) continue;
      if (latestTs === null || tsVal > latestTs) {
        const first = entries[0];
        if (first && typeof first === 'object') {
          latestTs = tsVal;
          latestEntry = { ...(first as Record<string, unknown>), timestamp: tsVal };
        }
      }
    }

    return latestEntry;
  }

  getDeviceBasicData(sn: string): Promise<Record<string, unknown> | null> {
    return this.request<Record<string, unknown> | null>('/hess/api/device/basicData', { sn });
  }

  getDeviceElectricity(deviceId: string): Promise<Record<string, unknown> | null> {
    return this.request<Record<string, unknown> | null>(
      `/hess/api/device/${encodeURIComponent(deviceId)}/realElectricity`
    );
  }

  getDeviceAlarms(
    siteId: string,
    sn: string,
    days = 7,
    page = 1,
    size = 20
  ): Promise<Record<string, unknown> | null> {
    const now = new Date();
    const start = new Date(now.getTime() - days * 86400_000);
    const fmt = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return this.request<Record<string, unknown> | null>(
      `/hess/api/device/${encodeURIComponent(siteId)}/${encodeURIComponent(sn)}/alarm`,
      { startTime: fmt(start), endTime: fmt(now), page, size }
    );
  }
}
