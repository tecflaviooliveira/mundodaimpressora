import { toSVG } from 'bwip-js/generic';
import html from 'bancada-asset:public/index.html';
import css from 'bancada-asset:public/style.css';
import app from 'bancada-asset:public/app.js';
import pdfLib from 'bancada-asset:node_modules/pdf-lib/dist/pdf-lib.esm.min.js';
import icons from 'bancada-asset:node_modules/@phosphor-icons/web/src/regular/style.css';
import iconFont from 'bancada-binary:node_modules/@phosphor-icons/web/src/regular/Phosphor.woff2';
import interFont from 'bancada-binary:node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2';
import { migrateOrderStages, decide, emptyData, Invalid, itemTypes, localDate, mutate, paymentMethods, priorities, sampleData, stages, technologies, total } from './model.mjs';

const collections = ['clients', 'equipment', 'stock', 'orders', 'visits', 'contracts', 'charges', 'branding'];
const assets = new Map([
  ['/style.css', [css, 'text/css; charset=utf-8']],
  ['/app.js', [app, 'text/javascript; charset=utf-8']],
  ['/pdf-lib.js', [pdfLib, 'text/javascript; charset=utf-8']],
  ['/icons.css', [icons, 'text/css; charset=utf-8']],
  ['/Phosphor.woff2', [iconFont, 'font/woff2']],
  ['/inter.woff2', [interFont, 'font/woff2']]
]);
const htmlType = 'text/html; charset=utf-8';
const trackingPage = /^\/acompanhar\/([\da-f-]{36})$/i;
const trackingApi = /^\/api\/tracking\/([\da-f-]{36})$/i;
const printPage = /^\/imprimir\/(entrada|etiqueta|cobranca)\/([\w-]+)$/;
const photoPath = /^\/api\/media\/photo\/([\da-f]{64})$/i;
const logoPath = /^\/api\/media\/logo\/([\da-f]{64})$/i;

const headers = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'"
};
const respond = (body, type, status = 200, extra = {}) => new Response(body, { status, headers: { ...headers, 'Content-Type': type, ...extra } });
const json = (body, status = 200, extra = {}) => respond(JSON.stringify(body), 'application/json; charset=utf-8', status, extra);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const revisionMismatch = () => new HttpError(409, 'O cadastro mudou em outra sessão. Feche e reabra o formulário para conferir os dados atualizados.');
const trackingMissing = () => new HttpError(404, 'Este link de acompanhamento expirou ou não existe.');
const workspaceSQL = 'SELECT version, sequence, demo, activities FROM workspace WHERE id = 1';

function conditionalUpsert(db, version, collection, item) {
  return db.prepare(`
    INSERT INTO records (collection, id, payload, tracking_token)
    SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM workspace WHERE id = 1 AND version = ?5)
    ON CONFLICT (collection, id) DO UPDATE SET payload=excluded.payload, tracking_token=excluded.tracking_token
  `).bind(collection, item.id, JSON.stringify(item), collection === 'orders' ? item.token : null, version);
}

async function initializeDatabase(env) {
  const { DB } = env;
  const state = env.BANCADA_DEMO === '0' ? emptyData() : sampleData();
  const insert = DB.prepare('INSERT OR IGNORE INTO workspace VALUES (1, -1, ?, ?, ?)').bind(state.sequence, Number(state.demo), '[]');
  const seed = collections.flatMap(collection => state[collection].map(item => conditionalUpsert(DB, -1, collection, item)));
  await DB.batch([insert, ...seed, DB.prepare('UPDATE workspace SET version = 0 WHERE version = -1')]);
}

async function readState(env, since) {
  const { DB } = env;
  if (since != null) {
    const current = await DB.prepare('SELECT version FROM workspace WHERE id = 1').first();
    if (current && current.version === since) return { version: since };
  }
  const [head, records] = await DB.batch([
    DB.prepare(workspaceSQL), DB.prepare('SELECT collection, payload FROM records ORDER BY rowid')
  ]);
  const workspace = head.results[0];
  if (!workspace) {
    await initializeDatabase(env);
    return readState(env, since);
  }
  const state = { ...emptyData(), sequence: workspace.sequence, demo: Boolean(workspace.demo), activities: JSON.parse(workspace.activities) };
  for (const { collection, payload } of records.results) state[collection].push(JSON.parse(payload));
  state.orders.sort((a, b) => b.number - a.number);
  state.charges.sort((a, b) => b.openedAt.localeCompare(a.openedAt));
  return { state, version: workspace.version };
}

