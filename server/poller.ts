import fs from 'node:fs';
import path from 'node:path';
import { AlertEngine } from './alertEngine';
import { saveConfig } from './configStore';
import { HistoryStore } from './historyStore';
import { LivoltekClient, resolveServerUrl } from './livoltekClient';
import {
  buildDashboardSnapshot,
  buildPortalSnapshot,
  buildUnconfiguredSnapshot,
  formatShortDate,
  formatTimeLabel,
  localDateKey,
  parsePortalDaySample,
  type IntegratedPortalEnergy,
  type RawDeviceParameters,
} from './normalizer';
import { LivoltekPortalClient, resolvePortalUrl } from './portalClient';
import type {
  AlertEvent,
  AppConfig,
  ConnectionState,
  DailyHistoryPoint,
  DashboardSnapshot,
  OutageEvent,
  PowerCurvePoint,
  RawLivoltekBundle,
  StorageStats,
  WeatherSnapshot,
} from './types';
import { WeatherService } from './weatherService';

const BACKOFF_MS = [15_000, 30_000, 60_000, 120_000];
const SLOW_REFRESH_MS = 5 * 60_000;
const DAY_SAMPLE_REFRESH_MS = 2 * 60_000;
const WEEK_SAMPLE_REFRESH_MS = 30 * 60_000;
const DATA_DIR = path.resolve(process.cwd(), 'data');
const PORTAL_HISTORY_PATH = path.join(DATA_DIR, 'portal-history.json');

interface PortalHistoryStore {
  deviceId: string;
  date: string;
  powerCurve: PowerCurvePoint[];
  dailyHistory: DailyHistoryPoint[];
}

