import { getField } from './livoltekClient';
import type { StationDaySample } from './portalClient';
import type {
  AcPhaseMetric,
  AlarmRecord,
  AppConfig,
  BatteryLimits,
  ConnectionState,
  DailyHistoryPoint,
  DashboardSnapshot,
  PowerCurvePoint,
  PvStringMetric,
  RawLivoltekBundle,
} from './types';

export type RawDeviceParameters = Record<
  string,
  { value: string | null; factor: string | null; pointName?: string }
>;

export function defaultBatteryLimits(configReserveSoc: number, isOffGrid = false): BatteryLimits {
  return {
    source: 'config',
    mainsDischargeMinSocPct: null,
    mainsRecoverySocPct: null,
    offGridOp1MinSocPct: null,
    offGridMinSocPct: null,
    mainsLowVoltageV: null,
    mainsRecoveryVoltageV: null,
    offGridLowVoltageV: null,
    offGridOp1LowVoltageV: null,
    overvoltageV: null,
    maxChargeVoltageV: null,
    floatChargeVoltageV: null,
    eqChargeVoltageV: null,
    maxChargeCurrentA: null,
    maxMainsChargeCurrentA: null,
    ratedBatteryCount: null,
    outputPriorityRaw: null,
    chargingPriorityRaw: null,
    activeCutoffSocPct: configReserveSoc,
    activeCutoffLabel: `Config Reserve (${configReserveSoc}%)`,
  };
}

export function parseBatteryLimits(
  params: RawDeviceParameters | null | undefined,
  configReserveSoc: number,
  isOffGrid: boolean
): BatteryLimits {
  const base = defaultBatteryLimits(configReserveSoc, isOffGrid);
  if (!params || Object.keys(params).length === 0) return base;

  const numParam = (key: string): number | null => {
    const entry = params[key];
    if (!entry || entry.value === null || entry.value === '') return null;
    const n = Number(entry.value);
    return Number.isFinite(n) ? n : null;
  };
  const voltParam = (key: string): number | null => {
    const n = numParam(key);
    if (n === null) return null;
    // Some Livoltek registers (e.g. batteryLowOP1ProtectionPointOffGridMode) report 0.1V ticks with factor=1.0
    const scaled = n > 100 && n < 1000 ? n / 10 : n;
    return round(scaled, 1);
  };
  const socParam = (key: string): number | null => {
    const n = numParam(key);
    if (n === null || n < 0 || n > 100) return null;
    return round(n, 0);
  };

  const mainsDischargeMinSocPct = socParam('dischargeSOCProtectionPointInMainsMode');
  const mainsRecoverySocPct = socParam('dischargeSOCRecoveryPointInMainsMode');
  const offGridOp1MinSocPct = socParam('dischargeOP1SocProtectionPointOffGridMode');
  const offGridMinSocPct = socParam('dischargeSOCProtectionPointInOffGridMode');

  const hasAnySoc =
    mainsDischargeMinSocPct !== null ||
    mainsRecoverySocPct !== null ||
    offGridOp1MinSocPct !== null ||
    offGridMinSocPct !== null;

  let activeCutoffSocPct = configReserveSoc;
  let activeCutoffLabel = `Config Reserve (${configReserveSoc}%)`;

  if (isOffGrid) {
    if (offGridMinSocPct !== null) {
      activeCutoffSocPct = offGridMinSocPct;
      activeCutoffLabel = `Off-Grid Cutoff (${offGridMinSocPct}%)`;
    } else if (offGridOp1MinSocPct !== null) {
      activeCutoffSocPct = offGridOp1MinSocPct;
      activeCutoffLabel = `Off-Grid OP1 Cutoff (${offGridOp1MinSocPct}%)`;
    }
  } else if (mainsDischargeMinSocPct !== null) {
    activeCutoffSocPct = mainsDischargeMinSocPct;
    activeCutoffLabel = `On-Grid Cutoff (${mainsDischargeMinSocPct}%)`;
  } else if (offGridMinSocPct !== null) {
    activeCutoffSocPct = offGridMinSocPct;
    activeCutoffLabel = `Off-Grid Cutoff (${offGridMinSocPct}%)`;
  }

  return {
    source: hasAnySoc ? 'inverter' : 'config',
    mainsDischargeMinSocPct,
    mainsRecoverySocPct,
    offGridOp1MinSocPct,
    offGridMinSocPct,
    mainsLowVoltageV: voltParam('batteryLowVoltageProtectionPointInMainsMode'),
    mainsRecoveryVoltageV: voltParam('batteryDischargeRecoveryPointInMainsMode'),
    offGridLowVoltageV: voltParam('batteryLowVoltageProtectionPointInOffGridMode'),
    offGridOp1LowVoltageV: voltParam('batteryLowOP1ProtectionPointOffGridMode'),
    overvoltageV: voltParam('batteryOvervoltageProtectionPoint'),
    maxChargeVoltageV: voltParam('maxChargingVoltage'),
    floatChargeVoltageV: voltParam('floatingChargingVoltage'),
    eqChargeVoltageV: voltParam('eqChargingVoltage'),
    maxChargeCurrentA: round(numParam('maximumChargingCurrent'), 1),
    maxMainsChargeCurrentA: round(numParam('maximumMainsChargingCurrent'), 1),
    ratedBatteryCount: numParam('ratedBatteryCount'),
    outputPriorityRaw: params.outputPriority?.value ?? null,
    chargingPriorityRaw: params.batteryChargingPriority?.value ?? null,
    activeCutoffSocPct,
    activeCutoffLabel,
  };
}

export const RUNNING_STATUS_MAP: Record<string, string> = {
  '0': 'Normal',
  '1': 'Standby',
  '2': 'Fault',
  '3': 'Offline',
  '4': 'Self-test',
  '5': 'Upgrading',
};

// Exact status code buckets from Livoltek's own web portal (app.js)
const PORTAL_ONLINE_CODES = new Set([
  0, 12, 13, 14, 30, 31, 100, 201, 302, 303, 304, 305, 308, 309, 313, 501, 600, 700, 710, 730, 800,
  4096, 4097, 4099, 4100, 4107, 4108, 4115, 4119,
]);
const PORTAL_STANDBY_CODES = new Set([1, 10, 99, 104, 105, 500, 801, 806, 4104, 4112]);
const PORTAL_FAULT_CODES = new Set([2, 106, 310, 503, 504, 505, 506, 507, 508, 803, 804, 808, 4109]);
const PORTAL_OFFLINE_CODES = new Set([
  3, 18, 19, 306, 307, 499, 502, 610, 702, 805, 807, 4101, 4102, 4103, 4110, 4121,
]);
const PORTAL_SELF_CHECK_CODES = new Set([4, 102, 311, 4114, 4116, 4117]);
const PORTAL_UPGRADING_CODES = new Set([5, 17]);
const PORTAL_CHARGING_CODES = new Set([11, 15, 16, 21, 101, 514, 515, 601, 701, 720, 731, 802, 4106, 4120]);

export function mapPortalWorkStatus(
  rawStatus: unknown,
  gridVoltageV: number | null,
  epsVoltageV: number | null,
  epsActivePowerKw: number | null,
  isFresh: boolean
): string {
  const code = toNum(rawStatus);
  const offGrid =
    (gridVoltageV === null || gridVoltageV < 10) &&
    ((epsVoltageV !== null && epsVoltageV > 50) || (epsActivePowerKw !== null && epsActivePowerKw > 0.01));

  if (code !== null) {
    if (PORTAL_FAULT_CODES.has(code)) return 'Fault';
    if (PORTAL_OFFLINE_CODES.has(code)) return 'Offline';
    if (PORTAL_STANDBY_CODES.has(code)) return 'Standby';
    if (PORTAL_SELF_CHECK_CODES.has(code)) return 'Self-test';
    if (PORTAL_UPGRADING_CODES.has(code)) return 'Upgrading';
    if (PORTAL_CHARGING_CODES.has(code)) return offGrid ? 'Off-Grid (EPS)' : 'Charging';
    if (PORTAL_ONLINE_CODES.has(code)) {
      if (offGrid) return 'Off-Grid (EPS)';
      return isFresh ? 'Normal' : 'Online';
    }
  }
  if (offGrid) return 'Off-Grid (EPS)';
  return isFresh ? 'Normal' : 'Unknown';
}

