import { createHash, randomBytes, scryptSync, timingSafeEqual, randomUUID } from 'node:crypto';
import { getDatabase } from '@netlify/database';
import QRCode from 'qrcode';
import bwipjs from 'bwip-js';
import { advanceTimedStages, decide, emptyData, Invalid, itemTypes, localDate, mutate, paymentMethods, priorities, sampleData, stages, technologies, total } from '../../model.mjs';

const pool = getDatabase().pool;
const collections = ['clients', 'equipment', 'stock', 'orders', 'visits', 'contracts', 'charges'];
const cookieName = 'bancada_session';
const headers = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'"
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const response = (body, type, status = 200, extra = {}) => new Response(body, {
  status, headers: { ...headers, 'Content-Type': type, ...extra }
});
const json = (body, status = 200, extra = {}) => response(JSON.stringify(body), 'application/json; charset=utf-8', status, extra);
const hashToken = token => createHash('sha256').update(token).digest('hex');
const appMeta = origin => ({ stages, technologies, priorities, itemTypes, paymentMethods, today: localDate(), publicOrigin: origin, hosted: true, trackingRestricted: false });

async function ensureWorkspace() {
  const initial = process.env.BANCADA_DEMO === '0' ? emptyData() : sampleData();
  await pool.query('INSERT INTO workspace (id, version, data) VALUES (1, 0, $1::jsonb) ON CONFLICT (id) DO NOTHING', [JSON.stringify(initial)]);
}

async function readState(since) {
  await ensureWorkspace();
  if (since != null) {
    const current = await pool.query('SELECT version FROM workspace WHERE id = 1');
    if (current.rows[0]?.version === since) return { version: since };
  }
  const { rows } = await pool.query('SELECT version, data FROM workspace WHERE id = 1');
  const row = rows[0];
  const state = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
  state.orders.sort((a, b) => b.number - a.number);
  state.charges.sort((a, b) => b.openedAt.localeCompare(a.openedAt));
  return { state, version: row.version };
}

async function transition(expectedVersion, update) {
  await ensureWorkspace();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT version, data FROM workspace WHERE id = 1 FOR UPDATE');
    const current = rows[0];
    const version = current.version;
    if (expectedVersion != null && version !== expectedVersion) {
      throw new HttpError(409, 'O cadastro mudou em outra sessão. Feche e reabra o formulário para conferir os dados atualizados.');
    }
    const state = typeof current.data === 'string' ? JSON.parse(current.data) : current.data;
    const result = await update(state, client);
    await client.query('UPDATE workspace SET version = version + 1, data = $1::jsonb WHERE id = 1', [JSON.stringify(state)]);
    await client.query('COMMIT');
    return { state, version: version + 1, result };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function refreshTimedStages() {
  const snapshot = await readState();
  const draft = structuredClone(snapshot.state);
  if (advanceTimedStages(draft)) await transition(snapshot.version, state => advanceTimedStages(state));
}

function publicView(state, token) {
  const order = state.orders.find(item => item.token === token);
  if (!order) throw new HttpError(404, 'Este link de acompanhamento expirou ou não existe.');
  const machine = state.equipment.find(item => item.id === order.equipmentId);
  if (!machine) throw new HttpError(404, 'Equipamento não encontrado.');
  const quote = order.quoteSentAt && total(order) > 0 ? {
    labor: order.labor,
    items: order.budget.map(({ name, quantity, price }) => ({ name, quantity, price })),
    total: total(order), approval: order.approval,
    available: !order.approval && !order.finalizedAt, revision: order.quoteToken
  } : null;
  return { number: order.number, machine: `${machine.brand} ${machine.model}`, stage: stages[order.stage], stageIndex: order.stage, entry: order.entry, due: order.due, quote, quoteSentAt: order.quoteSentAt };
}

function cookieToken(request) {
  const part = (request.headers.get('cookie') || '').split(';').map(value => value.trim()).find(value => value.startsWith(`${cookieName}=`));
  return part ? part.slice(cookieName.length + 1) : '';
}

async function sessionUser(request) {
  const token = cookieToken(request);
  if (!token) return null;
  const { rows } = await pool.query(`SELECT u.id, u.username, u.role
    FROM app_sessions s JOIN app_users u ON u.id = s.user_id
    WHERE s.token_hash = $1 AND s.expires_at > $2 AND u.active = TRUE`, [hashToken(decodeURIComponent(token)), Date.now()]);
  return rows[0] || null;
}

function sessionCookie(token, request, maxAge = 604800) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

function passwordHash(password) {
  const salt = randomBytes(16).toString('hex');
  return `scrypt$${salt}$${scryptSync(password, salt, 64).toString('hex')}`;
}

function verifyPassword(password, saved) {
  const [, salt, value] = saved.split('$');
  const expected = Buffer.from(value, 'hex');
  return timingSafeEqual(scryptSync(password, salt, expected.length), expected);
}

function validateCredentials(body) {
  if (typeof body.username !== 'string' || !/^[\p{L}\p{N}._-]{3,50}$/u.test(body.username.trim())) {
    throw new HttpError(400, 'Use um usuário com 3 a 50 letras, números, ponto, hífen ou sublinhado.');
  }
  if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 200) {
    throw new HttpError(400, 'A senha deve ter pelo menos 8 caracteres.');
  }
}

