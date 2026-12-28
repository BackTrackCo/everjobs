import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// This file imports nothing of the skill: the preload runs before the command, which must not load before `fetch` is replaced.
const FIX = fileURLToPath(new URL('../fixtures', import.meta.url));

// A fetch that serves the list of systems and their fixture files with range reads.
export function world({ codec = 'uncompressed', versions = { workday: 'w1', personio: 'p1', greenhouse: 'g1', builtin: 'b1' }, stale = {}, broken = [], dir = path.join(FIX, 'boards-index') } = {}) {
  const calls = [];
  const res = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => JSON.parse(body), arrayBuffer: async () => body });
  const f = async (url, opts = {}) => {
    const u = new URL(url);
    calls.push({ url, method: opts.method || 'GET', range: (opts.headers || {}).range || null });
    if (u.pathname === '/jobs/v1/manifest.json') return res(200, JSON.stringify({ by_ats: Object.fromEntries(Object.entries(versions).map(([k, v]) => [k, { parquet_sha256: v }])), stale_sources: stale }));
    const host = u.pathname.split('/')[3];
    const file = path.join(dir, `${host}.${codec}.parquet`);
    if (broken.includes(host) || !fs.existsSync(file)) return res(503, '');
    const buf = fs.readFileSync(file);
    const headers = { etag: `"${host}-${versions[host]}"` };
    if (opts.method === 'HEAD') return res(200, '', { ...headers, 'content-length': String(buf.length) });
    const m = /^bytes=(\d+)-(\d*)$/.exec((opts.headers || {}).range || '');
    const part = buf.subarray(Number(m[1]), m[2] === '' ? buf.length : Math.min(Number(m[2]) + 1, buf.length));
    return res(206, part.buffer.slice(part.byteOffset, part.byteOffset + part.length), headers);
  };
  f.calls = calls;
  f.hosts = () => [...new Set(calls.map((c) => new URL(c.url).pathname.split('/')[3]).filter((h) => h !== 'manifest.json'))].sort();
  return f;
}
