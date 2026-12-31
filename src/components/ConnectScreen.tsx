import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  KeyRound,
  Loader2,
  LogOut,
  RefreshCw,
  User,
} from 'lucide-react';
import { BrandMark } from './BrandMark';
import type {
  AuthMode,
  DashboardSnapshot,
  DiscoveredPortalDevice,
  DiscoveredSite,
  PublicConfig,
  ServerRegion,
} from '../../server/types';
import {
  disconnectApi,
  fetchConfig,
  fetchPortalCaptcha,
  saveConfigApi,
  testConnection,
  testPortalLogin,
} from '../lib/api';

interface ConnectionFormProps {
  existingConfig?: PublicConfig | null;
  showDisconnect?: boolean;
  onConnected: (snapshot: DashboardSnapshot) => void;
  onCancel?: () => void;
}

export function ConnectionForm({
  existingConfig,
  showDisconnect = false,
  onConnected,
  onCancel,
}: ConnectionFormProps) {
  const [authMode, setAuthMode] = useState<AuthMode>(existingConfig?.authMode || 'portal');
  const [serverRegion, setServerRegion] = useState<ServerRegion>(
    existingConfig?.serverRegion || 'international'
  );
  const [customServerUrl, setCustomServerUrl] = useState(existingConfig?.customServerUrl || '');
  const [pollIntervalSec, setPollIntervalSec] = useState(existingConfig?.pollIntervalSec || 10);
  const [batteryCapacityKwh, setBatteryCapacityKwh] = useState(
    existingConfig?.batteryCapacityKwh ? String(existingConfig.batteryCapacityKwh) : ''
  );

  const [portalAccount, setPortalAccount] = useState('');
  const [portalAccountType, setPortalAccountType] = useState<'email' | 'phone'>(
    existingConfig?.portalAccountType || 'email'
  );
  const [portalPassword, setPortalPassword] = useState('');
  const [portalDevices, setPortalDevices] = useState<DiscoveredPortalDevice[]>([]);
  const [selectedPortalDeviceId, setSelectedPortalDeviceId] = useState(
    existingConfig?.portalDeviceId || ''
  );

  const [captchaId, setCaptchaId] = useState<string | null>(null);
  const [captchaImage, setCaptchaImage] = useState<string | null>(null);
  const [captchaCode, setCaptchaCode] = useState('');
  const [loadingCaptcha, setLoadingCaptcha] = useState(false);

  const [showGuide, setShowGuide] = useState(false);
  const [secuid, setSecuid] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [userToken, setUserToken] = useState('');
  const [sites, setSites] = useState<DiscoveredSite[]>([]);
  const [selectedSiteId, setSelectedSiteId] = useState(existingConfig?.siteId || '');
  const [selectedDeviceSn, setSelectedDeviceSn] = useState(existingConfig?.deviceSn || '');

  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!existingConfig) return;
    setAuthMode(existingConfig.authMode);
    setServerRegion(existingConfig.serverRegion);
    setCustomServerUrl(existingConfig.customServerUrl || '');
    setPollIntervalSec(existingConfig.pollIntervalSec || (existingConfig.authMode === 'portal' ? 10 : 60));
    setPortalAccountType(existingConfig.portalAccountType || 'email');
    setSelectedPortalDeviceId(existingConfig.portalDeviceId || '');
    setSelectedSiteId(existingConfig.siteId || '');
    setSelectedDeviceSn(existingConfig.deviceSn || '');
    setBatteryCapacityKwh(existingConfig.batteryCapacityKwh ? String(existingConfig.batteryCapacityKwh) : '');
  }, [existingConfig]);

  const selectedSite = sites.find((s) => s.id === selectedSiteId) || null;
  const availableOpenApiDevices = selectedSite?.devices || [];

  async function refreshCaptcha() {
    setLoadingCaptcha(true);
    try {
      const cap = await fetchPortalCaptcha(
        serverRegion,
        serverRegion === 'custom' ? customServerUrl : undefined
      );
      if (cap.ok && cap.imageId && cap.imageBase64) {
        setCaptchaId(cap.imageId);
        setCaptchaImage(cap.imageBase64);
        setCaptchaCode('');
      } else {
        setError(cap.error || 'Could not load verification image.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load verification image.');
    } finally {
      setLoadingCaptcha(false);
    }
  }

  async function handlePortalSignIn() {
    setTesting(true);
    setError(null);
    setStatusMsg(null);
    const inferredType: 'email' | 'phone' = portalAccount.trim()
      ? portalAccount.includes('@')
        ? 'email'
        : portalAccountType
      : portalAccountType;

    try {
      const res = await testPortalLogin({
        serverRegion,
        customServerUrl: serverRegion === 'custom' ? customServerUrl.trim() : undefined,
        account: portalAccount.trim() || undefined,
        accountType: inferredType,
        password: portalPassword || undefined,
        imageId: captchaId || undefined,
        imageCode: captchaCode.trim() || undefined,
      });

      if (!res.ok) {
        if (res.captchaRequired) {
          if (res.imageId) setCaptchaId(res.imageId);
          if (res.imageBase64) setCaptchaImage(res.imageBase64);
          setCaptchaCode('');
        }
        setError(res.error || 'Sign-in failed. Check credentials and server region.');
        return;
      }

      const found = res.devices || [];
      setPortalDevices(found);
      setCaptchaId(null);
      setCaptchaImage(null);
      setCaptchaCode('');

      if (found.length === 0) {
        setStatusMsg('Signed in, but no inverters were found on this account.');
        return;
      }

      if (found.length === 1) {
        const dev = found[0];
        setSelectedPortalDeviceId(dev.deviceId);
        const saved = await saveConfigApi({
          authMode: 'portal',
          serverRegion,
          customServerUrl: serverRegion === 'custom' ? customServerUrl.trim() : '',
          portalAccount: portalAccount.trim() || undefined,
          portalAccountType: inferredType,
          portalPassword: portalPassword || undefined,
          portalDeviceId: dev.deviceId,
          portalStationId: dev.stationId,
          portalTemplateId: dev.templateId,
          siteId: dev.stationId,
          siteName: dev.stationName,
          deviceId: dev.deviceId,
          deviceSn: dev.sn,
          deviceModel: dev.model,
          pollIntervalSec,
          batteryCapacityKwh: batteryCapacityKwh ? Number(batteryCapacityKwh) : undefined,
        });
        if (!saved.ok) {
          setError(saved.error || 'Failed to save connection settings.');
          return;
        }
        onConnected(saved.snapshot);
        return;
      }

      setSelectedPortalDeviceId(found[0].deviceId);
      setStatusMsg(`Found ${found.length} devices. Choose your inverter below and save.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error during sign-in.');
    } finally {
      setTesting(false);
    }
  }

  async function handleSavePortal() {
    const dev = portalDevices.find((d) => d.deviceId === selectedPortalDeviceId);
    setSaving(true);
    setError(null);
    try {
      const saved = await saveConfigApi({
        authMode: 'portal',
        serverRegion,
        customServerUrl: serverRegion === 'custom' ? customServerUrl.trim() : '',
        portalAccount: portalAccount.trim() || undefined,
        portalAccountType: portalAccount.includes('@') ? 'email' : portalAccountType,
        portalPassword: portalPassword || undefined,
        portalDeviceId: selectedPortalDeviceId || existingConfig?.portalDeviceId,
        portalStationId: dev?.stationId ?? existingConfig?.portalStationId,
        portalTemplateId: dev?.templateId ?? '',
        siteId: dev?.stationId ?? existingConfig?.siteId,
        siteName: dev?.stationName ?? existingConfig?.siteName,
        deviceId: dev?.deviceId ?? existingConfig?.deviceId,
        deviceSn: dev?.sn ?? existingConfig?.deviceSn,
        deviceModel: dev?.model ?? existingConfig?.deviceModel,
        pollIntervalSec,
        batteryCapacityKwh: batteryCapacityKwh ? Number(batteryCapacityKwh) : undefined,
      });
      if (!saved.ok) {
        setError(saved.error || 'Failed to save settings.');
        return;
      }
      onConnected(saved.snapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  }

  async function handleTestOpenApi() {
    setTesting(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await testConnection({
        serverRegion,
        customServerUrl: serverRegion === 'custom' ? customServerUrl.trim() : undefined,
        secuid: secuid.trim() || undefined,
        key: apiKey || undefined,
        userToken: userToken.trim() || undefined,
      });
      if (!res.ok) {
        setError(res.error || 'Open API connection failed.');
        return;
      }
      const found = res.sites || [];
      setSites(found);
      if (found.length === 0) {
        setStatusMsg('Login succeeded, but no sites were returned.');
      } else {
        const firstSite = found[0];
        setSelectedSiteId(firstSite.id);
        setSelectedDeviceSn(firstSite.devices[0]?.sn || '');
        setStatusMsg(`Connected! Found ${found.length} site(s). Confirm and save.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error during connection test.');
    } finally {
      setTesting(false);
    }
  }

  async function handleSaveOpenApi() {
    setSaving(true);
    setError(null);
    try {
      const siteObj = sites.find((s) => s.id === selectedSiteId);
      const devObj = siteObj?.devices.find((d) => d.sn === selectedDeviceSn);
      const saved = await saveConfigApi({
        authMode: 'openapi',
        serverRegion,
        customServerUrl: serverRegion === 'custom' ? customServerUrl.trim() : '',
        secuid: secuid.trim() || undefined,
        key: apiKey || undefined,
        userToken: userToken.trim() || undefined,
        siteId: selectedSiteId.trim(),
        siteName: siteObj?.name ?? existingConfig?.siteName ?? '',
        deviceId: devObj?.id ?? existingConfig?.deviceId ?? '',
        deviceSn: selectedDeviceSn.trim(),
        deviceModel: devObj?.model ?? existingConfig?.deviceModel ?? '',
        pollIntervalSec,
        batteryCapacityKwh: batteryCapacityKwh ? Number(batteryCapacityKwh) : undefined,
      });
      if (!saved.ok) {
        setError(saved.error || 'Failed to save configuration.');
        return;
      }
      onConnected(saved.snapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save configuration.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDisconnect() {
    setDisconnecting(true);
    setError(null);
    try {
      const res = await disconnectApi();
      onConnected(res.snapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to disconnect.');
    } finally {
      setDisconnecting(false);
    }
  }

  const canSaveExistingPortal = Boolean(existingConfig?.hasPortalCredentials && selectedPortalDeviceId);
  const canSaveOpenApi = Boolean(selectedSiteId.trim());

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="seg-control" role="tablist" aria-label="Authentication method">
        <button
          type="button"
          role="tab"
          aria-selected={authMode === 'portal'}
          className={`seg-btn ${authMode === 'portal' ? 'is-active' : ''}`}
          onClick={() => {
            setAuthMode('portal');
            setError(null);
            setStatusMsg(null);
          }}
        >
          <User size={14} />
          My Livoltek Account
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={authMode === 'openapi'}
          className={`seg-btn ${authMode === 'openapi' ? 'is-active' : ''}`}
          onClick={() => {
            setAuthMode('openapi');
            setError(null);
            setStatusMsg(null);
          }}
        >
          <KeyRound size={14} />
          Open API Keys
        </button>
      </div>

      <div className="form-grid form-grid--2">
        <div className="field">
          <label htmlFor="regionSelect">Server Region</label>
          <select
            id="regionSelect"
            value={serverRegion}
            onChange={(e) => setServerRegion(e.target.value as ServerRegion)}
          >
            <option value="international">International (www.livoltek-portal.com)</option>
            <option value="european">Europe / EMEA (evs.livoltek-portal.com)</option>
            <option value="custom">Custom Server URL</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="pollSec">Auto-Sync Interval (sec)</label>
          <input
            id="pollSec"
            type="number"
            min={5}
            max={300}
            value={pollIntervalSec}
            onChange={(e) => setPollIntervalSec(Number(e.target.value) || 10)}
          />
        </div>
      </div>

      {serverRegion === 'custom' && (
        <div className="field">
          <label htmlFor="customUrl">Custom Base URL</label>
          <input
            id="customUrl"
            type="url"
            placeholder={
              authMode === 'portal'
                ? 'https://www.livoltek-portal.com'
                : 'https://api.livoltek-portal.com:8081'
            }
            value={customServerUrl}
            onChange={(e) => setCustomServerUrl(e.target.value)}
          />
        </div>
      )}

      {authMode === 'portal' && (
        <>
          <div className="form-grid form-grid--2">
            <div className="field">
              <label htmlFor="portalAccount">Email or Phone</label>
              <input
                id="portalAccount"
                type="text"
                autoComplete="username"
                placeholder={
                  existingConfig?.portalAccountMasked
                    ? `Saved (${existingConfig.portalAccountMasked})`
                    : 'you@example.com or phone'
                }
                value={portalAccount}
                onChange={(e) => {
                  const v = e.target.value;
                  setPortalAccount(v);
                  if (v.includes('@')) setPortalAccountType('email');
                }}
              />
            </div>

            <div className="field">
              <label htmlFor="portalAccountType">Account Type</label>
              <select
                id="portalAccountType"
                value={portalAccountType}
                onChange={(e) => setPortalAccountType(e.target.value as 'email' | 'phone')}
              >
                <option value="email">Email</option>
                <option value="phone">Phone Number</option>
              </select>
            </div>
          </div>

          <div className="field">
            <label htmlFor="portalPassword">Password</label>
            <input
              id="portalPassword"
              type="password"
              autoComplete="current-password"
              placeholder={
                existingConfig?.hasPortalCredentials
                  ? 'Saved (MD5 hashed) — leave blank to keep'
                  : 'Your My Livoltek password'
              }
              value={portalPassword}
              onChange={(e) => setPortalPassword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handlePortalSignIn();
              }}
            />
            <span className="field-hint">
              Stored locally only as an MD5 hash. Tokens refresh silently with automatic live push updates.
            </span>
          </div>

          {captchaImage && (
            <div className="disclosure" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontWeight: 600, fontSize: 'var(--text-xs)' }}>
                Verification Code Required by Livoltek
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <img
                  src={captchaImage.startsWith('data:') ? captchaImage : `data:image/jpeg;base64,${captchaImage}`}
                  alt="Livoltek verification code"
                  style={{ height: 42, borderRadius: 6, border: '1px solid var(--border-strong)' }}
                />
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  onClick={refreshCaptcha}
                  disabled={loadingCaptcha}
                >
                  <RefreshCw size={13} className={loadingCaptcha ? 'spin' : undefined} />
                  New Image
                </button>
              </div>
              <div className="field">
                <input
                  type="text"
                  autoComplete="off"
                  placeholder="Type the characters shown above"
                  value={captchaCode}
                  onChange={(e) => setCaptchaCode(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handlePortalSignIn();
                  }}
                />
              </div>
            </div>
          )}

          {portalDevices.length > 0 && (
            <div className="field">
              <label htmlFor="portalDevSelect">Select Device</label>
              <select
                id="portalDevSelect"
                value={selectedPortalDeviceId}
                onChange={(e) => setSelectedPortalDeviceId(e.target.value)}
              >
                {portalDevices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.model} · {d.sn} — {d.stationName}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="field">
            <label htmlFor="batCapPortal">Battery Capacity kWh (optional)</label>
            <input
              id="batCapPortal"
              type="number"
              step="0.1"
              min="0"
              placeholder="e.g. 5.12 or 10.24 (enables time-to-empty/full ETA)"
              value={batteryCapacityKwh}
              onChange={(e) => setBatteryCapacityKwh(e.target.value)}
            />
          </div>

          {statusMsg && (
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--state-ok-ink)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <CheckCircle2 size={14} />
              {statusMsg}
            </div>
          )}

          {error && <div className="notice-banner notice-banner--danger">{error}</div>}

          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', paddingTop: 4 }}>
            <div>
              {showDisconnect && (
                <button
                  type="button"
                  className="btn btn--danger"
                  onClick={handleDisconnect}
                  disabled={disconnecting}
                >
                  <LogOut size={14} />
                  Disconnect
                </button>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {onCancel && (
                <button type="button" className="btn btn--secondary" onClick={onCancel}>
                  Cancel
                </button>
              )}
              {portalDevices.length > 1 || canSaveExistingPortal ? (
                <>
                  <button
                    type="button"
                    className="btn btn--secondary"
                    onClick={handlePortalSignIn}
                    disabled={testing}
                  >
                    {testing && <Loader2 size={14} className="spin" />}
                    Re-Scan
                  </button>
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={handleSavePortal}
                    disabled={saving || !selectedPortalDeviceId}
                  >
                    {saving && <Loader2 size={14} className="spin" />}
                    Save Changes
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={handlePortalSignIn}
                  disabled={testing}
                >
                  {testing && <Loader2 size={14} className="spin" />}
                  Sign In &amp; Connect
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {authMode === 'openapi' && (
        <>
          <div className="disclosure">
            <button
              type="button"
              onClick={() => setShowGuide((v) => !v)}
              style={{
                background: 'none',
                border: 'none',
                padding: 0,
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontSize: 'var(--text-xs)',
                fontWeight: 600,
                color: 'var(--ink-primary)',
                cursor: 'pointer',
              }}
            >
              <span>How to generate Open API keys in Livoltek Portal</span>
              {showGuide ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>
            {showGuide && (
              <ol style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 12, color: 'var(--ink-secondary)', lineHeight: 1.55 }}>
                <li>
                  Open{' '}
                  <a href="https://www.livoltek-portal.com" target="_blank" rel="noreferrer">
                    www.livoltek-portal.com
                  </a>{' '}
                  or{' '}
                  <a href="https://evs.livoltek-portal.com" target="_blank" rel="noreferrer">
                    evs.livoltek-portal.com
                  </a>
                  .
                </li>
                <li>Go to <strong>Profile</strong> → <strong>Token</strong> → click <strong>+ Add</strong>.</li>
                <li>Go to <strong>Security ID</strong> → click <strong>+ Add</strong> → copy <code>secuid</code> and API key.</li>
              </ol>
            )}
          </div>

          {/* Per design system: non-password secrets use type="text" autocomplete="off" */}
          <div className="form-grid form-grid--2">
            <div className="field">
              <label htmlFor="secuid">Security ID (secuid)</label>
              <input
                id="secuid"
                type="text"
                autoComplete="off"
                spellCheck={false}
                placeholder={
                  existingConfig?.secuidMasked ? `Saved (${existingConfig.secuidMasked})` : 'Paste secuid'
                }
                value={secuid}
                onChange={(e) => setSecuid(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="apiKey">API Key (key)</label>
              <input
                id="apiKey"
                type="text"
                autoComplete="off"
                spellCheck={false}
                placeholder={existingConfig?.hasOpenApiCredentials ? 'Saved — leave blank to keep' : 'Paste API key'}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="userToken">User Token (userToken)</label>
            <input
              id="userToken"
              type="text"
              autoComplete="off"
              spellCheck={false}
              placeholder={existingConfig?.hasOpenApiCredentials ? 'Saved — leave blank to keep' : 'Paste user token'}
              value={userToken}
              onChange={(e) => setUserToken(e.target.value)}
            />
          </div>

          {sites.length > 0 && (
            <div className="form-grid form-grid--2">
              <div className="field">
                <label htmlFor="siteSelect">Select Site</label>
                <select
                  id="siteSelect"
                  value={selectedSiteId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedSiteId(id);
                    const st = sites.find((s) => s.id === id);
                    setSelectedDeviceSn(st?.devices[0]?.sn || '');
                  }}
                >
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.id})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="devSelect">Select Inverter</label>
                <select
                  id="devSelect"
                  value={selectedDeviceSn}
                  onChange={(e) => setSelectedDeviceSn(e.target.value)}
                >
                  {availableOpenApiDevices.length === 0 && <option value="">No devices found</option>}
                  {availableOpenApiDevices.map((d) => (
                    <option key={d.sn || d.id} value={d.sn}>
                      {d.model} ({d.sn})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {statusMsg && (
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--state-ok-ink)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <CheckCircle2 size={14} />
              {statusMsg}
            </div>
          )}

          {error && <div className="notice-banner notice-banner--danger">{error}</div>}

          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', paddingTop: 4 }}>
            <div>
              {showDisconnect && (
                <button
                  type="button"
                  className="btn btn--danger"
                  onClick={handleDisconnect}
                  disabled={disconnecting}
                >
                  <LogOut size={14} />
                  Disconnect
                </button>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {onCancel && (
                <button type="button" className="btn btn--secondary" onClick={onCancel}>
                  Cancel
                </button>
              )}
              <button
                type="button"
                className="btn btn--secondary"
                onClick={handleTestOpenApi}
                disabled={testing}
              >
                {testing && <Loader2 size={14} className="spin" />}
                Test &amp; Discover
              </button>
              <button
                type="button"
                className="btn btn--primary"
                onClick={handleSaveOpenApi}
                disabled={saving || !canSaveOpenApi}
              >
                {saving && <Loader2 size={14} className="spin" />}
                Save &amp; Connect
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

interface ConnectScreenProps {
  onConnected: (snapshot: DashboardSnapshot) => void;
}

export function ConnectScreen({ onConnected }: ConnectScreenProps) {
  const [config, setConfig] = useState<PublicConfig | null>(null);

  useEffect(() => {
    fetchConfig()
      .then(setConfig)
      .catch(() => setConfig(null));
  }, []);

  return (
    <div
      className="app-shell"
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        padding: 16,
      }}
    >
      <div className="panel" style={{ width: 'min(540px, 100%)', display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div className="brand-mark" aria-hidden="true">
            <BrandMark size={22} />
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: 'var(--text-lg)', fontWeight: 700 }}>
              Livoltek Open
            </h1>
            <p className="panel__sub">
              Real-time solar telemetry — direct sign-in with your My Livoltek account.
            </p>
          </div>
        </div>

        <ConnectionForm existingConfig={config} onConnected={onConnected} />
      </div>
    </div>
  );
}
