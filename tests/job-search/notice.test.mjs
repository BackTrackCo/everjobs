import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SKILL } from './helpers/env.mjs';

test('the skill credits its writing rules and ships the permission notice of every source it copies', () => {
  const notice = fs.readFileSync(path.join(SKILL, 'NOTICE.md'), 'utf8');
  assert.match(notice, /Copyright \(c\) 2026 Santiago Fernández de Valderrama/);
  assert.match(notice, /04a49be0afdbb5a3225b394f99efaa0b780f7877/);
  const vendor = path.join(SKILL, 'scripts', 'lib', 'vendor');
  for (const name of fs.readdirSync(vendor)) {
    const licence = fs.readFileSync(path.join(vendor, name, 'LICENSE'), 'utf8');
    assert.ok(notice.includes(licence.slice(licence.indexOf('Permission is hereby granted')).trimEnd()), name);
  }
  assert.equal(fs.existsSync(path.join(SKILL, 'scripts', 'lib', 'vendor', 'humanizer', 'humanizer.md')), false);
});
