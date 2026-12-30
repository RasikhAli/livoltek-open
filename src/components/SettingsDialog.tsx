import { useEffect, useRef, useState } from 'react';
import {
  BatteryCharging,
  Bell,
  CheckCircle2,
  CloudSun,
  Loader2,
  Plug,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type { DashboardSnapshot, PublicConfig } from '../../server/types';
import { fetchConfig, saveConfigApi, sendTestAlertApi } from '../lib/api';
import { ConnectionForm } from './ConnectScreen';

type SettingsTab = 'connection' | 'hardware' | 'alerts';

interface SettingsDialogProps {
  open: boolean;
  initialTab?: SettingsTab;
  onClose: () => void;
  onSaved: (snapshot: DashboardSnapshot, config?: PublicConfig) => void;
}

function ToggleRow({
  id,
  checked,
  label,
  onChange,
}: {
  id: string;
  checked: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="switch-row">
      <input
        id={id}
        type="checkbox"
        className="switch-input"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="switch-track" aria-hidden="true" />
      <span>{label}</span>
    </label>
  );
}

/**
 * Tabbed native HTML <dialog> modal:
 *   Connection | Battery & Array | Alerts & Weather
 */
export function SettingsDialog({
  open,
  initialTab = 'connection',
  onClose,
  onSaved,
}: SettingsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [loading, setLoading] = useState(false);
  const [existingConfig, setExistingConfig] = useState<PublicConfig | null>(null);

  // Battery & Array state
  const [batCapKwh, setBatCapKwh] = useState('');
  const [reserveSoc, setReserveSoc] = useState('10');
  const [panelCount, setPanelCount] = useState('');
  const [installedKwp, setInstalledKwp] = useState('');

  // Alerts & Weather state
  const [browserNotif, setBrowserNotif] = useState(false);
  const [notifPerm, setNotifPerm] = useState<string>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );
  const [webhookUrl, setWebhookUrl] = useState('');
  const [notifyOutage, setNotifyOutage] = useState(true);
  const [notifyLowBat, setNotifyLowBat] = useState(true);
  const [notifyFault, setNotifyFault] = useState(true);
  const [notifyStale, setNotifyStale] = useState(true);
  const [lowBatPct, setLowBatPct] = useState('25');
  const [cooldownMin, setCooldownMin] = useState('15');
  const [dailyDigest, setDailyDigest] = useState(false);
  const [dailyDigestHour, setDailyDigestHour] = useState('22');

  const [weatherEnabled, setWeatherEnabled] = useState(false);
  const [lat, setLat] = useState('');
  const [lon, setLon] = useState('');
  const [locLabel, setLocLabel] = useState('');

  const [saving, setSaving] = useState(false);
  const [testingAlert, setTestingAlert] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const hydrateFromConfig = (cfg: PublicConfig) => {
    setBatCapKwh(cfg.batteryCapacityKwh ? String(cfg.batteryCapacityKwh) : '');
    setReserveSoc(String(cfg.batteryReserveSoc ?? 10));
    setPanelCount(cfg.solarArray?.panelCount ? String(cfg.solarArray.panelCount) : '');
    setInstalledKwp(cfg.solarArray?.installedKwp ? String(cfg.solarArray.installedKwp) : '');

    setBrowserNotif(Boolean(cfg.alerts?.browserNotifications));
    setNotifyOutage(cfg.alerts?.notifyOnOutage ?? true);
    setNotifyLowBat(cfg.alerts?.notifyOnLowBattery ?? true);
    setNotifyFault(cfg.alerts?.notifyOnFault ?? true);
    setNotifyStale(cfg.alerts?.notifyOnStale ?? true);
    setLowBatPct(String(cfg.alerts?.lowBatteryPct ?? 25));
    setCooldownMin(String(cfg.alerts?.cooldownMin ?? 15));
    setDailyDigest(Boolean(cfg.alerts?.dailyDigest));
    setDailyDigestHour(String(cfg.alerts?.dailyDigestHour ?? 22));
    setWebhookUrl('');

    setWeatherEnabled(Boolean(cfg.weather?.enabled));
    setLat(cfg.weather?.latitude !== undefined ? String(cfg.weather.latitude) : '');
    setLon(cfg.weather?.longitude !== undefined ? String(cfg.weather.longitude) : '');
    setLocLabel(cfg.weather?.locationLabel ?? '');
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      setTab(initialTab);
      setFeedback(null);
      if (typeof Notification !== 'undefined') setNotifPerm(Notification.permission);
      if (!dialog.open) dialog.showModal();
      setLoading(true);
      fetchConfig()
        .then((cfg) => {
          setExistingConfig(cfg);
          hydrateFromConfig(cfg);
        })
        .catch(() => setExistingConfig(null))
        .finally(() => setLoading(false));
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, initialTab]);

  const handleRequestNotifPermission = async () => {
    if (typeof Notification === 'undefined') {
      setFeedback({ tone: 'err', text: 'Browser notifications are not supported in this browser.' });
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      setNotifPerm(perm);
      if (perm === 'granted') {
        setBrowserNotif(true);
        setFeedback({ tone: 'ok', text: 'Browser notifications enabled — click Save Preferences.' });
      } else {
        setBrowserNotif(false);
        setFeedback({ tone: 'err', text: `Notification permission ${perm}. Check browser site settings.` });
      }
    } catch {
      setFeedback({ tone: 'err', text: 'Could not request notification permission.' });
    }
  };

  const handleSaveHardware = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await saveConfigApi({
        batteryCapacityKwh: Number(batCapKwh) > 0 ? Number(batCapKwh) : 0,
        batteryReserveSoc: Math.max(0, Math.min(100, Number(reserveSoc) || 10)),
        solarArray: {
          panelCount: Number(panelCount) > 0 ? Math.round(Number(panelCount)) : 0,
          installedKwp: Number(installedKwp) > 0 ? Number(installedKwp) : 0,
        },
      });
      if (!res.ok) {
        setFeedback({ tone: 'err', text: res.error || 'Could not save battery settings.' });
        return;
      }
      setExistingConfig(res.config);
      hydrateFromConfig(res.config);
      onSaved(res.snapshot, res.config);
      setFeedback({ tone: 'ok', text: 'Battery & array preferences saved.' });
    } catch (err) {
      setFeedback({ tone: 'err', text: err instanceof Error ? err.message : 'Save failed' });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAlertsAndWeather = async (clearWebhook = false) => {
    setSaving(true);
    setFeedback(null);
    try {
      const latNum = lat.trim() === '' ? undefined : Number(lat);
      const lonNum = lon.trim() === '' ? undefined : Number(lon);
      if (weatherEnabled && (latNum === undefined || lonNum === undefined || !Number.isFinite(latNum) || !Number.isFinite(lonNum))) {
        setFeedback({ tone: 'err', text: 'Enter valid latitude & longitude to enable Open-Meteo weather.' });
        setSaving(false);
        return;
      }
      const res = await saveConfigApi({
        clearWebhook,
        alerts: {
          browserNotifications: browserNotif,
          webhookUrl: webhookUrl.trim() || undefined,
          notifyOnOutage: notifyOutage,
          notifyOnLowBattery: notifyLowBat,
          notifyOnFault: notifyFault,
          notifyOnStale: notifyStale,
          lowBatteryPct: Math.max(5, Math.min(95, Number(lowBatPct) || 25)),
          cooldownMin: Math.max(1, Math.min(240, Number(cooldownMin) || 15)),
          dailyDigest,
          dailyDigestHour: Math.max(0, Math.min(23, Number(dailyDigestHour) || 22)),
        },
        weather: {
          enabled: weatherEnabled,
          latitude: latNum,
          longitude: lonNum,
          locationLabel: locLabel.trim(),
        },
      });
      if (!res.ok) {
        setFeedback({ tone: 'err', text: res.error || 'Could not save alert settings.' });
        return;
      }
      setExistingConfig(res.config);
      hydrateFromConfig(res.config);
      onSaved(res.snapshot, res.config);
      setFeedback({
        tone: 'ok',
        text: clearWebhook ? 'Webhook removed.' : 'Alerts & weather preferences saved.',
      });
    } catch (err) {
      setFeedback({ tone: 'err', text: err instanceof Error ? err.message : 'Save failed' });
    } finally {
      setSaving(false);
    }
  };

  const handleSendTestAlert = async () => {
    setTestingAlert(true);
    setFeedback(null);
    try {
      const res = await sendTestAlertApi();
      if (!res.ok) {
        setFeedback({ tone: 'err', text: res.error || 'Test alert failed.' });
        return;
      }
      if (browserNotif && typeof Notification !== 'undefined' && Notification.permission === 'granted' && res.event) {
        new Notification(res.event.title, { body: res.event.body, icon: '/icon-192.png' });
      }
      const whNote = res.event?.webhookSent
        ? ' Webhook delivered.'
        : existingConfig?.alerts?.hasWebhook
          ? ' Webhook delivery failed (check URL).'
          : '';
      setFeedback({ tone: 'ok', text: `Test alert recorded.${whNote}` });
    } catch (err) {
      setFeedback({ tone: 'err', text: err instanceof Error ? err.message : 'Test alert failed.' });
    } finally {
      setTestingAlert(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="kit-dialog"
      aria-labelledby="settings-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="kit-dialog__body">
        <div className="panel__head" style={{ marginBottom: 0, alignItems: 'center' }}>
          <div>
            <h2 id="settings-dialog-title" className="panel__title" style={{ fontSize: 'var(--text-lg)' }}>
              Settings
            </h2>
            <p className="panel__sub">
              Stored locally in <code>data/config.json</code>. Zero credentials exposed to browsers.
            </p>
          </div>
          <button type="button" className="btn btn--quiet" onClick={onClose} aria-label="Close settings">
            <X size={18} />
          </button>
        </div>

        <div className="seg-control seg-control--3" role="tablist" aria-label="Settings sections">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'connection'}
            className={`seg-btn ${tab === 'connection' ? 'is-active' : ''}`}
            onClick={() => { setTab('connection'); setFeedback(null); }}
          >
            <Plug size={13} /> Connection
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'hardware'}
            className={`seg-btn ${tab === 'hardware' ? 'is-active' : ''}`}
            onClick={() => { setTab('hardware'); setFeedback(null); }}
          >
            <BatteryCharging size={13} /> Battery &amp; Array
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'alerts'}
            className={`seg-btn ${tab === 'alerts' ? 'is-active' : ''}`}
            onClick={() => { setTab('alerts'); setFeedback(null); }}
          >
            <Bell size={13} /> Alerts &amp; Weather
          </button>
        </div>

        {loading ? (
          <div style={{ padding: 28, textAlign: 'center', color: 'var(--ink-muted)' }}>
            <Loader2 size={20} className="spin" />
          </div>
        ) : tab === 'connection' ? (
          <ConnectionForm
            existingConfig={existingConfig}
            showDisconnect={Boolean(existingConfig?.configured)}
            onConnected={(next) => {
              onSaved(next);
              onClose();
            }}
            onCancel={onClose}
          />
        ) : tab === 'hardware' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
            <div className="form-grid form-grid--2">
              <div className="field">
                <label htmlFor="batCapKwh">Usable Battery Capacity (kWh)</label>
                <input
                  id="batCapKwh"
                  type="number"
                  step="0.1"
                  min="0"
                  placeholder="e.g. 5.12 or 10.24"
                  value={batCapKwh}
                  onChange={(e) => setBatCapKwh(e.target.value)}
                />
                <span className="field-hint">
                  Unlocks real remaining runtime estimates to OP1 / cutoff when BMS omits capacity.
                </span>
              </div>

              <div className="field">
                <label htmlFor="reserveSoc">Fallback Reserve SoC (%)</label>
                <input
                  id="reserveSoc"
                  type="number"
                  step="1"
                  min="0"
                  max="100"
                  value={reserveSoc}
                  onChange={(e) => setReserveSoc(e.target.value)}
                />
                <span className="field-hint">
                  Used only when inverter protection registers cannot be read.
                </span>
              </div>

              <div className="field">
                <label htmlFor="panelCount">Installed Solar Panels (count)</label>
                <input
                  id="panelCount"
                  type="number"
                  step="1"
                  min="0"
                  placeholder="Optional (e.g. 10)"
                  value={panelCount}
                  onChange={(e) => setPanelCount(e.target.value)}
                />
              </div>

              <div className="field">
                <label htmlFor="installedKwp">Installed Solar Array (kWp)</label>
                <input
                  id="installedKwp"
                  type="number"
                  step="0.05"
                  min="0"
                  placeholder="Optional (e.g. 5.8)"
                  value={installedKwp}
                  onChange={(e) => setInstalledKwp(e.target.value)}
                />
                <span className="field-hint">
                  Shown separately from inverter rated kW (never inferred).
                </span>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <FeedbackBadge feedback={feedback} />
              <button type="button" className="btn btn--primary" onClick={handleSaveHardware} disabled={saving}>
                {saving && <Loader2 size={14} className="spin" />}
                Save Hardware Settings
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
            {/* Browser Push Notifications */}
            <div className="disclosure" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <ToggleRow
                  id="browser-notif"
                  checked={browserNotif}
                  label="Browser Push Notifications"
                  onChange={(next) => {
                    if (next && notifPerm !== 'granted') {
                      void handleRequestNotifPermission();
                    } else {
                      setBrowserNotif(next);
                    }
                  }}
                />
                <span className={`tag tag--compact ${notifPerm === 'granted' ? 'tag--ok' : notifPerm === 'denied' ? 'tag--danger' : ''}`}>
                  Permission: {notifPerm}
                </span>
              </div>

              <div className="form-grid form-grid--2">
                <ToggleRow id="notif-outage" checked={notifyOutage} label="Grid outage / restore" onChange={setNotifyOutage} />
                <ToggleRow id="notif-lowbat" checked={notifyLowBat} label="Low battery threshold" onChange={setNotifyLowBat} />
                <ToggleRow id="notif-fault" checked={notifyFault} label="New active alarms" onChange={setNotifyFault} />
                <ToggleRow id="notif-stale" checked={notifyStale} label="Stale telemetry (> 5m)" onChange={setNotifyStale} />
              </div>

              <div className="form-grid form-grid--2">
                <div className="field">
                  <label htmlFor="lowBatPct">Low Battery Alert (%)</label>
                  <input id="lowBatPct" type="number" min="5" max="95" value={lowBatPct} onChange={(e) => setLowBatPct(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="cooldownMin">Alert Cooldown (minutes)</label>
                  <input id="cooldownMin" type="number" min="1" max="240" value={cooldownMin} onChange={(e) => setCooldownMin(e.target.value)} />
                </div>
              </div>

              <div className="form-grid form-grid--2" style={{ alignItems: 'center' }}>
                <ToggleRow id="daily-digest" checked={dailyDigest} label="Nightly webhook digest" onChange={setDailyDigest} />
                {dailyDigest && (
                  <div className="field">
                    <label htmlFor="digestHour">Digest Hour (0–23)</label>
                    <input id="digestHour" type="number" min="0" max="23" value={dailyDigestHour} onChange={(e) => setDailyDigestHour(e.target.value)} />
                  </div>
                )}
              </div>

              <div className="field">
                <label htmlFor="webhookUrl">Optional Webhook URL (Discord / Slack / ntfy / JSON)</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    id="webhookUrl"
                    type="url"
                    placeholder={
                      existingConfig?.alerts?.hasWebhook
                        ? `Saved: ${existingConfig.alerts.webhookHostMasked} (enter new to replace)`
                        : 'https://discord.com/api/webhooks/...'
                    }
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                  />
                  {existingConfig?.alerts?.hasWebhook && (
                    <button
                      type="button"
                      className="btn btn--secondary"
                      onClick={() => void handleSaveAlertsAndWeather(true)}
                      title="Remove saved webhook"
                      aria-label="Remove saved webhook"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
                <span className="field-hint">
                  Webhook tokens stay server-side inside <code>data/config.json</code> and are never sent back to the browser.
                </span>
              </div>
            </div>

            {/* Optional Open-Meteo Weather & Solar Irradiance */}
            <div className="disclosure" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <ToggleRow
                  id="weather-enabled"
                  checked={weatherEnabled}
                  label="Live Weather & Solar Irradiance (Open-Meteo)"
                  onChange={setWeatherEnabled}
                />
                <CloudSun size={15} color="var(--energy-solar)" />
              </div>
              <span className="field-hint">
                Free, keyless meteorological feed (15-min cache). Remains off until you enter coordinates — weather is never fabricated.
              </span>
              {weatherEnabled && (
                <div className="form-grid form-grid--2">
                  <div className="field">
                    <label htmlFor="weatherLat">Latitude</label>
                    <input id="weatherLat" type="number" step="0.001" placeholder="e.g. 24.86" value={lat} onChange={(e) => setLat(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="weatherLon">Longitude</label>
                    <input id="weatherLon" type="number" step="0.001" placeholder="e.g. 67.01" value={lon} onChange={(e) => setLon(e.target.value)} />
                  </div>
                  <div className="field" style={{ gridColumn: '1 / -1' }}>
                    <label htmlFor="weatherLabel">Location Label (optional)</label>
                    <input id="weatherLabel" type="text" placeholder="e.g. Karachi" value={locLabel} onChange={(e) => setLocLabel(e.target.value)} />
                  </div>
                </div>
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <FeedbackBadge feedback={feedback} />
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={handleSendTestAlert}
                  disabled={testingAlert}
                >
                  {testingAlert ? <Loader2 size={14} className="spin" /> : <Send size={13} />}
                  Test Alert
                </button>
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => void handleSaveAlertsAndWeather(false)}
                  disabled={saving}
                >
                  {saving && <Loader2 size={14} className="spin" />}
                  Save Preferences
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}

function FeedbackBadge({ feedback }: { feedback: { tone: 'ok' | 'err'; text: string } | null }) {
  if (!feedback) return <span />;
  return (
    <span
      style={{
        fontSize: 'var(--text-xs)',
        color: feedback.tone === 'ok' ? 'var(--state-ok-ink)' : 'var(--state-danger-ink)',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
      }}
    >
      {feedback.tone === 'ok' && <CheckCircle2 size={14} />}
      {feedback.text}
    </span>
  );
}