export interface IntegratedPortalEnergy {
  hasRealData: boolean;
  pvYieldKwh: number;
  loadConsumptionKwh: number;
  gridImportKwh: number;
  gridExportKwh: number;
  batteryChargeKwh: number;
  batteryDischargeKwh: number;
  hourlyImportKwh?: number[];
  hourlyExportKwh?: number[];
  hourlyPvKwh?: number[];
}

export function parsePortalDaySample(
  series: StationDaySample,
  nowMs: number = Date.now(),
  trimToNow = true,
  tzOffsetMin?: number
): { points: PowerCurvePoint[]; energy: IntegratedPortalEnergy } {
  const offsetMin =
    typeof tzOffsetMin === 'number' && Number.isFinite(tzOffsetMin)
      ? tzOffsetMin
      : -new Date(nowMs).getTimezoneOffset();
  const batArr = series[0] ?? [];
  const pvArr = series[1] ?? [];
  const loadArr = series[2] ?? [];
  const gridArr = series[3] ?? [];
  const socArr = series[6] ?? [];

  const length = Math.max(batArr.length, pvArr.length, loadArr.length, gridArr.length, socArr.length);
  const dtHours = 5 / 60;

  let pvYield = 0;
  let loadKwh = 0;
  let gridImport = 0;
  let gridExport = 0;
  let batCharge = 0;
  let batDischarge = 0;
  const hourlyImport = new Array<number>(24).fill(0);
  const hourlyExport = new Array<number>(24).fill(0);
  const hourlyPv = new Array<number>(24).fill(0);
  let hasRealData = false;
  let firstOrigIdx = -1;

  const rawPoints: Array<{ pt: PowerCurvePoint; orig: boolean }> = [];

  for (let i = 0; i < length; i++) {
    const dtStr =
      batArr[i]?.datetime ||
      pvArr[i]?.datetime ||
      loadArr[i]?.datetime ||
      gridArr[i]?.datetime ||
      socArr[i]?.datetime ||
      '';
    if (!dtStr) continue;
    const parsedDt = parseWallClockMs(dtStr, offsetMin);
    if (!parsedDt) continue;

    const bat = batArr[i]?.value ?? 0;
    const pv = pvArr[i]?.value ?? 0;
    const load = loadArr[i]?.value ?? 0;
    const grid = gridArr[i]?.value ?? 0;
    const soc = socArr[i]?.value ?? null;
    const orig = Boolean(
      batArr[i]?.original ||
        pvArr[i]?.original ||
        loadArr[i]?.original ||
        gridArr[i]?.original ||
        socArr[i]?.original
    );

    // Trim future empty placeholder slots using timezone-aware wall-clock comparison;
    // never discard samples Livoltek explicitly marked original=true.
    if (trimToNow && !orig && parsedDt.ts > nowMs + 60_000) continue;

    if (orig || pv > 0 || load > 0 || Math.abs(grid) > 0 || Math.abs(bat) > 0) {
      hasRealData = true;
      if (firstOrigIdx === -1) firstOrigIdx = rawPoints.length;
    }

    pvYield += Math.max(0, pv) * dtHours;
    loadKwh += Math.max(0, load) * dtHours;
    if (grid >= 0) gridImport += grid * dtHours;
    else gridExport += -grid * dtHours;
    if (bat >= 0) batCharge += bat * dtHours;
    else batDischarge += -bat * dtHours;

    const hr = Number(parsedDt.timeLabel.slice(0, 2));
    if (hr >= 0 && hr < 24) {
      hourlyPv[hr] += Math.max(0, pv) * dtHours;
      if (grid >= 0) hourlyImport[hr] += grid * dtHours;
      else hourlyExport[hr] += -grid * dtHours;
    }

    const isMissing = !orig && soc === null && pv === 0 && load === 0 && grid === 0 && bat === 0;
    rawPoints.push({
      orig,
      pt: {
        ts: parsedDt.ts,
        timeLabel: parsedDt.timeLabel,
        pvKw: round(pv, 3) ?? 0,
        loadKw: round(load, 3) ?? 0,
        gridKw: round(grid, 3) ?? 0,
        batteryKw: round(bat, 3) ?? 0,
        socPct: soc !== null && (orig || soc > 0) ? round(soc, 1) : null,
        ...(isMissing ? { missing: true } : {}),
      },
    });
  }

  // Show a clean window starting slightly before the first real sample if data only started mid-day
  const startIdx = firstOrigIdx > 4 ? firstOrigIdx - 2 : 0;
  const points = rawPoints.slice(startIdx).map((x) => x.pt);

  return {
    points,
    energy: {
      hasRealData,
      pvYieldKwh: round(pvYield, 2) ?? 0,
      loadConsumptionKwh: round(loadKwh, 2) ?? 0,
      gridImportKwh: round(gridImport, 2) ?? 0,
      gridExportKwh: round(gridExport, 2) ?? 0,
      batteryChargeKwh: round(batCharge, 2) ?? 0,
      batteryDischargeKwh: round(batDischarge, 2) ?? 0,
      hourlyImportKwh: hourlyImport.map((v) => round(v, 3) ?? 0),
      hourlyExportKwh: hourlyExport.map((v) => round(v, 3) ?? 0),
      hourlyPvKwh: hourlyPv.map((v) => round(v, 3) ?? 0),
    },
  };
}

function firstNonEmpty(obj: Record<string, unknown> | null | undefined, ...keys: string[]): string | null {
  if (!obj) return null;
  for (const key of keys) {
    const val = getField(obj, key);
    if (val !== null && val !== undefined) {
      const s = String(val).trim();
      if (s !== '' && s.toLowerCase() !== 'null' && s !== '--') return s;
    }
  }
  return null;
}

function formatAlarmTime(rec: Record<string, unknown>): string | null {
  const str = firstNonEmpty(rec, 'originTimeString', 'actingTimeString');
  if (str) return str;
  const raw = getField(rec, 'originTime', 'createTime', 'alarmTime');
  const ms = toTimestampMs(raw);
  if (ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
  }
  return null;
}

export const SITE_STATUS_MAP: Record<string, string> = {
  '1': 'All Online',
  '2': 'All Offline',
  '3': 'Partial Offline',
};

export const SITE_TYPE_MAP: Record<string, string> = {
  '1': 'Grid-tied Solar',
  '2': 'Solar + Storage',
  '3': 'EV Charging Hub',
  '4': 'EV Hub + Solar Storage',
};

export const WORK_MODE_MAP: Record<string, string> = {
  '1': 'Back Up',
  '2': 'Self Use',
  '3': 'User Defined',
  '4': 'Command Mode',
};

export const BATTERY_TYPE_MAP: Record<string, string> = {
  '0': 'No battery',
  '1': 'LIVOLTEK LV Li',
  '2': 'Lithium',
  '3': 'Other Li-ion (no BMS)',
  '4': 'LFP15 (no BMS)',
  '5': 'LFP16 (no BMS)',
  '10': 'AGM',
  '11': 'FLD',
  '12': 'USER',
  '13': 'Li2',
  '14': 'Li4',
  '100': 'Lead-acid (AGM/Gel)',
  '101': 'LIVOLTEK',
};

export const PV_STATUS_MAP: Record<string, string> = {
  generating: 'Generating',
  offline: 'Offline',
  idel: 'Idle',
  idle: 'Idle',
};

export const GRID_STATUS_MAP: Record<string, string> = {
  importing: 'Importing',
  exporting: 'Feed-in',
  idel: 'Idle',
  idle: 'Idle',
};

export const LOAD_STATUS_MAP: Record<string, string> = {
  consuming: 'Consuming',
  idel: 'Idle',
  idle: 'Idle',
};

export const ENERGY_STATUS_MAP: Record<string, string> = {
  charging: 'Charging',
  discharging: 'Discharging',
  idel: 'Idle',
  idle: 'Idle',
  importing: 'Charging (Grid)',
};

export const ALARM_TYPE_MAP: Record<string, string> = {
  '0': 'Notice',
  '1': 'Fault',
  notice: 'Notice',
  fault: 'Fault',
};

function toNum(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'string' && val.trim().toLowerCase() === 'unknown') return null;
  const n = Number(typeof val === 'string' ? val.trim() : val);
  return Number.isFinite(n) ? n : null;
}

