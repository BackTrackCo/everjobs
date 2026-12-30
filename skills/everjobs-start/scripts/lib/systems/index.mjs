// The hiring systems beyond Greenhouse, Lever and Ashby, from the files of this folder. A system that answers with its whole board in one
// read is one entry in sites.mjs. A system that needs more has its own file. A file's default export is one system or a list of them,
// and each system has:
//   name        the id in a board ("name:token")
//   hosts       exact hosts its reads go to, if it has one host for all companies
//   allows(u)   true for the one address shape that the scripts may read (the network door asks, see net.mjs)
//   parseUrl(u) {token, jobId} of a board or posting link on its hosts, or null
//   hostedUrl(token, jobId) the posting's own page
//   apiUrl(token) the public read of one board (throws on a bad token)
//   normalize(json, entry, helpers) the jobs as boards.mjs stores them, or null when the answer has another shape
//   read(entry, get, helpers) only for a system whose board is more than one JSON read
//   rowToken(url), ownPage(ep, page) only for a system whose career sites can be on an employer's own host
// A file here imports only ../systemkit.mjs: what it needs of boards.mjs comes in `helpers`. SYSTEMS is in the order of the names.
import fs from 'node:fs';

const files = fs.readdirSync(new URL('.', import.meta.url)).filter((f) => f.endsWith('.mjs') && f !== 'index.mjs').sort();
const found = await Promise.all(files.map(async (f) => (await import(new URL(f, import.meta.url))).default));
export const SYSTEMS = found.flat().sort((a, b) => a.name.localeCompare(b.name));
export const SYSTEM_NAMES = SYSTEMS.map((s) => s.name);
export const systemOf = (name) => SYSTEMS.find((s) => s.name === name) || null;

// Manners for these systems: one request at a time for each system, a pause between requests, and after a 429 or a 403 no further
// request to that system in this command. A board that was not asked says so: it is never a board with no jobs.
const queues = new Map();
const stopped = new Map();
export function resetSystems() { queues.clear(); stopped.clear(); }
// A 403 from an employer's own host (`ownHost`) stops that host only. A 429 stops the whole system from any host.
export function inTurn(system, request, ownHost = null) {
  const run = async () => {
    const hit = stopped.get(system.name) ?? (ownHost ? stopped.get(`${system.name} ${ownHost}`) : undefined);
    if (hit) throw new Error(`not read: ${system.name} answered ${hit} earlier in this command`);
    const res = await request();
    if (res.status === 429 || (res.status === 403 && !ownHost)) stopped.set(system.name, res.status);
    else if (res.status === 403) stopped.set(`${system.name} ${ownHost}`, res.status);
    await new Promise((r) => setTimeout(r, system.pauseMs ?? 250));
    return res;
  };
  const next = (queues.get(system.name) || Promise.resolve()).then(run, run);
  queues.set(system.name, next.catch(() => {}));
  return next;
}
