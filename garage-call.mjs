import {createServer} from 'node:http';
import {readFile, writeFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {validateRequest} from './agents.mjs';

try {
  process.loadEnvFile(new URL('./.env.garage', import.meta.url));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
const agent = process.argv[2] || process.env.ELEVENLABS_AGENT_ID;
if (!/^agent_[a-zA-Z0-9_-]+$/.test(agent)) throw new Error('Supply an ElevenLabs agent ID');
const secret = process.env.GARAGE_WEBHOOK_KEY || (await readFile(new URL('./data/garage-secret.txt', import.meta.url), 'utf8')).trim();
const origin = 'http://127.0.0.1:8791';
const privateOrigin = process.env.GARAGE_PRIVATE_ORIGIN;
const publicOrigin = process.env.GARAGE_PUBLIC_ORIGIN;
for (const address of [privateOrigin, publicOrigin]) {
  if (address && (!address.startsWith('https://') || new URL(address).origin !== address)) {
    throw new Error('Use HTTPS origins without a path or trailing slash');
  }
}
const pathFile = new URL('./data/garage-share-path.txt', import.meta.url);
try {
  await writeFile(pathFile, randomBytes(18).toString('base64url'), {flag:'wx'});
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
}
const shareCode = (await readFile(pathFile, 'utf8')).trim();
if (!/^[A-Za-z0-9_-]{24}$/.test(shareCode)) throw new Error('Invalid share path');
const script = await readFile(new URL('./data/garage-client/call.js', import.meta.url));
const compressedScript = gzipSync(script);
let submissions = [];
async function handle(req, res) {
  const shared = req.socket.localPort === 8792;
  const prefix = shared ? '/' + shareCode : '';
  const expected = shared ? publicOrigin : req.headers.host === '127.0.0.1:8791' ? origin : privateOrigin;
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Robots-Tag','noindex, nofollow');
  res.setHeader('Permissions-Policy','microphone=(self), camera=()');
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Frame-Options','DENY');
  function respond(status, data) {
    res.writeHead(status, {'Content-Type':'application/json'});
    res.end(JSON.stringify(data));
  }
  if (!expected) return respond(403,{ok:false});
  const target = new URL(expected);
  const host = (req.headers.host || '').toLowerCase();
  const allowedHost = host === target.host || (expected !== origin && host === target.hostname);
  const path = req.url.split('?', 1)[0].replace(/\/{2,}/g, '/');
  const reading = req.method === 'GET' || req.method === 'HEAD';
  let category = 'invalid-link';
  if (shared) {
    res.once('finish', () => console.log(new Date().toISOString(), category, res.statusCode));
  }
  function linkError(status, message) {
    res.writeHead(status, {'Content-Type':'text/plain; charset=utf-8'});
    res.end(message);
  }
  if (!allowedHost) {
    category = 'wrong-host';
    return linkError(403, 'Garage demo address mismatch. Open the original HTTPS link with its configured port.');
  }
  if (shared && path === prefix && reading) {
    category = 'redirect';
    res.writeHead(302, {Location: prefix + '/'});
    return res.end();
  }
  if (!path.startsWith(prefix + '/')) {
    return linkError(404, 'This garage demo link is incomplete or invalid. Copy the entire original link into Safari or Chrome.');
  }
  const route = path.slice(prefix.length);
  if (reading && route === '/call.js') {
    category = 'script';
    const gzip = req.headers['accept-encoding']?.split(',').some(value => value.trim() === 'gzip');
    res.setHeader('Vary','Accept-Encoding');
    if (gzip) res.setHeader('Content-Encoding','gzip');
    res.writeHead(200, {'Content-Type':'text/javascript'});
    return res.end(gzip ? compressedScript : script);
  }
  if (reading && (route === '/' || route === '/demo')) {
    category = 'call-page';
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
    res.end(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Garage receptionist</title>
<base href="${prefix}/">
<style>body{font:18px/1.55 system-ui;color:#15382e;background:#edf3ee;margin:6vh auto;padding:1rem;max-width:38rem}h1{letter-spacing:-.04em;line-height:1.1}p{max-width:34rem}output{display:block;padding:1rem;background:white;border-radius:.6rem}a{color:inherit}button{font:inherit;background:#174d3c;color:white;padding:.65rem 1rem;border:none;border-radius:.5rem;cursor:pointer}button:disabled{opacity:.5}</style>
<h1>Garage receptionist</h1>
<p>Talk to our AI receptionist about an MOT, service or repair. Use fictional details for this demo. ElevenLabs processes the audio. Confirmed requests are saved for staff review.</p>
<button id="start" data-agent="${agent}" disabled>Start a call</button>
<button id="end" disabled>End call</button>
<button id="enable-audio" hidden>Enable sound</button>
<p id="state" role="status">Loading voice controls…</p>
<output id="result">Waiting for a confirmed callback request.</output>
${expected === origin ? `<p><a href="http://localhost:5678/${process.env.GARAGE_WORKFLOW_ID ? 'workflow/' + encodeURIComponent(process.env.GARAGE_WORKFLOW_ID) + '/executions' : ''}" target="_blank" rel="noopener">Review requests in n8n</a></p>` : ''}
<script src="./call.js" defer></script></html>`);
    return;
  }
  if (reading) {
    category = 'unexpected-path';
    res.writeHead(302, {Location: prefix + '/'});
    return res.end();
  }
  category = 'callback';
  if (req.method !== 'POST' || route !== '/callback' || req.headers.origin !== expected ||
      req.headers['content-type'] !== 'application/json') return respond(403,{ok:false});
  if (shared) {
    const now = Date.now();
    submissions = submissions.filter(timestamp => now - timestamp < 60000);
    if (submissions.length >= 12) return respond(429,{ok:false,message:'Try again in a minute.'});
    submissions.push(now);
  }
  let values;
  try {
    let body = '';
    req.setEncoding('utf8');
    for await (const part of req) {
      body += part;
      if (body.length > 8192) return respond(413,{ok:false});
    }
    values = validateRequest('garage', JSON.parse(body));
  } catch {
    return respond(400,{ok:false,message:'Check confirmation, name, service and callback number.'});
  }
  try {
    const response = await fetch('http://127.0.0.1:5678/webhook/garage-callback',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
      headers:{'Content-Type':'application/json','X-Garage-Webhook-Key':secret},
      body:JSON.stringify({...values,confirmed:true})
    });
    const reply = await response.json();
    if (response.ok && reply.ok === true) return respond(200,{ok:true,message:'Callback accepted for staff review.'});
  } catch {}
  respond(502,{ok:false,message:'Could not verify acceptance by n8n.'});
}
createServer(handle).listen(8791,'127.0.0.1',()=>console.log(origin));
createServer(handle).listen(8792,'127.0.0.1');
