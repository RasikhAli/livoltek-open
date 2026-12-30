import type { DashboardSnapshot, OutageEvent, PublicConfig, WeatherSnapshot } from '../../server/types';

export interface LoadSheddingPattern {
  hasPattern: boolean;
  totalOutages: number;
  avgDurationMin: number;
  peakHours: number[];
  peakWindowLabel: string | null;
  upcomingRisk: boolean;
  summary: string;
}

/**
 * Analyzes real recorded grid outage events to highlight recurring load-shedding hours.
 * Never fabricates patterns — requires at least 2 real logged outages.
 */
export function analyzeLoadSheddingPatterns(
  outages: OutageEvent[] | undefined,
  nowMs: number = Date.now()
): LoadSheddingPattern {
  const list = outages ?? [];
  if (list.length === 0) {
    return {
      hasPattern: false,
      totalOutages: 0,
      avgDurationMin: 0,
      peakHours: [],
      peakWindowLabel: null,
      upcomingRisk: false,
      summary: 'No outages logged yet — patterns appear automatically as outages are recorded.',
    };
  }

  const avgDurationMin = Math.round(
    list.reduce((sum, o) => sum + Math.max(0, o.durationSec) / 60, 0) / list.length
  );

  if (list.length < 2) {
    return {
      hasPattern: false,
      totalOutages: 1,
      avgDurationMin,
      peakHours: [],
      peakWindowLabel: null,
      upcomingRisk: false,
      summary: `1 outage logged (${avgDurationMin} min). At least 2 outages are needed to detect recurring windows.`,
    };
  }

  const buckets = new Array<number>(24).fill(0);
  for (const o of list) {
    const h = new Date(o.startedAt).getHours();
    if (h >= 0 && h < 24) buckets[h]++;
  }
  const maxHits = Math.max(...buckets);
  const peakHours = buckets
    .map((hits, h) => ({ hits, h }))
    .filter((x) => x.hits >= Math.max(2, Math.ceil(maxHits * 0.65)))
    .map((x) => x.h);

  if (peakHours.length === 0) {
    return {
      hasPattern: false,
      totalOutages: list.length,
      avgDurationMin,
      peakHours: [],
      peakWindowLabel: null,
      upcomingRisk: false,
      summary: `${list.length} outages logged (avg ${avgDurationMin} min) with no repeating hour yet.`,
    };
  }

  const curHour = new Date(nowMs).getHours();
  const upcomingRisk = peakHours.some((h) => {
    const diff = (h - curHour + 24) % 24;
    return diff >= 0 && diff <= 2;
  });

  const label = peakHours.map((h) => `${String(h).padStart(2, '0')}:00`).join(', ');
  return {
    hasPattern: true,
    totalOutages: list.length,
    avgDurationMin,
    peakHours,
    peakWindowLabel: label,
    upcomingRisk,
    summary: upcomingRisk
      ? `Frequent outage window near ${label} (avg ${avgDurationMin} min) — keep battery topped up.`
      : `Outages most often start around ${label} (avg ${avgDurationMin} min).`,
  };
}

export interface OvernightSurvivalResult {
  configured: boolean;
  survives: boolean | null;
  hoursUntilSunrise: number;
  sunriseLabel: string;
  cutoffPct: number;
  avgNightLoadKw: number | null;
  usableKwhRemaining: number | null;
  estimatedBackupHours: number | null;
  summary: string;
}

/**
 * Predicts whether the battery has enough usable energy to last until sunrise (~07:00)
 * without crossing the off-grid OP1 / hard cutoff.
 * STRICTLY requires usable battery capacity (from BMS, portal, or user Settings).
 */