function round(val: number | null, digits = 2): number | null {
  if (val === null || !Number.isFinite(val)) return null;
  const f = 10 ** digits;
  return Math.round(val * f) / f;
}

export function readUnitNum(
  obj: Record<string, unknown> | null | undefined,
  field: string,
  targetUnit: 'kW' | 'kWh' | 'V' | 'A' | 'Hz' | 'C'
): number | null {
  const num = toNum(getField(obj, field));
  if (num === null) return null;
  const rawUnit = getField(obj, `${field}Unit`);
  const unit = typeof rawUnit === 'string' ? rawUnit.trim().toLowerCase() : '';

  if (targetUnit === 'kW') {
    if (unit === 'w') return num / 1000;
    if (unit === 'mw') return num * 1000;
    return num;
  }
  if (targetUnit === 'kWh') {
    if (unit === 'wh') return num / 1000;
    if (unit === 'mwh') return num * 1000;
    if (unit === 'gwh') return num * 1_000_000;
    return num;
  }
  if (targetUnit === 'V') {
    if (unit === 'mv') return num / 1000;
    if (unit === 'kv') return num * 1000;
    return num;
  }
  if (targetUnit === 'A') {
    if (unit === 'ma') return num / 1000;
    return num;
  }
  return num;
}

function mapLabel(map: Record<string, string>, raw: unknown, fallback = 'Unknown'): string {
  if (raw === null || raw === undefined || String(raw).trim() === '') return fallback;
  const key = String(raw).trim();
  return map[key] ?? map[key.toLowerCase()] ?? key;
}

function toTimestampMs(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (Number.isFinite(num) && num > 0) {
    return num > 1e12 ? num : num * 1000;
  }
  const parsed = Date.parse(String(val));
  return Number.isFinite(parsed) ? parsed : null;
}

export function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Computes YYYY-MM-DD in a specific UTC offset (minutes East of UTC, e.g., +300 for UTC+5).
 * Works identically on UTC runtimes like Cloudflare Workers and local Node hosts.
 */
export function dateKeyWithOffset(ms: number, tzOffsetMin: number): string {
  const shifted = new Date(ms + tzOffsetMin * 60_000);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`;
}

/**
 * Formats HH:MM in a specific UTC offset (minutes East of UTC).
 */
export function formatTimeLabelWithOffset(ms: number, tzOffsetMin: number): string {
  const shifted = new Date(ms + tzOffsetMin * 60_000);
  return `${String(shifted.getUTCHours()).padStart(2, '0')}:${String(shifted.getUTCMinutes()).padStart(2, '0')}`;
}

/**
 * Resolves an explicit offset string ("UTC+5", "GMT+05:30", "+05:00") or IANA timezone
 * ("Asia/Karachi", "America/New_York") into minutes East of UTC at refMs.
 */
export function ianaTimezoneOffsetMin(
  tz: string | null | undefined,
  refMs: number = Date.now()
): number | null {
  if (!tz || typeof tz !== 'string') return null;
  const s = tz.trim();
  if (!s) return null;
  const numMatch = /^(?:UTC|GMT)?\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?$/i.exec(s);
  if (numMatch) {
    const sign = numMatch[1] === '-' ? -1 : 1;
    const h = Number(numMatch[2]);
    const m = Number(numMatch[3] || '0');
    if (h <= 14 && m < 60) return sign * (h * 60 + m);
  }
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: s,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(refMs));
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 'NaN');
    const y = get('year');
    const mo = get('month');
    const d = get('day');
    const h = get('hour') % 24;
    const mi = get('minute');
    const sec = get('second');
    if (!Number.isFinite(y) || !Number.isFinite(mo) || !Number.isFinite(d)) return null;
    const asUtc = Date.UTC(y, mo - 1, d, h, mi, sec);
    return Math.round((asUtc - refMs) / 60_000);
  } catch {
    return null;
  }
}

/**
 * Parses Livoltek's timezone-naive wall-clock datetime ("YYYY-MM-DD HH:MM:SS") into exact
 * UTC epoch milliseconds using tzOffsetMin (minutes East of UTC) while preserving HH:MM.
 */
export function parseWallClockMs(
  dtStr: string,
  tzOffsetMin: number
): { ts: number; timeLabel: string } | null {
  const s = dtStr.trim();
  if (!s) return null;
  // If string already specifies explicit Z or ±HH:MM offset, parse directly
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    const parsed = Date.parse(s.replace(' ', 'T'));
    if (!Number.isFinite(parsed)) return null;
    return { ts: parsed, timeLabel: formatTimeLabelWithOffset(parsed, tzOffsetMin) };
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(s);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const hh = Number(m[4]);
    const mm = Number(m[5]);
    const ss = Number(m[6] || '0');
    const ts = Date.UTC(y, mo - 1, d, hh, mm, ss) - tzOffsetMin * 60_000;
    return { ts, timeLabel: `${m[4]}:${m[5]}` };
  }
  const fallback = Date.parse(s.replace(' ', 'T'));
  if (!Number.isFinite(fallback)) return null;
  return { ts: fallback, timeLabel: formatTimeLabelWithOffset(fallback, tzOffsetMin) };
}

function parseEntryDateKey(rawTs: unknown): string | null {
  if (rawTs === null || rawTs === undefined) return null;
  const num = Number(rawTs);
  if (Number.isFinite(num) && num > 1e8) {
    const d = new Date(num > 1e12 ? num : num * 1000);
    return localDateKey(d);
  }
  const s = String(rawTs).trim();
  const compact = /^(\d{4})(\d{2})(\d{2})/.exec(s);
  if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`;
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  if (iso) return iso[1];
  const parsed = Date.parse(s);
  if (Number.isFinite(parsed)) return localDateKey(new Date(parsed));
  return null;
}

