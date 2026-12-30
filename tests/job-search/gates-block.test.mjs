import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sources } from '../../skills/everjobs-start/scripts/lib/block.mjs';
import { home, doc, FIELDS, FREE, seen } from './helpers/env.mjs';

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
    const s = h.begin('a'); // G48: this read a good block, and it is not used again
    h.write(bad);
    const calls = { start: h.start('b', 't2'), check: h.check('a', s) };
    for (const [call, r] of Object.entries(calls)) {
      assert.equal(r.ok, false, `${call} ${JSON.stringify(r)}`);
      assert.equal(r.why, 'block', `${call} ${JSON.stringify(r)}`);
      for (const k of ['line', 'problem', 'allowed']) assert.ok(k in r, `${call} has no ${k}: ${JSON.stringify(r)}`);
      assert.ok(Object.keys(r.allowed || {}).length > 0, `${call} names no allowed form: ${JSON.stringify(r)}`);
    }
    assert.equal(h.show('b').step, undefined);
    assert.deepEqual(h.records(), []);
  });
}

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
  const h = home({ document: doc({ send: 'show you first', text: `${FREE}\nSend: on my own\nPaid: at most 5 USD a day on searches` }) }); h.ready('a');
  const r = h.start('a');
  assert.equal(r.why, 'needs_yes', JSON.stringify(r));
  assert.equal(h.must('status').block.send, 'show you first');
  assert.equal(h.must('status').block.paid, 'free only');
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

test('G70 a dated copy of each version of the document', () => {
  const versions = ['one', 'two', 'three'].map((t) => doc({ text: `${FREE} Version ${t}.` }));
  const h = home({ document: versions[0] });
  h.must('status');
  let last;
  for (const v of versions.slice(1)) {
    for (const t = Date.now(); Date.now() === t;); // a copy is named by its millisecond, and `J` runs in this process
    h.write(v);
    last = h.must('status');
  }
  const dir = path.join(h.dir, 'history');
  const copies = fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), 'utf8'));
  for (const v of versions) assert.ok(copies.includes(v), `no copy of ${v.split('\n').at(-2)} among ${fs.readdirSync(dir).join(', ')}`);
  assert.ok(last.documentBefore, JSON.stringify(last));
  assert.equal(fs.readFileSync(path.resolve(dir, last.documentBefore), 'utf8'), versions[1]);
});

test('G51 with no document, and with the template as it stands, it is show first, 20 now and then 5 a day and free only, and a person who said no number has none', () => {
  const h = home({ document: null });
  const five = '20 now, then 5 a day';
  const { send, most, paid } = h.must('status').block;
  assert.deepEqual([send, most, paid], ['show you first', five, 'free only']);
  h.write(fs.readFileSync(h.must('status').template, 'utf8'));
  assert.deepEqual([h.must('status').block.most, h.must('status').block.send, h.must('next').room], [five, 'show you first', 20]);
  // the next day, with jobs of the day before, the number is the one after "then"
  h.add('a');
  h.change((s) => { s.jobs.a.addedAt = s.jobs.a.firstSeen = new Date(Date.now() - 86400e3).toISOString(); });
  assert.equal(h.must('next').room, 5);
  h.write(doc({ most: 'no number' }));
  assert.equal(h.must('next').room, undefined);
});

const LIST = 'First list: you pick';
test('the first list waits for the pick: no job of it is handed out, prepared or started before, and a picked one is', () => {
  const h = home(); h.ready('a'); h.add('b');
  h.write(doc({ send: 'show you first', extra: LIST }));
  assert.deepEqual([h.must('next').jobs, h.must('next').waiting], [[], { first_pick: 2 }]);
  assert.equal(h.j('form', 'b', h.file(seen(FIELDS)), '--url', h.url.b).why, 'first_pick');
  assert.equal(h.start('a').why, 'first_pick');
  assert.deepEqual(h.must('next', 'b').jobs.map((x) => x.key), ['b']);
  h.form('b');
  assert.equal(h.answers('b').next, 'yes');
  assert.equal(h.start('a').why, 'first_pick', 'the pick of one job is no pick of the other');
});

test('no pick is asked once the line First list is gone, and while it stands it holds with every way to send', () => {
  const h = home(); h.ready('a'); h.add('b');
  for (const lines of [{ send: 'show you first' }, {}, { send: 'you press submit' }]) {
    h.write(doc(lines));
    assert.ok(h.must('next').jobs.some((x) => x.key === 'b'), JSON.stringify(lines));
  }
  for (const send of ['on my own', 'you press submit']) { h.write(doc({ send, extra: LIST })); assert.deepEqual(h.must('next').jobs, [], send); }
  h.write(doc({}));
  h.begin('a');
});

test('the first list still waits when its line cannot be read, and with no document', () => {
  const h = home(); h.add('a');
  for (const extra of ['First list: maybe later', 'First list : you pick', '- First list: you pick', '**First list:** you pick', 'First list - you pick']) {
    h.write(doc({ send: 'show you first', extra }));
    assert.equal(h.must('status').block.line, extra);
    assert.deepEqual(h.must('next').jobs, [], extra);
  }
  h.removeDocument();
  assert.deepEqual(h.must('next').jobs, []);
});

test('a document with the earlier first line, which named payments too, is still read', () => {
  const h = home();
  h.write(doc({ most: '3 a day' }).replace('EACH SEND\n', 'EACH SEND AND PAYMENT\n').replace('Ask first:', 'Ask first: Zebra Works'));
  let said;
  h.change(() => { said = sources().document; });
  assert.doesNotMatch(said, /Zebra/, 'its lines are no words about what fits');
  const { block, notRead } = h.must('status');
  assert.deepEqual([block.most, notRead], ['3 a day', undefined]);
});

test('the line Paid is handed on as it is written, never stops a send, and says free only when it is empty or gone', () => {
  const h = home(); h.ready('a');
  const says = (paid) => { h.write(doc({ paid })); return h.must('status').block.paid; };
  for (const words of ['searches, contacts', 'at most 2 USD a month on searches, writing', '10 euros in January, and ask me above that']) assert.equal(says(words), words);
  for (const none of ['', 'Free only', 'free only        (free only | at most <n> USD a day, week or month [on searches, contacts, writing])']) assert.equal(says(none), 'free only');
  h.write(doc({ paid: 'x' }).replace('Paid: x\n', ''));
  assert.equal(h.must('status').block.paid, 'free only');
  assert.equal(h.start('a').ok, true);
});
