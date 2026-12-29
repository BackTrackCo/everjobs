// The options of drawn lists from the public job data, with a fake network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { file, home, J, jobs, network } from './helpers/find.mjs';
import { doc, field, seen } from './helpers/env.mjs';

const PAGE = 'https://job-boards.greenhouse.io/acme/jobs/4001';
const DATA = 'https://boards-api.greenhouse.io/v1/boards/acme/jobs/4001?questions=true';
const list = (id, label, more = {}) => field(id, label, { type: 'multi_value_single_select', ...more });
const values = (...labels) => labels.map((label, value) => ({ label, value }));
const KNOWN = {
  questions: [{ label: 'Name', required: true, fields: [{ name: 'name', type: 'input_text', values: [] }] }, { label: 'Which tools?', required: true, fields: [{ name: 'question_7[]', values: values('Go', 'Rust') }] }],
  location_questions: [{ label: 'Location', required: true, fields: [{ name: 'location', values: [] }] }],
  compliance: [{ questions: [{ label: 'Veteran', fields: [{ name: 'veteran_status', values: values('Yes', 'No') }] }] }],
  demographic_questions: { questions: [{ id: 4033, label: 'Gender', answer_options: values('Woman', 'Man', 'I do not wish to answer') }] },
};
const FORM = [field('name', 'Name'), list('question_7', 'Which tools?'), list('veteran_status', 'Veteran'), list('4033', 'Gender'), list('city', 'City')];
const stored = () => Object.fromEntries(jobs()[0].form.fields.map((f) => [f.id, f.options]));
async function start(url = PAGE) {
  home({ document: doc() });
  await J('add', file([{ key: 'a', company: 'Acme', title: 'Engineer', url, desc: 'Go services.', fit: 8, mark: 'fit', action: 'send', line: 'Go' }]));
}
const hand = (fields, url = PAGE) => J('form', 'a', file(seen(fields)), '--url', url);

test('a list with no options on Greenhouse gets its options from the public job data, by its id, and what the reader said stays', async () => {
  for (const [job, page] of [[PAGE, PAGE], [PAGE, 'https://acme.example.org/careers?gh_jid=4001']]) { // also a form on the employer's own page
    await start(job);
    const net = network([[DATA, KNOWN]]);
    const done = await hand(FORM, page);
    assert.deepEqual([done.ok, done.labels], [true, ['City']]);
    assert.deepEqual(stored(), { name: [], question_7: ['Go', 'Rust'], veteran_status: ['Yes', 'No'], 4033: ['Woman', 'Man', 'I do not wish to answer'], city: [] });
    assert.deepEqual(net.calls, [DATA]);
  }
  await start();
  network([[DATA, KNOWN]]);
  await hand([field('name', 'Name'), list('question_7', 'Which tools?', { options: ['Only this'] })]);
  assert.deepEqual(stored().question_7, ['Only this']);
});
test('a list that the job data does not know is named for the page, and a failed read changes nothing', async () => {
  await start();
  network([[DATA, KNOWN]]);
  const more = [...FORM, list('location', 'Location'), list('consent', 'I agree')];
  const left = await hand(more);
  assert.deepEqual([left.ok, left.labels], [true, ['City', 'Location', 'I agree']]);
  for (const body of [500, '<html>', () => { throw new Error('no network'); }]) {
    network([[DATA, body]]);
    assert.deepEqual((await hand(more)).labels, ['Which tools?', 'Veteran', 'Gender', 'City', 'Location', 'I agree']);
    assert.ok(Object.values(stored()).every((options) => !options.length));
  }
  const read = more.map((f) => (f.type === 'multi_value_single_select' ? { ...f, options: ['A', 'B'] } : f));
  const done = await hand(read);
  assert.deepEqual([done.ok, done.labels], [true, undefined]);
});
test('J form names the lists with no options only after a look in the job data, and takes a list that stays without', async () => {
  await start();
  network([[DATA, KNOWN]]);
  const fields = [field('name', 'Name'), list('question_7', 'Which tools?'), list('city', 'City')];
  const first = await hand(fields);
  assert.deepEqual([first.ok, first.labels], [true, ['City']]);
  assert.match(first.say, /once more with their `options`/);
  const again = await hand(fields.map((f) => (f.id === 'question_7' ? { ...f, options: ['Go', 'Rust'] } : f)));
  assert.deepEqual([again.ok, again.labels, stored().city], [true, ['City'], []]); // typed first: it stays without
  const elsewhere = 'https://jobs.ashbyhq.com/acme/11111111-2222-4333-8444-555555555555';
  await start(elsewhere);
  const net = network([]);
  const other = await hand(fields, elsewhere);
  assert.deepEqual([other.ok, other.labels, other.say, net.calls], [true, undefined, undefined, []]);
});
