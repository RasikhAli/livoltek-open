import type { AlertConfig, AlertEvent, DashboardSnapshot } from './types';

const STALE_THRESHOLD_MS = 5 * 60_000;

export type WebhookSender = (url: string, event: AlertEvent) => Promise<boolean>;

export async function defaultWebhookSender(url: string, event: AlertEvent): Promise<boolean> {
  if (!url) return false;
  try {
    const emoji =
      event.severity === 'critical' ? '🚨' : event.severity === 'warning' ? '⚠️' : event.severity === 'ok' ? '✅' : 'ℹ️';
    const text = `${emoji} **${event.title}**\n${event.body}`;
    const payload = {
      // Compatible with Discord (`content`), Slack (`text`), and generic JSON consumers
      content: text,
      text,
      source: 'livoltek-open',
      event: {
        id: event.id,
        kind: event.kind,
        severity: event.severity,
        title: event.title,
        body: event.body,
        timestamp: new Date(event.ts).toISOString(),
      },
    };
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export class AlertEngine {
  private lastSentByKey = new Map<string, number>();
  private seenActiveAlarmCodes = new Set<string>();
  private initializedAlarms = false;
  private wasLowBattery = false;
  private wasStale = false;
  private sender: WebhookSender;

  constructor(sender: WebhookSender = defaultWebhookSender) {
    this.sender = sender;
  }

  private canSend(key: string, cooldownMin: number, nowMs: number): boolean {
    const prev = this.lastSentByKey.get(key) ?? 0;
    return nowMs - prev >= Math.max(1, cooldownMin) * 60_000;
  }

  private markSent(key: string, nowMs: number): void {
    this.lastSentByKey.set(key, nowMs);
  }

  async evaluate(
    snap: DashboardSnapshot,
    cfg: AlertConfig,
    outageTransition: 'started' | 'ended' | null,
    nowMs: number = Date.now()
  ): Promise<AlertEvent[]> {
    const emitted: AlertEvent[] = [];
    const push = async (
      kind: AlertEvent['kind'],
      severity: AlertEvent['severity'],
      title: string,
      body: string,
      cooldownKey: string
    ) => {
      if (!this.canSend(cooldownKey, cfg.cooldownMin, nowMs)) return;
      this.markSent(cooldownKey, nowMs);
      const ev: AlertEvent = {
        id: `${kind}-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
        kind,
        severity,
        title,
        body,
        ts: nowMs,
      };
      if (cfg.webhookUrl) {
        ev.webhookSent = await this.sender(cfg.webhookUrl, ev);
      }
      emitted.push(ev);
    };

    // 1. Grid outage transitions
    if (cfg.notifyOnOutage && outageTransition === 'started') {
      const soc = snap.battery.socPct !== null ? `${Math.round(snap.battery.socPct)}%` : 'unknown';
      await push(
        'outage_start',
        'critical',
        `Grid Outage Detected — ${snap.site.name}`,
        `Inverter switched to Off-Grid / EPS backup. Battery SoC: ${soc}.`,
        'outage_start'
      );
    } else if (cfg.notifyOnOutage && outageTransition === 'ended') {
      await push(
        'outage_end',
        'ok',
        `Utility Grid Restored — ${snap.site.name}`,
        `Mains power is back online. Inverter returned to ${snap.device.runningStatus}.`,
        'outage_end'
      );
    }

    // 2. Low battery alert (edge-triggered when crossing below user's lowBatteryPct)
    const soc = snap.battery.socPct;
    const isLow = soc !== null && soc <= cfg.lowBatteryPct;
    if (cfg.notifyOnLowBattery && isLow && !this.wasLowBattery) {
      await push(
        'low_battery',
        soc <= 20 ? 'critical' : 'warning',
        `Battery Low (${Math.round(soc!)}%)`,
        `Battery SoC reached ${Math.round(soc!)}%, at or below your ${cfg.lowBatteryPct}% alert threshold.`,
        'low_battery'
      );
    }
    this.wasLowBattery = isLow;

    // 3. New active fault alarms (never spam on initial startup load!)
    const activeFaults = snap.alarms.records.filter(
      (r) => r.status.toLowerCase() === 'active'
    );
    const currentCodes = new Set(activeFaults.map((r) => `${r.code}:${r.time ?? ''}`));
    if (!this.initializedAlarms) {
      this.seenActiveAlarmCodes = currentCodes;
      this.initializedAlarms = true;
    } else if (cfg.notifyOnFault) {
      for (const rec of activeFaults) {
        const k = `${rec.code}:${rec.time ?? ''}`;
        if (!this.seenActiveAlarmCodes.has(k)) {
          await push(
            'fault_alarm',
            rec.type.toLowerCase().includes('fault') ? 'critical' : 'warning',
            `Inverter Alarm: ${rec.name}`,
            `Code ${rec.code} reported on ${snap.device.model || 'inverter'}.`,
            `fault:${rec.code}`
          );
        }
      }
      this.seenActiveAlarmCodes = currentCodes;
    }

    // 4. Stale telemetry (> 5 minutes since last inverter update)
    const lastTs = snap.powerFlow.timestamp ?? snap.connection.lastSuccessAt;
    const isStale = lastTs !== null && nowMs - lastTs > STALE_THRESHOLD_MS;
    if (cfg.notifyOnStale && isStale && !this.wasStale) {
      const mins = Math.round((nowMs - lastTs!) / 60_000);
      await push(
        'stale_data',
        'warning',
        `Telemetry Delayed (${mins} min)`,
        `No fresh data received from ${snap.site.name} for ${mins} minutes.`,
        'stale_data'
      );
    }
    this.wasStale = isStale;

    return emitted;
  }

  async sendTest(cfg: AlertConfig, siteName: string): Promise<AlertEvent> {
    const ev: AlertEvent = {
      id: `test-${Date.now()}`,
      kind: 'test',
      severity: 'info',
      title: `Test Alert — ${siteName || 'Livoltek Open'}`,
      body: 'Real-time notifications are working correctly.',
      ts: Date.now(),
    };
    if (cfg.webhookUrl) {
      ev.webhookSent = await this.sender(cfg.webhookUrl, ev);
    }
    return ev;
  }

  reset(): void {
    this.lastSentByKey.clear();
    this.seenActiveAlarmCodes.clear();
    this.initializedAlarms = false;
    this.wasLowBattery = false;
    this.wasStale = false;
  }
}