async function parseBody(request) {
  if (request.headers.get('sec-fetch-site') === 'cross-site' || !/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) {
    throw new HttpError(415, 'Formato de solicitação inválido.');
  }
  if (Number(request.headers.get('content-length')) > 9_100_000) throw new HttpError(413, 'O envio excedeu o tamanho permitido.');
  const text = await request.text();
  if (new TextEncoder().encode(text).length > 9_100_000) throw new HttpError(413, 'O envio excedeu o tamanho permitido.');
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new HttpError(400, 'Solicitação inválida.');
  }
}

async function createSession(client, user) {
  const token = randomBytes(32).toString('base64url');
  await client.query('INSERT INTO app_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [hashToken(token), user.id, Date.now() + 7 * 86400000]);
  return token;
}

async function authRoute(request, path, origin) {
  const method = request.method;
  if (method === 'GET' && path === '/api/auth/status') {
    const [{ rows: users }, user] = await Promise.all([
      pool.query('SELECT COUNT(*)::int AS count FROM app_users WHERE active = TRUE'),
      sessionUser(request)
    ]);
    return json({ initialized: users[0].count > 0, user });
  }
  if (method === 'POST' && path === '/api/auth/setup') {
    const body = await parseBody(request); validateCredentials(body);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(49817231)');
      const existing = await client.query('SELECT 1 FROM app_users WHERE active = TRUE LIMIT 1');
      if (existing.rowCount) throw new HttpError(409, 'A configuração inicial já foi concluída.');
      const user = { id: randomUUID(), username: body.username.trim(), role: 'admin' };
      await client.query('INSERT INTO app_users (id, username, password_hash, role, created_at) VALUES ($1, $2, $3, $4, NOW())', [user.id, user.username, passwordHash(body.password), user.role]);
      const token = await createSession(client, user);
      await client.query('COMMIT');
      return json({ user }, 200, { 'Set-Cookie': sessionCookie(token, request) });
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23505') throw new HttpError(409, 'Este nome de usuário já está em uso.');
      throw error;
    } finally { client.release(); }
  }
  if (method === 'POST' && path === '/api/auth/login') {
    const body = await parseBody(request);
    const { rows } = await pool.query('SELECT id, username, password_hash, role FROM app_users WHERE lower(username) = lower($1) AND active = TRUE', [String(body.username || '').trim()]);
    const row = rows[0];
    if (!row || typeof body.password !== 'string' || !verifyPassword(body.password, row.password_hash)) throw new HttpError(401, 'Usuário ou senha incorretos.');
    const user = { id: row.id, username: row.username, role: row.role };
    const token = await createSession(pool, user);
    return json({ user }, 200, { 'Set-Cookie': sessionCookie(token, request) });
  }
  if (method === 'POST' && path === '/api/auth/logout') {
    const token = cookieToken(request);
    if (token) await pool.query('DELETE FROM app_sessions WHERE token_hash = $1', [hashToken(decodeURIComponent(token))]);
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', request, 0) });
  }

  const user = await sessionUser(request);
  if (!user) throw new HttpError(401, 'Faça login para continuar.');
  if (user.role !== 'admin') throw new HttpError(403, 'Apenas o administrador pode gerenciar usuários.');
  if (method === 'GET' && path === '/api/auth/users') {
    const { rows } = await pool.query('SELECT id, username, role, created_at AS "createdAt" FROM app_users WHERE active = TRUE ORDER BY username');
    return json({ users: rows });
  }
  if (method === 'POST' && path === '/api/auth/users') {
    const body = await parseBody(request); validateCredentials(body);
    if (body.role !== 'technician') throw new HttpError(400, 'O perfil deve ser técnico.');
    const next = { id: randomUUID(), username: body.username.trim(), role: 'technician' };
    try {
      await pool.query('INSERT INTO app_users (id, username, password_hash, role, created_at) VALUES ($1, $2, $3, $4, NOW())', [next.id, next.username, passwordHash(body.password), next.role]);
    } catch (error) {
      if (error.code === '23505') throw new HttpError(409, 'Este nome de usuário já está em uso.');
      throw error;
    }
    return json({ user: { ...next, createdAt: new Date().toISOString() } }, 201);
  }
  throw new HttpError(404, 'Página não encontrada.');
}

