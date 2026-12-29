export type ServerRegion = 'international' | 'european' | 'custom';
export type AuthMode = 'portal' | 'openapi';

export interface AppConfig {
  configured: boolean;
  authMode: AuthMode;
  serverRegion: ServerRegion;
  customServerUrl?: string;

  // Direct My Livoltek Portal login (Email/Phone + Password -> MD5)
  portalAccount: string;
  portalAccountType: 'email' | 'phone';
  portalPasswordMd5: string;
  portalDeviceId: string;
  portalStationId: string;
  portalTemplateId: string;

  // Livoltek Open API keys
  secuid: string;
  key: string;
  userToken: string;
  siteId: string;
  siteName: string;
  deviceId: string;
  deviceSn: string;
  deviceModel: string;

  pollIntervalSec: number;
  batteryCapacityKwh?: number;
  batteryReserveSoc?: number;
}

export interface SaveConfigInput extends Partial<AppConfig> {
  portalPassword?: string;
}

export interface PublicConfig {
  configured: boolean;
  authMode: AuthMode;
  serverRegion: ServerRegion;
  customServerUrl?: string;

  hasPortalCredentials: boolean;
  portalAccountMasked: string;
  portalAccountType: 'email' | 'phone';
  portalDeviceId: string;
  portalStationId: string;

  hasOpenApiCredentials: boolean;
  secuidMasked: string;

  siteId: string;
  siteName: string;
  deviceId: string;
  deviceSn: string;
  deviceModel: string;
  pollIntervalSec: number;
  batteryCapacityKwh?: number;
  batteryReserveSoc?: number;
}

export type ConnectionStatus = 'connected' | 'degraded' | 'disconnected' | 'unconfigured';

export interface ConnectionState {
  status: ConnectionStatus;
  lastSuccessAt: number | null;
  lastAttemptAt: number | null;
  nextRetryAt: number | null;
  error: string | null;
  tokenExpiresAt: number | null;
  endpointsOk: number;
  endpointsTotal: number;
}

export interface PvStringMetric {
  index: number;
  name: string;
  voltageV: number | null;
  currentA: number | null;
  powerW: number | null;
  active: boolean;
}

export interface AcPhaseMetric {
  phase: 'A' | 'B' | 'C';
  voltageV: number | null;
  currentA: number | null;
}

export interface PowerCurvePoint {
  ts: number;
  timeLabel: string;
  pvKw: number;
  loadKw: number;
  gridKw: number; // positive = import, negative = feed-in/export
  batteryKw: number; // positive = charge, negative = discharge
  socPct: number | null;
}

export interface DailyHistoryPoint {
  date: string;
  label: string;
  pvYieldKwh: number | null;
  gridImportKwh: number | null;
  gridExportKwh: number | null;
}

export interface AlarmRecord {
  name: string;
  code: string;
  type: string;
  status: string;
  time: string | null;
  event: string;
}

export interface DashboardSnapshot {
  configured: boolean;
  mode: 'portal' | 'openapi' | 'unconfigured';
  connection: ConnectionState;
  site: {
    id: string;
    name: string;
    type: string;
    status: string;
    pvCapacityKwp: number | null;
    country: string | null;
    timezone: string | null;
    onlineDevices: number | null;
    hasAlarm: boolean;
    updatedAt: number | null;
  };
  device: {
    id: string;
    sn: string;
    model: string;
    manufacturer: string;
    firmware: string | null;
    bmsVersion: string | null;
    wifiVersion: string | null;
    inverterTempC: number | null;
    runningStatus: string;
    commStatus: string;
    workMode: string | null;
    updatedAt: number | null;
  };
  powerFlow: {
    pvKw: number;
    pvStatus: string;
    gridKw: number;
    gridStatus: string;
    gridDirection: 'importing' | 'exporting' | 'idle';
    loadKw: number;
    loadStatus: string;
    batteryKw: number;
    batteryStatus: string;
    batteryDirection: 'charging' | 'discharging' | 'idle';
    batterySoc: number | null;
    evKw: number | null;
    evStatus: string | null;
    timestamp: number | null;
  };
  energyToday: {
    pvYieldKwh: number | null;
    loadConsumptionKwh: number | null;
    gridExportKwh: number | null;
    gridImportKwh: number | null;
    batteryChargeKwh: number | null;
    batteryDischargeKwh: number | null;
    selfConsumptionPct: number | null;
    selfSufficiencyPct: number | null;
  };
  energyTotals: {
    monthKwh: number | null;
    yearKwh: number | null;
    lifetimeKwh: number | null;
    lifetimeLoadKwh: number | null;
    co2SavedKg: number | null;
    treesSaved: number | null;
    coalSavedKg: number | null;
  };
  battery: {
    socPct: number | null;
    powerKw: number | null;
    voltageV: number | null;
    currentA: number | null;
    bmsCapacityAh: number | null;
    estimatedCapacityKwh: number | null;
    cycleCount: number | null;
    batteryType: string | null;
    batterySn: string | null;
    maxTempC: number | null;
    minTempC: number | null;
    cellMaxV: number | null;
    cellMinV: number | null;
    timeToFullMin: number | null;
    timeToEmptyMin: number | null;
  };
  pvStrings: PvStringMetric[];
  acGrid: {
    phases: AcPhaseMetric[];
    activePowerKw: number | null;
    apparentPowerVa: number | null;
    frequencyHz: number | null;
  };
  eps: {
    voltageV: number | null;
    currentA: number | null;
    frequencyHz: number | null;
    activePowerKw: number | null;
  };
  powerCurve: PowerCurvePoint[];
  dailyHistory: DailyHistoryPoint[];
  alarms: {
    total: number;
    records: AlarmRecord[];
  };
}

export interface DiscoveredDevice {
  id: string;
  sn: string;
  model: string;
}

export interface DiscoveredSite {
  id: string;
  name: string;
  type: string;
  status: string;
  pvCapacity: number | null;
  devices: DiscoveredDevice[];
}

export interface DiscoveredPortalDevice {
  deviceId: string;
  stationId: string;
  stationName: string;
  sn: string;
  name: string;
  model: string;
  templateId: string;
}

export interface RawLivoltekBundle {
  powerFlow: Record<string, unknown> | null;
  overview: Record<string, unknown> | null;
  siteDetails: Record<string, unknown> | null;
  storage: Record<string, unknown> | null;
  hisPowerflow: Record<string, unknown> | null;
  recentSolar: unknown[] | null;
  recentUtility: unknown[] | null;
  social: Record<string, unknown> | null;
  deviceDetails: Record<string, unknown> | null;
  deviceRealtime: Record<string, unknown> | null;
  deviceBasic: Record<string, unknown> | null;
  alarms: Record<string, unknown> | null;
  deviceElectricity: Record<string, unknown> | null;
}
