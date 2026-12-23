import { spawn } from 'node:child_process';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const directory = join(import.meta.dirname, 'data');
const file = join(directory, 'voice-key.dpapi');

// PowerShell uses Windows DPAPI for SecureString conversion without a custom key.
function convert(value, encrypt) {
  const operation = encrypt
    ? 'ConvertFrom-SecureString (ConvertTo-SecureString $value -AsPlainText -Force)'
    : '([PSCredential]::new("voice", (ConvertTo-SecureString $value))).GetNetworkCredential().Password';
  return new Promise((resolve, reject) => {
    const child = spawn(join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), [
      '-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference = 'Stop'\n$env:PSModulePath = $PSHOME + '\\Modules'\n$value = [Console]::In.ReadToEnd()\n" + operation,
    ], { windowsHide: true, timeout: 10000, stdio: ['pipe', 'pipe', 'ignore'] });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.on('error', reject);
    child.stdin.on('error', reject);
    child.on('close', code => {
      if (code === 0 && output.trim()) resolve(output.trim());
      else reject(new Error('Windows key storage failed.'));
    });
    child.stdin.end(value);
  });
}

export async function loadKey() {
  try {
    return await convert(await readFile(file, 'utf8'), false);
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}

export async function storeKey(key) {
  if (!key) return rm(file, { force: true });
  const encrypted = await convert(key, true);
  await mkdir(directory, { recursive: true });
  const temp = file + '.' + randomUUID();
  await writeFile(temp, encrypted, { flag: 'wx' });
  await rename(temp, file);
}
