/**
 * FloodGuard Relief Network — Node.js + Express Backend
 * - Serves static frontend from public/
 * - Persists SOS alerts, donor pledges, and NGO/donor accounts in data/db.json
 * - Broadcasts live cross-device updates over SSE (/api/stream)
 * - Forwards formatted SOS distress alerts to Telegram group via Bot API
 * - Authenticates NGO/rescue staff & donors with Mobile Number + Password (Node crypto scrypt + HMAC)
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;

// Telegram Bot Configuration (set via environment variables on Render, with fallback constants)
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || 'YOUR_TELEGRAM_BOT_TOKEN';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || 'YOUR_TELEGRAM_CHAT_ID';

const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

const ALLOWED_STATUSES = ['Pending', 'NGO Dispatched', 'Rescued & Verified'];

// -------------------- Local JSON Data Store --------------------

function createInitialDb() {
  return {
    auth_secret: crypto.randomBytes(32).toString('hex'),
    sos_requests: [],
    donations: [],
    users: []
  };
}

function ensureDb() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_PATH)) {
    const initial = createInitialDb();
    fs.writeFileSync(DB_PATH, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    const db = {
      auth_secret: parsed.auth_secret || crypto.randomBytes(32).toString('hex'),
      sos_requests: Array.isArray(parsed.sos_requests) ? parsed.sos_requests : [],
      donations: Array.isArray(parsed.donations) ? parsed.donations : [],
      users: Array.isArray(parsed.users) ? parsed.users : []
    };
    if (!parsed.auth_secret) {
      writeDb(db);
    }
    return db;
  } catch {
    const fallback = createInitialDb();
    fs.writeFileSync(DB_PATH, JSON.stringify(fallback, null, 2), 'utf8');
    return fallback;
  }
}

function readDb() {
  return ensureDb();
}

function writeDb(db) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpPath = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), 'utf8');
  try {
    fs.renameSync(tmpPath, DB_PATH);
  } catch {
    fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf8');
    if (fs.existsSync(tmpPath)) {
      fs.unlinkSync(tmpPath);
    }
  }
}

const initialDb = ensureDb();
const AUTH_SECRET = process.env.AUTH_SECRET || initialDb.auth_secret;

// -------------------- Crypto Auth Helpers --------------------

function normalizeMobile(mobile) {
  return String(mobile || '').replace(/\D/g, '').slice(-10);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  const parts = String(storedHash || '').split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  const derivedBuf = crypto.scryptSync(String(password), salt, 64);
  const originalBuf = Buffer.from(originalHex, 'hex');
  if (derivedBuf.length !== originalBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, originalBuf);
}

function signToken(user) {
  const payload = {
    id: user.id,
    mobile_no: user.mobile_no,
    org_name: user.org_name,
    role: user.role,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', AUTH_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', AUTH_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function sanitizeUser(user) {
  return {
    id: user.id,
    mobile_no: user.mobile_no,
    org_name: user.org_name,
    role: user.role,
    created_at: user.created_at
  };
}

function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const payload = verifyToken(token);
  if (!payload) {
    return res.status(401).json({ error: 'Sign in required to perform NGO/rescue status updates.' });
  }
  const db = readDb();
  const user = db.users.find((u) => u.id === payload.id && u.mobile_no === payload.mobile_no);
  if (!user) {
    return res.status(401).json({ error: 'Account session invalid. Please sign in again.' });
  }
  req.user = sanitizeUser(user);
  return next();
}

// -------------------- SOS Helpers & Telegram Forwarding --------------------

function computeSeverity(needs) {
  const arr = Array.isArray(needs) ? needs : [];
  const hasCritical = arr.some((item) => item === 'Boat Rescue' || item === 'Medicine');
  return hasCritical ? 'Critical' : 'Urgent';
}

function escapeTelegramMarkdown(value) {
  return String(value ?? '').replace(/([_*`\[])/g, '\\$1');
}

function formatIstTimestamp(isoDate) {
  return (
    new Date(isoDate).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    }) + ' IST'
  );
}

function isTelegramConfigured() {
  return (
    Boolean(TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID) &&
    !TELEGRAM_BOT_TOKEN.startsWith('YOUR_TELEGRAM_') &&
    !TELEGRAM_CHAT_ID.startsWith('YOUR_TELEGRAM_')
  );
}

async function sendTelegramAlert(record) {
  if (!isTelegramConfigured()) {
    console.log('[Telegram] Skipped alert (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID not configured).');
    return {
      sent: false,
      error: 'Telegram Bot Token or Group Chat ID is not configured on the server.'
    };
  }

  const priorityTag =
    record.severity === 'Critical' ? '🚨 *PRIORITY: CRITICAL*' : '⚠️ *PRIORITY: URGENT*';
  const lat = Number(record.latitude).toFixed(6);
  const lng = Number(record.longitude).toFixed(6);
  const mapsUrl = `https://maps.google.com/?q=${lat},${lng}`;
  const supplies =
    Array.isArray(record.needs) && record.needs.length > 0
      ? record.needs.map(escapeTelegramMarkdown).join(', ')
      : 'General Assistance';
  const victimName = escapeTelegramMarkdown(record.victim_name || 'Not provided');
  const victimMobile = escapeTelegramMarkdown(record.mobile_no || 'Not provided');
  const details = escapeTelegramMarkdown(record.message || 'No additional landmark details');
  const istTime = escapeTelegramMarkdown(formatIstTimestamp(record.created_at));

  const text = [
    `🆘 *FLOODGUARD RELIEF NETWORK — NEW SOS ALERT*`,
    `${priorityTag}`,
    ``,
    `👤 *Victim Name:* ${victimName}`,
    `📞 *Mobile Number:* ${victimMobile}`,
    `👥 *People Stranded:* ${record.people_count}`,
    `📦 *Requested Supplies:* ${supplies}`,
    `📝 *Landmark / Details:* ${details}`,
    `📍 *GPS Coordinates:* \`${lat}, ${lng}\``,
    `🗺️ *Google Maps:* [Open Live Location](${mapsUrl})`,
    `🕒 *Timestamp:* ${istTime}`,
    `🆔 *SOS ID:* \`${record.id}\``
  ].join('\n');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);

  try {
    const response = await fetch(
      `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: TELEGRAM_CHAT_ID,
          text,
          parse_mode: 'Markdown',
          disable_web_page_preview: false
        }),
        signal: controller.signal
      }
    );

    if (!response.ok) {
      let errDetail = `HTTP ${response.status}`;
      try {
        const errJson = await response.json();
        if (errJson && errJson.description) {
          errDetail = errJson.description;
        }
      } catch {
        const errText = await response.text().catch(() => '');
        if (errText) errDetail = errText;
      }
      console.error(`[Telegram] API error ${response.status}: ${errDetail}`);
      return { sent: false, error: `Telegram delivery error: ${errDetail}` };
    }
    return { sent: true, error: null };
  } catch (err) {
    console.error('[Telegram] Failed to send alert:', err.message);
    return {
      sent: false,
      error: err.name === 'AbortError'
        ? 'Telegram request timed out.'
        : `Network error reaching Telegram: ${err.message}`
    };
  } finally {
    clearTimeout(timeout);
  }
}

// -------------------- Server-Sent Events (SSE) --------------------

const sseClients = new Set();

function broadcastEvent(eventName, data) {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

setInterval(() => {
  for (const client of sseClients) {
    try {
      client.write(': ping\n\n');
    } catch {
      sseClients.delete(client);
    }
  }
}, 25000).unref();

// -------------------- Middleware & API Routes --------------------

app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    server: 'online',
    telegramConfigured: isTelegramConfigured(),
    service: 'FloodGuard Relief Network',
    timestamp: new Date().toISOString()
  });
});

app.get('/api/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  res.write(': connected\n\n');
  sseClients.add(res);

  req.on('close', () => {
    sseClients.delete(res);
  });
});

// Auth: Register (Mobile Number + User-Chosen Password)
app.post('/api/auth/register', (req, res) => {
  const mobile_no = normalizeMobile(req.body?.mobile_no);
  const password = String(req.body?.password || '');
  const org_name = String(req.body?.org_name || '').trim();
  const role = String(req.body?.role || 'NGO Staff').trim() || 'NGO Staff';

  if (mobile_no.length !== 10) {
    return res.status(400).json({ error: 'Please enter a valid 10-digit mobile number.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }
  if (!org_name) {
    return res.status(400).json({ error: 'Please enter your Name or Organization.' });
  }

  const db = readDb();
  const existing = db.users.find((u) => u.mobile_no === mobile_no);
  if (existing) {
    return res
      .status(409)
      .json({ error: 'An account with this mobile number already exists. Please sign in.' });
  }

  const newUser = {
    id: crypto.randomUUID(),
    mobile_no,
    password_hash: hashPassword(password),
    org_name,
    role,
    created_at: new Date().toISOString()
  };

  db.users.push(newUser);
  writeDb(db);

  const safeUser = sanitizeUser(newUser);
  const token = signToken(safeUser);
  return res.status(201).json({ token, user: safeUser });
});

// Auth: Login (Mobile Number + Password)
app.post('/api/auth/login', (req, res) => {
  const mobile_no = normalizeMobile(req.body?.mobile_no);
  const password = String(req.body?.password || '');

  if (mobile_no.length !== 10 || !password) {
    return res.status(400).json({ error: 'Enter your 10-digit mobile number and password.' });
  }

  const db = readDb();
  const user = db.users.find((u) => u.mobile_no === mobile_no);
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid mobile number or password.' });
  }

  const safeUser = sanitizeUser(user);
  const token = signToken(safeUser);
  return res.json({ token, user: safeUser });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

// SOS: List all active and resolved alerts sorted newest-first
app.get('/api/sos', (_req, res) => {
  const db = readDb();
  const sorted = [...db.sos_requests].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
  res.json(sorted);
});

// SOS: Create new alert + forward to Telegram group + broadcast SSE
app.post('/api/sos', async (req, res) => {
  const latitude = Number(req.body?.latitude);
  const longitude = Number(req.body?.longitude);
  const people_count = Math.max(1, Math.min(500, parseInt(req.body?.people_count, 10) || 1));
  const rawNeeds = Array.isArray(req.body?.needs) ? req.body.needs : [];
  const needs =
    rawNeeds.length > 0
      ? rawNeeds.map((n) => String(n).trim()).filter(Boolean)
      : ['General Assistance'];
  const victim_name = String(req.body?.victim_name || '').trim();
  const mobile_no = normalizeMobile(req.body?.mobile_no || req.body?.phone || '');
  const message = String(req.body?.message || '').trim();

  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return res.status(400).json({ error: 'Valid latitude and longitude coordinates are required.' });
  }

  const record = {
    id: crypto.randomUUID(),
    created_at: new Date().toISOString(),
    victim_name: victim_name || 'Emergency Victim',
    mobile_no: mobile_no || 'Not provided',
    latitude,
    longitude,
    people_count,
    needs,
    message,
    severity: computeSeverity(needs),
    status: 'Pending'
  };

  const db = readDb();
  db.sos_requests.unshift(record);
  writeDb(db);

  broadcastEvent('sos_created', record);

  const telegramResult = await sendTelegramAlert(record);

  return res.status(201).json({
    ok: true,
    webSaved: true,
    telegramSent: telegramResult.sent,
    telegramError: telegramResult.error || null,
    ...record
  });
});

// SOS: Retry Telegram delivery for an existing SOS record
app.post('/api/sos/:id/retry-telegram', async (req, res) => {
  const db = readDb();
  const record = db.sos_requests.find((item) => item.id === req.params.id);
  if (!record) {
    return res.status(404).json({ error: 'SOS alert not found.' });
  }
  const telegramResult = await sendTelegramAlert(record);
  return res.json({
    ok: true,
    webSaved: true,
    telegramSent: telegramResult.sent,
    telegramError: telegramResult.error || null
  });
});

// SOS: Update status (Pending | NGO Dispatched | Rescued & Verified) - NGO/rescue staff only
app.patch('/api/sos/:id', requireAuth, (req, res) => {
  const { id } = req.params;
  const status = String(req.body?.status || '').trim();

  if (!ALLOWED_STATUSES.includes(status)) {
    return res.status(400).json({
      error: `Invalid status. Allowed values: ${ALLOWED_STATUSES.join(', ')}`
    });
  }

  const db = readDb();
  const idx = db.sos_requests.findIndex((item) => item.id === id);
  if (idx === -1) {
    return res.status(404).json({ error: 'SOS alert not found.' });
  }

  const existing = db.sos_requests[idx];
  const nextSeverity =
    status === 'Rescued & Verified' ? 'Resolved' : computeSeverity(existing.needs);

  const updated = {
    ...existing,
    status,
    severity: nextSeverity,
    updated_at: new Date().toISOString(),
    updated_by: `${req.user.org_name} (${req.user.role})`
  };

  db.sos_requests[idx] = updated;
  writeDb(db);

  broadcastEvent('sos_updated', updated);

  return res.json(updated);
});

// Donors: List all pledges sorted newest-first
app.get('/api/donors', (_req, res) => {
  const db = readDb();
  const sorted = [...db.donations].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
  res.json(sorted);
});

// Donors: Create a new supply pledge
app.post('/api/donors', (req, res) => {
  const donor_name = String(req.body?.donor_name || '').trim();
  const donor_type = String(req.body?.donor_type || 'Direct to Families').trim();
  const target_ngo = String(req.body?.target_ngo || '').trim();
  const item_type = String(req.body?.item_type || '').trim();
  const quantity = String(req.body?.quantity || '').trim();
  const location = String(req.body?.location || '').trim();
  const phone = String(req.body?.phone || '').trim();

  if (!donor_name || !item_type || !quantity || !location || !phone) {
    return res.status(400).json({ error: 'Please complete all required donor pledge fields.' });
  }

  const record = {
    id: crypto.randomUUID(),
    created_at: new Date().toISOString(),
    donor_name,
    donor_type,
    target_ngo,
    item_type,
    quantity,
    location,
    phone
  };

  const db = readDb();
  db.donations.unshift(record);
  writeDb(db);

  broadcastEvent('donor_created', record);

  return res.status(201).json(record);
});

// Static frontend
app.use(express.static(PUBLIC_DIR));

app.get('/dashboard', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'dashboard.html'));
});

app.listen(PORT, () => {
  console.log(`FloodGuard Relief Network server running on port ${PORT}`);
});
