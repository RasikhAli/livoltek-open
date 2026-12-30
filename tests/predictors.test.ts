import { describe, expect, it } from 'vitest';
import { buildUnconfiguredSnapshot } from '../server/normalizer';
import type { DashboardSnapshot, OutageEvent } from '../server/types';
import {
  analyzeLoadSheddingPatterns,
  forecastNext24hSolar,
  predictOvernightSurvival,
} from '../src/analytics/predictors';

describe('analyzeLoadSheddingPatterns', () => {
  it('returns honest empty result when fewer than 2 outages exist', () => {
    expect(analyzeLoadSheddingPatterns([]).hasPattern).toBe(false);
    expect(
      analyzeLoadSheddingPatterns([
        { startedAt: Date.now(), endedAt: null, durationSec: 1800, minSocPct: 40, maxLoadKw: 1, active: false },
      ]).hasPattern
    ).toBe(false);
  });

  it('detects repeating outage start hours and upcoming risk', () => {
    const d1 = new Date(2026, 11, 28, 18, 5, 0).getTime();
    const d2 = new Date(2026, 11, 29, 18, 12, 0).getTime();
    const outages: OutageEvent[] = [
      { startedAt: d1, endedAt: d1 + 3600_000, durationSec: 3600, minSocPct: 35, maxLoadKw: 1.5, active: false },
      { startedAt: d2, endedAt: d2 + 1800_000, durationSec: 1800, minSocPct: 42, maxLoadKw: 1.2, active: false },
    ];
    const now17 = new Date(2026, 11, 30, 17, 0, 0).getTime();
    const res = analyzeLoadSheddingPatterns(outages, now17);
    expect(res.hasPattern).toBe(true);
    expect(res.peakHours).toEqual([18]);
    expect(res.avgDurationMin).toBe(45);
    expect(res.upcomingRisk).toBe(true);
  });
});

describe('predictOvernightSurvival', () => {
  it('refuses to invent capacity when battery kWh is missing', () => {
    const snap = buildUnconfiguredSnapshot();
    const res = predictOvernightSurvival(snap, null, new Date(2026, 11, 30, 22, 0, 0).getTime());
    expect(res.configured).toBe(false);
    expect(res.survives).toBeNull();
  });

  it('computes survival accurately against sunrise (~07:00) and off-grid cutoff', () => {
    const base = buildUnconfiguredSnapshot();
    const snap: DashboardSnapshot = {
      ...base,
      configured: true,
      battery: {
        ...base.battery,
        socPct: 72,
        estimatedCapacityKwh: 10,
        limits: { ...base.battery.limits, offGridOp1MinSocPct: 22 },
      },
      powerCurve: [
        { ts: 1, timeLabel: '21:00', pvKw: 0, loadKw: 0.5, gridKw: 0, batteryKw: -0.5, socPct: 80 },
        { ts: 2, timeLabel: '22:00', pvKw: 0, loadKw: 0.5, gridKw: 0, batteryKw: -0.5, socPct: 75 },
        { ts: 3, timeLabel: '23:00', pvKw: 0, loadKw: 0.5, gridKw: 0, batteryKw: -0.5, socPct: 72 },
      ],
    };
    const now23 = new Date(2026, 11, 30, 23, 0, 0).getTime(); // 8h until 07:00
    const res = predictOvernightSurvival(snap, null, now23);
    expect(res.configured).toBe(true);
    expect(res.usableKwhRemaining).toBe(5); // (72 - 22)% * 10 kWh
    expect(res.estimatedBackupHours).toBe(10); // 5 / 0.5
    expect(res.survives).toBe(true);
  });
});

describe('forecastNext24hSolar', () => {
  it('computes expected kWh strictly when kWp is configured', () => {
    const weather = {
      temperatureC: 24,
      cloudCoverPct: 10,
      irradianceWm2: 500,
      weatherCode: 0,
      condition: 'Clear sky',
      fetchedAt: Date.now(),
      locationLabel: 'Karachi',
      forecast24h: [
        { timeIso: '2026-12-30T10:00', hourLabel: '10:00', irradianceWm2: 500, cloudCoverPct: 10 },
        { timeIso: '2026-12-30T12:00', hourLabel: '12:00', irradianceWm2: 1000, cloudCoverPct: 5 },
      ],
    };
    const noKwp = forecastNext24hSolar(weather, undefined);
    expect(noKwp.available).toBe(true);
    expect(noKwp.totalKwh24h).toBeNull();

    const withKwp = forecastNext24hSolar(weather, 5);
    // (0.5*5 + 1.0*5)*0.78 = 5.85 -> rounded 5.9
    expect(withKwp.totalKwh24h).toBe(5.9);
    expect(withKwp.peakKw).toBe(3.9);
  });
});