async function persistPhotos(client, order) {
  for (let index = 0; index < order.photos.length; index++) {
    const match = order.photos[index].match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/i);
    if (!match) continue;
    const bytes = Buffer.from(match[2], 'base64');
    if (bytes.length > 1_048_576) throw new Invalid('Cada foto pode ter até 1 MB.');
    const key = createHash('sha256').update(bytes).digest('hex');
    await client.query('INSERT INTO app_media (key, content_type, body) VALUES ($1, $2, $3) ON CONFLICT (key) DO NOTHING', [key, match[1], bytes]);
    order.photos[index] = `/api/media/photo/${key}`;
  }
}

async function mediaRoute(path, user, origin) {
  const photo = path.match(/^\/api\/media\/photo\/([\da-f]{64})$/i);
  if (photo) {
    if (!user) throw new HttpError(401, 'Faça login para continuar.');
    const { rows } = await pool.query('SELECT content_type, body FROM app_media WHERE key = $1', [photo[1]]);
    if (!rows[0]) throw new HttpError(404, 'Foto não encontrada.');
    return response(rows[0].body, rows[0].content_type);
  }
  const media = path.match(/^\/api\/media\/(qr|barcode)\/([\w-]+)$/);
  if (!media) return null;
  if (!user) throw new HttpError(401, 'Faça login para continuar.');
  const snapshot = await readState();
  const item = snapshot.state.orders.find(order => order.id === media[2]);
  if (!item) throw new HttpError(404, 'Ordem de serviço não encontrada.');
  const bytes = media[1] === 'qr'
    ? await QRCode.toBuffer(`${origin}/acompanhar/${item.token}`, { margin: 1, width: 260 })
    : await bwipjs.toBuffer({ bcid: 'code128', text: `OS-${item.number}`, scale: 3, height: 12, includetext: true });
  return response(bytes, 'image/png');
}

async function route(request) {
  const { pathname: path, origin, searchParams } = new URL(request.url);
  const method = request.method;
  if (!path.startsWith('/api/')) return json({ error: 'Página não encontrada.' }, 404);

  if (path.startsWith('/api/auth/')) return authRoute(request, path, origin);

  const tracking = path.match(/^\/api\/tracking\/([\da-f-]{36})$/i);
  if (tracking && (method === 'GET' || method === 'POST')) {
    await refreshTimedStages();
    if (method === 'GET') return json(publicView((await readState()).state, tracking[1]));
    const body = await parseBody(request);
    const result = await transition(null, state => {
      const item = state.orders.find(order => order.token === tracking[1]);
      if (!item) throw new HttpError(404, 'Este link de acompanhamento expirou ou não existe.');
      if (!item.quoteToken || item.quoteToken !== body.revision) throw new HttpError(409, 'O orçamento mudou. Confira os valores atualizados.');
      decide(state, item, body.decision);
      return publicView(state, tracking[1]);
    });
    return json(result.result);
  }

  const user = await sessionUser(request);
  const mediaResponse = await mediaRoute(path, user, origin);
  if (mediaResponse) return mediaResponse;

  if (method === 'GET' && path === '/api/state') {
    if (!user) throw new HttpError(401, 'Faça login para continuar.');
    await refreshTimedStages();
    const since = searchParams.get('since');
    const snapshot = await readState(/^\d+$/.test(since ?? '') ? Number(since) : null);
    if (user.role === 'technician' && snapshot.state) snapshot.state.charges = [];
    return json({ ...snapshot, user, meta: appMeta(origin) });
  }
  if (path === '/api/state') throw new HttpError(405, 'Método não permitido.');

  if (method === 'POST' && path === '/api/actions') {
    if (!user) throw new HttpError(401, 'Faça login para continuar.');
    const body = await parseBody(request);
    if (!Number.isSafeInteger(body.version) || typeof body.command !== 'string') throw new HttpError(400, 'Solicitação inválida.');
    if (user.role === 'technician' && ['payment', 'invoice', 'clear-demo'].includes(body.command)) throw new HttpError(403, 'Esta ação está disponível apenas para o administrador.');
    const result = await transition(body.version, async (state, client) => {
      const output = mutate(state, body.command, body);
      if (body.command === 'order') {
        const item = state.orders.find(order => order.id === output);
        await persistPhotos(client, item);
      }
      return output;
    });
    return json({ ...result, user });
  }

  return json({ error: 'Página não encontrada.' }, 404);
}

export default async request => {
  try { return await route(request); }
  catch (error) {
    if (error instanceof Invalid) return json({ error: error.message }, 422);
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    console.error(error);
    return json({ error: 'Falha ao processar a solicitação.' }, 500);
  }
};

export const config = { path: '/api/*' };
