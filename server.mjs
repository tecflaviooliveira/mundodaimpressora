import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import QRCode from 'qrcode';
import bwipjs from 'bwip-js';
import { advanceTimedStages, decide, emptyData, Invalid, itemTypes, localDate, mutate, paymentMethods, priorities, sampleData, stages, technologies, total } from './model.mjs';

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

function refreshTimedStages() {
  const { state } = readState();
  if (state.orders.some(order => order.stageVersion !== 2 || !order.createdAt || order.stage === 0 && Date.now() - Date.parse(order.createdAt) >= 60 * 60 * 1000)) {
    transition(null, advanceTimedStages);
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
  const quote = order.quoteSentAt && total(order) > 0 ? {
    labor: order.labor, items: order.budget.map(({ name, quantity, price }) => ({ name, quantity, price })),
    total: total(order), approval: order.approval, available: !order.approval && !order.finalizedAt, revision: order.quoteToken
  } : null;
  return { number: order.number, machine: `${machine.brand} ${machine.model}`, stage: stages[order.stage], stageIndex: order.stage, entry: order.entry, due: order.due, quote, quoteSentAt: order.quoteSentAt };
}

async function requestJson(req) {
  if (req.headers['sec-fetch-site'] === 'cross-site' || !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
    throw new HttpError(415, 'Formato de solicitação inválido.');
  }
  const buffers = [];
  let size = 0;
  for await (const buffer of req) {
    size += buffer.length;
    if (size > 9_100_000) throw new HttpError(413, 'O envio excedeu o tamanho permitido.');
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
const metadata = req => ({ stages, technologies, priorities, itemTypes, paymentMethods, today: localDate(), publicOrigin: links(req) });

async function staticFile(path, res) {
  const data = await readFile(resolve(root, path));
  response(res, 200, mime[path.split('.').at(-1)], data);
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
  if (method === 'GET' && (path === '/api/state' || trackingApi.test(path))) refreshTimedStages();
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
  if (!restrict && method === 'GET' && path === '/api/state') return json(res, { ...readState(), meta: metadata(req) });
  if (!restrict && method === 'POST' && path === '/api/actions') {
    const body = await requestJson(req);
    if (!Number.isSafeInteger(body.version) || typeof body.command !== 'string') throw new HttpError(400, 'Solicitação inválida.');
    return json(res, transition(body.version, state => mutate(state, body.command, body)));
  }
  const media = path.match(/^\/api\/media\/(qr|barcode)\/([\w-]+)$/);
  if (!restrict && method === 'GET' && media) {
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

listener(false).listen(port, '127.0.0.1', () => console.log(`Mundo da Impressora disponível em http://127.0.0.1:${port}`));
if (process.env.BANCADA_TRACKING_PORT) {
  listener(true).listen(Number(process.env.BANCADA_TRACKING_PORT), process.env.BANCADA_TRACKING_HOST || '127.0.0.1', () => {
    console.log(`Acompanhamento de clientes disponível na porta ${process.env.BANCADA_TRACKING_PORT}.`);
  });
}