async function movePhotosToBucket(env, order) {
  for (let index = 0; index < order.photos.length; index++) {
    const data = order.photos[index].match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/i);
    if (!data) continue;
    const bytes = Uint8Array.from(atob(data[2]), char => char.charCodeAt(0));
    if (bytes.length > 1_048_576) throw new Invalid('Cada foto pode ter até 1 MB.');
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const key = Array.from(hash, value => value.toString(16).padStart(2, '0')).join('');
    await env.BUCKET.put(key, bytes, { httpMetadata: { contentType: data[1] } });
    order.photos[index] = `/api/media/photo/${key}`;
  }
}

async function moveBrandingLogoToBucket(env, state) {
  const branding = state.branding.find(item => item.id === 'primary');
  const data = branding?.logo.match(/^data:(image\/(?:png|jpeg));base64,(.+)$/i);
  if (!data) return;
  const bytes = Uint8Array.from(atob(data[2]), char => char.charCodeAt(0));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const key = Array.from(hash, value => value.toString(16).padStart(2, '0')).join('');
  await env.BUCKET.put(key, bytes, { httpMetadata: { contentType: data[1] } });
  branding.logo = `/api/media/logo/${key}`;
}

async function transition(env, expected, update) {
  const { DB } = env;
  const { version, state } = await readState(env);
  if (expected != null && version !== expected) throw revisionMismatch();
  const before = Object.fromEntries(collections.map(name => [name, new Map(state[name].map(item => [item.id, JSON.stringify(item)]))]));
  const result = await update(state);
  const statements = [];
  for (const name of collections) {
    for (const item of state[name]) {
      if (before[name].get(item.id) !== JSON.stringify(item)) statements.push(conditionalUpsert(DB, version, name, item));
      before[name].delete(item.id);
    }
    for (const id of before[name].keys()) {
      statements.push(DB.prepare('DELETE FROM records WHERE collection = ? AND id = ? AND EXISTS (SELECT 1 FROM workspace WHERE id = 1 AND version = ?)').bind(name, id, version));
    }
  }
  statements.push(DB.prepare('UPDATE workspace SET version = version + 1, sequence = ?, demo = ?, activities = ? WHERE id = 1 AND version = ?')
    .bind(state.sequence, Number(state.demo), JSON.stringify(state.activities), version));
  const changes = await DB.batch(statements);
  if (changes.at(-1).meta.changes !== 1) throw revisionMismatch();
  return { state, version: version + 1, result };
}

async function migrateOrderStagesIfNeeded(env) {
  const snapshot = await readState(env);
  const draft = structuredClone(snapshot.state);
  if (migrateOrderStages(draft)) await transition(env, snapshot.version, migrateOrderStages);
}

const findOrder = (state, id) => state.orders.find(item => item.id === id);
const trackingOrigin = (origin, env) => env.BANCADA_PUBLIC_URL ? new URL(env.BANCADA_PUBLIC_URL).origin : origin;
const meta = (origin, env) => ({ stages, technologies, priorities, itemTypes, paymentMethods, today: localDate(), publicOrigin: trackingOrigin(origin, env), hosted: true, trackingRestricted: !env.BANCADA_PUBLIC_URL });

function publicView(order, machine, logo = '') {
  const quote = order.quoteSentAt && total(order) > 0 ? {
    labor: order.labor, items: order.budget.map(({ name, quantity, price }) => ({ name, quantity, price })),
    total: total(order), approval: order.approval, available: !order.approval && !order.finalizedAt, revision: order.quoteToken
  } : null;
  return { number: order.number, machine: `${machine.brand} ${machine.model}`, stage: stages[order.stage], stageIndex: order.stage, entry: order.entry, due: order.due, quote, quoteSentAt: order.quoteSentAt, logo };
}

async function publicRecord(DB, token) {
  const row = await DB.prepare(`SELECT service.payload AS service, machine.payload AS machine, branding.payload AS branding FROM records AS service
    JOIN records AS machine ON machine.collection='equipment' AND machine.id=json_extract(service.payload, '$.equipmentId')
    LEFT JOIN records AS branding ON branding.collection='branding' AND branding.id='primary'
    WHERE service.tracking_token = ?`).bind(token).first();
  if (!row) throw trackingMissing();
  return publicView(JSON.parse(row.service), JSON.parse(row.machine), row.branding ? JSON.parse(row.branding).logo : '');
}

