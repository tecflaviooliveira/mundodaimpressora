import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { driveSync } from '../drive.mjs';
import { encryptSecret } from '../integrations.mjs';

test('backup restaurável, credenciais removidas e anexos enviados uma vez após falha', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'teste-drive-'));
  const db = new DatabaseSync(join(dir, 'origem.sqlite'));
  t.after(async () => { db.close(); await rm(dir, { recursive: true, force: true }); });
  const state = { orders: [{ id: 'os1', number: 101, photos: ['data:image/jpeg;base64,YWJj'],
    pdf: { name: 'laudo.pdf', data: 'data:application/pdf;base64,JVBERi0x' } }] };
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'simulado' });
    if (url.includes('/about?')) return Response.json({ user: { emailAddress: 'assistencia@example.com' } });
    if (url.includes('/generateIds')) return Response.json({ ids: [crypto.randomUUID()] });
    if (!url.includes('/upload/')) return Response.json({ id: 'folder' });
    const parts = [];
    for await (const part of opts.body) parts.push(part);
    const name = JSON.parse(parts[0].toString().split('\r\n\r\n')[1].split('\r\n')[0]).name;
    if (name.endsWith('.pdf') && failOnce) {
      failOnce = false;
      return Response.json({}, { status: 503 });
    }
    if (name.endsWith('.sqlite')) {
      const dest = join(dir, 'restaurado.sqlite');
      await writeFile(dest, Buffer.concat(parts.slice(1, -1)));
      const restored = new DatabaseSync(dest);
      try {
        assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
        assert.deepEqual(JSON.parse(restored.prepare('SELECT data FROM workspace').get().data), state);
        assert.equal(restored.prepare('SELECT count(*) AS n FROM provider_connections').get().n, 0);
        assert.equal(restored.prepare('SELECT count(*) AS n FROM app_sessions').get().n, 0);
      } finally { restored.close(); }
    }
    uploads.push(name);
    return Response.json({ id: 'upload' });
  });
  const uploads = [];
  let failOnce = true;
  const oldKey = process.env.BANCADA_TOKEN_ENCRYPTION_KEY;
  process.env.BANCADA_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 1).toString('base64');
  t.after(() => {
    if (oldKey === undefined) delete process.env.BANCADA_TOKEN_ENCRYPTION_KEY;
    else process.env.BANCADA_TOKEN_ENCRYPTION_KEY = oldKey;
  });
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE workspace(id INTEGER PRIMARY KEY, version INTEGER, data TEXT);
    CREATE TABLE provider_connections(provider TEXT, credential TEXT, account_email TEXT DEFAULT '');
    CREATE TABLE app_sessions(token TEXT); INSERT INTO app_sessions VALUES ('sessao');
    CREATE TABLE oauth_attempts(token TEXT);`);
  db.prepare('INSERT INTO workspace VALUES (1,1,?)').run(JSON.stringify(state));
  db.prepare('INSERT INTO provider_connections (provider, credential) VALUES (?,?)').run('drive', encryptSecret('simulado'));
  const drive = driveSync(db, () => ({ state }));
  assert.equal(await drive.run(), false);
  assert.equal(drive.status().email, 'assistencia@example.com');
  assert.match(drive.status().error, /503/);
  assert.equal(await drive.run(), true);
  assert.equal(await drive.run(), true);
  assert.equal(uploads.length, 3);
  assert.equal(drive.status().error, '');
  assert.ok(drive.status().lastBackup);
});
