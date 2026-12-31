import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AlertConfig,
  AppConfig,
  ArrayConfig,
  AuthMode,
  PublicConfig,
  SavedDeviceEntry,
  SaveConfigInput,
  ServerRegion,
  TariffConfig,
  WeatherConfig,
} from './types';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');

export const DEFAULT_TARIFF: TariffConfig = {
  enabled: false,
  currency: 'PKR',
  importRate: 0,
  exportRate: 0,
  netMetering: false,
  peakEnabled: false,
  peakRate: 0,
  peakStartHour: 18,
  peakEndHour: 22,
  dailySolarGoalKwh: undefined,
  fixedCharge: 0,
  taxPct: 0,
  billingCycleDay: 1,
  monthlyBudget: undefined,
};

export const DEFAULT_ALERTS: AlertConfig = {
  browserNotifications: false,
  webhookUrl: '',
  notifyOnOutage: true,
  notifyOnLowBattery: true,
  notifyOnFault: true,
  notifyOnStale: true,
  lowBatteryPct: 25,
  cooldownMin: 15,
  dailyDigest: false,
  dailyDigestHour: 22,
};

export const DEFAULT_WEATHER: WeatherConfig = {
  enabled: false,
  latitude: undefined,
  longitude: undefined,
  locationLabel: '',
};

export const DEFAULT_ARRAY: ArrayConfig = {
  panelCount: undefined,
  installedKwp: undefined,
};

export const DEFAULT_CONFIG: AppConfig = {
  configured: false,
  authMode: 'portal',
  serverRegion: 'international',
  customServerUrl: '',

  portalAccount: '',
  portalAccountType: 'email',
  portalPasswordMd5: '',
  portalDeviceId: '',
  portalStationId: '',
  portalTemplateId: '',

  secuid: '',
  key: '',
  userToken: '',
  siteId: '',
  siteName: '',
  deviceId: '',
  deviceSn: '',
  deviceModel: '',

  pollIntervalSec: 10,
  batteryCapacityKwh: undefined,
  batteryReserveSoc: 10,
  tariff: { ...DEFAULT_TARIFF },
  alerts: { ...DEFAULT_ALERTS },
  weather: { ...DEFAULT_WEATHER },
  solarArray: { ...DEFAULT_ARRAY },
  savedDevices: [],
};

function sanitizeTariff(raw?: Partial<TariffConfig>, base: TariffConfig = DEFAULT_TARIFF): TariffConfig {
  const num = (v: unknown, fallback: number, min = 0, max = 1_000_000) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  };
  const currency = typeof raw?.currency === 'string' && raw.currency.trim()
    ? raw.currency.trim().toUpperCase().slice(0, 6)
    : base.currency;
  const goalRaw = raw?.dailySolarGoalKwh;
  const dailySolarGoalKwh =
    goalRaw === undefined
      ? base.dailySolarGoalKwh
      : Number(goalRaw) > 0
        ? Number(goalRaw)
        : undefined;
  const budgetRaw = raw?.monthlyBudget;
  const monthlyBudget =
    budgetRaw === undefined
      ? base.monthlyBudget
      : Number(budgetRaw) > 0
        ? Math.min(10_000_000, Number(budgetRaw))
        : undefined;
  return {
    enabled: raw?.enabled !== undefined ? Boolean(raw.enabled) : base.enabled,
    currency,
    importRate: num(raw?.importRate, base.importRate, 0),
    exportRate: num(raw?.exportRate, base.exportRate, 0),
    netMetering: raw?.netMetering !== undefined ? Boolean(raw.netMetering) : base.netMetering,
    peakEnabled: raw?.peakEnabled !== undefined ? Boolean(raw.peakEnabled) : base.peakEnabled,
    peakRate: num(raw?.peakRate, base.peakRate, 0),
    peakStartHour: Math.round(num(raw?.peakStartHour, base.peakStartHour, 0, 23)),
    peakEndHour: Math.round(num(raw?.peakEndHour, base.peakEndHour, 0, 23)),
    dailySolarGoalKwh,
    fixedCharge: num(raw?.fixedCharge, base.fixedCharge ?? 0, 0, 1_000_000),
    taxPct: num(raw?.taxPct, base.taxPct ?? 0, 0, 100),
    billingCycleDay: Math.round(num(raw?.billingCycleDay, base.billingCycleDay ?? 1, 1, 28)),
    monthlyBudget,
  };
}

