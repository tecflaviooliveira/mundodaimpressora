import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { driveScope, driveSync, googleDriveEmail } from './drive.mjs';
import QRCode from 'qrcode';
import bwipjs from 'bwip-js';
import { decryptSecret, encryptSecret, exchangeGoogleCode, googleAuthorizationUrl, googleConfiguration, refreshGoogleToken, sendGmail, sendWhatsAppDocument, tokenEncryptionConfigured, verifyWhatsApp, whatsappConfiguration } from './integrations.mjs';
import { migrateOrderStages, decide, emptyData, Invalid, itemTypes, localDate, mutate, paymentMethods, priorities, sampleData, stages, technologies, total } from './model.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const port = Number(process.env.PORT || 4317);
const requestedPublicUrl = process.env.BANCADA_PUBLIC_URL;
const publicOrigin = requestedPublicUrl ? new URL(requestedPublicUrl).origin : '';
const dataFile = resolve(root, process.env.BANCADA_DB || 'data/bancada.sqlite');
mkdirSync(resolve(dataFile, '..'), { recursive: true });
const db = new DatabaseSync(dataFile);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS workspace (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    version INTEGER NOT NULL,
    data TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS app_users (
    id TEXT PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE UNIQUE, password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin','technician')), active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS app_sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS provider_connections (
    provider TEXT PRIMARY KEY, credential TEXT NOT NULL, account_email TEXT NOT NULL DEFAULT '', connected_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS oauth_attempts (
    state_hash TEXT PRIMARY KEY, provider TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
  );
`);
const load = db.prepare('SELECT version, data FROM workspace WHERE id = 1');
const write = db.prepare('UPDATE workspace SET version = ?, data = ? WHERE id = 1');
if (!load.get()) {
  const data = process.env.BANCADA_DEMO === '0' ? emptyData() : sampleData();
  db.prepare('INSERT OR IGNORE INTO workspace VALUES (1, 0, ?)').run(JSON.stringify(data));
}

function readState() {
  const row = load.get();
  return { version: row.version, state: JSON.parse(row.data) };
}

const drive = driveSync(db, readState);

function transition(expectedVersion, update) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const { state, version } = readState();
    if (expectedVersion != null && version !== expectedVersion) {
      throw new HttpError(409, 'O cadastro mudou em outra sessão. Feche e reabra o formulário para conferir os dados atualizados.');
    }
    const result = update(state);
    write.run(version + 1, JSON.stringify(state));
    db.exec('COMMIT');
    return { state, version: version + 1, result };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function migrateOrderStagesIfNeeded() {
  const { state } = readState();
  if (state.orders.some(order => order.stageVersion !== 2 || !order.createdAt)) {
    transition(null, migrateOrderStages);
  }
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const headers = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'"
};
const response = (res, status, type, body) => {
  res.writeHead(status, { ...headers, 'Content-Type': type });
  res.end(body);
};
const json = (res, data, status = 200) => response(res, status, 'application/json; charset=utf-8', JSON.stringify(data));
const cookieName = 'bancada_session';
const hashToken = token => createHash('sha256').update(token).digest('hex');
function sessionUser(req) {
  const token = (req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
  if (!token) return null;
  const row = db.prepare('SELECT u.id, u.username, u.role FROM app_sessions s JOIN app_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.active=1').get(hashToken(decodeURIComponent(token)), Date.now());
  return row || null;
}
function setSession(res, user, secure) {
  const token = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO app_sessions (token_hash,user_id,expires_at) VALUES (?,?,?)').run(hashToken(token), user.id, Date.now() + 7 * 86400000);
  res.setHeader('Set-Cookie', `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800${secure ? '; Secure' : ''}`);
}
function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  return `scrypt$${salt}$${scryptSync(password, salt, 64).toString('hex')}`;
}
function validCredentials(body) {
  if (typeof body.username !== 'string' || !/^[\p{L}\p{N}._-]{3,50}$/u.test(body.username.trim())) throw new HttpError(400, 'Use um usuário com 3 a 50 letras, números, ponto, hífen ou sublinhado.');
  if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 200) throw new HttpError(400, 'A senha deve ter pelo menos 8 caracteres.');
}
function verifyPassword(password, saved) {
  const [, salt, key] = saved.split('$');
  const expected = Buffer.from(key, 'hex');
  const actual = scryptSync(password, salt, expected.length);
  return timingSafeEqual(actual, expected);
}
const safeUser = ({ id, username, role, created_at }) => ({ id, username, role, createdAt: created_at });

const mime = {
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8',
  woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf'
};
const publicPage = /^\/acompanhar\/([\da-f-]{36})$/i;
const trackingApi = /^\/api\/tracking\/([\da-f-]{36})$/i;
const printPage = /^\/imprimir\/(entrada|etiqueta|cobranca)\/([\w-]+)$/;

function publicView(state, token) {
  const order = state.orders.find(item => item.token === token);
  if (!order) throw new HttpError(404, 'Este link de acompanhamento expirou ou não existe.');
  const machine = state.equipment.find(item => item.id === order.equipmentId);
  const person = state.clients.find(item => item.id === order.clientId);
  const quote = order.quoteSentAt && total(order) > 0 ? {
    labor: order.labor, items: order.budget.map(({ name, quantity, price }) => ({ name, quantity, price })),
    total: total(order), approval: order.approval, available: !order.approval && !order.finalizedAt, revision: order.quoteToken
  } : null;
  return {
    number: order.number, client: person.name, machine: `${machine.brand} ${machine.model}`, serial: machine.serial,
    issue: order.issue, diagnosis: order.diagnosis,
    stage: stages[order.stage], stageIndex: order.stage, entry: order.entry, due: order.due,
    quote, quoteSentAt: order.quoteSentAt, logo: state.branding?.find(item => item.id === 'primary')?.logo ?? ''
  };
}

async function requestJson(req) {
  if (req.headers['sec-fetch-site'] === 'cross-site' || !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
    throw new HttpError(415, 'Formato de solicitação inválido.');
  }
  const buffers = [];
  let size = 0;
  for await (const buffer of req) {
    size += buffer.length;
    if (size > 16_500_000) throw new HttpError(413, 'O envio excedeu o tamanho permitido.');
    buffers.push(buffer);
  }
  try {
    const body = JSON.parse(Buffer.concat(buffers));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new HttpError(400, 'Solicitação inválida.');
  }
}

const links = (req) => publicOrigin || `http://${req.headers.host || `localhost:${port}`}`;
const metadata = req => ({ driveAvailable: true, stages, technologies, priorities, itemTypes, paymentMethods, today: localDate(), publicOrigin: links(req) });

function integrationStatus(user) {
  const gmail = googleConfiguration();
  const connection = db.prepare('SELECT account_email, connected_at FROM provider_connections WHERE provider = ?').get('gmail');
  const savedWhatsApp = db.prepare('SELECT account_email, connected_at FROM provider_connections WHERE provider = ?').get('whatsapp');
  const whatsappEnv = whatsappConfiguration();
  return {
    gmail: { configured: gmail.configured, missing: gmail.missing, connected: Boolean(connection), email: user.role === 'admin' ? connection?.account_email ?? '' : '', connectedAt: connection?.connected_at ?? '' },
    whatsapp: {
      configured: Boolean(savedWhatsApp || whatsappEnv.configured),
      connected: Boolean(savedWhatsApp || whatsappEnv.configured),
      missing: savedWhatsApp || whatsappEnv.configured ? [] : whatsappEnv.missing,
      source: savedWhatsApp ? 'app' : whatsappEnv.configured ? 'server' : '',
      canStore: tokenEncryptionConfigured(),
      label: user.role === 'admin' ? savedWhatsApp?.account_email ?? '' : '',
      connectedAt: savedWhatsApp?.connected_at ?? ''
    }
  };
}

function whatsappCredentials() {
  const saved = db.prepare('SELECT credential FROM provider_connections WHERE provider=?').get('whatsapp');
  if (saved) {
    const credentials = JSON.parse(decryptSecret(saved.credential));
    return { token: credentials.token, phoneNumberId: credentials.phoneNumberId, source: 'app' };
  }
  return {
    token: process.env.WHATSAPP_ACCESS_TOKEN || '',
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
    source: 'server'
  };
}

function integrationReturn(req, result) {
  const destination = new URL('/', 'http://localhost');
  destination.searchParams.set('integration', result);
  destination.hash = 'connections';
  return destination.pathname + destination.search + destination.hash;
}

async function googleCallback(req, res) {
  const requestUrl = new URL(req.url, 'http://localhost');
  const state = requestUrl.searchParams.get('state') || '';
  const attempt = state ? db.prepare('SELECT provider, user_id, expires_at FROM oauth_attempts WHERE state_hash=?').get(hashToken(state)) : null;
  const provider = attempt?.provider === 'drive' ? 'drive' : 'gmail';
  if (!attempt || attempt.expires_at < Date.now()) {
    if (state) db.prepare('DELETE FROM oauth_attempts WHERE state_hash=?').run(hashToken(state));
    return res.writeHead(303, { ...headers, Location: integrationReturn(req, provider + '-error') }).end();
  }
  db.prepare('DELETE FROM oauth_attempts WHERE state_hash=?').run(hashToken(state));
  const owner = db.prepare("SELECT 1 FROM app_users WHERE id=? AND role='admin' AND active=1").get(attempt.user_id);
  if (!owner) return res.writeHead(303, { ...headers, Location: integrationReturn(req, provider + '-error') }).end();
  if (requestUrl.searchParams.has('error') || !requestUrl.searchParams.get('code')) {
    return res.writeHead(303, { ...headers, Location: integrationReturn(req, provider + '-cancelled') }).end();
  }
  try {
    const config = googleConfiguration();
    if (!config.configured) throw new Error('Configuração OAuth incompleta.');
    const tokens = await exchangeGoogleCode({
      code: requestUrl.searchParams.get('code'),
      clientId: process.env.GOOGLE_OAUTH_CLIENT_ID,
      clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET,
      redirectUri: process.env.GOOGLE_OAUTH_REDIRECT_URI
    });
    let email = '';
    if (provider === 'drive') {
      if (!tokens.refresh_token || !tokens.scope?.split(' ').includes(driveScope)) throw new Error('Autorize o acesso offline ao Google Drive.');
      email = await googleDriveEmail(tokens.access_token);
      if (drive.status().running) throw new Error('Aguarde o término da sincronização e tente novamente.');
    }
    const old = db.prepare('SELECT credential, account_email FROM provider_connections WHERE provider=?').get(provider);
    const refreshToken = tokens.refresh_token || (old ? decryptSecret(old.credential) : '');
    if (!refreshToken) throw new Error('O Google não enviou um token de atualização. Reautorize o Gmail com consentimento offline.');
    db.prepare(`INSERT INTO provider_connections (provider, credential, account_email, connected_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(provider) DO UPDATE SET credential=excluded.credential, account_email=excluded.account_email, connected_at=excluded.connected_at`)
      .run(provider, encryptSecret(refreshToken), email, new Date().toISOString());
    if (provider === 'drive') {
      if (old?.account_email !== email) drive.reset();
      void drive.run();
    }
    return res.writeHead(303, { ...headers, Location: integrationReturn(req, provider + '-connected') }).end();
  } catch (error) {
    console.error('Falha ao conectar Google:', error.message);
    return res.writeHead(303, { ...headers, Location: integrationReturn(req, provider + '-error') }).end();
  }
}

function requireAdmin(user) {
  if (user.role !== 'admin') throw new HttpError(403, 'Apenas o administrador pode configurar as integrações.');
}

async function gmailSend(req) {
  const body = await requestJson(req);
  const row = db.prepare('SELECT credential FROM provider_connections WHERE provider=?').get('gmail');
  if (!row) throw new HttpError(409, 'Conecte o Gmail antes de enviar.');
  const refresh = decryptSecret(row.credential);
  const tokens = await refreshGoogleToken({
    refreshToken: refresh,
    clientId: process.env.GOOGLE_OAUTH_CLIENT_ID,
    clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET
  });
  const sent = await sendGmail({ ...body, accessToken: tokens.access_token });
  return { sent: true, id: sent.id };
}

async function whatsappSend(req) {
  const body = await requestJson(req);
  const credentials = whatsappCredentials();
  if (!credentials.token || !credentials.phoneNumberId) throw new HttpError(503, 'Cadastre o acesso da WhatsApp Business Cloud API antes de enviar.');
  const sent = await sendWhatsAppDocument({
    ...body,
    token: credentials.token,
    phoneNumberId: credentials.phoneNumberId
  });
  return { sent: true, id: sent.messages?.[0]?.id ?? '' };
}

async function assetVersion() {
  const [script, stylesheet] = await Promise.all([
    readFile(resolve(root, 'public/app.js')),
    readFile(resolve(root, 'public/style.css'))
  ]);
  return createHash('sha256').update(script).update(stylesheet).digest('hex').slice(0, 12);
}

async function staticFile(path, res) {
  const data = await readFile(resolve(root, path));
  const body = path === 'public/index.html'
    ? Buffer.from(data.toString('utf8').replaceAll('__ASSET_VERSION__', await assetVersion()))
    : data;
  response(res, 200, mime[path.split('.').at(-1)], body);
}

const assets = new Map([
  ['/style.css', 'public/style.css'], ['/app.js', 'public/app.js'],
  ['/pdf-lib.js', 'node_modules/pdf-lib/dist/pdf-lib.esm.min.js'],
  ['/icons.css', 'node_modules/@phosphor-icons/web/src/regular/style.css'],
  ['/Phosphor.woff2', 'node_modules/@phosphor-icons/web/src/regular/Phosphor.woff2'],
  ['/inter.woff2', 'node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2']
]);

async function serve(req, res, restrict) {
  const path = new URL(req.url, 'http://localhost').pathname;
  const method = req.method;
  if (!restrict && path.startsWith('/api/auth/')) {
    const count = db.prepare('SELECT COUNT(*) AS count FROM app_users WHERE active=1').get().count;
    if (method === 'GET' && path === '/api/auth/status') {
      const user = sessionUser(req);
      const logo = user ? '' : readState().state.branding?.find(item => item.id === 'primary')?.logo ?? '';
      return json(res, { initialized: count > 0, user, logo });
    }
    if (method === 'POST' && path === '/api/auth/setup') {
      const body = await requestJson(req); validCredentials(body);
      if (process.env.BANCADA_LOCAL_SETUP === '1' && !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) throw new HttpError(403, 'Crie o primeiro administrador diretamente no computador servidor.');
      if (db.prepare('SELECT 1 FROM app_users LIMIT 1').get()) throw new HttpError(409, 'A configuração inicial já foi concluída.');
      const user = { id: randomBytes(16).toString('hex'), username: body.username.trim(), role: 'admin' };
      try { db.prepare('INSERT INTO app_users (id,username,password_hash,role,created_at) VALUES (?,?,?,?,?)').run(user.id,user.username,hashPassword(body.password),'admin',new Date().toISOString()); }
      catch { throw new HttpError(409, 'Este nome de usuário já está em uso.'); }
      setSession(res, user, Boolean(req.socket.encrypted));
      return json(res, { user });
    }
    if (method === 'POST' && path === '/api/auth/login') {
      const body = await requestJson(req);
      const row = db.prepare('SELECT * FROM app_users WHERE username=? COLLATE NOCASE AND active=1').get(String(body.username || '').trim());
      if (!row || typeof body.password !== 'string' || !verifyPassword(body.password, row.password_hash)) throw new HttpError(401, 'Usuário ou senha incorretos.');
      const user = { id: row.id, username: row.username, role: row.role };
      setSession(res, user, Boolean(req.socket.encrypted));
      return json(res, { user });
    }
    if (method === 'POST' && path === '/api/auth/logout') {
      const user = sessionUser(req);
      const token = (req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
      if (token) db.prepare('DELETE FROM app_sessions WHERE token_hash=?').run(hashToken(decodeURIComponent(token)));
      res.setHeader('Set-Cookie', `${cookieName}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${req.socket.encrypted ? '; Secure' : ''}`);
      return json(res, { ok: true, user });
    }
    const user = sessionUser(req);
    if (!user) throw new HttpError(401, 'Faça login para continuar.');
    if (user.role !== 'admin') throw new HttpError(403, 'Apenas o administrador pode gerenciar usuários.');
    if (method === 'GET' && path === '/api/auth/users') return json(res, { users: db.prepare('SELECT id,username,role,created_at FROM app_users WHERE active=1 ORDER BY username').all().map(safeUser) });
    if (method === 'POST' && path === '/api/auth/users') {
      const body = await requestJson(req); validCredentials(body);
      const role = ['admin', 'technician'].includes(body.role) ? body.role : null;
      if (!role) throw new HttpError(400, 'Selecione administrador ou técnico.');
      const next = { id: randomBytes(16).toString('hex'), username: body.username.trim(), role, created_at: new Date().toISOString() };
      try { db.prepare('INSERT INTO app_users (id,username,password_hash,role,created_at) VALUES (?,?,?,?,?)').run(next.id,next.username,hashPassword(body.password),role,next.created_at); }
      catch { throw new HttpError(409, 'Este nome de usuário já está em uso.'); }
      return json(res, { user: safeUser(next) }, 201);
    }
    const managedUser = path.match(/^\/api\/auth\/users\/([\da-f-]+)$/i);
    if (method === 'PATCH' && managedUser) {
      const body = await requestJson(req);
      const target = db.prepare('SELECT id,username,role,created_at FROM app_users WHERE id=? AND active=1').get(managedUser[1]);
      if (!target) throw new HttpError(404, 'Usuário não encontrado.');
      const hasUsername = Object.hasOwn(body, 'username');
      const hasPassword = Object.hasOwn(body, 'password') && body.password !== '';
      if (!hasUsername && !hasPassword) throw new HttpError(400, 'Informe um novo nome de usuário ou uma nova senha.');
      if (hasUsername && (typeof body.username !== 'string' || !/^[\p{L}\p{N}._-]{3,50}$/u.test(body.username.trim()))) throw new HttpError(400, 'Use um usuário com 3 a 50 letras, números, ponto, hífen ou sublinhado.');
      if (hasPassword && (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 200)) throw new HttpError(400, 'A senha deve ter pelo menos 8 caracteres.');
      const username = hasUsername ? body.username.trim() : target.username;
      try {
        if (hasPassword) db.prepare('UPDATE app_users SET username=?,password_hash=? WHERE id=?').run(username, hashPassword(body.password), target.id);
        else db.prepare('UPDATE app_users SET username=? WHERE id=?').run(username, target.id);
      } catch { throw new HttpError(409, 'Este nome de usuário já está em uso.'); }
      if (hasPassword) db.prepare('DELETE FROM app_sessions WHERE user_id=?').run(target.id);
      return json(res, { user: { ...safeUser(target), username } });
    }
    throw new HttpError(404, 'Página não encontrada.');
  }
  if (method === 'GET' && (path === '/api/state' || trackingApi.test(path))) migrateOrderStagesIfNeeded();
  if (method === 'GET' && assets.has(path)) return staticFile(assets.get(path), res);
  if (method === 'GET' && (publicPage.test(path) || !restrict && (path === '/' || printPage.test(path)))) {
    return staticFile('public/index.html', res);
  }
  const tracking = path.match(trackingApi);
  if (tracking && method === 'GET') return json(res, publicView(readState().state, tracking[1]));
  if (tracking && method === 'POST') {
    const body = await requestJson(req);
    const { state } = transition(null, state => {
      const view = publicView(state, tracking[1]);
      if (!view.quote || body.revision !== view.quote.revision) throw new HttpError(409, 'O orçamento mudou. Confira os valores atualizados.');
      decide(state, state.orders.find(order => order.token === tracking[1]), body.decision);
    });
    return json(res, publicView(state, tracking[1]));
  }
  if (!restrict && method === 'GET' && path === '/api/integrations/google/callback') return googleCallback(req, res);
  const user = sessionUser(req);
  if (!restrict && (path === '/' || printPage.test(path)) && !user) return staticFile('public/index.html', res);
  if (!restrict && path.startsWith('/api/') && !user) throw new HttpError(401, 'Faça login para continuar.');
  if (!restrict && path.startsWith('/api/drive/')) {
    requireAdmin(user);
    if (method === 'GET' && path === '/api/drive/status') return json(res, { ...drive.status(), ...googleConfiguration() });
    if (method === 'POST') {
      await requestJson(req);
      if (drive.status().running) throw new HttpError(409, 'Há um envio em andamento.');
      if (path === '/api/drive/backup') {
        if (!drive.status().connected) throw new HttpError(409, 'Conecte o Google Drive primeiro.');
        if (!await drive.run(true)) throw new HttpError(502, drive.status().error || 'Falha no backup.');
        return json(res, drive.status());
      }
      if (path === '/api/drive/disconnect') {
        db.prepare("DELETE FROM provider_connections WHERE provider='drive'").run();
        db.prepare("DELETE FROM oauth_attempts WHERE provider='drive'").run();
        drive.reset();
        return json(res, drive.status());
      }
    }
  }
  const pdfRoute = path.match(/^\/api\/media\/pdf\/([\w-]+)$/);
  if (!restrict && method === 'GET' && pdfRoute) {
    const pdf = readState().state.orders.find(order => order.id === pdfRoute[1])?.pdf;
    if (!pdf) throw new HttpError(404, 'PDF não encontrado.');
    res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(pdf.name));
    return response(res, 200, 'application/pdf', Buffer.from(pdf.data.split(',')[1], 'base64'));
  }
  if (!restrict && method === 'GET' && path === '/api/integrations/status') return json(res, integrationStatus(user));
  if (!restrict && method === 'GET' && ['/api/integrations/google/start', '/api/integrations/drive/start'].includes(path)) {
    requireAdmin(user);
    const config = googleConfiguration();
    if (!config.configured) throw new HttpError(503, `Configuração do Google incompleta: ${config.missing.join(', ')}.`);
    const provider = path.includes('/drive/') ? 'drive' : 'gmail';
    const state = randomBytes(32).toString('base64url');
    db.prepare('DELETE FROM oauth_attempts WHERE expires_at < ? OR user_id = ?').run(Date.now(), user.id);
    db.prepare('INSERT INTO oauth_attempts (state_hash,provider,user_id,expires_at) VALUES (?,?,?,?)').run(hashToken(state), provider, user.id, Date.now() + 10 * 60_000);
    const redirectUri = process.env.GOOGLE_OAUTH_REDIRECT_URI;
    return res.writeHead(302, { ...headers, Location: googleAuthorizationUrl({
      clientId: process.env.GOOGLE_OAUTH_CLIENT_ID, redirectUri, state,
      scope: provider === 'drive' ? driveScope : undefined,
      prompt: provider === 'drive' ? 'select_account consent' : undefined
    }) }).end();
  }
  if (!restrict && method === 'POST' && path === '/api/integrations/google/disconnect') {
    requireAdmin(user);
    db.prepare("DELETE FROM provider_connections WHERE provider='gmail'").run();
    return json(res, { ok: true });
  }
  if (!restrict && method === 'POST' && path === '/api/integrations/whatsapp/verify') {
    requireAdmin(user);
    const credentials = whatsappCredentials();
    if (!credentials.token || !credentials.phoneNumberId) throw new HttpError(503, 'Cadastre o token da Meta e o ID do telefone antes de verificar.');
    try {
      const account = await verifyWhatsApp({ token: credentials.token, phoneNumberId: credentials.phoneNumberId });
      return json(res, { ok: true, ...account });
    } catch (error) { throw new HttpError(502, error.message); }
  }
  if (!restrict && method === 'POST' && path === '/api/integrations/whatsapp/connect') {
    requireAdmin(user);
    if (!tokenEncryptionConfigured()) throw new HttpError(503, 'Configure BANCADA_TOKEN_ENCRYPTION_KEY no servidor para armazenar o token com criptografia.');
    const body = await requestJson(req);
    const current = whatsappCredentials();
    const token = String(body.token || current.token || '').trim();
    const phoneNumberId = String(body.phoneNumberId || current.phoneNumberId || '').trim();
    if (!token) throw new HttpError(400, 'Informe o token de acesso da Meta.');
    if (!phoneNumberId) throw new HttpError(400, 'Informe o ID do telefone da WhatsApp Cloud API.');
    if (token.length > 10_000) throw new HttpError(400, 'O token informado excede o limite permitido.');
    try {
      const account = await verifyWhatsApp({ token, phoneNumberId });
      const label = [account.businessName, account.phoneNumber].filter(Boolean).join(' · ');
      db.prepare(`INSERT INTO provider_connections (provider, credential, account_email, connected_at) VALUES ('whatsapp', ?, ?, ?)
        ON CONFLICT(provider) DO UPDATE SET credential=excluded.credential, account_email=excluded.account_email, connected_at=excluded.connected_at`)
        .run(encryptSecret(JSON.stringify({ token, phoneNumberId })), label, new Date().toISOString());
      return json(res, { ok: true, connected: true, ...account });
    } catch (error) { if (error instanceof HttpError) throw error; throw new HttpError(502, error.message); }
  }
  if (!restrict && method === 'POST' && path === '/api/integrations/whatsapp/disconnect') {
    requireAdmin(user);
    db.prepare("DELETE FROM provider_connections WHERE provider='whatsapp'").run();
    return json(res, { ok: true });
  }
  if (!restrict && method === 'POST' && path === '/api/integrations/gmail/send') {
    if (!googleConfiguration().configured) throw new HttpError(503, 'Configure o Gmail OAuth no servidor antes de enviar.');
    try { return json(res, await gmailSend(req)); }
    catch (error) { if (error instanceof HttpError) throw error; throw new HttpError(502, error.message); }
  }
  if (!restrict && method === 'POST' && path === '/api/integrations/whatsapp/send') {
    const credentials = whatsappCredentials();
    if (!credentials.token || !credentials.phoneNumberId) throw new HttpError(503, 'Cadastre o acesso da WhatsApp Business Cloud API antes de enviar.');
    try { return json(res, await whatsappSend(req)); }
    catch (error) { if (error instanceof HttpError) throw error; throw new HttpError(502, error.message); }
  }
  if (!restrict && method === 'GET' && path === '/api/state') {
    const snapshot = readState();
    if (user.role === 'technician') snapshot.state.charges = [];
    return json(res, { ...snapshot, user, meta: { ...metadata(req), drive: user.role === 'admin' ? { ...drive.status(), ...googleConfiguration() } : null } });
  }
  if (!restrict && method === 'POST' && path === '/api/actions') {
    const body = await requestJson(req);
    if (!Number.isSafeInteger(body.version) || typeof body.command !== 'string') throw new HttpError(400, 'Solicitação inválida.');
    if (user.role === 'technician' && ['payment','invoice','clear-demo','branding','delete-client','delete-equipment','delete-stock','delete-order'].includes(body.command)) throw new HttpError(403, 'Esta ação está disponível apenas para o administrador.');
    return json(res, transition(body.version, state => mutate(state, body.command, body)));
  }
  const media = path.match(/^\/api\/media\/(qr|barcode)\/([\w-]+)$/);
  if (!restrict && method === 'GET' && media && user) {
    const order = readState().state.orders.find(item => item.id === media[2]);
    if (!order) throw new HttpError(404, 'Ordem de serviço não encontrada.');
    const data = media[1] === 'qr'
      ? await QRCode.toBuffer(`${links(req)}/acompanhar/${order.token}`, { margin: 1, width: 260 })
      : await bwipjs.toBuffer({ bcid: 'code128', text: `OS-${order.number}`, scale: 3, height: 12, includetext: true });
    return response(res, 200, 'image/png', data);
  }
  return json(res, { error: 'Página não encontrada.' }, 404);
}

function listener(restrict) {
  return createServer(async (req, res) => {
    try {
      await serve(req, res, restrict);
    } catch (error) {
      if (error instanceof Invalid) return json(res, { error: error.message }, 422);
      if (error instanceof HttpError) return json(res, { error: error.message }, error.status);
      console.error(error);
      if (!res.headersSent) json(res, { error: 'Falha ao processar a solicitação.' }, 500);
      else res.end();
    }
  });
}

listener(false).listen(port, process.env.BANCADA_HOST || '127.0.0.1', () => console.log(`Mundo da Impressora disponível em http://127.0.0.1:${port}`));
if (process.env.BANCADA_TRACKING_PORT) {
  listener(true).listen(Number(process.env.BANCADA_TRACKING_PORT), process.env.BANCADA_TRACKING_HOST || '127.0.0.1', () => {
    console.log(`Acompanhamento de clientes disponível na porta ${process.env.BANCADA_TRACKING_PORT}.`);
  });
}
