import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  disconnectConfig,
  hashPortalPassword,
  loadConfig,
  saveConfig,
  toPublicConfig,
} from './configStore';
import { LivoltekClient, resolveServerUrl } from './livoltekClient';
import { LivoltekPoller } from './poller';
import {
  LivoltekPortalClient,
  PortalCaptchaRequiredError,
  resolvePortalUrl,
} from './portalClient';
import type { SaveConfigInput, ServerRegion } from './types';

const PORT = Number(process.env.PORT) || 3456;
const HOST = '0.0.0.0';

const app = express();
const STARTED_AT_MS = Date.now();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});
app.use(cors());
app.use(express.json({ limit: '128kb' }));
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

let currentConfig = loadConfig();
const poller = new LivoltekPoller(currentConfig);

app.get('/api/health', (_req, res) => {
  const snapshot = poller.getSnapshot();
  res.json({
    ok: true,
    version: '2.0.0',
    uptimeSec: Math.round((Date.now() - STARTED_AT_MS) / 1000),
    configured: snapshot.configured,
    mode: snapshot.mode,
    status: snapshot.connection.status,
  });
});

app.get('/api/config', (_req, res) => {
  res.json(toPublicConfig(currentConfig));
});

app.get('/api/portal/captcha', async (req, res) => {
  try {
    const regionParam = String(req.query.serverRegion || currentConfig.serverRegion) as ServerRegion;
    const customUrl = typeof req.query.customServerUrl === 'string'
      ? req.query.customServerUrl
      : currentConfig.customServerUrl;
    const client = new LivoltekPortalClient({
      baseUrl: resolvePortalUrl(regionParam, customUrl),
      account: '',
      passwordMd5: '',
    });
    const captcha = await client.getCaptcha();
    res.json({ ok: true, ...captcha });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to load CAPTCHA image',
    });
  }
});

app.post('/api/test-portal-login', async (req, res) => {
  const body = req.body as Partial<{
    serverRegion: ServerRegion;
    customServerUrl: string;
    account: string;
    accountType: 'email' | 'phone';
    password: string;
    imageId: string;
    imageCode: string;
  }>;

  const serverRegion = body.serverRegion ?? currentConfig.serverRegion;
  const customServerUrl = body.customServerUrl ?? currentConfig.customServerUrl;
  const account = body.account && body.account.trim() ? body.account.trim() : currentConfig.portalAccount;
  const passwordMd5 = body.password && body.password.length > 0
    ? hashPortalPassword(body.password)
    : currentConfig.portalPasswordMd5;
  const accountType = body.accountType ?? (account.includes('@') ? 'email' : 'phone');

  if (!account || !passwordMd5) {
    res.status(400).json({
      ok: false,
      error: 'Please enter your My Livoltek email/phone and password.',
    });
    return;
  }

  const client = new LivoltekPortalClient({
    baseUrl: resolvePortalUrl(serverRegion, customServerUrl),
    account,
    accountType,
    passwordMd5,
  });

  try {
    await client.login(
      true,
      body.imageId && body.imageCode
        ? { imageId: body.imageId, imageCode: body.imageCode }
        : undefined
    );
    const devices = await client.listDevices();
    res.json({ ok: true, devices });
  } catch (err) {
    if (err instanceof PortalCaptchaRequiredError) {
      try {
        const captcha = await client.getCaptcha();
        res.status(400).json({
          ok: false,
          captchaRequired: true,
          imageId: captcha.imageId,
          imageBase64: captcha.imageBase64,
          error: err.message,
        });
        return;
      } catch {
        res.status(400).json({
          ok: false,
          captchaRequired: true,
          error: err.message,
        });
        return;
      }
    }
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Portal sign-in failed',
    });
  }
});