function sanitizeWebhookUrl(val: unknown): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return trimmed.slice(0, 512);
  } catch {
    return '';
  }
}

function sanitizeAlerts(
  raw: Partial<AlertConfig> | undefined,
  base: AlertConfig,
  clearWebhook = false
): AlertConfig {
  const num = (v: unknown, fallback: number, min: number, max: number) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.round(Math.max(min, Math.min(max, n)));
  };
  let webhookUrl = base.webhookUrl;
  if (clearWebhook) {
    webhookUrl = '';
  } else if (typeof raw?.webhookUrl === 'string' && raw.webhookUrl.trim() !== '') {
    webhookUrl = sanitizeWebhookUrl(raw.webhookUrl);
  }
  return {
    browserNotifications:
      raw?.browserNotifications !== undefined ? Boolean(raw.browserNotifications) : base.browserNotifications,
    webhookUrl,
    notifyOnOutage: raw?.notifyOnOutage !== undefined ? Boolean(raw.notifyOnOutage) : base.notifyOnOutage,
    notifyOnLowBattery:
      raw?.notifyOnLowBattery !== undefined ? Boolean(raw.notifyOnLowBattery) : base.notifyOnLowBattery,
    notifyOnFault: raw?.notifyOnFault !== undefined ? Boolean(raw.notifyOnFault) : base.notifyOnFault,
    notifyOnStale: raw?.notifyOnStale !== undefined ? Boolean(raw.notifyOnStale) : base.notifyOnStale,
    lowBatteryPct: num(raw?.lowBatteryPct, base.lowBatteryPct, 5, 95),
    cooldownMin: num(raw?.cooldownMin, base.cooldownMin, 1, 240),
    dailyDigest: raw?.dailyDigest !== undefined ? Boolean(raw.dailyDigest) : Boolean(base.dailyDigest),
    dailyDigestHour: num(raw?.dailyDigestHour, base.dailyDigestHour ?? 22, 0, 23),
  };
}

function sanitizeSavedDevices(raw: unknown, fallback: SavedDeviceEntry[] = []): SavedDeviceEntry[] {
  if (!Array.isArray(raw)) return fallback;
  const seen = new Set<string>();
  const out: SavedDeviceEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<SavedDeviceEntry>;
    const deviceId = String(rec.deviceId ?? '').trim();
    if (!deviceId || seen.has(deviceId)) continue;
    seen.add(deviceId);
    out.push({
      deviceId,
      stationId: String(rec.stationId ?? '').trim(),
      siteName: String(rec.siteName ?? '').trim() || 'Livoltek Site',
      sn: String(rec.sn ?? '').trim(),
      model: String(rec.model ?? '').trim() || 'Livoltek Inverter',
      templateId: rec.templateId ? String(rec.templateId).trim() : '',
    });
  }
  return out.slice(0, 20);
}

function sanitizeWeather(raw: Partial<WeatherConfig> | undefined, base: WeatherConfig): WeatherConfig {
  const latRaw = raw?.latitude;
  const lonRaw = raw?.longitude;
  const lat =
    latRaw === undefined ? base.latitude : Number.isFinite(Number(latRaw)) && Math.abs(Number(latRaw)) <= 90 ? Number(latRaw) : undefined;
  const lon =
    lonRaw === undefined ? base.longitude : Number.isFinite(Number(lonRaw)) && Math.abs(Number(lonRaw)) <= 180 ? Number(lonRaw) : undefined;
  const label =
    raw?.locationLabel !== undefined
      ? String(raw.locationLabel).trim().slice(0, 80)
      : (base.locationLabel ?? '');
  return {
    enabled: raw?.enabled !== undefined ? Boolean(raw.enabled) : base.enabled,
    latitude: lat,
    longitude: lon,
    locationLabel: label,
  };
}

function sanitizeArray(raw: Partial<ArrayConfig> | undefined, base: ArrayConfig): ArrayConfig {
  const panelCount =
    raw?.panelCount === undefined
      ? base.panelCount
      : Number(raw.panelCount) > 0
        ? Math.round(Math.min(200, Number(raw.panelCount)))
        : undefined;
  const installedKwp =
    raw?.installedKwp === undefined
      ? base.installedKwp
      : Number(raw.installedKwp) > 0
        ? Math.round(Math.min(500, Number(raw.installedKwp)) * 100) / 100
        : undefined;
  return { panelCount, installedKwp };
}

