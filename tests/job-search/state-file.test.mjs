// A question about saved jobs is answered from the state file, which is too large to read whole: a filter by line has to work on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { home } from './helpers/env.mjs';

test('each saved job is under `jobs` in the state file, and a filter by line finds its values', () => {
  const h = home();
  h.add('a', { company: 'Globex' }); h.add('b', { company: 'Initech' });
  const text = fs.readFileSync(path.join(h.dir, 'state.json'), 'utf8');
  assert.deepEqual(Object.keys(JSON.parse(text).jobs), ['a', 'b']);
  const lines = text.split('\n').filter((l) => l.includes('Globex'));
  assert.ok(lines.length && lines.every((l) => l.length < 500 && !l.includes('Initech')));
});
