import type {
  AlertConfig,
  AppConfig,
  ArrayConfig,
  AuthMode,
  PublicConfig,
  SavedDeviceEntry,
  ServerRegion,
  TariffConfig,
  WeatherConfig,
} from '../server/types';

/**
 * Stateless browser-scoped session stored strictly inside an HttpOnly cookie.
 * ZERO credentials are ever stored on Cloudflare servers or in any shared database.
 * In portal mode, only the short-lived Livoltek JWT (`portalToken`) is kept — the user's
 * password is never persisted in the cookie.
 */
export interface WorkerSession {
  configured: boolean;
  authMode: AuthMode;
  serverRegion: ServerRegion;
  customServerUrl?: string;

  portalAccount: string;
  portalAccountType: 'email' | 'phone';
  portalToken?: string;
  portalTokenExpMs?: number;
  portalDeviceId: string;
  portalStationId: string;
  portalTemplateId: string;

  // Open API keys (only populated if user explicitly chooses Open API mode)
  secuid?: string;
  key?: string;
  userToken?: string;

  siteId: string;
  siteName: string;
  deviceId: string;
  deviceSn: string;
  deviceModel: string;

  pollIntervalSec: number;
  batteryCapacityKwh?: number;
  batteryReserveSoc?: number;
  tariff: TariffConfig;
  alerts: Omit<AlertConfig, 'webhookUrl'>;
  weather: WeatherConfig;
  solarArray: ArrayConfig;
  savedDevices?: SavedDeviceEntry[];
}

export const SESSION_COOKIE_NAME = 'lo_session';
export const TEMP_PORTAL_TOKEN_COOKIE = 'lo_ptok';

const DEFAULT_TARIFF: TariffConfig = {
  enabled: false,
  currency: 'PKR',
  importRate: 0,
  exportRate: 0,
  netMetering: false,
  peakEnabled: false,
  peakRate: 0,
  peakStartHour: 18,
  peakEndHour: 22,
  fixedCharge: 0,
  taxPct: 0,
  billingCycleDay: 1,
};

const DEFAULT_ALERTS: Omit<AlertConfig, 'webhookUrl'> = {
  browserNotifications: false,
  notifyOnOutage: true,
  notifyOnLowBattery: true,
  notifyOnFault: true,
  notifyOnStale: true,
  lowBatteryPct: 25,
  cooldownMin: 15,
  dailyDigest: false,
  dailyDigestHour: 22,
};

const DEFAULT_WEATHER: WeatherConfig = {
  enabled: false,
  locationLabel: '',
};

export function createEmptySession(): WorkerSession {
  return {
    configured: false,
    authMode: 'portal',
    serverRegion: 'international',
    customServerUrl: '',
    portalAccount: '',
    portalAccountType: 'email',
    portalDeviceId: '',
    portalStationId: '',
    portalTemplateId: '',
    siteId: '',
    siteName: '',
    deviceId: '',
    deviceSn: '',
    deviceModel: '',
    pollIntervalSec: 15,
    batteryReserveSoc: 10,
    tariff: { ...DEFAULT_TARIFF },
    alerts: { ...DEFAULT_ALERTS },
    weather: { ...DEFAULT_WEATHER },
    solarArray: {},
    savedDevices: [],
  };
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str: string): Uint8Array {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encodeCookieValue(
  payload: unknown,
  secret?: string
): Promise<string> {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(payload));
  if (secret && secret.length >= 16) {
    const key = await deriveAesKey(secret);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, jsonBytes));
    const merged = new Uint8Array(iv.length + ct.length);
    merged.set(iv, 0);
    merged.set(ct, iv.length);
    return `e1.${bytesToBase64Url(merged)}`;
  }
  return `p1.${bytesToBase64Url(jsonBytes)}`;
}

export async function decodeCookieValue<T>(
  raw: string | undefined,
  secret?: string
): Promise<T | null> {
  if (!raw) return null;
  try {
    if (raw.startsWith('e1.')) {
      if (!secret || secret.length < 16) return null;
      const buf = base64UrlToBytes(raw.slice(3));
      if (buf.length < 13) return null;
      const iv = buf.slice(0, 12);
      const ct = buf.slice(12);
      const key = await deriveAesKey(secret);
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
      return JSON.parse(new TextDecoder().decode(pt)) as T;
    }
    if (raw.startsWith('p1.')) {
      const bytes = base64UrlToBytes(raw.slice(3));
      return JSON.parse(new TextDecoder().decode(bytes)) as T;
    }
    return null;
  } catch {
    return null;
  }
}

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

export function buildSetCookie(
  name: string,
  value: string,
  reqUrl: string,
  maxAgeSec: number
): string {
  const isHttps = reqUrl.startsWith('https://');
  const attrs = [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttps) attrs.push('Secure');
  return attrs.join('; ');
}

export function maskSecret(val: string): string {
  if (!val) return '';
  if (val.length <= 6) return '••••••';
  return `${val.slice(0, 3)}••••${val.slice(-3)}`;
}

export function sessionToAppConfig(s: WorkerSession): AppConfig {
  return {
    configured: s.configured,
    authMode: s.authMode,
    serverRegion: s.serverRegion,
    customServerUrl: s.customServerUrl || '',
    portalAccount: s.portalAccount,
    portalAccountType: s.portalAccountType,
    portalPasswordMd5: '',
    portalDeviceId: s.portalDeviceId,
    portalStationId: s.portalStationId,
    portalTemplateId: s.portalTemplateId,
    secuid: s.secuid || '',
    key: s.key || '',
    userToken: s.userToken || '',
    siteId: s.siteId,
    siteName: s.siteName,
    deviceId: s.deviceId,
    deviceSn: s.deviceSn,
    deviceModel: s.deviceModel,
    pollIntervalSec: s.pollIntervalSec,
    batteryCapacityKwh: s.batteryCapacityKwh,
    batteryReserveSoc: s.batteryReserveSoc,
    tariff: s.tariff,
    alerts: { ...s.alerts, webhookUrl: '' },
    weather: s.weather,
    solarArray: s.solarArray,
    savedDevices: s.savedDevices ?? [],
  };
}

export function sessionToPublicConfig(s: WorkerSession, d1Synced = false): PublicConfig {
  return {
    configured: s.configured,
    authMode: s.authMode,
    serverRegion: s.serverRegion,
    customServerUrl: s.customServerUrl || '',
    hasPortalCredentials: Boolean(s.portalAccount && s.portalToken),
    portalAccountMasked: maskSecret(s.portalAccount),
    portalAccountType: s.portalAccountType,
    portalDeviceId: s.portalDeviceId,
    portalStationId: s.portalStationId,
    hasOpenApiCredentials: Boolean(s.secuid && s.key && s.userToken),
    secuidMasked: maskSecret(s.secuid || ''),
    siteId: s.siteId,
    siteName: s.siteName,
    deviceId: s.deviceId,
    deviceSn: s.deviceSn,
    deviceModel: s.deviceModel,
    pollIntervalSec: s.pollIntervalSec,
    batteryCapacityKwh: s.batteryCapacityKwh,
    batteryReserveSoc: s.batteryReserveSoc,
    tariff: s.tariff,
    alerts: {
      ...s.alerts,
      hasWebhook: false,
      webhookHostMasked: '',
    },
    weather: s.weather,
    solarArray: s.solarArray,
    savedDevices: s.savedDevices ?? [],
    d1Synced,
  };
}
