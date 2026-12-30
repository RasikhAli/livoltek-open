import type { DashboardSnapshot, PublicConfig } from '../../server/types';
import { evaluateBatteryState } from './batteryState';

export type InsightSeverity = 'critical' | 'warning' | 'info' | 'positive';
export type InsightCategory = 'grid' | 'battery' | 'solar' | 'inverter' | 'connection';

export interface EnergyInsight {
  id: string;
  severity: InsightSeverity;
  category: InsightCategory;
  title: string;
  detail: string;
  metricLabel?: string;
}

/**
 * Deterministic, rule-based energy observations derived strictly from live telemetry.
 * Zero fabricated recommendations or AI guesswork.
 */
export function generateInsights(
  snapshot: DashboardSnapshot,
  config: PublicConfig | null,
  nowMs: number = Date.now()
): EnergyInsight[] {
  const insights: EnergyInsight[] = [];
  const { connection, device, powerFlow, energyToday, battery, alarms } = snapshot;

  // 1. Telemetry freshness / connection health
  const pollMs = Math.max(10_000, (config?.pollIntervalSec ?? 10) * 1000);
  const staleThresholdMs = Math.max(120_000, pollMs * 3);
  if (connection.status === 'disconnected') {
    insights.push({
      id: 'conn-offline',
      severity: 'critical',
      category: 'connection',
      title: 'Inverter telemetry disconnected',
      detail: connection.error || 'Unable to reach Livoltek servers. Displaying last known values if cached.',
    });
  } else if (
    connection.lastSuccessAt &&
    nowMs - connection.lastSuccessAt > staleThresholdMs
  ) {
    const mins = Math.round((nowMs - connection.lastSuccessAt) / 60_000);
    insights.push({
      id: 'conn-stale',
      severity: 'warning',
      category: 'connection',
      title: 'Telemetry update delayed',
      detail: `Last successful sync was ${mins}m ago. Automatic reconnection is active.`,
      metricLabel: `${mins}m stale`,
    });
  }

  // 1b. Inverter logger / fault status (never show "operating normally" when Offline or Fault!)
  const statusLower = (device.runningStatus || '').toLowerCase();
  if (statusLower === 'fault') {
    insights.push({
      id: 'inv-fault',
      severity: 'critical',
      category: 'inverter',
      title: 'Inverter reporting Fault',
      detail: 'Check active alarms and diagnostics immediately.',
      metricLabel: 'Fault',
    });
  } else if (statusLower === 'offline') {
    insights.push({
      id: 'inv-logger-offline',
      severity: 'warning',
      category: 'inverter',
      title: 'Inverter Wi-Fi logger offline',
      detail:
        'Livoltek cloud reports the inverter logger offline (Wi-Fi signal 0%). Power numbers may reflect the last reading before disconnect.',
      metricLabel: 'Offline',
    });
  }

  // 2. Off-grid / Mains loss detection
  const isOffGrid = device.runningStatus.toLowerCase().includes('off-grid');
  const hasMainsAlarm = alarms.records.some(
    (a) =>
      a.status.toLowerCase() === 'active' &&
      /loss of mains|grid.*loss|zero crossing/i.test(a.name)
  );
  if (isOffGrid || hasMainsAlarm) {
    insights.push({
      id: 'grid-outage',
      severity: 'warning',
      category: 'grid',
      title: 'Running on backup power (Off-Grid EPS)',
      detail:
        powerFlow.batteryDirection === 'discharging'
          ? 'Utility mains are unavailable. Your battery is currently supplying household backup loads.'
          : 'Utility mains appear unavailable. Monitor battery reserve closely.',
      metricLabel: `${powerFlow.loadKw.toFixed(2)} kW load`,
    });
  }

  // 3. Battery reserve & discharge rate (centralized signed percentage-point logic)
  const batEval = evaluateBatteryState(
    battery.socPct,
    battery.limits,
    device.runningStatus,
    config?.batteryReserveSoc
  );
  if (batEval.socPct !== null) {
    if (
      isOffGrid &&
      batEval.op1CutoffPct !== null &&
      batEval.diffFromOp1Pct !== null &&
      batEval.diffFromOp1Pct <= 5
    ) {
      insights.push({
        id: 'bat-op1-cutoff',
        severity: batEval.diffFromOp1Pct <= 2 ? 'critical' : 'warning',
        category: 'battery',
        title:
          batEval.diffFromOp1Pct < 0
            ? `Below off-grid OP1 cutoff (${batEval.op1CutoffPct}%)`
            : batEval.diffFromOp1Pct === 0
              ? `At off-grid OP1 cutoff (${batEval.op1CutoffPct}%)`
              : `Approaching off-grid OP1 cutoff (${batEval.op1CutoffPct}%)`,
        detail: `Battery is at ${batEval.socPct}% SoC. ${batEval.summary}.`,
        metricLabel:
          batEval.diffFromCutoffPct !== null
            ? batEval.diffFromCutoffPct < 0
              ? `${Math.abs(batEval.diffFromCutoffPct)}% below`
              : `${batEval.diffFromCutoffPct}% left`
            : `${batEval.socPct}% SoC`,
      });
    } else if (batEval.status === 'below_cutoff') {
      insights.push({
        id: 'bat-critical-reserve',
        severity: batEval.severity === 'critical' ? 'critical' : 'warning',
        category: 'battery',
        title: `Battery below ${batEval.applicableCutoffLabel}`,
        detail: `${batEval.summary}.`,
        metricLabel: `${batEval.diffFromCutoffPct}%`,
      });
    } else if (batEval.status === 'at_cutoff') {
      insights.push({
        id: 'bat-critical-reserve',
        severity: batEval.severity === 'critical' ? 'critical' : 'warning',
        category: 'battery',
        title: `Battery at ${batEval.applicableCutoffLabel}`,
        detail: `${batEval.summary}.`,
        metricLabel: `${batEval.socPct}% SoC`,
      });
    } else if (batEval.status === 'approaching_cutoff') {
      insights.push({
        id: batEval.diffFromCutoffPct !== null && batEval.diffFromCutoffPct <= 3 ? 'bat-critical-reserve' : 'bat-low-reserve',
        severity: batEval.severity === 'critical' ? 'critical' : 'warning',
        category: 'battery',
        title: 'Battery approaching cutoff limit',
        detail: `${batEval.summary}. Reducing heavy loads can extend backup runtime.`,
        metricLabel: `+${batEval.diffFromCutoffPct}%`,
      });
    }
  }

  if (powerFlow.batteryDirection === 'discharging' && powerFlow.batteryKw >= 2.0) {
    insights.push({
      id: 'bat-high-discharge',
      severity: 'warning',
      category: 'battery',
      title: 'Elevated battery discharge rate',
      detail: `Battery is discharging at ${powerFlow.batteryKw.toFixed(2)} kW. High draw shortens backup duration.`,
      metricLabel: `${powerFlow.batteryKw.toFixed(2)} kW`,
    });
  }

  // 4. Inverter temperature monitoring
  if (device.inverterTempC !== null) {
    if (device.inverterTempC >= 65) {
      insights.push({
        id: 'inv-temp-crit',
        severity: 'critical',
        category: 'inverter',
        title: 'Inverter temperature very high',
        detail: `Measured internal temperature is ${device.inverterTempC.toFixed(1)}°C. Ensure vents and clearance around the unit remain unobstructed.`,
        metricLabel: `${device.inverterTempC.toFixed(0)}°C`,
      });
    } else if (device.inverterTempC >= 55) {
      insights.push({
        id: 'inv-temp-warn',
        severity: 'warning',
        category: 'inverter',
        title: 'Inverter running warm',
        detail: `Internal temperature reached ${device.inverterTempC.toFixed(1)}°C under current load.`,
        metricLabel: `${device.inverterTempC.toFixed(0)}°C`,
      });
    }
  }

  // 5. Daylight solar deficit vs household demand
  const hour = new Date(nowMs).getHours();
  if (hour >= 8 && hour <= 16 && powerFlow.loadKw > powerFlow.pvKw + 0.25) {
    const deficit = powerFlow.loadKw - powerFlow.pvKw;
    insights.push({
      id: 'solar-deficit',
      severity: 'info',
      category: 'solar',
      title: 'Demand exceeds current solar output',
      detail: `Household load is ${deficit.toFixed(2)} kW above PV generation; battery or grid covers the difference.`,
      metricLabel: `-${deficit.toFixed(2)} kW`,
    });
  }

  // 6. Contextualize nighttime PV undervoltage alarm (never hides the alarm!)
  const hasPvUndervoltage = alarms.records.some(
    (a) => a.status.toLowerCase() === 'active' && /pv undervoltage/i.test(a.name)
  );
  if (hasPvUndervoltage && (hour < 6 || hour >= 18) && powerFlow.pvKw < 0.05) {
    insights.push({
      id: 'pv-night-context',
      severity: 'info',
      category: 'solar',
      title: 'PV undervoltage context (after sunset)',
      detail:
        'An active PV undervoltage alarm is reported while irradiance is near zero after sunset. This commonly occurs on hybrid inverters overnight, though verify daytime recovery once sunlight returns.',
    });
  }

  // 7. Positive energy independence observation
  if (
    energyToday.selfSufficiencyPct !== null &&
    energyToday.selfSufficiencyPct >= 70 &&
    !isOffGrid
  ) {
    insights.push({
      id: 'solar-independence',
      severity: 'positive',
      category: 'solar',
      title: 'Strong energy independence today',
      detail: `Your system has covered ${energyToday.selfSufficiencyPct}% of today's recorded demand without grid import.`,
      metricLabel: `${energyToday.selfSufficiencyPct}%`,
    });
  }

  if (insights.length === 0) {
    insights.push({
      id: 'all-nominal',
      severity: 'positive',
      category: 'inverter',
      title: 'System operating normally',
      detail: 'No anomalies or elevated thresholds detected in current telemetry.',
    });
  }

  return insights;
}
