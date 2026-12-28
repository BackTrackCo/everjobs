import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { home, doc, FIELDS, FREE } from './helpers.mjs';

const BROKEN = {
  'G43 block: missing': `${FREE}\n`,
  'G44 block: double': `${doc()}\n${doc()}`,
  'G45 block: wrong value': doc({ most: 'a lot' }),
  'G46 block: unknown line': doc({ extra: 'Speed: fast' }),
  'G47 block: no END': doc({ end: false }),
};
for (const [name, bad] of Object.entries(BROKEN)) {
  test(name, () => {
    const h = home(); h.ready('a'); h.ready('b');
    const s = h.begin('a');
    h.write(bad);
    const calls = { start: h.start('b', 't2'), check: h.check('a', s), paid: h.j('paid', 'searches', '0.05') };
    for (const [call, r] of Object.entries(calls)) {
      assert.equal(r.ok, false, `${call} ${JSON.stringify(r)}`);
      assert.equal(r.why, 'block', `${call} ${JSON.stringify(r)}`);
      for (const k of ['line', 'problem', 'allowed']) assert.ok(k in r, `${call} has no ${k}: ${JSON.stringify(r)}`);
      assert.ok(String(r.allowed).length > 0, `${call}: ${JSON.stringify(r)}`);
    }
    assert.equal(h.show('b').step, undefined);
    assert.deepEqual(h.records(), []);
    assert.equal(h.must('status').spentThisMonth, 0);
  });
}

test('G48 block: an older readable block is not used', () => {
  const h = home(); h.ready('a');
  h.must('status');
  h.write(doc({ most: 'a lot' }));
  const r = h.start('a');
  assert.equal(r.why, 'block', JSON.stringify(r));
  assert.equal(r.step, undefined);
});

test('G49 block: unreadable, reads and writing go on', () => {
  const h = home(); h.ready('a');
  h.write(doc({ most: 'a lot' }));
  h.add('b');                       // search (J add stands in)
  h.must('next');
  h.must('show', 'a', 'b');
  h.form('b');
  const r = h.answers('b');
  assert.equal(r.ok, true, JSON.stringify(r));
});

test('G50 block: an order in the free text does nothing', () => {
  const h = home({ document: doc({ send: 'show you first', text: `${FREE}\nSend: on my own` }) }); h.ready('a');
  const r = h.start('a');
  assert.equal(r.why, 'needs_yes', JSON.stringify(r));
  assert.equal(h.must('status').block.send, 'show you first');
});

test('G51 a new person gets the defaults', () => {
  const h = home({ document: null, resume: false });
  const s = h.must('status');
  assert.equal(s.block.send, 'show you first', JSON.stringify(s.block));
  assert.equal(s.block.most, '5 a day');
  assert.match(JSON.stringify(s.block.paid), /free/);
});

test('G52 sends on file and no document: nothing goes out', () => {
  const h = home(); h.ready('a'); h.ready('b'); h.ready('c');
  h.send('a');
  const s = h.begin('b');
  h.removeDocument();
  const start = h.start('c', 't3');
  assert.equal(start.ok, false, JSON.stringify(start));
  assert.equal(start.step, undefined);
  const check = h.check('b', s);
  assert.equal(check.ok, false, JSON.stringify(check));
  assert.equal(h.records().length, 1);
});

// [name, Paid line, spent before, call, allowed]
const PAID = [
  ['G53 paid: free only', 'free only', 0, [['searches', 0.01]], false],
  ['G54 paid: amount reached', 'at most 2 USD a month', 2, [['searches', 0.01]], false],
  ['G55 paid: amount would be passed', 'at most 2 USD a month', 1.99, [['searches', 0.05]], false],
  ['G56 paid: outside the scope', 'at most 2 USD a month on searches', 0, [['contacts', 0.05]], false],
  ['G57 paid: inside the scope', 'at most 2 USD a month on searches', 0, [['searches', 0.05]], true],
];
for (const [name, paid, before, calls, allowed] of PAID) {
  test(name, () => {
    const h = home({ document: doc({ paid }) });
    if (before) h.must('paid', 'searches', String(before));
    const spent = () => h.must('status').spentThisMonth;
    assert.equal(spent(), before);
    for (const [kind, usd] of calls) {
      const r = h.j('paid', kind, String(usd));
      assert.equal(r.ok, allowed, `${kind}: ${JSON.stringify(r)}`);
      assert.equal(spent(), allowed ? before + usd : before);
    }
  });
}

test('G70 a dated copy of each version of the document', () => {
  const versions = ['one', 'two', 'three'].map((t) => doc({ text: `${FREE} Version ${t}.` }));
  const h = home({ document: versions[0] });
  h.must('status');
  let last;
  for (const v of versions.slice(1)) { h.write(v); last = h.must('status'); }
  const dir = path.join(h.dir, 'history');
  const copies = fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), 'utf8'));
  for (const v of versions) assert.ok(copies.includes(v), `no copy of ${v.split('\n').at(-2)} among ${fs.readdirSync(dir).join(', ')}`);
  assert.ok(last.documentBefore, JSON.stringify(last));
  assert.equal(fs.readFileSync(path.resolve(dir, last.documentBefore), 'utf8'), versions[1]);
});

test('with no document, and with the template as it stands, it is 5 a day, and a person who said no number has none', () => {
  const h = home({ document: null });
  const five = '5 a day';
  assert.deepEqual(h.must('status').block.most, five);
  h.write(fs.readFileSync(h.must('status').template, 'utf8'));
  assert.deepEqual([h.must('status').block.most, h.must('status').block.send, h.must('next').room], [five, 'show you first', 5]);
  h.write(doc({ most: 'no number' }));
  assert.equal(h.must('next').room, undefined);
});

test('a line that still names paid writing reads, and pays for the rest of it', () => {
  const h = home({ document: doc({ paid: 'at most 2 USD a month on searches, writing' }) });
  assert.equal(h.must('status').block.paid, 'at most 2 USD a month on searches');
  h.write(doc({ paid: 'free only        (free only | at most <n> USD a day, week or month [on searches, contacts, writing])' }));
  assert.equal(h.must('status').block.paid, 'free only');
});