app.post('/api/test-connection', async (req, res) => {
  try {
    const body = req.body as Partial<{
      serverRegion: ServerRegion;
      customServerUrl: string;
      secuid: string;
      key: string;
      userToken: string;
    }>;

    const serverRegion = body.serverRegion ?? currentConfig.serverRegion;
    const customServerUrl = body.customServerUrl ?? currentConfig.customServerUrl;
    const secuid = body.secuid && body.secuid.trim() ? body.secuid.trim() : currentConfig.secuid;
    const key = body.key && body.key.trim() ? body.key : currentConfig.key;
    const userToken =
      body.userToken && body.userToken.trim() ? body.userToken.trim() : currentConfig.userToken;

    if (!secuid || !key || !userToken) {
      res.status(400).json({
        ok: false,
        error: 'Please enter Security ID (secuid), API Key (key), and User Token (userToken).',
      });
      return;
    }

    const client = new LivoltekClient({
      baseUrl: resolveServerUrl(serverRegion, customServerUrl),
      secuid,
      key,
      userToken,
    });

    await client.login(true);
    const sites = await client.discoverSitesAndDevices();

    res.json({ ok: true, sites });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Connection test failed',
    });
  }
});

app.post('/api/config', async (req, res) => {
  try {
    const body = req.body as SaveConfigInput;
    const prevSaved = currentConfig.savedDevices ?? [];
    const deviceId = body.portalDeviceId || body.deviceId || currentConfig.portalDeviceId || currentConfig.deviceId;
    let nextSaved = body.savedDevices ?? prevSaved;
    if (deviceId && !nextSaved.some((d) => d.deviceId === deviceId)) {
      nextSaved = [
        ...nextSaved,
        {
          deviceId,
          stationId: body.portalStationId || body.siteId || currentConfig.portalStationId || currentConfig.siteId,
          siteName: body.siteName || currentConfig.siteName || 'Livoltek Site',
          sn: body.deviceSn || currentConfig.deviceSn || '',
          model: body.deviceModel || currentConfig.deviceModel || 'Livoltek Inverter',
          templateId: body.portalTemplateId || currentConfig.portalTemplateId || '',
        },
      ];
    }
    currentConfig = saveConfig({ ...body, configured: true, savedDevices: nextSaved });
    await poller.reconfigure(currentConfig);
    res.json({
      ok: true,
      config: toPublicConfig(currentConfig),
      snapshot: poller.getSnapshot(),
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to save configuration',
    });
  }
});

app.post('/api/devices/switch', async (req, res) => {
  try {
    const { deviceId } = req.body as { deviceId?: string };
    const target = (currentConfig.savedDevices ?? []).find((d) => d.deviceId === String(deviceId || ''));
    if (!target) {
      res.status(404).json({ ok: false, error: 'Saved device not found.' });
      return;
    }
    currentConfig = saveConfig({
      portalDeviceId: target.deviceId,
      portalStationId: target.stationId,
      portalTemplateId: target.templateId || '',
      deviceId: target.deviceId,
      siteId: target.stationId,
      siteName: target.siteName,
      deviceSn: target.sn,
      deviceModel: target.model,
    });
    await poller.reconfigure(currentConfig);
    res.json({
      ok: true,
      config: toPublicConfig(currentConfig),
      snapshot: poller.getSnapshot(),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Switch failed' });
  }
});

app.post('/api/disconnect', async (_req, res) => {
  try {
    currentConfig = disconnectConfig();
    await poller.reconfigure(currentConfig);
    res.json({
      ok: true,
      config: toPublicConfig(currentConfig),
      snapshot: poller.getSnapshot(),
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to disconnect',
    });
  }
});

app.get('/api/dashboard', (_req, res) => {
  res.json(poller.getSnapshot());
});

app.get('/api/history', async (req, res) => {
  try {
    const range = String(req.query.range || 'today');
    const data = await poller.getHistoryRange(range);
    res.json({ ok: true, ...data });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'History fetch failed' });
  }
});

app.get('/api/outages', (_req, res) => {
  res.json({ ok: true, outages: poller.getOutages() });
});

app.get('/api/alerts', (_req, res) => {
  res.json({ ok: true, alerts: poller.getAlerts() });
});