export function formatShortDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatTimeLabel(tsMs: number): string {
  const d = new Date(tsMs);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function getLatestHistoryEntry(
  historyMap: unknown
): Record<string, unknown> | null {
  if (!historyMap || typeof historyMap !== 'object' || Array.isArray(historyMap)) {
    return null;
  }
  let latestTs = -Infinity;
  let latestItem: Record<string, unknown> | null = null;
  for (const [bucketKey, list] of Object.entries(historyMap as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const bucketTs = Number(bucketKey) || 0;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const ts = Number(getField(rec, 'time', 'timestamp')) || bucketTs;
      if (ts >= latestTs) {
        latestTs = ts;
        latestItem = rec;
      }
    }
  }
  return latestItem;
}

export function getLatestHistoryField(historyMap: unknown, fieldName: string): number | null {
  if (!historyMap || typeof historyMap !== 'object' || Array.isArray(historyMap)) {
    return null;
  }
  let latestTs = -Infinity;
  let latestVal: number | null = null;
  for (const [bucketKey, list] of Object.entries(historyMap as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const bucketTs = Number(bucketKey) || 0;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const v = toNum(getField(rec, fieldName));
      if (v === null) continue;
      const ts = Number(getField(rec, 'time', 'timestamp')) || bucketTs;
      if (ts >= latestTs) {
        latestTs = ts;
        latestVal = v;
      }
    }
  }
  return latestVal;
}

export function resolveGridDirection(
  rawStatus: unknown,
  rawPowerKw: number | null
): 'importing' | 'exporting' | 'idle' {
  const s = String(rawStatus ?? '').trim().toLowerCase();
  if (s.includes('export') || s.includes('feed')) return 'exporting';
  if (s.includes('import')) return 'importing';
  if (rawPowerKw !== null) {
    if (rawPowerKw < -0.005) return 'exporting';
    if (rawPowerKw > 0.005) return 'importing';
  }
  return 'idle';
}

export function resolveBatteryDirection(
  rawStatus: unknown,
  rawPowerKw: number | null
): 'charging' | 'discharging' | 'idle' {
  const s = String(rawStatus ?? '').trim().toLowerCase();
  if (s === '-1' || s.includes('discharg')) return 'discharging';
  if (s === '1' || s.includes('charg') || s.includes('import')) return 'charging';
  if (s === '0' || s === 'idel' || s === 'idle') {
    if (rawPowerKw !== null && Math.abs(rawPowerKw) > 0.005) {
      return rawPowerKw > 0 ? 'charging' : 'discharging';
    }
    return 'idle';
  }
  if (rawPowerKw !== null) {
    if (rawPowerKw > 0.005) return 'charging';
    if (rawPowerKw < -0.005) return 'discharging';
  }
  return 'idle';
}

export function resolveBatterySoc(raw: RawLivoltekBundle): number | null {
  const fromStorage = toNum(getField(raw.storage, 'currentSoc', 'current_soc'));
  if (fromStorage !== null) return round(fromStorage, 1);

  const fromPf = toNum(getField(raw.powerFlow, 'energySoc', 'energy_soc'));
  if (fromPf !== null) return round(fromPf, 1);

  const historyMap = getField(raw.storage, 'historyMap');
  const fromHistory = getLatestHistoryField(historyMap, 'energySoc');
  if (fromHistory !== null) return round(fromHistory, 1);

  const fromRealtime = toNum(getField(raw.deviceRealtime, 'batterySoc'));
  if (fromRealtime !== null) return round(fromRealtime, 1);

  return null;
}

export function parsePvStrings(realtime: Record<string, unknown> | null): PvStringMetric[] {
  const result: PvStringMetric[] = [];
  for (let i = 1; i <= 12; i++) {
    const v = readUnitNum(realtime, `p${i}Voltage`, 'V');
    const a = readUnitNum(realtime, `p${i}Current`, 'A');
    const pKw = readUnitNum(realtime, `p${i}Power`, 'kW');
    const powerW = pKw !== null ? Math.round(pKw * 1000) : v !== null && a !== null ? Math.round(v * a) : null;
    const active = (v !== null && v > 1) || (a !== null && a > 0.05) || (powerW !== null && powerW > 5);
    result.push({
      index: i,
      name: `PV${i}`,
      voltageV: round(v, 1),
      currentA: round(a, 2),
      powerW,
      active,
    });
  }
  return result;
}

function parsePowerCurve(hisPowerflow: Record<string, unknown> | null): PowerCurvePoint[] {
  if (!hisPowerflow || typeof hisPowerflow !== 'object') return [];
  const points: PowerCurvePoint[] = [];

  for (const [bucketKey, entries] of Object.entries(hisPowerflow)) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as Record<string, unknown>;
      const ts = toTimestampMs(getField(rec, 'timestamp', 'time') ?? bucketKey);
      if (!ts) continue;

      const pvKw = toNum(getField(rec, 'pvPower')) ?? 0;
      const loadKw = toNum(getField(rec, 'loadPower')) ?? 0;
      const rawGrid = toNum(getField(rec, 'powerGridPower')) ?? 0;
      const gridDir = resolveGridDirection(getField(rec, 'powerGridStatus'), rawGrid);
      const gridKw =
        gridDir === 'exporting' ? -Math.abs(rawGrid) : gridDir === 'importing' ? Math.abs(rawGrid) : 0;
      const rawBat = toNum(getField(rec, 'energyPower')) ?? 0;
      const batDir = resolveBatteryDirection(getField(rec, 'energyStatus'), rawBat);
      const batteryKw =
        batDir === 'charging' ? Math.abs(rawBat) : batDir === 'discharging' ? -Math.abs(rawBat) : 0;
      const socPct = toNum(getField(rec, 'energySoc'));

      points.push({
        ts,
        timeLabel: formatTimeLabel(ts),
        pvKw: round(pvKw, 3) ?? 0,
        loadKw: round(loadKw, 3) ?? 0,
        gridKw: round(gridKw, 3) ?? 0,
        batteryKw: round(batteryKw, 3) ?? 0,
        socPct: round(socPct, 1),
      });
    }
  }

  points.sort((a, b) => a.ts - b.ts);
  const deduped: PowerCurvePoint[] = [];
  for (const pt of points) {
    if (deduped.length > 0 && deduped[deduped.length - 1].ts === pt.ts) {
      deduped[deduped.length - 1] = pt;
    } else {
      deduped.push(pt);
    }
  }
  return deduped;
}

function parseDailyHistory(
  recentSolar: unknown[] | null,
  recentUtility: unknown[] | null
): DailyHistoryPoint[] {
  const byDate = new Map<string, DailyHistoryPoint>();

  if (Array.isArray(recentSolar)) {
    for (const item of recentSolar) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const dateKey = parseEntryDateKey(getField(rec, 'ts', 'date', 'time'));
      if (!dateKey) continue;
      const pv = toNum(getField(rec, 'powerGeneration'));
      const existing = byDate.get(dateKey) ?? {
        date: dateKey,
        label: formatShortDate(dateKey),
        pvYieldKwh: null,
        gridImportKwh: null,
        gridExportKwh: null,
      };
      existing.pvYieldKwh = round(pv, 2);
      byDate.set(dateKey, existing);
    }
  }

  if (Array.isArray(recentUtility)) {
    for (const item of recentUtility) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const dateKey = parseEntryDateKey(getField(rec, 'ts', 'date', 'time'));
      if (!dateKey) continue;
      const imp = toNum(getField(rec, 'positive'));
      const exp = toNum(getField(rec, 'negative', 'negetive'));
      const existing = byDate.get(dateKey) ?? {
        date: dateKey,
        label: formatShortDate(dateKey),
        pvYieldKwh: null,
        gridImportKwh: null,
        gridExportKwh: null,
      };
      existing.gridImportKwh = round(imp, 2);
      existing.gridExportKwh = round(exp, 2);
      byDate.set(dateKey, existing);
    }
  }

  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

function parseAlarmsList(rawRecords: unknown): AlarmRecord[] {
  if (!Array.isArray(rawRecords)) return [];
  return rawRecords.slice(0, 25).map((item) => {
    const rec = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const actionId = getField(rec, 'actionId');
    let status = firstNonEmpty(rec, 'alarmStatus') ?? '—';
    if (actionId === 0 || actionId === '0') status = 'Active';
    else if (actionId === 1 || actionId === '1') status = 'Cleared';
    else if (status === '—') status = firstNonEmpty(rec, 'status') ?? '—';

    return {
      name:
        firstNonEmpty(rec, 'alarmName', 'i18nTarget', 'content', 'describe', 'description') ??
        'Unknown Alarm',
      code: firstNonEmpty(rec, 'alarmCode', 'code') ?? '—',
      type: mapLabel(ALARM_TYPE_MAP, getField(rec, 'alarmType', 'level'), 'Alarm'),
      status,
      time: formatAlarmTime(rec),
      event: firstNonEmpty(rec, 'alarmEvent', 'event', 'i18nRule') ?? '—',
    };
  });
}

function parseAlarms(alarmsRaw: Record<string, unknown> | null): {
  total: number;
  records: AlarmRecord[];
} {
  if (!alarmsRaw) return { total: 0, records: [] };
  const rawRecords = getField(alarmsRaw, 'records', 'list');
  const records = parseAlarmsList(rawRecords);
  const totalRaw = toNum(getField(alarmsRaw, 'total', 'count'));
  return {
    total: totalRaw !== null ? Math.round(totalRaw) : records.length,
    records,
  };
}