function authorized(request, env) {
  if (!request.headers.get('oai-authenticated-user-id')) return false;
  if (!env.BANCADA_STAFF_EMAILS) return true;
  const email = request.headers.get('oai-authenticated-user-email')?.toLowerCase();
  return env.BANCADA_STAFF_EMAILS.toLowerCase().split(',').some(candidate => candidate.trim() === email);
}

const authCookie = 'bancada_session';
const hex = bytes => Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
const fromHex = value => Uint8Array.from(value.match(/.{2}/g) || [], pair => parseInt(pair, 16));
const tokenHash = async token => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));
function passwordValid(body) {
  if (typeof body.username !== 'string' || !/^[\p{L}\p{N}._-]{3,50}$/u.test(body.username.trim())) throw new HttpError(400, 'Use um usuário com 3 a 50 letras, números, ponto, hífen ou sublinhado.');
  if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 200) throw new HttpError(400, 'A senha deve ter pelo menos 8 caracteres.');
}
async function passwordHash(password, salt = crypto.getRandomValues(new Uint8Array(16)), iterations = 250000) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
  return `pbkdf2$${iterations}$${hex(salt)}$${hex(bits)}`;
}
async function verifyPassword(password, saved) {
  const [, rounds, salt, expected] = saved.split('$');
  const actual = await passwordHash(password, fromHex(salt), Number(rounds));
  const a = fromHex(actual.split('$')[3]), b = fromHex(expected);
  return a.length === b.length && a.reduce((diff, value, index) => diff | (value ^ b[index]), 0) === 0;
}
async function currentUser(request, DB) {
  const cookie = request.headers.get('cookie') || '';
  const token = cookie.split(';').map(part => part.trim()).find(part => part.startsWith(`${authCookie}=`))?.slice(authCookie.length + 1);
  if (!token) return null;
  return DB.prepare(`SELECT u.id,u.username,u.role FROM app_sessions s JOIN app_users u ON u.id=s.user_id
    WHERE s.token_hash=? AND s.expires_at>? AND u.active=1`).bind(await tokenHash(decodeURIComponent(token)), Date.now()).first();
}
function sessionHeader(token, origin, maxAge = 604800) {
  const secure = new URL(origin).protocol === 'https:' ? '; Secure' : '';
  return `${authCookie}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}
async function createSession(DB, user) {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  await DB.prepare('INSERT INTO app_sessions (token_hash,user_id,expires_at) VALUES (?,?,?)').bind(await tokenHash(token), user.id, Date.now() + 7 * 86400000).run();
  return token;
}

async function readBody(request) {
  if (request.headers.get('sec-fetch-site') === 'cross-site' || !/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) {
    throw new HttpError(415, 'Formato de solicitação inválido.');
  }
  if (Number(request.headers.get('content-length')) > 9_100_000) throw new HttpError(413, 'O envio excedeu o tamanho permitido.');
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, 'Solicitação inválida.');
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 9_100_000) {
      await reader.cancel();
      throw new HttpError(413, 'O envio excedeu o tamanho permitido.');
    }
    text += decoder.decode(value, { stream: true });
  }
  try {
    const body = JSON.parse(text + decoder.decode());
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new HttpError(400, 'Solicitação inválida.');
  }
}

async function route(request, env) {
  const { pathname: path, origin, searchParams } = new URL(request.url);
  const method = request.method;
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS app_users (id TEXT PRIMARY KEY NOT NULL, username TEXT NOT NULL COLLATE NOCASE UNIQUE, password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin','technician')), active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL)"),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS app_sessions (token_hash TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL)')
  ]);
  if (method === 'GET' && (path === '/api/state' || trackingPage.test(path) || trackingApi.test(path))) await migrateOrderStagesIfNeeded(env);
  if (method === 'GET' && assets.has(path)) return respond(...assets.get(path), 200, { 'Cache-Control': 'public, max-age=300' });
  if (method === 'GET' && trackingPage.test(path)) return respond(html, htmlType);
  const tracking = path.match(trackingApi);
  if (tracking && method === 'GET') return json(await publicRecord(env.DB, tracking[1]));
  if (tracking && method === 'POST') {
    const body = await readBody(request);
    const { result } = await transition(env, null, state => {
      const item = state.orders.find(order => order.token === tracking[1]);
      if (!item) throw trackingMissing();
      if (!item.quoteToken || item.quoteToken !== body.revision) throw new HttpError(409, 'O orçamento mudou. Confira os valores atualizados.');
      decide(state, item, body.decision);
      return publicView(item, state.equipment.find(machine => machine.id === item.equipmentId), state.branding.find(entry => entry.id === 'primary')?.logo ?? '');
    });
    return json(result);
  }
  const publicLogo = path.match(logoPath);
  if (method === 'GET' && publicLogo) {
    const data = await env.BUCKET.get(publicLogo[1]);
    if (!data) return json({ error: 'Logomarca não encontrada.' }, 404);
    return respond(data.body, data.httpMetadata?.contentType ?? 'image/png');
  }
  if (!authorized(request, env)) {
    if (method === 'GET' && path === '/' && !request.headers.get('oai-authenticated-user-id')) {
      return Response.redirect(`${origin}/signin-with-chatgpt?return_to=%2F`, 302);
    }
    return json({ error: 'Acesso reservado à equipe da assistência.' }, 403);
  }
  if (path.startsWith('/api/auth/')) {
    const count = await env.DB.prepare('SELECT COUNT(*) AS count FROM app_users WHERE active=1').first();
    if (method === 'GET' && path === '/api/auth/status') {
      const user = await currentUser(request, env.DB);
      const branding = user ? null : await env.DB.prepare("SELECT payload FROM records WHERE collection='branding' AND id='primary'").first();
      const logo = branding ? JSON.parse(branding.payload).logo ?? '' : '';
      return json({ initialized: count.count > 0, user, logo });
    }
    if (method === 'POST' && path === '/api/auth/setup') {
      const body = await readBody(request); passwordValid(body);
      if (count.count) throw new HttpError(409, 'A configuração inicial já foi concluída.');
      const user = { id: crypto.randomUUID(), username: body.username.trim(), role: 'admin' };
      try { await env.DB.prepare('INSERT INTO app_users (id,username,password_hash,role,created_at) VALUES (?,?,?,?,?)').bind(user.id,user.username,await passwordHash(body.password),'admin',new Date().toISOString()).run(); }
      catch { throw new HttpError(409, 'A configuração inicial já foi concluída ou o usuário já existe.'); }
      return json({ user }, 200, { 'Set-Cookie': sessionHeader(await createSession(env.DB, user), origin) });
    }
    if (method === 'POST' && path === '/api/auth/login') {
      const body = await readBody(request);
      const row = await env.DB.prepare('SELECT * FROM app_users WHERE username=? COLLATE NOCASE AND active=1').bind(String(body.username || '').trim()).first();
      if (!row || typeof body.password !== 'string' || !await verifyPassword(body.password, row.password_hash)) throw new HttpError(401, 'Usuário ou senha incorretos.');
      const user = { id: row.id, username: row.username, role: row.role };
      return json({ user }, 200, { 'Set-Cookie': sessionHeader(await createSession(env.DB, user), origin) });
    }
    const user = await currentUser(request, env.DB);
    if (method === 'POST' && path === '/api/auth/logout') {
      const token = (request.headers.get('cookie') || '').split(';').map(part => part.trim()).find(part => part.startsWith(`${authCookie}=`))?.slice(authCookie.length + 1);
      if (token) await env.DB.prepare('DELETE FROM app_sessions WHERE token_hash=?').bind(await tokenHash(decodeURIComponent(token))).run();
      return json({ ok: true }, 200, { 'Set-Cookie': sessionHeader('', origin, 0) });
    }
    if (!user) throw new HttpError(401, 'Faça login para continuar.');
    if (user.role !== 'admin') throw new HttpError(403, 'Apenas o administrador pode gerenciar usuários.');
    if (method === 'GET' && path === '/api/auth/users') {
      const result = await env.DB.prepare('SELECT id,username,role,created_at AS createdAt FROM app_users WHERE active=1 ORDER BY username').all();
      return json({ users: result.results });
    }
    if (method === 'POST' && path === '/api/auth/users') {
      const body = await readBody(request); passwordValid(body);
      if (body.role !== 'technician') throw new HttpError(400, 'O perfil deve ser técnico.');
      const next = { id: crypto.randomUUID(), username: body.username.trim(), role: 'technician', created_at: new Date().toISOString() };
      try { await env.DB.prepare('INSERT INTO app_users (id,username,password_hash,role,created_at) VALUES (?,?,?,?,?)').bind(next.id,next.username,await passwordHash(body.password),'technician',next.created_at).run(); }
      catch { throw new HttpError(409, 'Este nome de usuário já está em uso.'); }
      return json({ user: { id: next.id, username: next.username, role: next.role, createdAt: next.created_at } }, 201);
    }
    const managedUser = path.match(/^\/api\/auth\/users\/([\da-f-]+)$/i);
    if (method === 'PATCH' && managedUser) {
      const body = await readBody(request);
      const target = await env.DB.prepare('SELECT id,username,role,created_at FROM app_users WHERE id=? AND active=1').bind(managedUser[1]).first();
      if (!target) throw new HttpError(404, 'Usuário não encontrado.');
      const hasUsername = Object.hasOwn(body, 'username');
      const hasPassword = Object.hasOwn(body, 'password') && body.password !== '';
      if (!hasUsername && !hasPassword) throw new HttpError(400, 'Informe um novo nome de usuário ou uma nova senha.');
      if (hasUsername && (typeof body.username !== 'string' || !/^[\p{L}\p{N}._-]{3,50}$/u.test(body.username.trim()))) throw new HttpError(400, 'Use um usuário com 3 a 50 letras, números, ponto, hífen ou sublinhado.');
      if (hasPassword && (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 200)) throw new HttpError(400, 'A senha deve ter pelo menos 8 caracteres.');
      const username = hasUsername ? body.username.trim() : target.username;
      try {
        if (hasPassword) await env.DB.prepare('UPDATE app_users SET username=?,password_hash=? WHERE id=?').bind(username,await passwordHash(body.password),target.id).run();
        else await env.DB.prepare('UPDATE app_users SET username=? WHERE id=?').bind(username,target.id).run();
      } catch { throw new HttpError(409, 'Este nome de usuário já está em uso.'); }
      if (hasPassword) await env.DB.prepare('DELETE FROM app_sessions WHERE user_id=?').bind(target.id).run();
      return json({ user: { id: target.id, username, role: target.role, createdAt: target.created_at } });
    }
    throw new HttpError(404, 'Página não encontrada.');
  }
  const user = await currentUser(request, env.DB);
  if ((path === '/api/state' || path === '/api/actions' || path.startsWith('/api/media/') || printPage.test(path)) && !user) throw new HttpError(401, 'Faça login para continuar.');
  if (method === 'GET' && (path === '/' || printPage.test(path))) return respond(html, htmlType);
  if (method === 'GET' && path === '/api/state') {
    const since = searchParams.get('since');
    const snapshot = await readState(env, /^\d+$/.test(since ?? '') ? Number(since) : null);
    if (user.role === 'technician' && snapshot.state) snapshot.state.charges = [];
    return json({ ...snapshot, user, meta: meta(origin, env) });
  }
  if (method === 'POST' && path === '/api/actions') {
    const body = await readBody(request);
    if (!Number.isSafeInteger(body.version) || typeof body.command !== 'string') throw new HttpError(400, 'Solicitação inválida.');
    if (user.role === 'technician' && ['payment','invoice','clear-demo','branding'].includes(body.command)) throw new HttpError(403, 'Esta ação está disponível apenas para o administrador.');
    return json(await transition(env, body.version, async state => {
      const result = mutate(state, body.command, body);
      if (body.command === 'order') await movePhotosToBucket(env, findOrder(state, result));
      if (body.command === 'branding') await moveBrandingLogoToBucket(env, state);
      return result;
    }));
  }
  const photo = path.match(photoPath);
  if (method === 'GET' && photo) {
    const data = await env.BUCKET.get(photo[1]);
    if (!data) return json({ error: 'Foto não encontrada.' }, 404);
    return respond(data.body, data.httpMetadata?.contentType ?? 'application/octet-stream');
  }
  const media = path.match(/^\/api\/media\/(qr|barcode)\/([\w-]+)$/);
  if (method === 'GET' && media) {
    const row = await env.DB.prepare("SELECT payload FROM records WHERE collection = 'orders' AND id = ?").bind(media[2]).first();
    if (!row) throw new HttpError(404, 'Ordem de serviço não encontrada.');
    const order = JSON.parse(row.payload);
    const svg = media[1] === 'qr'
      ? toSVG({ bcid: 'qrcode', text: `${trackingOrigin(origin, env)}/acompanhar/${order.token}`, scale: 4, padding: 4 })
      : toSVG({ bcid: 'code128', text: `OS-${order.number}`, scale: 3, height: 12, includetext: true });
    return respond(svg, 'image/svg+xml');
  }
  return json({ error: 'Página não encontrada.' }, 404);
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (error) {
      if (error instanceof Invalid) return json({ error: error.message }, 422);
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      console.error(error);
      return json({ error: 'Falha ao processar a solicitação.' }, 500);
    }
  }
};
