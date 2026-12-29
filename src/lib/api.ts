import type {
  DashboardSnapshot,
  DiscoveredPortalDevice,
  DiscoveredSite,
  PublicConfig,
  SaveConfigInput,
  ServerRegion,
} from '../../server/types';

export async function fetchDashboard(): Promise<DashboardSnapshot> {
  const res = await fetch('/api/dashboard');
  if (!res.ok) throw new Error(`Failed to load dashboard (HTTP ${res.status})`);
  return (await res.json()) as DashboardSnapshot;
}

export async function triggerRefresh(): Promise<DashboardSnapshot> {
  const res = await fetch('/api/refresh', { method: 'POST' });
  if (!res.ok) throw new Error(`Refresh failed (HTTP ${res.status})`);
  return (await res.json()) as DashboardSnapshot;
}

export async function fetchConfig(): Promise<PublicConfig> {
  const res = await fetch('/api/config');
  if (!res.ok) throw new Error(`Failed to load config (HTTP ${res.status})`);
  return (await res.json()) as PublicConfig;
}

export async function fetchPortalCaptcha(
  serverRegion: ServerRegion,
  customServerUrl?: string
): Promise<{ ok: boolean; imageId?: string; imageBase64?: string; error?: string }> {
  const params = new URLSearchParams({ serverRegion });
  if (customServerUrl) params.set('customServerUrl', customServerUrl);
  const res = await fetch(`/api/portal/captcha?${params.toString()}`);
  return (await res.json()) as {
    ok: boolean;
    imageId?: string;
    imageBase64?: string;
    error?: string;
  };
}

export async function testPortalLogin(payload: {
  serverRegion: ServerRegion;
  customServerUrl?: string;
  account?: string;
  accountType?: 'email' | 'phone';
  password?: string;
  imageId?: string;
  imageCode?: string;
}): Promise<{
  ok: boolean;
  devices?: DiscoveredPortalDevice[];
  captchaRequired?: boolean;
  imageId?: string;
  imageBase64?: string;
  error?: string;
}> {
  const res = await fetch('/api/test-portal-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as {
    ok: boolean;
    devices?: DiscoveredPortalDevice[];
    captchaRequired?: boolean;
    imageId?: string;
    imageBase64?: string;
    error?: string;
  };
}

export async function testConnection(payload: {
  serverRegion: ServerRegion;
  customServerUrl?: string;
  secuid?: string;
  key?: string;
  userToken?: string;
}): Promise<{ ok: boolean; sites?: DiscoveredSite[]; error?: string }> {
  const res = await fetch('/api/test-connection', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as { ok: boolean; sites?: DiscoveredSite[]; error?: string };
}

export async function saveConfigApi(
  payload: SaveConfigInput
): Promise<{ ok: boolean; config: PublicConfig; snapshot: DashboardSnapshot; error?: string }> {
  const res = await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as {
    ok: boolean;
    config: PublicConfig;
    snapshot: DashboardSnapshot;
    error?: string;
  };
}

export async function disconnectApi(): Promise<{
  ok: boolean;
  config: PublicConfig;
  snapshot: DashboardSnapshot;
}> {
  const res = await fetch('/api/disconnect', { method: 'POST' });
  return (await res.json()) as {
    ok: boolean;
    config: PublicConfig;
    snapshot: DashboardSnapshot;
  };
}