export function buildUnconfiguredSnapshot(connection?: Partial<ConnectionState>): DashboardSnapshot {
  return {
    configured: false,
    mode: 'unconfigured',
    connection: {
      status: 'unconfigured',
      lastSuccessAt: null,
      lastAttemptAt: null,
      nextRetryAt: null,
      error: null,
      tokenExpiresAt: null,
      endpointsOk: 0,
      endpointsTotal: 0,
      ...connection,
    },
    site: {
      id: '',
      name: 'Livoltek Open',
      type: 'Solar System',
      status: 'Not Connected',
      pvCapacityKwp: null,
      country: null,
      timezone: null,
      onlineDevices: null,
      hasAlarm: false,
      updatedAt: null,
    },
    device: {
      id: '',
      sn: '',
      model: 'Not Connected',
      manufacturer: 'LIVOLTEK',
      firmware: null,
      bmsVersion: null,
      wifiVersion: null,
      inverterTempC: null,
      busVoltageV: null,
      wifiSignalPct: null,
      runningStatus: 'Offline',
      commStatus: 'Offline',
      workMode: null,
      ratedPowerKw: null,
      updatedAt: null,
    },
    powerFlow: {
      pvKw: 0,
      pvStatus: 'Offline',
      gridKw: 0,
      gridStatus: 'Idle',
      gridDirection: 'idle',
      loadKw: 0,
      loadStatus: 'Idle',
      loadVoltageV: null,
      loadCurrentA: null,
      batteryKw: 0,
      batteryStatus: 'Idle',
      batteryDirection: 'idle',
      batterySoc: null,
      evKw: null,
      evStatus: null,
      timestamp: null,
    },
    energyToday: {
      pvYieldKwh: null,
      loadConsumptionKwh: null,
      gridExportKwh: null,
      gridImportKwh: null,
      batteryChargeKwh: null,
      batteryDischargeKwh: null,
      selfConsumptionPct: null,
      selfSufficiencyPct: null,
    },
    energyTotals: {
      monthKwh: null,
      yearKwh: null,
      lifetimeKwh: null,
      lifetimeLoadKwh: null,
      co2SavedKg: null,
      treesSaved: null,
      coalSavedKg: null,
    },
    battery: {
      socPct: null,
      powerKw: null,
      voltageV: null,
      currentA: null,
      bmsCapacityAh: null,
      estimatedCapacityKwh: null,
      cycleCount: null,
      batteryType: null,
      batterySn: null,
      maxTempC: null,
      minTempC: null,
      cellMaxV: null,
      cellMinV: null,
      timeToFullMin: null,
      timeToEmptyMin: null,
      limits: defaultBatteryLimits(10, false),
    },
    pvStrings: [],
    acGrid: {
      phases: [
        { phase: 'A', voltageV: null, currentA: null },
        { phase: 'B', voltageV: null, currentA: null },
        { phase: 'C', voltageV: null, currentA: null },
      ],
      activePowerKw: null,
      apparentPowerVa: null,
      frequencyHz: null,
    },
    eps: {
      voltageV: null,
      currentA: null,
      frequencyHz: null,
      activePowerKw: null,
      apparentPowerVa: null,
    },
    powerCurve: [],
    dailyHistory: [],
    alarms: { total: 0, records: [] },
  };
}