function emptyBundle(): RawLivoltekBundle {
  return {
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
}

function emptyHistory(deviceId: string): PortalHistoryStore {
  return {
    deviceId,
    date: localDateKey(new Date()),
    powerCurve: [],
    dailyHistory: [],
  };
}

export class LivoltekPoller {
  private config: AppConfig;
  private openApiClient: LivoltekClient | null = null;
  private portalClient: LivoltekPortalClient | null = null;
  private historyStore = new HistoryStore();
  private alertEngine = new AlertEngine();
  private weatherService = new WeatherService();

  private raw: RawLivoltekBundle = emptyBundle();
  private portalInfo: Record<string, unknown> | null = null;
  private portalAlarms: Record<string, unknown>[] | null = null;
  private portalParams: RawDeviceParameters | null = null;
  private portalTodayIntegrated: IntegratedPortalEnergy | null = null;
  private portalHistory: PortalHistoryStore = emptyHistory('');

  private timer: NodeJS.Timeout | null = null;
  private isPolling = false;
  private lastSlowPollAt = 0;
  private lastDaySampleAt = 0;
  private lastWeekSampleAt = 0;
  private yesterdayCache: { date: string; fetchedAt: number; points: PowerCurvePoint[]; daily: DailyHistoryPoint | null } | null = null;
  private consecutiveFailures = 0;
  private lastSlowEndpointsOk = 0;
  private lastSlowEndpointsTotal = 0;
  private connection: ConnectionState;
  private listeners = new Set<(snapshot: DashboardSnapshot) => void>();

  constructor(initialConfig: AppConfig) {
    this.config = initialConfig;
    this.connection = this.createInitialConnectionState(initialConfig);
    this.setupClients();
    this.loadPortalHistory();
    const devId = this.activeDeviceKey();
    if (devId) {
      this.alertEngine.seedFromHistory(
        this.historyStore.getAlerts(devId, 50),
        null,
        this.config.alerts.lowBatteryPct
      );
    }
    if (this.hasActiveClient()) {
      this.scheduleNext(100);
    }
  }

  subscribe(listener: (snapshot: DashboardSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitSnapshot(): void {
    if (this.listeners.size === 0) return;
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch {
        // Ignore broken client callbacks
      }
    }
  }

  private hasActiveClient(): boolean {
    return Boolean(this.config.configured && (this.portalClient || this.openApiClient));
  }

  private createInitialConnectionState(cfg: AppConfig): ConnectionState {
    return {
      status: cfg.configured ? 'disconnected' : 'unconfigured',
      lastSuccessAt: null,
      lastAttemptAt: null,
      nextRetryAt: null,
      error: null,
      tokenExpiresAt: null,
      endpointsOk: 0,
      endpointsTotal: 0,
    };
  }

  private setupClients(): void {
    this.openApiClient = null;
    this.portalClient = null;
    if (!this.config.configured) return;

    if (this.config.authMode === 'portal') {
      if (this.config.portalAccount && this.config.portalPasswordMd5 && this.config.portalDeviceId) {
        this.portalClient = new LivoltekPortalClient({
          baseUrl: resolvePortalUrl(this.config.serverRegion, this.config.customServerUrl),
          account: this.config.portalAccount,
          accountType: this.config.portalAccountType,
          passwordMd5: this.config.portalPasswordMd5,
        });
      }
      return;
    }

    if (this.config.secuid && this.config.key && this.config.userToken && this.config.siteId) {
      this.openApiClient = new LivoltekClient({
        baseUrl: resolveServerUrl(this.config.serverRegion, this.config.customServerUrl),
        secuid: this.config.secuid,
        key: this.config.key,
        userToken: this.config.userToken,
      });
    }
  }

  private activeDeviceKey(): string {
    return this.config.portalDeviceId || this.config.deviceId || this.config.deviceSn || '';
  }

  private loadPortalHistory(): void {
    const devId = this.config.portalDeviceId || '';
    if (!devId) {
      this.portalHistory = emptyHistory('');
      return;
    }
    const today = localDateKey(new Date());
    try {
      if (fs.existsSync(PORTAL_HISTORY_PATH)) {
        const parsed = JSON.parse(fs.readFileSync(PORTAL_HISTORY_PATH, 'utf8')) as PortalHistoryStore;
        if (parsed.deviceId === devId) {
          this.portalHistory = {
            deviceId: devId,
            date: today,
            powerCurve: parsed.date === today && Array.isArray(parsed.powerCurve) ? parsed.powerCurve : [],
            dailyHistory: Array.isArray(parsed.dailyHistory) ? parsed.dailyHistory.slice(-365) : [],
          };
          // One-time seed migration into SQLite store (never deletes existing JSON history)
          if (this.portalHistory.powerCurve.length > 0) {
            this.historyStore.upsertPowerSamplesBatch(devId, this.portalHistory.powerCurve);
          }
          for (const d of this.portalHistory.dailyHistory) {
            this.historyStore.upsertDailyEnergy(devId, d);
          }
        } else {
          this.portalHistory = emptyHistory(devId);
        }
      } else {
        this.portalHistory = emptyHistory(devId);
      }
    } catch {
      this.portalHistory = emptyHistory(devId);
    }

    // Hydrate multi-day history and today's curve from SQLite if richer
    const sqlDaily = this.historyStore.getDailyHistory(devId, 365);
    if (sqlDaily.length > this.portalHistory.dailyHistory.length) {
      this.portalHistory.dailyHistory = sqlDaily;
    }
    const sqlToday = this.historyStore.getPowerCurveForDate(devId, today);
    if (sqlToday.length > this.portalHistory.powerCurve.length) {
      this.portalHistory.powerCurve = sqlToday;
    }
  }

  private savePortalHistory(): void {
    try {
      if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(PORTAL_HISTORY_PATH, JSON.stringify(this.portalHistory), 'utf8');
    } catch {
      // Non-fatal
    }
  }

  private upsertDailyHistory(entry: DailyHistoryPoint): void {
    const idx = this.portalHistory.dailyHistory.findIndex((d) => d.date === entry.date);
    if (idx >= 0) {
      this.portalHistory.dailyHistory[idx] = entry;
    } else {
      this.portalHistory.dailyHistory.push(entry);
    }
    this.portalHistory.dailyHistory.sort((a, b) => a.date.localeCompare(b.date));
    if (this.portalHistory.dailyHistory.length > 365) {
      this.portalHistory.dailyHistory.splice(0, this.portalHistory.dailyHistory.length - 365);
    }
    const devId = this.activeDeviceKey();
    if (devId) this.historyStore.upsertDailyEnergy(devId, entry);
  }

  private recordPortalLivePoint(snap: DashboardSnapshot): void {
    const devId = this.config.portalDeviceId;
    if (!devId) return;

    const now = new Date();
    const today = localDateKey(now);
    if (this.portalHistory.date !== today) {
      this.portalHistory.date = today;
      this.portalHistory.powerCurve = [];
    }

    const ts = snap.powerFlow.timestamp || now.getTime();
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

    const pt: PowerCurvePoint = {
      ts,
      timeLabel: formatTimeLabel(ts),
      pvKw: snap.powerFlow.pvKw,
      loadKw: snap.powerFlow.loadKw,
      gridKw: signedGrid,
      batteryKw: signedBat,
      socPct: snap.powerFlow.batterySoc,
    };

    const curve = this.portalHistory.powerCurve;
    if (curve.length === 0 || ts > curve[curve.length - 1].ts + 20_000) {
      curve.push(pt);
      if (curve.length > 1500) curve.splice(0, curve.length - 1500);
    } else if (ts >= curve[curve.length - 1].ts) {
      curve[curve.length - 1] = pt;
    }

    this.upsertDailyHistory({
      date: today,
      label: formatShortDate(today),
      pvYieldKwh: snap.energyToday.pvYieldKwh,
      gridImportKwh: snap.energyToday.gridImportKwh,
      gridExportKwh: snap.energyToday.gridExportKwh,
    });

    this.historyStore.upsertPowerSample(devId, pt);
    this.savePortalHistory();
  }

  private async postSnapshotSideEffects(snap: DashboardSnapshot, nowMs: number): Promise<void> {
    const devId = this.activeDeviceKey();
    if (!devId) return;

    const isOffGrid = snap.device.runningStatus.toLowerCase().includes('off-grid');
    const outage = this.historyStore.recordOutageState(
      devId,
      nowMs,
      isOffGrid,
      snap.battery.socPct,
      snap.powerFlow.loadKw
    );

    try {
      const alerts = await this.alertEngine.evaluate(
        snap,
        this.config.alerts,
        outage.transitioned,
        nowMs
      );
      for (const a of alerts) {
        this.historyStore.recordAlert(devId, a);
      }
      const digest = await this.alertEngine.maybeSendDailyDigest(
        { ...snap, outages: this.historyStore.getOutages(devId, 40) },
        this.config.alerts,
        nowMs
      );
      if (digest) {
        this.historyStore.recordAlert(devId, digest);
      }
    } catch {
      // Non-fatal
    }

    if (this.config.weather.enabled) {
      void this.weatherService.getWeather(this.config.weather, nowMs);
    }
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private scheduleNext(delayMs: number): void {
    this.clearTimer();
    if (!this.hasActiveClient() || delayMs <= 0) {
      this.connection.nextRetryAt = null;
      return;
    }
    this.connection.nextRetryAt = Date.now() + delayMs;
    this.timer = setTimeout(() => {
      void this.poll(false);
    }, delayMs);
    this.timer.unref?.();
  }

  async reconfigure(newConfig: AppConfig): Promise<void> {
    this.clearTimer();
    const prevKey = this.activeDeviceKey();
    this.config = newConfig;
    this.weatherService.invalidate();
    if (prevKey !== this.activeDeviceKey()) {
      this.alertEngine.reset();
    }
    this.raw = emptyBundle();
    this.portalInfo = null;
    this.portalAlarms = null;
    this.portalParams = null;
    this.portalTodayIntegrated = null;
    this.lastSlowPollAt = 0;
    this.lastDaySampleAt = 0;
    this.lastWeekSampleAt = 0;
    this.consecutiveFailures = 0;
    this.connection = this.createInitialConnectionState(newConfig);
    this.setupClients();
    this.loadPortalHistory();

    if (this.hasActiveClient()) {
      await this.poll(true);
    } else {
      this.emitSnapshot();
    }
  }

  async forceRefresh(): Promise<DashboardSnapshot> {
    if (!this.hasActiveClient()) {
      return this.getSnapshot();
    }
    await this.poll(true);
    return this.getSnapshot();
  }

  getSnapshot(): DashboardSnapshot {
    if (!this.config.configured) {
      return buildUnconfiguredSnapshot(this.connection);
    }
    const devId = this.activeDeviceKey();
    const base =
      this.config.authMode === 'portal'
        ? buildPortalSnapshot(
            this.portalInfo,
            this.portalAlarms,
            this.portalHistory.powerCurve,
            this.portalHistory.dailyHistory,
            this.config,
            { ...this.connection },
            this.portalTodayIntegrated,
            this.portalParams
          )
        : buildDashboardSnapshot(this.raw, this.config, { ...this.connection });

    return {
      ...base,
      outages: this.historyStore.getOutages(devId, 30),
      recentAlerts: this.historyStore.getAlerts(devId, 30),
      weather: this.config.weather.enabled ? this.weatherService.getCached() : null,
      storage: this.historyStore.getStats(devId),
    };
  }

  getOutages(): OutageEvent[] {
    return this.historyStore.getOutages(this.activeDeviceKey(), 100);
  }

  getAlerts(): AlertEvent[] {
    return this.historyStore.getAlerts(this.activeDeviceKey(), 100);
  }

  clearAlerts(): number {
    const cleared = this.historyStore.clearAlerts(this.activeDeviceKey());
    this.emitSnapshot();
    return cleared;
  }

  getStorageStats(): StorageStats {
    return this.historyStore.getStats(this.activeDeviceKey());
  }

  async sendTestAlert(): Promise<AlertEvent> {
    const snap = this.getSnapshot();
    const ev = await this.alertEngine.sendTest(this.config.alerts, snap.site.name);
    const devId = this.activeDeviceKey();
    if (devId) this.historyStore.recordAlert(devId, ev);
    this.emitSnapshot();
    return ev;
  }

  getWeather(): WeatherSnapshot | null {
    return this.config.weather.enabled ? this.weatherService.getCached() : null;
  }

  private async poll(forceSlow: boolean): Promise<void> {
    if (!this.hasActiveClient() || this.isPolling) return;
    if (this.portalClient) {
      await this.pollPortal(forceSlow);
    } else if (this.openApiClient) {
      await this.pollOpenApi(forceSlow);
    }
  }

  private async pollPortal(forceSlow: boolean): Promise<void> {
    if (!this.portalClient) return;
    this.isPolling = true;
    const now = Date.now();
    const todayStr = localDateKey(new Date(now));
    this.connection.lastAttemptAt = now;

    const includeSlow = forceSlow || now - this.lastSlowPollAt >= SLOW_REFRESH_MS;
    const includeDaySample = forceSlow || now - this.lastDaySampleAt >= DAY_SAMPLE_REFRESH_MS;
    const includeWeekSample = forceSlow || now - this.lastWeekSampleAt >= WEEK_SAMPLE_REFRESH_MS;

    const tasks: Array<{ key: 'info' | 'alarms' | 'daySample' | 'params'; promise: Promise<unknown> }> = [
      {
        key: 'info',
        promise: this.portalClient.getEnergyStorageInfo(
          this.config.portalDeviceId,
          this.config.portalTemplateId
        ),
      },
    ];

    let stationId = this.config.portalStationId || this.config.siteId;

    if (includeSlow && this.config.portalDeviceId) {
      tasks.push({
        key: 'params',
        promise: this.portalClient.getDeviceParameters(
          this.config.portalDeviceId,
          this.config.deviceSn
        ),
      });
    }

    if (includeSlow && this.config.deviceSn) {
      tasks.push({
        key: 'alarms',
        promise: this.portalClient.getAlarms(stationId, this.config.deviceSn, 7),
      });
    }

    if (includeDaySample && stationId) {
      tasks.push({
        key: 'daySample',
        promise: this.portalClient.getStationDaySample(stationId, todayStr),
      });
    }

    let okCount = 0;
    const errors: string[] = [];
    const settled = await Promise.allSettled(tasks.map((t) => t.promise));

    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i];
      const r = settled[i];
      if (r.status === 'fulfilled') {
        okCount++;
        if (t.key === 'info' && r.value && typeof r.value === 'object') {
          this.portalInfo = r.value as Record<string, unknown>;
          // Auto-backfill stationId from energyStorageInfo if missing
          const infoStationId = this.portalInfo.stationId;
          if (!stationId && infoStationId !== undefined && infoStationId !== null && String(infoStationId) !== '') {
            stationId = String(infoStationId);
            this.config = saveConfig({ portalStationId: stationId, siteId: stationId });
          }
        } else if (t.key === 'alarms' && Array.isArray(r.value)) {
          this.portalAlarms = r.value as Record<string, unknown>[];
        } else if (t.key === 'params' && r.value && typeof r.value === 'object') {
          this.portalParams = r.value as RawDeviceParameters;
        } else if (t.key === 'daySample' && Array.isArray(r.value)) {
          const parsed = parsePortalDaySample(r.value, now, true);
          if (parsed.energy.hasRealData && parsed.points.length > 0) {
            this.portalHistory.date = todayStr;
            this.portalHistory.powerCurve = parsed.points;
            this.portalTodayIntegrated = parsed.energy;
            if (this.config.portalDeviceId) {
              this.historyStore.upsertPowerSamplesBatch(this.config.portalDeviceId, parsed.points);
            }
          }
          this.lastDaySampleAt = now;
        }
      } else {
        const msg = r.reason instanceof Error ? r.reason.message : String(r.reason);
        errors.push(`${t.key}: ${msg}`);
      }
    }

    // If stationId was just auto-discovered and we haven't fetched daySample yet, fetch it immediately
    if (stationId && this.lastDaySampleAt === 0) {
      try {
        const daySeries = await this.portalClient.getStationDaySample(stationId, todayStr);
        const parsed = parsePortalDaySample(daySeries, Date.now(), true);
        if (parsed.energy.hasRealData && parsed.points.length > 0) {
          this.portalHistory.date = todayStr;
          this.portalHistory.powerCurve = parsed.points;
          this.portalTodayIntegrated = parsed.energy;
        }
        this.lastDaySampleAt = now;
      } catch {
        // Retry on next cycle
      }
    }

    // Fetch previous 6 days once every 30 min so daily chart shows real multi-day history when available
    if (stationId && includeWeekSample && okCount > 0) {
      const prevDays: string[] = [];
      for (let d = 6; d >= 1; d--) {
        const dt = new Date(now - d * 86_400_000);
        prevDays.push(localDateKey(dt));
      }
      const weekSettled = await Promise.allSettled(
        prevDays.map((ds) => this.portalClient!.getStationDaySample(stationId, ds))
      );
      for (let i = 0; i < prevDays.length; i++) {
        const wr = weekSettled[i];
        if (wr.status === 'fulfilled' && Array.isArray(wr.value)) {
          const parsed = parsePortalDaySample(wr.value, now, false);
          if (parsed.energy.hasRealData) {
            this.upsertDailyHistory({
              date: prevDays[i],
              label: formatShortDate(prevDays[i]),
              pvYieldKwh: parsed.energy.pvYieldKwh,
              gridImportKwh: parsed.energy.gridImportKwh,
              gridExportKwh: parsed.energy.gridExportKwh,
            });
          }
        }
      }
      this.lastWeekSampleAt = now;
      this.savePortalHistory();
    }

    if (includeSlow) {
      this.lastSlowEndpointsOk = okCount;
      this.lastSlowEndpointsTotal = tasks.length;
    }
    // Always surface the richest endpoint health count (slow poll covers info+params+alarms+daySample)
    if (!includeSlow && this.lastSlowEndpointsTotal > tasks.length && okCount === tasks.length) {
      this.connection.endpointsOk = this.lastSlowEndpointsOk;
      this.connection.endpointsTotal = this.lastSlowEndpointsTotal;
    } else {
      this.connection.endpointsOk = okCount;
      this.connection.endpointsTotal = tasks.length;
    }
    this.connection.tokenExpiresAt = this.portalClient.tokenExpiresAt;

    if (okCount > 0) {
      if (includeSlow) this.lastSlowPollAt = now;
      this.consecutiveFailures = 0;
      this.connection.lastSuccessAt = Date.now();
      this.connection.error = errors.length > 0 ? errors[0] : null;
      this.connection.status = okCount === tasks.length ? 'connected' : 'degraded';
      if (this.portalInfo) {
        const snap = buildPortalSnapshot(
          this.portalInfo,
          this.portalAlarms,
          this.portalHistory.powerCurve,
          this.portalHistory.dailyHistory,
          this.config,
          { ...this.connection },
          this.portalTodayIntegrated,
          this.portalParams
        );
        this.recordPortalLivePoint(snap);
        await this.postSnapshotSideEffects(snap, Date.now());
      }
      this.scheduleNext(this.config.pollIntervalSec * 1000);
    } else {
      this.consecutiveFailures++;
      this.connection.error = errors[0] ?? 'Portal polling failed';
      this.connection.status = this.connection.lastSuccessAt ? 'degraded' : 'disconnected';
      const backoff = BACKOFF_MS[Math.min(this.consecutiveFailures - 1, BACKOFF_MS.length - 1)];
      this.scheduleNext(backoff);
    }

    this.isPolling = false;
    this.emitSnapshot();
  }

  private async pollOpenApi(forceSlow: boolean): Promise<void> {
    if (!this.openApiClient) return;
    this.isPolling = true;
    const now = Date.now();
    this.connection.lastAttemptAt = now;

    const siteId = this.config.siteId;
    const sn = this.config.deviceSn;
    const deviceId = this.config.deviceId;
    const includeSlow = forceSlow || now - this.lastSlowPollAt >= SLOW_REFRESH_MS;

    const tasks: Array<{ key: keyof RawLivoltekBundle; promise: Promise<unknown> }> = [
      { key: 'powerFlow', promise: this.openApiClient.getCurrentPowerFlow(siteId) },
      { key: 'overview', promise: this.openApiClient.getSiteOverview(siteId) },
      { key: 'storage', promise: this.openApiClient.getStorageInfo(siteId) },
    ];

    if (sn) {
      tasks.push({ key: 'deviceRealtime', promise: this.openApiClient.getDeviceRealtime(siteId, sn) });
      tasks.push({ key: 'deviceBasic', promise: this.openApiClient.getDeviceBasicData(sn) });
    }

    if (includeSlow) {
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      tasks.push({ key: 'siteDetails', promise: this.openApiClient.getSiteDetails(siteId) });
      tasks.push({
        key: 'hisPowerflow',
        promise: this.openApiClient.getHistoricalPowerFlow(siteId, startOfDay.getTime(), now, 0),
      });
      tasks.push({ key: 'recentSolar', promise: this.openApiClient.getRecentSolarEnergy(siteId) });
      tasks.push({ key: 'recentUtility', promise: this.openApiClient.getRecentUtilityEnergy(siteId) });
      tasks.push({ key: 'social', promise: this.openApiClient.getSocialContribution(siteId) });
      if (sn) {
        tasks.push({ key: 'deviceDetails', promise: this.openApiClient.getDeviceDetails(siteId, sn) });
        tasks.push({ key: 'alarms', promise: this.openApiClient.getDeviceAlarms(siteId, sn, 7) });
      }
      if (deviceId) {
        tasks.push({ key: 'deviceElectricity', promise: this.openApiClient.getDeviceElectricity(deviceId) });
      }
    }

    let okCount = 0;
    const errors: string[] = [];

    const settled = await Promise.allSettled(tasks.map((t) => t.promise));
    for (let i = 0; i < tasks.length; i++) {
      const task = tasks[i];
      const result = settled[i];
      if (result.status === 'fulfilled') {
        okCount++;
        if (result.value !== null && result.value !== undefined) {
          (this.raw as unknown as Record<string, unknown>)[task.key] = result.value;
        }
      } else {
        const msg = result.reason instanceof Error ? result.reason.message : String(result.reason);
        errors.push(`${task.key}: ${msg}`);
      }
    }

    this.connection.endpointsOk = okCount;
    this.connection.endpointsTotal = tasks.length;
    this.connection.tokenExpiresAt = this.openApiClient.tokenExpiresAt;

    if (okCount > 0) {
      if (includeSlow) this.lastSlowPollAt = now;
      this.consecutiveFailures = 0;
      this.connection.lastSuccessAt = Date.now();
      this.connection.error = errors.length > 0 ? errors[0] : null;
      this.connection.status = okCount === tasks.length ? 'connected' : 'degraded';
      await this.postSnapshotSideEffects(this.getSnapshot(), Date.now());
      this.scheduleNext(this.config.pollIntervalSec * 1000);
    } else {
      this.consecutiveFailures++;
      this.connection.error = errors[0] ?? 'All API endpoints failed';
      this.connection.status = this.connection.lastSuccessAt ? 'degraded' : 'disconnected';
      const backoff = BACKOFF_MS[Math.min(this.consecutiveFailures - 1, BACKOFF_MS.length - 1)];
      this.scheduleNext(backoff);
    }

    this.isPolling = false;
    this.emitSnapshot();
  }

  stop(): void {
    this.clearTimer();
    this.historyStore.close();
  }

  async getHistoryRange(range: string): Promise<{
    range: string;
    points: PowerCurvePoint[];
    dailyHistory: DailyHistoryPoint[];
    hasData: boolean;
  }> {
    const snap = this.getSnapshot();
    const now = Date.now();

    if (range === 'yesterday') {
      const yDate = localDateKey(new Date(now - 86_400_000));
      if (this.portalClient && (this.config.portalStationId || this.config.siteId)) {
        if (!this.yesterdayCache || this.yesterdayCache.date !== yDate || now - this.yesterdayCache.fetchedAt > 15 * 60_000) {
          try {
            const stId = this.config.portalStationId || this.config.siteId;
            const series = await this.portalClient.getStationDaySample(stId, yDate);
            const parsed = parsePortalDaySample(series, now, false);
            this.yesterdayCache = {
              date: yDate,
              fetchedAt: now,
              points: parsed.energy.hasRealData ? parsed.points : [],
              daily: parsed.energy.hasRealData
                ? {
                    date: yDate,
                    label: formatShortDate(yDate),
                    pvYieldKwh: parsed.energy.pvYieldKwh,
                    gridImportKwh: parsed.energy.gridImportKwh,
                    gridExportKwh: parsed.energy.gridExportKwh,
                  }
                : null,
            };
          } catch {
            this.yesterdayCache = { date: yDate, fetchedAt: now, points: [], daily: null };
          }
        }
        return {
          range: 'yesterday',
          points: this.yesterdayCache.points,
          dailyHistory: this.yesterdayCache.daily ? [this.yesterdayCache.daily] : [],
          hasData: this.yesterdayCache.points.length > 0,
        };
      }
      const match = snap.dailyHistory.filter((d) => d.date === yDate);
      return { range: 'yesterday', points: [], dailyHistory: match, hasData: match.length > 0 };
    }

    if (range === '7d') {
      const items = snap.dailyHistory.slice(-7);
      return { range: '7d', points: snap.powerCurve, dailyHistory: items, hasData: items.length > 0 };
    }

    if (range === '30d') {
      const items = snap.dailyHistory.slice(-30);
      return { range: '30d', points: snap.powerCurve, dailyHistory: items, hasData: items.length > 0 };
    }

    if (range === '90d') {
      const items = snap.dailyHistory.slice(-90);
      return { range: '90d', points: snap.powerCurve, dailyHistory: items, hasData: items.length > 0 };
    }

    if (range === '1y') {
      const items = snap.dailyHistory.slice(-365);
      return { range: '1y', points: snap.powerCurve, dailyHistory: items, hasData: items.length > 0 };
    }

    return {
      range: 'today',
      points: snap.powerCurve,
      dailyHistory: snap.dailyHistory.slice(-1),
      hasData: snap.powerCurve.length > 0,
    };
  }
}