function maskWebhookHost(url: string): string {
  if (!url) return '';
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.hostname}/••••`;
  } catch {
    return 'configured';
  }
}

export function hashPortalPassword(plaintext: string): string {
  return crypto.createHash('md5').update(plaintext, 'utf8').digest('hex');
}

function clampPollInterval(val: unknown, fallback = 10): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(5, Math.min(300, Math.round(n)));
}

function normalizeRegion(val: unknown): ServerRegion {
  if (val === 'european' || val === 'custom') return val;
  return 'international';
}

function normalizeAuthMode(val: unknown): AuthMode {
  return val === 'openapi' ? 'openapi' : 'portal';
}

function normalizeAccountType(val: unknown, account: string): 'email' | 'phone' {
  if (val === 'phone' || val === 'email') return val;
  return account.includes('@') ? 'email' : 'phone';
}

export function loadConfig(): AppConfig {
  try {
    if (!fs.existsSync(CONFIG_PATH)) {
      return { ...DEFAULT_CONFIG };
    }
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<AppConfig>;
    const authMode = normalizeAuthMode(parsed.authMode);
    const hasPortal = Boolean(parsed.portalAccount && parsed.portalPasswordMd5 && parsed.portalDeviceId);
    const hasOpenApi = Boolean(parsed.secuid && parsed.key && parsed.userToken && parsed.siteId);
    const configured =
      parsed.configured !== undefined
        ? Boolean(parsed.configured) && (authMode === 'portal' ? hasPortal : hasOpenApi)
        : authMode === 'portal'
          ? hasPortal
          : hasOpenApi;

    return {
      ...DEFAULT_CONFIG,
      ...parsed,
      configured,
      authMode,
      serverRegion: normalizeRegion(parsed.serverRegion),
      portalAccountType: normalizeAccountType(parsed.portalAccountType, parsed.portalAccount || ''),
      pollIntervalSec: clampPollInterval(parsed.pollIntervalSec, authMode === 'portal' ? 10 : 60),
      batteryReserveSoc:
        parsed.batteryReserveSoc !== undefined && Number.isFinite(Number(parsed.batteryReserveSoc))
          ? Math.max(0, Math.min(100, Number(parsed.batteryReserveSoc)))
          : 10,
      tariff: sanitizeTariff(parsed.tariff, DEFAULT_TARIFF),
      alerts: sanitizeAlerts(parsed.alerts, DEFAULT_ALERTS),
      weather: sanitizeWeather(parsed.weather, DEFAULT_WEATHER),
      solarArray: sanitizeArray(parsed.solarArray, DEFAULT_ARRAY),
      savedDevices: sanitizeSavedDevices(parsed.savedDevices, []),
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveConfig(partial: SaveConfigInput): AppConfig {
  const current = loadConfig();
  const nextAuthMode =
    partial.authMode !== undefined ? normalizeAuthMode(partial.authMode) : current.authMode;
  const nextPortalAccount =
    partial.portalAccount !== undefined ? String(partial.portalAccount).trim() : current.portalAccount;

  let nextPasswordMd5 = current.portalPasswordMd5;
  if (typeof partial.portalPassword === 'string' && partial.portalPassword.length > 0) {
    nextPasswordMd5 = hashPortalPassword(partial.portalPassword);
  } else if (typeof partial.portalPasswordMd5 === 'string' && partial.portalPasswordMd5.trim() !== '') {
    nextPasswordMd5 = partial.portalPasswordMd5.trim();
  }

  const merged: AppConfig = {
    ...current,
    configured: partial.configured !== undefined ? Boolean(partial.configured) : current.configured,
    authMode: nextAuthMode,
    serverRegion: partial.serverRegion !== undefined ? normalizeRegion(partial.serverRegion) : current.serverRegion,
    customServerUrl:
      partial.customServerUrl !== undefined ? String(partial.customServerUrl).trim() : current.customServerUrl,

    portalAccount: nextPortalAccount,
    portalAccountType: normalizeAccountType(partial.portalAccountType ?? current.portalAccountType, nextPortalAccount),
    portalPasswordMd5: nextPasswordMd5,
    portalDeviceId:
      partial.portalDeviceId !== undefined ? String(partial.portalDeviceId).trim() : current.portalDeviceId,
    portalStationId:
      partial.portalStationId !== undefined ? String(partial.portalStationId).trim() : current.portalStationId,
    portalTemplateId:
      partial.portalTemplateId !== undefined ? String(partial.portalTemplateId).trim() : current.portalTemplateId,

    secuid: partial.secuid && partial.secuid.trim() !== '' ? partial.secuid.trim() : current.secuid,
    key: partial.key && partial.key.trim() !== '' ? partial.key : current.key,
    userToken:
      partial.userToken && partial.userToken.trim() !== '' ? partial.userToken.trim() : current.userToken,
    siteId: partial.siteId !== undefined ? String(partial.siteId).trim() : current.siteId,
    siteName: partial.siteName !== undefined ? String(partial.siteName).trim() : current.siteName,
    deviceId: partial.deviceId !== undefined ? String(partial.deviceId).trim() : current.deviceId,
    deviceSn: partial.deviceSn !== undefined ? String(partial.deviceSn).trim() : current.deviceSn,
    deviceModel: partial.deviceModel !== undefined ? String(partial.deviceModel).trim() : current.deviceModel,

    pollIntervalSec:
      partial.pollIntervalSec !== undefined
        ? clampPollInterval(partial.pollIntervalSec, nextAuthMode === 'portal' ? 10 : 60)
        : current.pollIntervalSec,
    batteryCapacityKwh:
      partial.batteryCapacityKwh !== undefined
        ? Number(partial.batteryCapacityKwh) > 0
          ? Number(partial.batteryCapacityKwh)
          : undefined
        : current.batteryCapacityKwh,
    batteryReserveSoc:
      partial.batteryReserveSoc !== undefined && Number.isFinite(Number(partial.batteryReserveSoc))
        ? Math.max(0, Math.min(100, Number(partial.batteryReserveSoc)))
        : current.batteryReserveSoc,
    tariff: sanitizeTariff(partial.tariff, current.tariff),
    alerts: sanitizeAlerts(partial.alerts, current.alerts, Boolean(partial.clearWebhook)),
    weather: sanitizeWeather(partial.weather, current.weather),
    solarArray: sanitizeArray(partial.solarArray, current.solarArray),
    savedDevices:
      partial.savedDevices !== undefined
        ? sanitizeSavedDevices(partial.savedDevices, current.savedDevices)
        : current.savedDevices,
  };

  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

export function disconnectConfig(): AppConfig {
  const cleared: AppConfig = { ...DEFAULT_CONFIG };
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cleared, null, 2), 'utf8');
  return cleared;
}

function maskSecret(val: string): string {
  if (!val) return '';
  if (val.length <= 6) return '••••••';
  return `${val.slice(0, 3)}••••${val.slice(-3)}`;
}

export function toPublicConfig(config: AppConfig): PublicConfig {
  return {
    configured: config.configured,
    authMode: config.authMode,
    serverRegion: config.serverRegion,
    customServerUrl: config.customServerUrl || '',

    hasPortalCredentials: Boolean(config.portalAccount && config.portalPasswordMd5),
    portalAccountMasked: maskSecret(config.portalAccount),
    portalAccountType: config.portalAccountType,
    portalDeviceId: config.portalDeviceId,
    portalStationId: config.portalStationId,

    hasOpenApiCredentials: Boolean(config.secuid && config.key && config.userToken),
    secuidMasked: maskSecret(config.secuid),

    siteId: config.siteId,
    siteName: config.siteName,
    deviceId: config.deviceId,
    deviceSn: config.deviceSn,
    deviceModel: config.deviceModel,
    pollIntervalSec: config.pollIntervalSec,
    batteryCapacityKwh: config.batteryCapacityKwh,
    batteryReserveSoc: config.batteryReserveSoc,
    tariff: config.tariff,
    alerts: {
      browserNotifications: config.alerts.browserNotifications,
      notifyOnOutage: config.alerts.notifyOnOutage,
      notifyOnLowBattery: config.alerts.notifyOnLowBattery,
      notifyOnFault: config.alerts.notifyOnFault,
      notifyOnStale: config.alerts.notifyOnStale,
      lowBatteryPct: config.alerts.lowBatteryPct,
      cooldownMin: config.alerts.cooldownMin,
      dailyDigest: Boolean(config.alerts.dailyDigest),
      dailyDigestHour: config.alerts.dailyDigestHour ?? 22,
      hasWebhook: Boolean(config.alerts.webhookUrl),
      webhookHostMasked: maskWebhookHost(config.alerts.webhookUrl),
    },
    weather: config.weather,
    solarArray: config.solarArray,
    savedDevices: config.savedDevices ?? [],
  };
}