export function buildDashboardSnapshot(
  raw: RawLivoltekBundle,
  config: AppConfig,
  connection: ConnectionState
): DashboardSnapshot {
  const pf = raw.powerFlow;
  const overview = raw.overview;
  const siteDetails = raw.siteDetails;
  const storage = raw.storage;
  const basic = raw.deviceBasic;
  const devDetails = raw.deviceDetails;
  const realtime = raw.deviceRealtime;
  const social = raw.social;
  const devElec = raw.deviceElectricity;

  const pvKw = round(toNum(getField(pf, 'pvPower')) ?? 0, 3) ?? 0;
  const rawGridKw = toNum(getField(pf, 'powerGridPower')) ?? 0;
  const gridDirection = resolveGridDirection(getField(pf, 'powerGridStatus'), rawGridKw);
  const gridKw = round(Math.abs(rawGridKw), 3) ?? 0;

  const loadKw = round(toNum(getField(pf, 'loadPower')) ?? 0, 3) ?? 0;
  const rawBatKw = toNum(getField(pf, 'energyPower')) ?? 0;
  const batteryDirection = resolveBatteryDirection(getField(pf, 'energyStatus'), rawBatKw);
  const batteryKw = round(Math.abs(rawBatKw), 3) ?? 0;
  const batterySoc = resolveBatterySoc(raw);

  const pvStatusRaw = getField(pf, 'pvStatus');
  const pvStatus = pvStatusRaw
    ? mapLabel(PV_STATUS_MAP, pvStatusRaw)
    : pvKw > 0.01
      ? 'Generating'
      : 'Offline';

  const gridStatus =
    gridDirection === 'exporting'
      ? 'Feed-in'
      : gridDirection === 'importing'
        ? 'Importing'
        : mapLabel(GRID_STATUS_MAP, getField(pf, 'powerGridStatus'), 'Idle');

  const loadStatusRaw = getField(pf, 'loadStatus');
  const loadStatus = loadStatusRaw
    ? mapLabel(LOAD_STATUS_MAP, loadStatusRaw)
    : loadKw > 0.01
      ? 'Consuming'
      : 'Idle';

  const batteryStatus =
    batteryDirection === 'charging'
      ? 'Charging'
      : batteryDirection === 'discharging'
        ? 'Discharging'
        : mapLabel(ENERGY_STATUS_MAP, getField(pf, 'energyStatus'), 'Idle');

  const evKw = round(toNum(getField(pf, 'chargingPilePower')), 3);
  const evStatusRaw = getField(pf, 'chargingPileStatus');
  const evStatus = evStatusRaw ? String(evStatusRaw) : null;

  const dailyHistory = parseDailyHistory(raw.recentSolar, raw.recentUtility);
  const todayKey = localDateKey(new Date());
  const todayHist = dailyHistory.find((d) => d.date === todayKey) ?? null;

  const historyMap = getField(storage, 'historyMap');
  const latestEss = getLatestHistoryEntry(historyMap);

  const pvYieldKwh = round(
    toNum(getField(basic, 'powerGenerationDay')) ??
      toNum(getField(overview, 'eoutDaily')) ??
      todayHist?.pvYieldKwh ??
      null,
    2
  );

  const loadConsumptionKwh = round(toNum(getField(basic, 'loadDay')), 2);
  const gridExportKwh = round(
    toNum(getField(basic, 'negativeDay')) ?? todayHist?.gridExportKwh ?? null,
    2
  );
  const gridImportKwh = round(
    toNum(getField(basic, 'positiveDay')) ?? todayHist?.gridImportKwh ?? null,
    2
  );
  const batteryChargeKwh = round(
    toNum(getField(basic, 'chargeDay')) ?? toNum(getField(latestEss, 'charge')) ?? null,
    2
  );
  const batteryDischargeKwh = round(
    toNum(getField(basic, 'dischargeDay')) ?? toNum(getField(latestEss, 'discharge')) ?? null,
    2
  );

  let selfConsumptionPct: number | null = null;
  if (pvYieldKwh !== null && pvYieldKwh > 0 && gridExportKwh !== null) {
    selfConsumptionPct = round(
      Math.max(0, Math.min(100, ((pvYieldKwh - gridExportKwh) / pvYieldKwh) * 100)),
      0
    );
  }

  let selfSufficiencyPct: number | null = null;
  if (loadConsumptionKwh !== null && loadConsumptionKwh > 0 && gridImportKwh !== null) {
    selfSufficiencyPct = round(
      Math.max(0, Math.min(100, ((loadConsumptionKwh - gridImportKwh) / loadConsumptionKwh) * 100)),
      0
    );
  }

  const batteryVoltageV = round(
    toNum(getField(realtime, 'batteryVoltage')) ?? getLatestHistoryField(historyMap, 'energyVolage'),
    1
  );
  const batteryCurrentA = round(toNum(getField(realtime, 'batteryCurrent')), 2);
  const bmsCapacityAh = round(toNum(getField(storage, 'BMSCapacity')), 1);

  let estimatedCapacityKwh: number | null = null;
  let capacitySource: 'user' | 'portal' | 'bms' | 'none' = 'none';
  if (config.batteryCapacityKwh && config.batteryCapacityKwh > 0) {
    estimatedCapacityKwh = config.batteryCapacityKwh;
    capacitySource = 'user';
  } else if (bmsCapacityAh && batteryVoltageV) {
    estimatedCapacityKwh = round((bmsCapacityAh * batteryVoltageV) / 1000, 2);
    capacitySource = 'bms';
  }

  const reserveSoc = config.batteryReserveSoc ?? 10;
  let timeToFullMin: number | null = null;
  let timeToEmptyMin: number | null = null;
  if (estimatedCapacityKwh && batterySoc !== null && batteryKw >= 0.02) {
    if (batteryDirection === 'charging' && batterySoc < 100) {
      timeToFullMin = Math.round((((100 - batterySoc) / 100) * estimatedCapacityKwh / batteryKw) * 60);
    } else if (batteryDirection === 'discharging' && batterySoc > reserveSoc) {
      timeToEmptyMin = Math.round(
        (((batterySoc - reserveSoc) / 100) * estimatedCapacityKwh / batteryKw) * 60
      );
    }
  }

  const batteryTypeList = getField(storage, 'batteryTypeList');
  let batteryTypeRaw: unknown = getField(storage, 'batteryType');
  if (!batteryTypeRaw && Array.isArray(batteryTypeList) && batteryTypeList.length > 0) {
    const first = batteryTypeList[0] as Record<string, unknown>;
    batteryTypeRaw = getField(first, 'batteryType');
  }

  const phases: AcPhaseMetric[] = [
    {
      phase: 'A',
      voltageV: round(toNum(getField(realtime, 'rVoltage')), 1),
      currentA: round(toNum(getField(realtime, 'rCurrent')), 2),
    },
    {
      phase: 'B',
      voltageV: round(toNum(getField(realtime, 'sVoltage')), 1),
      currentA: round(toNum(getField(realtime, 'sCurrent')), 2),
    },
    {
      phase: 'C',
      voltageV: round(toNum(getField(realtime, 'tVoltage')), 1),
      currentA: round(toNum(getField(realtime, 'tCurrent')), 2),
    },
  ];

  const runningRaw = getField(devDetails, 'runningStatus') ?? getField(basic, 'runningStatus');
  const commRaw = getField(basic, 'communicationStatus');
  const commStatus =
    commRaw === 1 || commRaw === '1'
      ? 'Online'
      : commRaw === 0 || commRaw === '0'
        ? 'Offline'
        : connection.status === 'connected'
          ? 'Online'
          : 'Unknown';

  const alarms = parseAlarms(raw.alarms);
  const hasAlarmFlag = getField(siteDetails, 'hasAlarm');
  const hasAlarm = Boolean(hasAlarmFlag && hasAlarmFlag !== 0 && hasAlarmFlag !== '0') || alarms.total > 0;

  return {
    configured: true,
    mode: 'openapi',
    connection,
    site: {
      id: config.siteId || String(getField(siteDetails, 'powerStationId', 'siteId') ?? ''),
      name:
        String(getField(siteDetails, 'powerStationName', 'name') ?? '') ||
        config.siteName ||
        'Livoltek Site',
      type: mapLabel(SITE_TYPE_MAP, getField(siteDetails, 'powerStationType'), 'Solar System'),
      status: mapLabel(SITE_STATUS_MAP, getField(siteDetails, 'powerStationStatus'), 'Unknown'),
      pvCapacityKwp: round(toNum(getField(siteDetails, 'pvCapacity')), 2),
      country: getField(siteDetails, 'country') ? String(getField(siteDetails, 'country')) : null,
      timezone: getField(siteDetails, 'timezone', 'timeZone')
        ? String(getField(siteDetails, 'timezone', 'timeZone'))
        : null,
      onlineDevices: toNum(getField(overview, 'onlineDevice')),
      hasAlarm,
      updatedAt: toTimestampMs(getField(siteDetails, 'updateTime') ?? getField(overview, 'updateTime')),
    },
    device: {
      id: config.deviceId || String(getField(devDetails, 'id', 'deviceId') ?? ''),
      sn: config.deviceSn || String(getField(devDetails, 'inverterSn', 'sn') ?? ''),
      model:
        String(getField(devDetails, 'productType', 'deviceType') ?? '') ||
        config.deviceModel ||
        'Livoltek Inverter',
      manufacturer: String(getField(devDetails, 'deviceManufacturer') ?? 'LIVOLTEK'),
      firmware: getField(devDetails, 'firmwareVersion')
        ? String(getField(devDetails, 'firmwareVersion'))
        : null,
      bmsVersion: null,
      wifiVersion: null,
      inverterTempC: null,
      busVoltageV: null,
      wifiSignalPct: null,
      runningStatus: mapLabel(RUNNING_STATUS_MAP, runningRaw, 'Unknown'),
      commStatus,
      workMode: getField(devDetails, 'workmode')
        ? mapLabel(WORK_MODE_MAP, getField(devDetails, 'workmode'))
        : null,
      ratedPowerKw: round(toNum(getField(devDetails, 'ratedPower')), 2),
      updatedAt: toTimestampMs(getField(devDetails, 'updateTime') ?? getField(realtime, 'timestamp')),
    },
    powerFlow: {
      pvKw,
      pvStatus,
      gridKw,
      gridStatus,
      gridDirection,
      loadKw,
      loadStatus,
      loadVoltageV: null,
      loadCurrentA: null,
      batteryKw,
      batteryStatus,
      batteryDirection,
      batterySoc,
      evKw,
      evStatus,
      timestamp: toTimestampMs(getField(pf, 'timestamp')),
    },
    energyToday: {
      pvYieldKwh,
      loadConsumptionKwh,
      gridExportKwh,
      gridImportKwh,
      batteryChargeKwh,
      batteryDischargeKwh,
      selfConsumptionPct,
      selfSufficiencyPct,
    },
    energyTotals: {
      monthKwh: round(toNum(getField(overview, 'eoutMonth')), 1),
      yearKwh: round(toNum(getField(overview, 'eoutCurrentYear')), 1),
      lifetimeKwh: round(
        toNum(getField(overview, 'etotalToGrid')) ??
          toNum(getField(devElec, 'pvProduceElectric')) ??
          null,
        1
      ),
      lifetimeLoadKwh: round(toNum(getField(devElec, 'loadCustomerElectric')), 1),
      co2SavedKg: round(toNum(getField(social, 'savingCO2')), 1),
      treesSaved: round(toNum(getField(social, 'savingTree')), 1),
      coalSavedKg: round(toNum(getField(social, 'savingCoal')), 1),
    },
    battery: {
      socPct: batterySoc,
      powerKw: rawBatKw !== null ? round(rawBatKw, 3) : null,
      voltageV: batteryVoltageV,
      currentA: batteryCurrentA,
      bmsCapacityAh,
      estimatedCapacityKwh,
      capacitySource,
      cycleCount: toNum(getField(storage, 'cycleCount')),
      batteryType: batteryTypeRaw ? mapLabel(BATTERY_TYPE_MAP, batteryTypeRaw) : null,
      batterySn: getField(storage, 'batterySn') ? String(getField(storage, 'batterySn')) : null,
      maxTempC: null,
      minTempC: null,
      cellMaxV: null,
      cellMinV: null,
      timeToFullMin,
      timeToEmptyMin,
      limits: defaultBatteryLimits(reserveSoc, false),
    },
    pvStrings: parsePvStrings(realtime),
    acGrid: {
      phases,
      activePowerKw: round(toNum(getField(realtime, 'dwActivePower')), 3),
      apparentPowerVa: round(toNum(getField(realtime, 'dwApparentPower')), 0),
      frequencyHz: round(toNum(getField(realtime, 'girdFrequency', 'gridFrequency')), 2),
    },
    eps: {
      voltageV: round(toNum(getField(realtime, 'epsVoltage')), 1),
      currentA: round(toNum(getField(realtime, 'epsCurrent')), 2),
      frequencyHz: round(toNum(getField(realtime, 'epsFrequency')), 2),
      activePowerKw: null,
      apparentPowerVa: null,
    },
    powerCurve: parsePowerCurve(raw.hisPowerflow),
    dailyHistory,
    alarms,
  };
}