export function predictOvernightSurvival(
  snapshot: DashboardSnapshot,
  config: PublicConfig | null,
  nowMs: number = Date.now()
): OvernightSurvivalResult {
  const limits = snapshot.battery.limits;
  const cutoffPct = limits?.offGridOp1MinSocPct ?? limits?.offGridMinSocPct ?? config?.batteryReserveSoc ?? 20;
  const now = new Date(nowMs);
  const sunrise = new Date(now);
  sunrise.setHours(7, 0, 0, 0);
  if (now.getHours() >= 7) {
    sunrise.setDate(sunrise.getDate() + 1);
  }
  const hoursUntilSunrise = Math.max(0.5, Number(((sunrise.getTime() - nowMs) / 3_600_000).toFixed(1)));
  const sunriseLabel = '07:00';

  const capKwh = snapshot.battery.estimatedCapacityKwh ?? config?.batteryCapacityKwh ?? null;
  const soc = snapshot.battery.socPct ?? snapshot.powerFlow.batterySoc ?? null;

  if (!capKwh || capKwh <= 0 || soc === null) {
    return {
      configured: false,
      survives: null,
      hoursUntilSunrise,
      sunriseLabel,
      cutoffPct,
      avgNightLoadKw: null,
      usableKwhRemaining: null,
      estimatedBackupHours: null,
      summary: 'Enter your usable battery capacity (kWh) in Settings → Battery & Array to enable overnight survival predictions.',
    };
  }

  // Prefer real overnight average load (20:00–06:59) from powerCurve; fallback to all samples; fallback to live load
  const nightSamples = snapshot.powerCurve.filter((p) => {
    const h = Number(p.timeLabel.slice(0, 2));
    return (h >= 20 || h < 7) && p.loadKw > 0.01;
  });
  const pool = nightSamples.length >= 3 ? nightSamples : snapshot.powerCurve.filter((p) => p.loadKw > 0.01);
  const avgLoadKw =
    pool.length > 0
      ? pool.reduce((s, p) => s + p.loadKw, 0) / pool.length
      : snapshot.powerFlow.loadKw > 0.02
        ? snapshot.powerFlow.loadKw
        : null;

  if (avgLoadKw === null || avgLoadKw <= 0.01) {
    return {
      configured: true,
      survives: null,
      hoursUntilSunrise,
      sunriseLabel,
      cutoffPct,
      avgNightLoadKw: null,
      usableKwhRemaining: Number((Math.max(0, (soc - cutoffPct) / 100) * capKwh).toFixed(2)),
      estimatedBackupHours: null,
      summary: 'Waiting for load samples to estimate backup duration.',
    };
  }

  const usableKwhRemaining = Math.max(0, ((soc - cutoffPct) / 100) * capKwh);
  const estimatedBackupHours = usableKwhRemaining / avgLoadKw;
  const survives = estimatedBackupHours >= hoursUntilSunrise;

  return {
    configured: true,
    survives,
    hoursUntilSunrise,
    sunriseLabel,
    cutoffPct,
    avgNightLoadKw: Number(avgLoadKw.toFixed(2)),
    usableKwhRemaining: Number(usableKwhRemaining.toFixed(2)),
    estimatedBackupHours: Number(estimatedBackupHours.toFixed(1)),
    summary:
      usableKwhRemaining <= 0
        ? `At ${Math.round(soc)}% SoC, already at or below the ${cutoffPct}% off-grid cutoff.`
        : survives
          ? `Likely survives until ~${sunriseLabel} (${estimatedBackupHours.toFixed(1)} h usable vs ${hoursUntilSunrise} h left at ${avgLoadKw.toFixed(2)} kW avg load).`
          : `May hit ${cutoffPct}% cutoff in ~${estimatedBackupHours.toFixed(1)} h — ${Math.max(0, hoursUntilSunrise - estimatedBackupHours).toFixed(1)} h short of ${sunriseLabel} sunrise.`,
  };
}

export interface SolarForecastResult {
  available: boolean;
  totalKwh24h: number | null;
  peakKw: number | null;
  points: Array<{
    hourLabel: string;
    irradianceWm2: number;
    estimatedKw: number;
    cloudCoverPct: number | null;
  }>;
}

const SYSTEM_DERATE = 0.78; // Conservative inverter + temperature + wiring factor

/**
 * Projects next 24h estimated solar generation strictly from real Open-Meteo hourly irradiance
 * and user-configured array kWp (returns estimatedKw=0 when kWp isn't configured).
 */
export function forecastNext24hSolar(
  weather: WeatherSnapshot | null | undefined,
  installedKwp: number | undefined
): SolarForecastResult {
  const hourly = weather?.forecast24h ?? [];
  if (hourly.length === 0) {
    return { available: false, totalKwh24h: null, peakKw: null, points: [] };
  }
  const hasKwp = typeof installedKwp === 'number' && installedKwp > 0;
  let totalKwh = 0;
  let peakKw = 0;
  const points = hourly.map((h) => {
    const kw = hasKwp ? Math.max(0, (h.irradianceWm2 / 1000) * installedKwp * SYSTEM_DERATE) : 0;
    totalKwh += kw;
    if (kw > peakKw) peakKw = kw;
    return {
      hourLabel: h.hourLabel,
      irradianceWm2: h.irradianceWm2,
      estimatedKw: Number(kw.toFixed(2)),
      cloudCoverPct: h.cloudCoverPct,
    };
  });
  return {
    available: true,
    totalKwh24h: hasKwp ? Number(totalKwh.toFixed(1)) : null,
    peakKw: hasKwp ? Number(peakKw.toFixed(2)) : null,
    points,
  };
}
