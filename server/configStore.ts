import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig, AuthMode, PublicConfig, SaveConfigInput, ServerRegion } from './types';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');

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
};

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
  };
}
