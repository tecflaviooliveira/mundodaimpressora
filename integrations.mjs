import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const googleAuthorize = 'https://accounts.google.com/o/oauth2/v2/auth';
const googleToken = 'https://oauth2.googleapis.com/token';
const gmailSendEndpoint = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

export function googleConfiguration(env = process.env) {
  const encryptionReady = tokenEncryptionConfigured(env);
  const configured = Boolean(env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET && env.GOOGLE_OAUTH_REDIRECT_URI && encryptionReady);
  return {
    configured,
    missing: [
      !env.GOOGLE_OAUTH_CLIENT_ID && 'GOOGLE_OAUTH_CLIENT_ID',
      !env.GOOGLE_OAUTH_CLIENT_SECRET && 'GOOGLE_OAUTH_CLIENT_SECRET',
      !env.GOOGLE_OAUTH_REDIRECT_URI && 'GOOGLE_OAUTH_REDIRECT_URI',
      !encryptionReady && 'BANCADA_TOKEN_ENCRYPTION_KEY'
    ].filter(Boolean)
  };
}

export function whatsappConfiguration(env = process.env) {
  const configured = Boolean(env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID);
  return {
    configured,
    missing: [
      !env.WHATSAPP_ACCESS_TOKEN && 'WHATSAPP_ACCESS_TOKEN',
      !env.WHATSAPP_PHONE_NUMBER_ID && 'WHATSAPP_PHONE_NUMBER_ID'
    ].filter(Boolean)
  };
}

function encryptionKey(env) {
  const key = Buffer.from(env.BANCADA_TOKEN_ENCRYPTION_KEY || '', 'base64');
  if (key.length !== 32) throw new Error('BANCADA_TOKEN_ENCRYPTION_KEY deve ser uma chave Base64 de 32 bytes.');
  return key;
}

export function tokenEncryptionConfigured(env = process.env) {
  try { encryptionKey(env); return true; }
  catch { return false; }
}

export function encryptSecret(value, env = process.env) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(env), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSecret(value, env = process.env) {
  const [version, iv, tag, encrypted] = String(value ?? '').split('.');
  if (version !== 'v1' || !iv || !tag || !encrypted) throw new Error('Credencial armazenada em formato inválido.');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(env), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]).toString('utf8');
}

export function googleAuthorizationUrl({ clientId, redirectUri, state }) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'https://www.googleapis.com/auth/gmail.send',
    access_type: 'offline',
    include_granted_scopes: 'true',
    prompt: 'consent',
    state
  });
  return `${googleAuthorize}?${params}`;
}

async function readProviderResponse(response, name) {
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = result.error_description || result.error?.message || result.error || `${name} recusou a solicitação.`;
    throw new Error(String(detail).slice(0, 500));
  }
  return result;
}

export async function exchangeGoogleCode({ code, clientId, clientSecret, redirectUri }) {
  const response = await fetch(googleToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' })
  });
  return readProviderResponse(response, 'Google');
}

export async function refreshGoogleToken({ refreshToken, clientId, clientSecret }) {
  const response = await fetch(googleToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret, grant_type: 'refresh_token' })
  });
  return readProviderResponse(response, 'Google');
}

function encodedHeader(value) {
  return `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}

function wrapBase64(value) {
  return value.match(/.{1,76}/g)?.join('\r\n') ?? '';
}

export async function sendGmail({ accessToken, to, subject, text, pdfName, pdfBase64 }) {
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to) || /[\r\n]/.test(to)) throw new Error('O e-mail do cliente é inválido.');
  if (!pdfBase64 || pdfBase64.length > 7_000_000 || !/^[a-z0-9+/]*={0,2}$/i.test(pdfBase64)) throw new Error('O PDF está inválido ou excede o limite permitido.');
  const boundary = `bancada-${randomBytes(16).toString('hex')}`;
  const safeFile = String(pdfName || 'documento.pdf').replace(/[^\p{L}\p{N}._-]/gu, '_').slice(0, 100);
  const encodedBody = Buffer.from(String(text || '').slice(0, 10000), 'utf8').toString('base64');
  const rawMessage = [
    `To: ${to}`,
    `Subject: ${encodedHeader(String(subject || 'Documento da ordem de serviço').replace(/[\r\n]/g, ' ').slice(0, 200))}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(encodedBody),
    `--${boundary}`,
    `Content-Type: application/pdf; name="${safeFile}"`,
    `Content-Disposition: attachment; filename="${safeFile}"`,
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(pdfBase64),
    `--${boundary}--`, ''
  ].join('\r\n');
  const response = await fetch(gmailSendEndpoint, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: Buffer.from(rawMessage, 'utf8').toString('base64url') })
  });
  return readProviderResponse(response, 'Gmail');
}

function whatsappGraph(env) {
  const version = /^v\d+\.0$/.test(env.WHATSAPP_GRAPH_API_VERSION || '') ? env.WHATSAPP_GRAPH_API_VERSION : 'v27.0';
  return `https://graph.facebook.com/${version}`;
}

export async function verifyWhatsApp({ token, phoneNumberId, env = process.env }) {
  if (!/^\d{5,30}$/.test(phoneNumberId)) throw new Error('O ID do telefone WhatsApp é inválido.');
  const response = await fetch(`${whatsappGraph(env)}/${phoneNumberId}?fields=display_phone_number,verified_name`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const result = await readProviderResponse(response, 'WhatsApp Business');
  return { phoneNumber: String(result.display_phone_number || ''), businessName: String(result.verified_name || '') };
}

export async function sendWhatsAppDocument({ token, phoneNumberId, to, text, pdfName, pdfBase64, env = process.env }) {
  const destination = String(to || '').replace(/\D/g, '');
  if (destination.length === 10 || destination.length === 11) {
    // Cliente sem código do país; o Brasil é o padrão do sistema.
  }
  const e164 = destination.length === 10 || destination.length === 11 ? `55${destination}` : destination;
  if (!/^\d{12,15}$/.test(e164)) throw new Error('O número de WhatsApp do cliente é inválido.');
  if (!/^\d{5,30}$/.test(phoneNumberId)) throw new Error('O ID do telefone WhatsApp é inválido.');
  if (!pdfBase64 || pdfBase64.length > 7_000_000 || !/^[a-z0-9+/]*={0,2}$/i.test(pdfBase64)) throw new Error('O PDF está inválido ou excede o limite permitido.');
  const bytes = Buffer.from(pdfBase64, 'base64');
  const name = String(pdfName || 'documento.pdf').replace(/[^\p{L}\p{N}._-]/gu, '_').slice(0, 100);
  const form = new FormData();
  form.set('messaging_product', 'whatsapp');
  form.set('type', 'application/pdf');
  form.set('file', new Blob([bytes], { type: 'application/pdf' }), name);
  const root = whatsappGraph(env);
  const mediaResponse = await fetch(`${root}/${phoneNumberId}/media`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form
  });
  const media = await readProviderResponse(mediaResponse, 'WhatsApp Business');
  if (!media.id) throw new Error('A Meta não retornou o identificador do PDF enviado.');
  const messageResponse = await fetch(`${root}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp', to: e164, type: 'document',
      document: { id: media.id, caption: String(text || '').slice(0, 1024), filename: name }
    })
  });
  return readProviderResponse(messageResponse, 'WhatsApp Business');
}