export function buildPortalSnapshot(
  info: Record<string, unknown> | null,
  alarmsRaw: Record<string, unknown>[] | null,
  powerCurve: PowerCurvePoint[],
  dailyHistory: DailyHistoryPoint[],
  config: AppConfig,
  connection: ConnectionState,
  todayIntegrated?: IntegratedPortalEnergy | null,
  deviceParams?: RawDeviceParameters | null
): DashboardSnapshot {
  const pvKw = round(readUnitNum(info, 'pvPower', 'kW') ?? 0, 3) ?? 0;
  const rawGridCandidates = [
    readUnitNum(info, 'girdPower', 'kW'),
    readUnitNum(info, 'smActivePower', 'kW'),
    readUnitNum(info, 'dwActivePower', 'kW'),
  ];
  const rawGridKw =
    rawGridCandidates.find((v) => v !== null && Math.abs(v) > 0.005) ??
    rawGridCandidates.find((v) => v !== null) ??
    0;
  const gridStatusFlag = getField(info, 'smActivePowerStatus');
  let gridDirection: 'importing' | 'exporting' | 'idle' = 'idle';
  if (Math.abs(rawGridKw) <= 0.005) {
    gridDirection = 'idle';
  } else if (rawGridKw < -0.005) {
    gridDirection = 'exporting';
  } else if (gridStatusFlag === '-1' || gridStatusFlag === -1) {
    gridDirection = 'exporting';
  } else {
    gridDirection = 'importing';
  }
  const gridKw = round(Math.abs(rawGridKw), 3) ?? 0;

  const loadKw = round(readUnitNum(info, 'loadActivePower', 'kW') ?? 0, 3) ?? 0;
  const reportedBatKw = readUnitNum(info, 'batteryActivePower', 'kW') ?? readUnitNum(info, 'batteryPower', 'kW') ?? 0;
  const batVEarly = readUnitNum(info, 'batteryVoltage', 'V');
  const batAEarly = readUnitNum(info, 'batteryCurrent', 'A');
  // GF1 sometimes reports batteryActivePower=0 while BMS V×I shows real charging/discharging current
  const usedViFallback =
    Math.abs(reportedBatKw) < 0.005 && batVEarly !== null && batAEarly !== null && Math.abs(batVEarly * batAEarly) >= 20;
  const derivedBatKw = usedViFallback ? (batVEarly! * batAEarly!) / 1000 : reportedBatKw;
  const rawBatKw = derivedBatKw;
  const batteryDirection = resolveBatteryDirection(
    usedViFallback && Math.abs(derivedBatKw) >= 0.02
      ? derivedBatKw > 0
        ? 'charging'
        : 'discharging'
      : getField(info, 'batteryStatus'),
    rawBatKw
  );
  const batteryKw = round(Math.abs(rawBatKw), 3) ?? 0;

  const batterySoc = round(
    toNum(getField(info, 'batteryRestSoc')) ?? toNum(getField(info, 'batterySOC')),
    1
  );

  const pickDaily = (rawVal: number | null, fallback: number | undefined): number | null => {
    if (rawVal !== null && rawVal > 0) return round(rawVal, 2);
    if (todayIntegrated?.hasRealData && fallback !== undefined) return round(fallback, 2);
    return round(rawVal, 2);
  };

  const pvYieldKwh = pickDaily(
    readUnitNum(info, 'pvFieldToday', 'kWh') ?? readUnitNum(info, 'eOutToday', 'kWh'),
    todayIntegrated?.pvYieldKwh
  );
  const loadConsumptionKwh = pickDaily(
    readUnitNum(info, 'loadConsumptionToday', 'kWh') ?? readUnitNum(info, 'loadEUsedToday', 'kWh'),
    todayIntegrated?.loadConsumptionKwh
  );
  const gridExportKwh = pickDaily(
    readUnitNum(info, 'girdExportedToday', 'kWh') ?? readUnitNum(info, 'todayGridCapacity', 'kWh'),
    todayIntegrated?.gridExportKwh
  );
  const gridImportKwh = pickDaily(
    readUnitNum(info, 'girdImportedToday', 'kWh') ?? readUnitNum(info, 'todayPurchase', 'kWh'),
    todayIntegrated?.gridImportKwh
  );
  const batteryChargeKwh = pickDaily(
    readUnitNum(info, 'batteryCDToday', 'kWh'),
    todayIntegrated?.batteryChargeKwh
  );
  const batteryDischargeKwh = pickDaily(
    readUnitNum(info, 'batteryFDToday', 'kWh'),
    todayIntegrated?.batteryDischargeKwh
  );

  let selfConsumptionPct: number | null = null;
  if (pvYieldKwh !== null && pvYieldKwh > 0 && gridExportKwh !== null) {
    selfConsumptionPct = round(
      Math.max(0, Math.min(100, ((pvYieldKwh - gridExportKwh) / pvYieldKwh) * 100)),
      0
    );
  }
  let selfSufficiencyPct: number | null = null;
  if (loadConsumptionKwh !== null && loadConsumptionKwh > 0 && gridImportKwh !== null) {
    selfSufficiencyPct = round(
      Math.max(0, Math.min(100, ((loadConsumptionKwh - gridImportKwh) / loadConsumptionKwh) * 100)),
      0
    );
  }

  const batteryVoltageV = round(readUnitNum(info, 'batteryVoltage', 'V'), 1);
  const batteryCurrentA = round(readUnitNum(info, 'batteryCurrent', 'A'), 2);
  const bmsCapacityAh = round(toNum(getField(info, 'bMSCapacity', 'batteryCapacity')), 1);
  const portalCapKwh = readUnitNum(info, 'batteryCapacityKwh', 'kWh');

  let estimatedCapacityKwh: number | null = null;
  let capacitySource: 'user' | 'portal' | 'bms' | 'none' = 'none';
  if (config.batteryCapacityKwh && config.batteryCapacityKwh > 0) {
    estimatedCapacityKwh = config.batteryCapacityKwh;
    capacitySource = 'user';
  } else if (portalCapKwh && portalCapKwh > 0) {
    estimatedCapacityKwh = round(portalCapKwh, 2);
    capacitySource = 'portal';
  } else if (bmsCapacityAh && batteryVoltageV) {
    estimatedCapacityKwh = round((bmsCapacityAh * batteryVoltageV) / 1000, 2);
    capacitySource = 'bms';
  }

  const singleV = readUnitNum(info, 'girdVoltage', 'V');
  const singleA = readUnitNum(info, 'girdCurrent', 'A');
  const rV = readUnitNum(info, 'rVoltage', 'V');
  const rA = readUnitNum(info, 'rCurrent', 'A');
  const phases: AcPhaseMetric[] = [
    {
      phase: 'A',
      voltageV: round(rV && rV > 0 ? rV : singleV, 1),
      currentA: round(rA && rA > 0 ? rA : singleA, 2),
    },
    {
      phase: 'B',
      voltageV: round(readUnitNum(info, 'sVoltage', 'V'), 1),
      currentA: round(readUnitNum(info, 'sCurrent', 'A'), 2),
    },
    {
      phase: 'C',
      voltageV: round(readUnitNum(info, 'tVoltage', 'V'), 1),
      currentA: round(readUnitNum(info, 'tCurrent', 'A'), 2),
    },
  ];

  const updateTimeMs = toTimestampMs(getField(info, 'updateTime'));
  const isFresh = updateTimeMs !== null ? Date.now() - updateTimeMs < 15 * 60_000 : false;
  const commStatus = info
    ? isFresh
      ? 'Online'
      : updateTimeMs
        ? 'Stale'
        : 'Online'
    : connection.status === 'connected'
      ? 'Online'
      : 'Offline';

  const epsVoltageV = round(readUnitNum(info, 'epsVoltage', 'V'), 1);
  const epsActivePowerKw = round(
    readUnitNum(info, 'epsActivePower', 'kW') ?? readUnitNum(info, 'epsPower', 'kW'),
    3
  );
  const epsApparentPowerVa = round(
    (() => {
      const v = readUnitNum(info, 'epsApparentPower', 'kW');
      return v !== null && v > 0 ? v * 1000 : null;
    })(),
    0
  );

  // Pick first positive frequency when grid voltage is live (fixes GF1 reporting girdFrequency=0 while acFrequency=50.12)
  const rawGridFreqCandidates = [
    readUnitNum(info, 'girdFrequency', 'Hz'),
    readUnitNum(info, 'acFrequency', 'Hz'),
    readUnitNum(info, 'dwFrequency', 'Hz'),
    readUnitNum(info, 'rFrequency', 'Hz'),
  ];
  const positiveGridFreq = rawGridFreqCandidates.find((f) => f !== null && f > 0) ?? null;
  const resolvedGridFreq =
    positiveGridFreq !== null
      ? positiveGridFreq
      : rawGridFreqCandidates.find((f) => f !== null) ?? null;

  // Avoid showing 0 VA when the inverter omits apparent power on mains
  const gridApparentVaRaw = (() => {
    const v =
      readUnitNum(info, 'dwApparentPower', 'kW') ??
      readUnitNum(info, 'acAppearentPower', 'kW');
    if (v === null || v <= 0) return null;
    return v * 1000;
  })();

  const loadVoltageV = round(readUnitNum(info, 'loadVoltage', 'V'), 1);
  const loadCurrentA = round(readUnitNum(info, 'loadCurrent', 'A'), 2);
  const pvStatus =
    pvKw >= 0.015 ? 'Generating' : pvKw > 0 ? 'Residual' : 'Idle';

  const alarms = parseAlarmsList(alarmsRaw);
  const runningStatus = info
    ? mapPortalWorkStatus(
        getField(info, 'workStatus'),
        phases[0].voltageV,
        epsVoltageV,
        epsActivePowerKw,
        isFresh || !updateTimeMs
      )
    : 'Unknown';

  const isOffGrid = runningStatus.toLowerCase().includes('off-grid');
  const batteryLimits = parseBatteryLimits(deviceParams, config.batteryReserveSoc ?? 10, isOffGrid);
  const reserveSoc = batteryLimits.activeCutoffSocPct;
  let timeToFullMin: number | null = null;
  let timeToEmptyMin: number | null = null;
  if (estimatedCapacityKwh && batterySoc !== null && batteryKw >= 0.02) {
    if (batteryDirection === 'charging' && batterySoc < 100) {
      timeToFullMin = Math.round((((100 - batterySoc) / 100) * estimatedCapacityKwh / batteryKw) * 60);
    } else if (batteryDirection === 'discharging' && batterySoc > reserveSoc) {
      timeToEmptyMin = Math.round(
        (((batterySoc - reserveSoc) / 100) * estimatedCapacityKwh / batteryKw) * 60
      );
    }
  }

  const rawMaxTemp = readUnitNum(info, 'batteryMaxTemperature', 'C');
  const rawMinTemp = readUnitNum(info, 'batteryMinTemperature', 'C');
  const cellMaxV = round(readUnitNum(info, 'vCellMax', 'V'), 3);
  const cellMinV = round(readUnitNum(info, 'vCellMin', 'V'), 3);
  const hasRealBatTemp =
    (rawMaxTemp !== null && rawMaxTemp !== 0) ||
    (rawMinTemp !== null && rawMinTemp !== 0) ||
    cellMaxV !== null ||
    cellMinV !== null;

  const historyPvSum = round(
    dailyHistory.reduce((sum, d) => sum + (d.pvYieldKwh ?? 0), 0),
    1
  );
  const rawMonthKwh = readUnitNum(info, 'pvFieldMonth', 'kWh') ?? readUnitNum(info, 'eOutMonth', 'kWh');
  const rawTotalKwh = readUnitNum(info, 'pvFieldTotal', 'kWh') ?? readUnitNum(info, 'eOutTotal', 'kWh');

  const rawBatteryType = getField(info, 'batteryType');
  const rawEvPower = readUnitNum(info, 'evPower', 'kW');

  return {
    configured: true,
    mode: 'portal',
    connection,
    site: {
      id: config.portalStationId || String(getField(info, 'stationId') ?? config.siteId ?? ''),
      name: config.siteName || firstNonEmpty(info, 'stationName', 'powerStationName') || 'My Livoltek Inverter',
      type: batterySoc !== null || (estimatedCapacityKwh ?? 0) > 0 ? 'Solar + Storage' : 'Grid-tied Solar',
      status: commStatus === 'Online' ? 'All Online' : commStatus,
      // capacityLevelDouble is the INVERTER rated kW, NOT installed PV array kWp
      pvCapacityKwp: null,
      country: firstNonEmpty(info, 'countryName'),
      timezone: firstNonEmpty(info, 'timezone'),
      onlineDevices: commStatus === 'Online' ? 1 : 0,
      hasAlarm: alarms.length > 0,
      updatedAt: updateTimeMs,
    },
    device: {
      id: config.portalDeviceId || String(getField(info, 'id') ?? ''),
      sn: config.deviceSn || firstNonEmpty(info, 'inverterSn', 'name') || '',
      model: firstNonEmpty(info, 'productTypeName') || config.deviceModel || 'Livoltek Inverter',
      manufacturer: 'LIVOLTEK',
      firmware: firstNonEmpty(info, 'armVersion', 'masterDSPVersion', 'slaverDSPVersion'),
      bmsVersion: firstNonEmpty(info, 'bMSVersion'),
      wifiVersion: firstNonEmpty(info, 'wifiVersion'),
      inverterTempC: round(readUnitNum(info, 'temperature', 'C'), 1),
      busVoltageV: round(readUnitNum(info, 'busVoltage', 'V'), 1),
      wifiSignalPct: round(toNum(getField(info, 'intensity')), 0),
      runningStatus,
      commStatus,
      workMode: getField(info, 'workMode') ? mapLabel(WORK_MODE_MAP, getField(info, 'workMode')) : null,
      ratedPowerKw: round(toNum(getField(info, 'capacityLevelDouble', 'powerLevel')), 2),
      updatedAt: updateTimeMs,
    },
    powerFlow: {
      pvKw,
      pvStatus,
      gridKw,
      gridStatus:
        gridDirection === 'exporting'
          ? 'Feed-in'
          : gridDirection === 'importing'
            ? 'Importing'
            : 'Idle',
      gridDirection,
      loadKw,
      loadStatus: loadKw > 0.005 ? 'Consuming' : (epsApparentPowerVa ?? 0) > 10 ? 'Bypass / Standby' : 'Idle',
      loadVoltageV,
      loadCurrentA,
      batteryKw,
      batteryStatus:
        batteryDirection === 'charging'
          ? 'Charging'
          : batteryDirection === 'discharging'
            ? 'Discharging'
            : 'Idle',
      batteryDirection,
      batterySoc,
      evKw: rawEvPower !== null ? round(rawEvPower, 3) : null,
      evStatus: firstNonEmpty(info, 'evChargeStatus'),
      timestamp: updateTimeMs,
    },
    energyToday: {
      pvYieldKwh,
      loadConsumptionKwh,
      gridExportKwh,
      gridImportKwh,
      batteryChargeKwh,
      batteryDischargeKwh,
      selfConsumptionPct,
      selfSufficiencyPct,
    },
    energyTotals: {
      monthKwh: round(rawMonthKwh && rawMonthKwh > 0 ? rawMonthKwh : historyPvSum && historyPvSum > 0 ? historyPvSum : rawMonthKwh, 1),
      yearKwh: round(readUnitNum(info, 'eOutYear', 'kWh'), 1),
      lifetimeKwh: round(rawTotalKwh && rawTotalKwh > 0 ? rawTotalKwh : historyPvSum && historyPvSum > 0 ? historyPvSum : rawTotalKwh, 1),
      lifetimeLoadKwh: round(
        readUnitNum(info, 'loadConsumptionTotal', 'kWh') ?? readUnitNum(info, 'loadEUsedTotal', 'kWh'),
        1
      ),
      co2SavedKg: null,
      treesSaved: null,
      coalSavedKg: null,
    },
    battery: {
      socPct: batterySoc,
      powerKw: round(rawBatKw, 3),
      powerSource: usedViFallback ? 'vi_calc' : 'inverter',
      voltageV: batteryVoltageV,
      currentA: batteryCurrentA,
      bmsCapacityAh,
      estimatedCapacityKwh,
      capacitySource,
      cycleCount: null,
      batteryType: rawBatteryType !== undefined && rawBatteryType !== null
        ? mapLabel(BATTERY_TYPE_MAP, rawBatteryType)
        : null,
      batterySn: firstNonEmpty(info, 'battery1Sn'),
      maxTempC: hasRealBatTemp ? round(rawMaxTemp, 1) : null,
      minTempC: hasRealBatTemp ? round(rawMinTemp, 1) : null,
      cellMaxV,
      cellMinV,
      timeToFullMin,
      timeToEmptyMin,
      limits: batteryLimits,
    },
    pvStrings: parsePvStrings(info),
    acGrid: {
      phases,
      activePowerKw: round(
        readUnitNum(info, 'dwActivePower', 'kW') ?? readUnitNum(info, 'acPower', 'kW'),
        3
      ),
      apparentPowerVa: round(gridApparentVaRaw, 0),
      frequencyHz: round(resolvedGridFreq, 2),
    },
    eps: {
      voltageV: epsVoltageV,
      currentA: round(readUnitNum(info, 'epsCurrent', 'A'), 2),
      frequencyHz: round(readUnitNum(info, 'ePSFrequency', 'Hz'), 2),
      activePowerKw: epsActivePowerKw,
      apparentPowerVa: epsApparentPowerVa,
    },
    powerCurve,
    dailyHistory,
    alarms: {
      total: alarms.length,
      records: alarms,
    },
  };
}
