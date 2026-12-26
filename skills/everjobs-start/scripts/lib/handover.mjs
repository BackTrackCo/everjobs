import fs from 'node:fs';
import path from 'node:path';
import { SKILL_DIR } from './paths.mjs';
import { PLUGIN_ID, configDirOf, readInstalled } from './autoupdate.mjs';

// A plugin update or removal writes `.orphaned_at` into the old version folder and Claude Code keeps the folder while a session that loaded it runs. A session that loaded
// the old version keeps calling the old `J` path, so the old code passes the call to the version that installed_plugins.json names. This file only
// decides: where the new version is, and whether the handover can work. Code checks exact files here and decides no meaning.
const ENTRY = path.join('scripts', 'jobs.mjs');

export const UPDATED_LINE = 'updated: the everjobs plugin was updated, and the new version answers every J call of this session from now on. Run J start status and follow its `instructions` from now on';
// A removed plugin has no new version to take over.
export const ORPHANED_LINE = 'restart: the everjobs plugin was removed; tell the person to start a new Claude Code session and run /everjobs-start, and set no alarm in this one';

const pluginRoot = (skillDir = SKILL_DIR) => path.resolve(skillDir, '..', '..');
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const orphanFile = (skillDir = SKILL_DIR) => path.join(pluginRoot(skillDir), '.orphaned_at');
export const orphaned = (skillDir = SKILL_DIR) => fs.existsSync(orphanFile(skillDir));

// The version installed_plugins.json names for everjobs@eververb, when it is a working copy of this plugin: the same files, not marked as
// replaced. Null when nothing is installed.
export function installedTarget({ skillDir = SKILL_DIR, configDir = configDirOf() } = {}) {
  const installed = readInstalled(configDir);
  const entries = ((installed && installed.plugins) || {})[PLUGIN_ID];
  if (!Array.isArray(entries)) return null;
  const here = real(pluginRoot(skillDir));
  const rel = path.relative(pluginRoot(skillDir), skillDir);
  for (const e of entries) {
    if (!e || typeof e.installPath !== 'string') continue;
    const root = real(e.installPath);
    const dir = path.join(root, rel);
    if (root === here || !fs.existsSync(path.join(dir, ENTRY)) || fs.existsSync(path.join(root, '.orphaned_at'))) continue;
    return { script: path.join(dir, ENTRY) };
  }
  return null;
}

// current: not marked. replaced: marked, and the new version can take over. removed: marked, and nothing is installed to take over.
export function handover({ skillDir = SKILL_DIR, configDir = configDirOf() } = {}) {
  if (!orphaned(skillDir)) return { state: 'current' };
  const target = installedTarget({ skillDir, configDir });
  return target ? { state: 'replaced', target } : { state: 'removed' };
}
