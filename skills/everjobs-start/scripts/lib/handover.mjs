import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SKILL_DIR } from './paths.mjs';
import { PLUGIN_ID, configDirOf, installedPath } from './autoupdate.mjs';

// A plugin update or removal writes `.orphaned_at` into the old version folder and leaves the folder in place for 14 days. A session that loaded
// the old version keeps calling the old `J` path, so the old code passes the call to the version that installed_plugins.json names. This file only
// decides: where the new version is, and whether the handover can work. Code checks exact files here and decides no meaning.
const ENTRY = path.join('scripts', 'jobs.mjs');
const DAY = 86400000;
// The old folder is removed 14 days after the update. Near the end the session must load the new version itself.
export const NEAR_REMOVAL_DAYS = 12;

export const RELOAD_LINE = (why) => `reload: Job Search was updated, but this session cannot switch to the new version by itself (${why}). Tell the person once to run /reload-plugins. Until then the loop keeps running on the version that is loaded, and nothing is lost. Say it again in the report. Then start J watch again.`;
export const REASONS = {
  hooks_or_agents: 'the new version adds hooks or agents, which only a reload loads',
  near_removal: 'the old copy of the plugin is about to be removed',
};
export const UPDATED_LINE = 'updated: the everjobs plugin was updated, and the new version answers every J call of this session from now on. Run J start status, follow its `instructions` from now on, then start J watch again';

export const pluginRoot = (skillDir = SKILL_DIR) => path.resolve(skillDir, '..', '..');
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
export const orphanFile = (skillDir = SKILL_DIR) => path.join(pluginRoot(skillDir), '.orphaned_at');
export const orphaned = (skillDir = SKILL_DIR) => fs.existsSync(orphanFile(skillDir));

// When the folder was marked, in ms: the stamp Claude Code wrote (a number or a date), else the file's own time.
export function orphanedAt(skillDir = SKILL_DIR) {
  const f = orphanFile(skillDir);
  try {
    const text = fs.readFileSync(f, 'utf8').trim();
    const n = /^\d{10,}$/.test(text) ? Number(text) : Date.parse(text);
    if (Number.isFinite(n) && n > 0) return n;
    return fs.statSync(f).mtimeMs;
  } catch { return null; }
}

// null when the file cannot be read (missing or not JSON): then nothing is known, and the old version stays.
function readInstalled(configDir) {
  try { const v = JSON.parse(fs.readFileSync(installedPath(configDir), 'utf8')); return v && typeof v === 'object' ? v : null; } catch { return null; }
}
const under = (child, parent) => child === parent || child.startsWith(parent + path.sep);

// The version installed_plugins.json names for everjobs@eververb, when it is a working copy of this plugin: the same files, not marked as
// replaced. Only an entry of scope user, or of this project, with an install path inside the plugin cache of this config folder. The newest
// `lastUpdated` wins. Null when nothing is installed.
export function installedTarget({ skillDir = SKILL_DIR, configDir = configDirOf(), cwd = process.cwd(), installed = readInstalled(configDir) } = {}) {
  const entries = ((installed && installed.plugins) || {})[PLUGIN_ID];
  if (!Array.isArray(entries)) return null;
  const here = real(pluginRoot(skillDir));
  const rel = path.relative(pluginRoot(skillDir), skillDir);
  const cache = real(path.join(configDir, 'plugins', 'cache'));
  const found = [];
  for (const e of entries) {
    if (!e || typeof e.installPath !== 'string') continue;
    if (e.scope !== 'user' && !(typeof e.projectPath === 'string' && under(real(cwd), real(e.projectPath)))) continue;
    const root = real(e.installPath);
    const dir = path.join(root, rel);
    if (!under(root, cache) || root === here || !fs.existsSync(path.join(dir, ENTRY)) || fs.existsSync(path.join(root, '.orphaned_at'))) continue;
    found.push({ id: PLUGIN_ID, root, skillDir: dir, script: path.join(dir, ENTRY), version: e.version || null, updated: Date.parse(e.lastUpdated) || 0 });
  }
  return found.sort((a, b) => b.updated - a.updated)[0] || null;
}

// The hooks and agents a plugin folder holds, each with the hash of its file. Claude Code loads these when a session starts or reloads, so a
// version that adds or changes one cannot take over in a running session.
function loadedFiles(root) {
  const out = {};
  const walk = (dir, rel) => {
    let names = [];
    try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const n of names) {
      const r = path.join(rel, n.name);
      if (n.isDirectory()) walk(path.join(dir, n.name), r);
      else { try { out[r] = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, n.name))).digest('hex'); } catch {} }
    }
  };
  for (const d of ['hooks', 'agents']) walk(path.join(root, d), d);
  return out;
}
export function addsLoadedFiles(oldRoot, newRoot) {
  const a = loadedFiles(oldRoot);
  const b = loadedFiles(newRoot);
  return Object.keys(b).some((k) => a[k] !== b[k]);
}

// current: not marked. unknown: marked, and installed_plugins.json cannot be read, so the old version stays and the next tick looks again. replaced: marked, and the new version can take over. reload: marked, the new version exists, but only /reload-plugins
// can bring it (`why`). removed: marked, and nothing is installed to take over.
export function handover({ skillDir = SKILL_DIR, configDir = configDirOf(), now = Date.now() } = {}) {
  if (!orphaned(skillDir)) return { state: 'current' };
  const installed = readInstalled(configDir);
  if (!installed) return { state: 'unknown' };
  const target = installedTarget({ skillDir, configDir, installed });
  if (!target) return { state: 'removed' };
  if (addsLoadedFiles(pluginRoot(skillDir), target.root)) return { state: 'reload', why: 'hooks_or_agents', target };
  const at = orphanedAt(skillDir);
  if (at !== null && now - at >= NEAR_REMOVAL_DAYS * DAY) return { state: 'reload', why: 'near_removal', target };
  return { state: 'replaced', target };
}

// Calls pass to the new version in `replaced`, and also near the removal of the old folder (the line to reload is said then too).
// With new hooks or agents they do not: only a reload loads those.
export const passes = (h) => h.state === 'replaced' || (h.state === 'reload' && h.why === 'near_removal');
