import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpHome } from './helpers/env.mjs';
tmpHome();

test('no script starts claude but the update check, and no model step is a headless process', () => {
  const dir = path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start');
  const files = [path.join(dir, 'scripts', 'jobs.mjs'), ...fs.readdirSync(path.join(dir, 'scripts', 'lib'), { recursive: true }).filter((f) => f.endsWith('.mjs')).map((f) => path.join(dir, 'scripts', 'lib', f))];
  for (const f of files) {
    const t = fs.readFileSync(f, 'utf8');
    // The update check runs `claude plugin` commands, and handover.test.mjs checks its arguments.
    if (path.basename(f) !== 'updates.mjs') assert.doesNotMatch(t, /spawn(Sync)?\([^)]*['"`]claude['"`]/, path.basename(f));
    assert.doesNotMatch(t, /exec(Sync|File)?\([^)]*claude/, path.basename(f));
    assert.doesNotMatch(t, /claude\s+-p\b|--print|headless/i, path.basename(f));
  }
});