app.post('/api/alerts/test', async (_req, res) => {
  try {
    const event = await poller.sendTestAlert();
    res.json({ ok: true, event });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Test alert failed' });
  }
});

app.post('/api/alerts/clear', (_req, res) => {
  try {
    const cleared = poller.clearAlerts();
    res.json({ ok: true, cleared, snapshot: poller.getSnapshot() });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Clear alerts failed' });
  }
});

app.get('/api/storage/stats', (_req, res) => {
  res.json({ ok: true, stats: poller.getStorageStats() });
});

function csvSafe(val: unknown): string {
  const s = String(val ?? '').replace(/[\r\n]+/g, ' ');
  const neutralized = /^[=+\-@\t]/.test(s) ? `'${s}` : s;
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

app.get('/api/export/csv', (_req, res) => {
  const snap = poller.getSnapshot();
  const safeSite = snap.site.name.replace(/[\r\n]+/g, ' ');
  const safeModel = snap.device.model.replace(/[\r\n]+/g, ' ');
  const lines: string[] = [
    '# Livoltek Open Telemetry Export',
    `# Site: ${safeSite} | Model: ${safeModel}`,
    '',
    'Section,TimestampOrDate,PV_kW_or_kWh,Load_kW_or_kWh,Grid_kW_or_Import_kWh,Battery_kW_or_Export_kWh,SoC_Pct',
  ];
  for (const pt of snap.powerCurve) {
    lines.push(
      ['PowerCurve', new Date(pt.ts).toISOString(), pt.pvKw, pt.loadKw, pt.gridKw, pt.batteryKw, pt.socPct ?? '']
        .map((c, idx) => (idx <= 1 ? csvSafe(c) : String(c)))
        .join(',')
    );
  }
  for (const d of snap.dailyHistory) {
    lines.push(
      ['DailyEnergy', d.date, d.pvYieldKwh ?? '', '', d.gridImportKwh ?? '', d.gridExportKwh ?? '', '']
        .map((c, idx) => (idx <= 1 ? csvSafe(c) : String(c)))
        .join(',')
    );
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="livoltek-telemetry.csv"');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(lines.join('\r\n'));
});

app.get('/api/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const send = (data: unknown) => {
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  send(poller.getSnapshot());
  const unsubscribe = poller.subscribe(send);
  const keepalive = setInterval(() => {
    res.write(': ping\n\n');
  }, 20_000);

  req.on('close', () => {
    clearInterval(keepalive);
    unsubscribe();
  });
});

app.post('/api/refresh', async (_req, res) => {
  try {
    const snapshot = await poller.forceRefresh();
    res.json(snapshot);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Refresh failed',
    });
  }
});

// Serve production frontend bundle if available
const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(path.join(distDir, 'index.html'))) {
  app.use(
    '/assets',
    express.static(path.join(distDir, 'assets'), {
      maxAge: '1y',
      immutable: true,
    })
  );
  app.use(
    '/models',
    express.static(path.join(distDir, 'models'), {
      maxAge: '1h',
    })
  );
  app.use(express.static(distDir, { maxAge: 0 }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) {
      next();
      return;
    }
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

function getLanUrls(port: number): string[] {
  const urls: string[] = [];
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    if (!entries) continue;
    for (const net of entries) {
      if (net.family === 'IPv4' && !net.internal) {
        urls.push(`http://${net.address}:${port}`);
      }
    }
  }
  return urls;
}

const server = app.listen(PORT, HOST, () => {
  console.log(`\n  Livoltek Open server running:`);
  console.log(`  ➜  Local:   http://localhost:${PORT}`);
  for (const url of getLanUrls(PORT)) {
    console.log(`  ➜  Phone:   ${url}`);
  }
  console.log(
    `  ➜  Mode:    ${currentConfig.configured ? `LIVE (${currentConfig.authMode})` : 'UNCONFIGURED (sign in required)'}\n`
  );
});

process.on('SIGINT', () => {
  poller.stop();
  server.close(() => process.exit(0));
});
process.on('SIGTERM', () => {
  poller.stop();
  server.close(() => process.exit(0));
});
