import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { backup, DatabaseSync } from 'node:sqlite';
import { decryptSecret, refreshGoogleToken } from './integrations.mjs';

const filesUrl = 'https://www.googleapis.com/drive/v3/files';
const scope = 'https://www.googleapis.com/auth/drive.file';
export { scope as driveScope };

async function google(url, token, options = {}) {
  const res = await fetch(url, { signal: AbortSignal.timeout(300000), ...options,
    headers: { Authorization: 'Bearer ' + token, ...options.headers } });
  if (!res.ok) throw Object.assign(new Error('Google Drive retornou HTTP ' + res.status), { status: res.status });
  return res.json();
}

export async function googleDriveEmail(token) {
  const result = await google('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', token, {
    signal: AbortSignal.timeout(15000)
  });
  if (!result.user?.emailAddress) throw new Error('O Google Drive não informou o e-mail da conta.');
  return result.user.emailAddress;
}

export function driveSync(db, readState) {
  db.exec(`CREATE TABLE IF NOT EXISTS drive_files (key TEXT PRIMARY KEY, remote_id TEXT NOT NULL, sent INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS drive_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  const get = key => db.prepare('SELECT value FROM drive_meta WHERE key=?').get(key)?.value || '';
  const set = (key, value) => db.prepare('INSERT OR REPLACE INTO drive_meta VALUES (?,?)').run(key, value);
  const connection = () => db.prepare("SELECT credential, account_email FROM provider_connections WHERE provider='drive'").get();
  let running = false;
  let syncedVersion = -1;
  const status = () => {
    const row = connection();
    return { connected: !!row, email: row?.account_email || '', running, lastBackup: get('backup'), error: get('error') };
  };
  function reset() {
    syncedVersion = -1;
    db.exec('DELETE FROM drive_files; DELETE FROM drive_meta');
  }

  async function send(key, metadata, content, token) {
    let entry = db.prepare('SELECT * FROM drive_files WHERE key=?').get(key);
    if (entry?.sent) return entry.remote_id;
    if (!entry) {
      const { ids } = await google(filesUrl + '/generateIds?count=1&space=drive', token);
      db.prepare('INSERT INTO drive_files(key,remote_id) VALUES (?,?)').run(key, ids[0]);
      entry = { remote_id: ids[0] };
    }
    const info = JSON.stringify({ ...metadata, id: entry.remote_id });
    try {
      if (!content) {
        await google(filesUrl, token, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: info });
      } else {
        const boundary = randomUUID();
        const head = Buffer.from('--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + info +
          '\r\n--' + boundary + '\r\nContent-Type: ' + metadata.mimeType + '\r\n\r\n');
        const tail = Buffer.from('\r\n--' + boundary + '--\r\n');
        const stream = async function* () { yield head; yield* content.chunks(); yield tail; };
        await google('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', token, {
          method: 'POST', duplex: 'half', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary,
            'Content-Length': String(head.length + content.size + tail.length) }, body: Readable.from(stream()) });
      }
    } catch (error) {
      if (error.status !== 409) throw error;
      await google(filesUrl + '/' + entry.remote_id + '?fields=id', token);
    }
    db.prepare('UPDATE drive_files SET sent=1 WHERE key=?').run(key);
    return entry.remote_id;
  }

  async function snapshot(folder, token, manual, day) {
    const temp = await mkdtemp(join(tmpdir(), 'mundo-backup-'));
    const file = join(temp, 'bancada.sqlite');
    try {
      await backup(db, file);
      const copy = new DatabaseSync(file);
      try {
        copy.exec('PRAGMA journal_mode=DELETE; DELETE FROM app_sessions; DELETE FROM oauth_attempts; DELETE FROM provider_connections; DELETE FROM drive_meta; DELETE FROM drive_files; VACUUM;');
      } finally { copy.close(); }
      const now = new Date().toISOString();
      await send('backup:' + (manual ? now : day), { name: 'Bancada-' + now.replaceAll(':', '-') + '.sqlite',
        parents: [folder], mimeType: 'application/octet-stream' }, { size: (await stat(file)).size, chunks: () => createReadStream(file) }, token);
      set('backup', now);
      set('day', day);
    } finally { await rm(temp, { recursive: true, force: true }); }
  }

  async function run(manual = false) {
    const row = connection();
    if (!row || running) return false;
    running = true;
    try {
      const now = new Date();
      const due = new Date(now);
      if (due.getHours() < 22) due.setDate(due.getDate() - 1);
      const day = [due.getFullYear(), due.getMonth() + 1, due.getDate()].join('-');
      const needsBackup = manual || get('day') !== day;
      const currentVersion = db.prepare('SELECT version FROM workspace WHERE id=1').get().version;
      if (!needsBackup && row.account_email && syncedVersion === currentVersion) return true;
      const pending = [];
      for (const order of readState().state.orders) {
        const attachments = [...(order.photos || []).map(data => ({ data })), ...(order.pdf ? [order.pdf] : [])];
        for (const { data, name } of attachments) {
          const match = /^data:(image\/(?:jpeg|png|webp)|application\/pdf);base64,/.exec(data);
          if (!match) continue;
          const digest = createHash('sha256').update(data).digest('hex');
          const key = order.id + ':' + digest;
          if (db.prepare('SELECT sent FROM drive_files WHERE key=?').get(key)?.sent) continue;
          pending.push({ key, name: 'OS-' + order.number + '-' + (name || digest.slice(0, 12) + '.' + match[1].split('/')[1]),
            mimeType: match[1], encoded: data.slice(match[0].length) });
        }
      }
      if (!needsBackup && row.account_email && !pending.length) {
        syncedVersion = currentVersion;
        set('error', '');
        return true;
      }
      const { access_token: token } = await refreshGoogleToken({ refreshToken: decryptSecret(row.credential),
        clientId: process.env.GOOGLE_OAUTH_CLIENT_ID, clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET });
      if (!row.account_email) {
        const email = await googleDriveEmail(token);
        db.prepare("UPDATE provider_connections SET account_email=? WHERE provider='drive'").run(email);
      }
      if (!needsBackup && !pending.length) {
        syncedVersion = currentVersion;
        set('error', '');
        return true;
      }
      const folder = await send('folder', { name: 'Mundo da Impressora', mimeType: 'application/vnd.google-apps.folder' }, null, token);
      if (needsBackup) await snapshot(folder, token, manual, day);
      for (const file of pending) {
        const bytes = Buffer.from(file.encoded, 'base64');
        await send(file.key, { name: file.name, parents: [folder], mimeType: file.mimeType }, { size: bytes.length, chunks: () => [bytes] }, token);
      }
      syncedVersion = currentVersion;
      set('error', '');
      return true;
    } catch (error) {
      set('error', error.message);
      return false;
    } finally { running = false; }
  }
  setInterval(() => { void run(); }, 60000).unref();
  return { run, status, reset };
}
