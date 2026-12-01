import { toSVG } from 'bwip-js/generic';
import html from 'bancada-asset:public/index.html';
import css from 'bancada-asset:public/style.css';
import app from 'bancada-asset:public/app.js';
import pdfLib from 'bancada-asset:node_modules/pdf-lib/dist/pdf-lib.esm.min.js';
import icons from 'bancada-asset:node_modules/@phosphor-icons/web/src/regular/style.css';
import iconFont from 'bancada-binary:node_modules/@phosphor-icons/web/src/regular/Phosphor.woff2';
import interFont from 'bancada-binary:node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2';
import { advanceTimedStages, decide, emptyData, Invalid, itemTypes, localDate, mutate, paymentMethods, priorities, sampleData, stages, technologies, total } from './model.mjs';

const collections = ['clients', 'equipment', 'stock', 'orders', 'visits', 'contracts', 'charges'];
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

const headers = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'"
};
const respond = (body, type, status = 200, extra = {}) => new Response(body, { status, headers: { ...headers, 'Content-Type': type, ...extra } });
const json = (body, status = 200) => respond(JSON.stringify(body), 'application/json; charset=utf-8', status);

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

async function refreshTimedStages(env) {
  const snapshot = await readState(env);
  const draft = structuredClone(snapshot.state);
  if (advanceTimedStages(draft)) await transition(env, snapshot.version, advanceTimedStages);
}

const findOrder = (state, id) => state.orders.find(item => item.id === id);
const trackingOrigin = (origin, env) => env.BANCADA_PUBLIC_URL ? new URL(env.BANCADA_PUBLIC_URL).origin : origin;
const meta = (origin, env) => ({ stages, technologies, priorities, itemTypes, paymentMethods, today: localDate(), publicOrigin: trackingOrigin(origin, env), hosted: true, trackingRestricted: !env.BANCADA_PUBLIC_URL });

function publicView(order, machine) {
  const quote = order.quoteSentAt && total(order) > 0 ? {
    labor: order.labor, items: order.budget.map(({ name, quantity, price }) => ({ name, quantity, price })),
    total: total(order), approval: order.approval, available: !order.approval && !order.finalizedAt, revision: order.quoteToken
  } : null;
  return { number: order.number, machine: `${machine.brand} ${machine.model}`, stage: stages[order.stage], stageIndex: order.stage, entry: order.entry, due: order.due, quote, quoteSentAt: order.quoteSentAt };
}

async function publicRecord(DB, token) {
  const row = await DB.prepare(`SELECT service.payload AS service, machine.payload AS machine FROM records AS service
    JOIN records AS machine ON machine.collection='equipment' AND machine.id=json_extract(service.payload, '$.equipmentId')
    WHERE service.tracking_token = ?`).bind(token).first();
  if (!row) throw trackingMissing();
  return publicView(JSON.parse(row.service), JSON.parse(row.machine));
}

function authorized(request, env) {
  if (!request.headers.get('oai-authenticated-user-id')) return false;
  if (!env.BANCADA_STAFF_EMAILS) return true;
  const email = request.headers.get('oai-authenticated-user-email')?.toLowerCase();
  return env.BANCADA_STAFF_EMAILS.toLowerCase().split(',').some(candidate => candidate.trim() === email);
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
  if (method === 'GET' && (path === '/api/state' || trackingPage.test(path) || trackingApi.test(path))) await refreshTimedStages(env);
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
      return publicView(item, state.equipment.find(machine => machine.id === item.equipmentId));
    });
    return json(result);
  }
  if (!authorized(request, env)) {
    if (method === 'GET' && path === '/' && !request.headers.get('oai-authenticated-user-id')) {
      return Response.redirect(`${origin}/signin-with-chatgpt?return_to=%2F`, 302);
    }
    return json({ error: 'Acesso reservado à equipe da assistência.' }, 403);
  }
  if (method === 'GET' && (path === '/' || printPage.test(path))) return respond(html, htmlType);
  if (method === 'GET' && path === '/api/state') {
    const since = searchParams.get('since');
    return json({ ...await readState(env, /^\d+$/.test(since ?? '') ? Number(since) : null), meta: meta(origin, env) });
  }
  if (method === 'POST' && path === '/api/actions') {
    const body = await readBody(request);
    if (!Number.isSafeInteger(body.version) || typeof body.command !== 'string') throw new HttpError(400, 'Solicitação inválida.');
    return json(await transition(env, body.version, async state => {
      const result = mutate(state, body.command, body);
      if (body.command === 'order') await movePhotosToBucket(env, findOrder(state, result));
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
