import express from 'express';
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import {
  ROOT_DIR,
  readAllData,
  writeDataFile,
  backupFile,
  validateProfile,
  validatePlan,
  validateLogs,
  validateLogEntry,
  validateBundle,
  diffPlans,
  computeSummary,
  buildCoachBriefMarkdown,
} from './validation.mjs';
import { getLanIps, ensureHttpsCerts } from '../scripts/setup-https.mjs';

const HTTP_PORT = Number(process.env.PORT || 3456);
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 3457);
const SERVE_STATIC = process.argv.includes('--serve-static') || process.env.SERVE_STATIC === '1';

const app = express();
app.use(express.json({ limit: '5mb' }));

// Simple CORS for LAN dev setups
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// Helper: server LAN info + QR code SVG
async function buildServerInfo() {
  const lanIps = getLanIps();
  const primaryIp = lanIps[0] || null;
  const certExists = fs.existsSync(path.join(ROOT_DIR, '.certs/server.crt'));
  const webHttpPort = SERVE_STATIC ? HTTP_PORT : 5173;
  const webHttpsPort = SERVE_STATIC ? HTTPS_PORT : 5173;

  const urls = {
    localHttp: `http://localhost:${webHttpPort}`,
    lanHttp: primaryIp ? `http://${primaryIp}:${webHttpPort}` : null,
    lanHttps: primaryIp && certExists ? `https://${primaryIp}:${webHttpsPort}` : null,
  };

  const preferredMobileUrl = urls.lanHttps || urls.lanHttp || urls.localHttp;
  let qrSvg = null;
  try {
    qrSvg = await QRCode.toString(preferredMobileUrl, {
      type: 'svg',
      margin: 1,
      width: 180,
      color: { dark: '#f4f4f5', light: '#00000000' },
    });
  } catch {
    qrSvg = null;
  }

  return {
    lanIps,
    httpsEnabled: certExists,
    serveStatic: SERVE_STATIC,
    urls,
    preferredMobileUrl,
    qrSvg,
  };
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

app.get('/api/server-info', async (_req, res) => {
  try {
    const info = await buildServerInfo();
    res.json(info);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/state', (_req, res) => {
  try {
    const { profile, plan, logs } = readAllData();
    const summary = computeSummary(logs, plan);
    res.json({ profile, plan, logs, summary });
  } catch (err) {
    res.status(500).json({ error: `Failed to read data files: ${err.message}` });
  }
});

app.put('/api/profile', (req, res) => {
  const incoming = req.body;
  const check = validateProfile(incoming);
  if (!check.valid) {
    return res.status(400).json({ valid: false, errors: check.errors });
  }
  backupFile('profile');
  writeDataFile('profile', incoming);
  res.json({ ok: true, profile: incoming });
});

app.post('/api/logs', (req, res) => {
  try {
    const { plan, logs } = readAllData();
    const body = req.body || {};
    const now = new Date();
    const localDate =
      body.date ||
      `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    const entry = {
      id: body.id || `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: body.timestamp || now.toISOString(),
      date: localDate,
      exerciseId: body.exerciseId,
      exerciseTitle: body.exerciseTitle,
      durationSeconds: Number(body.durationSeconds),
      ...(body.routineId ? { routineId: body.routineId } : {}),
      ...(typeof body.bpm === 'number' ? { bpm: Math.round(body.bpm) } : {}),
      ...(typeof body.fretOffset === 'number' ? { fretOffset: Math.round(body.fretOffset) } : {}),
      ...(typeof body.actualStartFret === 'number' ? { actualStartFret: Math.round(body.actualStartFret) } : {}),
      ...(body.omcPair ? { omcPair: String(body.omcPair) } : {}),
      ...(typeof body.omcCount === 'number' ? { omcCount: Math.round(body.omcCount) } : {}),
      ...(typeof body.rating === 'number' ? { rating: Math.round(body.rating) } : {}),
      ...(body.note && String(body.note).trim() ? { note: String(body.note).trim() } : {}),
    };

    const check = validateLogEntry(entry);
    if (!check.valid) {
      return res.status(400).json({ valid: false, errors: check.errors });
    }

    const updatedLogs = {
      schemaVersion: '1.0.0',
      entries: [...logs.entries, entry],
    };
    const fullCheck = validateLogs(updatedLogs);
    if (!fullCheck.valid) {
      return res.status(400).json({ valid: false, errors: fullCheck.errors });
    }

    writeDataFile('logs', updatedLogs);
    const summary = computeSummary(updatedLogs, plan);
    res.status(201).json({ ok: true, entry, logs: updatedLogs, summary });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/logs/:id', (req, res) => {
  try {
    const { plan, logs } = readAllData();
    const targetId = req.params.id;
    const before = logs.entries.length;
    const updatedLogs = {
      schemaVersion: '1.0.0',
      entries: logs.entries.filter((e) => e.id !== targetId),
    };
    if (updatedLogs.entries.length === before) {
      return res.status(404).json({ error: `Log entry "${targetId}" not found` });
    }
    backupFile('logs');
    writeDataFile('logs', updatedLogs);
    const summary = computeSummary(updatedLogs, plan);
    res.json({ ok: true, logs: updatedLogs, summary });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/export/bundle', (_req, res) => {
  try {
    const { profile, plan, logs } = readAllData();
    const bundle = {
      schemaVersion: '1.0.0',
      kind: 'guitar-assist-bundle',
      exportedAt: new Date().toISOString(),
      profile,
      plan,
      logs,
      summary: computeSummary(logs, plan),
    };
    res.setHeader('Content-Disposition', 'attachment; filename="guitar-assist.bundle.v1.json"');
    res.json(bundle);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/export/plan', (_req, res) => {
  try {
    const { plan } = readAllData();
    res.setHeader('Content-Disposition', `attachment; filename="${plan.planId || 'plan'}.v1.json"`);
    res.json(plan);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/export/brief', (_req, res) => {
  try {
    const { profile, plan, logs } = readAllData();
    const markdown = buildCoachBriefMarkdown(profile, plan, logs);
    res.json({ markdown, exportedAt: new Date().toISOString() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/import/plan', (req, res) => {
  try {
    const dryRun = req.query.dryRun === 'true';
    const incoming = req.body;
    const check = validatePlan(incoming);
    if (!check.valid) {
      return res.status(400).json({ valid: false, errors: check.errors });
    }

    const { plan: currentPlan, logs } = readAllData();
    const diff = diffPlans(currentPlan, incoming);

    if (dryRun) {
      return res.json({ valid: true, dryRun: true, diff });
    }

    const backupPath = backupFile('plan');
    writeDataFile('plan', incoming);
    const summary = computeSummary(logs, incoming);
    res.json({
      valid: true,
      applied: true,
      backupPath: backupPath ? path.relative(ROOT_DIR, backupPath) : null,
      diff,
      plan: incoming,
      summary,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/import/bundle', (req, res) => {
  try {
    const dryRun = req.query.dryRun === 'true';
    const incoming = req.body;
    const check = validateBundle(incoming);
    if (!check.valid) {
      return res.status(400).json({ valid: false, errors: check.errors });
    }

    const { plan: currentPlan, logs: currentLogs } = readAllData();
    const planDiff = diffPlans(currentPlan, incoming.plan);
    const diff = {
      planDiff,
      logsCount: { before: currentLogs.entries.length, after: incoming.logs.entries.length },
    };

    if (dryRun) {
      return res.json({ valid: true, dryRun: true, diff });
    }

    backupFile('profile');
    backupFile('plan');
    backupFile('logs');

    writeDataFile('profile', incoming.profile);
    writeDataFile('plan', incoming.plan);
    writeDataFile('logs', incoming.logs);

    const summary = computeSummary(incoming.logs, incoming.plan);
    res.json({
      valid: true,
      applied: true,
      diff,
      profile: incoming.profile,
      plan: incoming.plan,
      logs: incoming.logs,
      summary,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

if (SERVE_STATIC) {
  const distDir = path.join(ROOT_DIR, 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    console.warn('⚠️  dist/ not found. Run `npm run build` before starting with --serve-static.');
  }
}

// Start HTTP server
const httpServer = http.createServer(app);
httpServer.listen(HTTP_PORT, '0.0.0.0', () => {
  const lanIps = getLanIps();
  console.log(`\n🎸 GuitarAssist Server running${SERVE_STATIC ? ' (Static + API)' : ' (API only)'}:`);
  console.log(`   Local HTTP:  http://localhost:${HTTP_PORT}`);
  for (const ip of lanIps) {
    console.log(`   LAN HTTP:    http://${ip}:${HTTP_PORT}`);
  }
});

// Start HTTPS server when serving static (or certs exist) so Android LAN gets Microphone & Wake Lock
const certPath = path.join(ROOT_DIR, '.certs/server.crt');
const keyPath = path.join(ROOT_DIR, '.certs/server.key');

let certsReady = fs.existsSync(certPath) && fs.existsSync(keyPath);
if (!certsReady && SERVE_STATIC) {
  try {
    ensureHttpsCerts();
    certsReady = true;
  } catch (err) {
    console.warn(`⚠️  Could not auto-generate HTTPS certs: ${err.message}`);
  }
}

if (certsReady && SERVE_STATIC) {
  const httpsServer = https.createServer(
    {
      key: fs.readFileSync(keyPath),
      cert: fs.readFileSync(certPath),
    },
    app
  );
  httpsServer.listen(HTTPS_PORT, '0.0.0.0', () => {
    const lanIps = getLanIps();
    console.log(`   Local HTTPS: https://localhost:${HTTPS_PORT}`);
    for (const ip of lanIps) {
      console.log(`   LAN HTTPS:   https://${ip}:${HTTPS_PORT}  (安卓手机麦克风推荐)`);
    }
    console.log('');
  });
}
