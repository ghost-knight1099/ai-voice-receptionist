import { createServer } from 'node:http';
import { loadKey, storeKey } from './key-store.mjs';

let savedKey = await loadKey().catch(() => {
  console.error('Could not unlock the saved voice key. Enter it again to replace it.');
  return '';
});
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { fields, profiles, profileFor, realtimeSession, validateRequest } from './agents.mjs';

const port = Number(process.env.PORT || 8787);
const origin = 'http://127.0.0.1:' + port;
const inbox = resolve(import.meta.dirname, 'data');
const staticFiles = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
};

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

async function voiceError(answer) {
  const payload = await answer.json().catch(() => null);
  const error = payload?.error ?? {};
  const reason = [error.code, error.type, error.message].join(' ');
  const prefix = 'OpenAI (HTTP ' + answer.status + '). ';
  if (answer.status === 401) return prefix + 'Check the API key and its project.';
  if (answer.status !== 429) return prefix + 'Could not start voice. Check Realtime model access.';
  if (/credit_balance_exhausted|insufficient_quota|billing|spend_limit|quota exceeded|exceeded your current quota/i.test(reason)) {
    return prefix + 'API quota reached. Check the API credit balance and spending limits for this key’s organisation.';
  }
  const delay = Number(answer.headers.get('retry-after'));
  if (/rate.limit|too many requests/i.test(reason) || delay > 0) {
    const wait = delay > 0 ? 'Wait ' + Math.ceil(delay) + ' seconds before retrying.' : 'Wait a minute before retrying.';
    return prefix + 'Realtime rate limit reached. ' + wait + ' If it persists, check your project’s model limits.';
  }
  return prefix + 'The exact limit is unclear. Check API credits, spending limits and Realtime rate limits.';
}

async function body(req, limit) {
  let length = 0;
  const parts = [];
  for await (const part of req) {
    length += part.length;
    if (length <= limit) parts.push(part);
  }
  if (length > limit) throw new Error('Request is too large.');
  return Buffer.concat(parts).toString('utf8');
}

createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  if (req.headers.host !== '127.0.0.1:' + port ||
      (req.method === 'POST' && req.headers.origin !== origin)) {
    return json(res, 403, { error: 'Open the demo at ' + origin + '.' });
  }

  const url = new URL(req.url, origin);
  const profile = url.searchParams.get('profile');
  const path = url.pathname;
  try {
    if (req.method === 'GET' && Object.hasOwn(staticFiles, path)) {
      const [name, type] = staticFiles[path];
      const content = await readFile(new URL('./public/' + name, import.meta.url));
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
      return res.end(content);
    }
    if (req.method === 'GET' && path === '/config') {
      return json(res, 200, { profiles, fields, voice: Boolean(process.env.OPENAI_API_KEY || savedKey), saved: Boolean(savedKey) });
    }
    if (req.method === 'POST' && path === '/forget-key') {
      await storeKey('');
      savedKey = '';
      return json(res, 200, { ok: true });
    }
    if (req.method === 'GET' && path === '/requests') {
      const files = await readdir(inbox).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      // The garage workflow also writes unrelated JSON into this directory.
      const recordFile = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.json$/i;
      const records = await Promise.all(files.filter(name => recordFile.test(name)).map(
        async name => JSON.parse(await readFile(resolve(inbox, name), 'utf8')),
      ));
      return json(res, 200, records.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    }
    if (req.method === 'POST' && path === '/requests') {
      let request;
      try {
        request = validateRequest(profile, JSON.parse(await body(req, 8192)));
      } catch (error) {
        return json(res, 400, { error: error.message });
      }
      const record = { ...request, id: randomUUID(), createdAt: new Date().toISOString() };
      await mkdir(inbox, { recursive: true });
      const temporary = resolve(inbox, record.id + '.tmp');
      await writeFile(temporary, JSON.stringify(record), { flag: 'wx' });
      const { rename } = await import('node:fs/promises');
      await rename(temporary, resolve(inbox, record.id + '.json'));
      return json(res, 201, { id: record.id });
    }
    if (req.method === 'POST' && path === '/voice') {
      if (!profileFor(profile)) return json(res, 400, { error: 'Choose a valid agent.' });
      const localKey = process.env.OPENAI_API_KEY || savedKey;
      const authorization = localKey
        ? 'Bearer ' + localKey
        : req.headers.authorization;
      if (!authorization || !/^Bearer sk-\S+$/.test(authorization)) {
        return json(res, 401, { error: 'Enter an OpenAI API key beginning with sk-.' });
      }
      const sdp = await body(req, 65536).catch(() => '');
      if (!sdp.startsWith('v=0')) return json(res, 400, { error: 'Invalid WebRTC offer.' });
      if (!localKey && req.headers['x-remember-key'] === 'yes') {
        try {
          await storeKey(authorization.slice(7));
          savedKey = authorization.slice(7);
          res.setHeader('X-Key-Saved', 'yes');
        } catch {
          return json(res, 500, { error: 'Windows could not save the key. Uncheck Remember to use it once.' });
        }
      }
      const form = new FormData();
      form.set('sdp', sdp);
      form.set('session', JSON.stringify(realtimeSession(profile, process.env.REALTIME_MODEL || 'gpt-realtime')));
      const answer = await fetch('https://api.openai.com/v1/realtime/calls', {
        method: 'POST',
        headers: { Authorization: authorization },
        redirect: 'error',
        body: form,
        signal: AbortSignal.timeout(20000),
      });
      if (!answer.ok) {
        return json(res, 502, { error: await voiceError(answer) });
      }
      res.writeHead(200, { 'Content-Type': 'application/sdp' });
      return res.end(await answer.text());
    }
    return json(res, 404, { error: 'Page not found.' });
  } catch (error) {
    console.error(error.name, error.code || '');
    if (!res.headersSent) json(res, 500, { error: 'The operation failed. Please try again.' });
    else res.end();
  }
}).listen(port, '127.0.0.1', () => console.log('Open ' + origin));
