import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SKILL } from './helpers/env.mjs';

const md = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');

test('the browser, search and contact guides exclude the same sites as the code', () => {
  const { neverHosts } = JSON.parse(fs.readFileSync(path.join(SKILL, 'graph.json'), 'utf8'));
  for (const file of ['SKILL.md', 'references/search.md', 'references/contacts.md']) {
    const text = fs.readFileSync(path.join(SKILL, file), 'utf8');
    const list = /deny list:\s*(.*?)\.(?=\s|$)/is.exec(text)?.[1];
    assert.ok(list, `Missing deny list in ${file}`);
    // Most entries are brand names. X and Y Combinator give the domains in parentheses.
    const sites = list.toLowerCase().match(/[^,()]+(?:\([^)]+\))?/g);
    const hosts = sites.flatMap((site) => {
      const domains = site.match(/[\w.-]+\.com\b/g);
      return domains ? domains.map((host) => host.replace(/^news\.ycombinator\.com$/, 'ycombinator.com')) : [`${site.trim()}.com`];
    });
    assert.deepEqual(new Set(hosts), new Set(neverHosts), file);
  }
});

test('SKILL.md has the Claude Code frontmatter', () => {
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(md)[1];
  assert.match(fm, /^name: everjobs-start$/m);
  assert.match(fm, /^description: >-\n  \S/m, 'a folded block, so a colon in the text cannot break the YAML');
});

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const PRIVATE = new RegExp([['tenjin', 'notes'].join('-'), ['tenjin', 'workspace'].join('-'), ['BackTrackCo', 'tenjin(?![-\\w])'].join('/'), 'tenjin#\\d', ['tenjin', 'agent#\\d'].join('-')].join('|'));

test('the skill ships no private repo or issue link, no home path and no em dash', () => {
  for (const f of walk(SKILL).filter((x) => /\.(md|json|mjs)$/.test(x))) {
    const t = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(t, PRIVATE, f);
    assert.doesNotMatch(t, /\/Users\/|\/home\/[a-z]/, f);
    assert.doesNotMatch(t, /\u2014/, f);
  }
});

test('the start: the task tools are allowed', () => {
  const fm = /^allowed-tools: (.*)$/m.exec(md)[1];
  for (const tool of ['TaskCreate', 'TaskUpdate', 'TodoWrite', 'Workflow']) assert.ok(fm.split(' ').includes(tool), `${tool} is allowed`);
});
