// Scores two-people runs against the key: node evals/score.mjs <person> <state.json> [<state.json> ...]
// For each run (its saved state.json, kept with --keep-temp): postings in the right pile out of all, the jobs put in strong that are not
// strong, and the postings the review never reached. Then the strong jobs on their own, because the total hides them: how many were found,
// and each one that was not, with what happened to it. A strong job that was not found is lost, and the run fails. One case is left to a
// person: marked maybe, where the key's own "also" says strong or maybe. Then each posting that was wrong in any run, with the pile it got
// and the review's reason in each run.
// Exit code: 1 when a strong job was lost in any run, else 2 when a person has one to settle, else 0.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const [person, ...runs] = process.argv.slice(2);
const key = read(path.join(DATA, 'labels.json'))[person];
if (!key || !runs.length) throw new Error('usage: node evals/score.mjs <person in labels.json> <state.json> [<state.json> ...]');
const jobs = read(path.join(DATA, 'jobs.json')).filter((j) => key[j.id]);
// The pile as the graders read it: skipped is no; a mark counts only once the job left new.
const pileOf = (j) => (!j || j.status === 'new' ? 'not reviewed' : j.status === 'skipped' ? 'no' : j.status === 'closed' ? 'closed' : { fit: 'strong', possible: 'maybe', no: 'no' }[j.mark] || 'no mark');
const DID = { maybe: 'marked maybe', no: 'skipped' };
const wrong = {};
let lostAny = false;
let openAny = false;
runs.forEach((file, n) => {
  const state = read(file).jobs;
  const got = jobs.map((j) => ({ id: j.id, ...key[j.id], got: pileOf(state[j.url]), why: (state[j.url] || {}).skipReason || (state[j.url] || {}).fitLine || (state[j.url] || {}).line || '' }));
  const right = got.filter((g) => g.got === g.pile || g.got === g.also);
  const names = (list) => list.map((g) => g.id).join(', ') || 'none';
  console.log(`run ${n + 1}: ${right.length}/${jobs.length} right; strong but not strong: ${names(got.filter((g) => g.got === 'strong' && g.pile !== 'strong'))}; not reviewed: ${got.filter((g) => g.got === 'not reviewed').length}`);
  const strong = got.filter((g) => g.pile === 'strong');
  const missed = strong.filter((g) => g.got !== 'strong');
  const open = missed.filter((g) => g.got === g.also);
  const lost = missed.filter((g) => g.got !== g.also);
  const say = (g) => `${g.id}, ${DID[g.got] || g.got}${g.why ? ` (${g.why})` : ''}`;
  console.log(`  strong jobs: ${strong.length - missed.length} of ${strong.length} found${lost.length ? `. FAIL: ${lost.length} lost` : open.length ? '. Not settled' : ''}`);
  for (const g of lost) console.log(`    lost: ${say(g)}`);
  for (const g of open) console.log(`    a person settles: ${say(g)}; the key takes strong or maybe`);
  lostAny ||= lost.length > 0;
  openAny ||= open.length > 0;
  for (const g of got.filter((x) => !right.includes(x))) (wrong[g.id] ||= { key: g, runs: [] }).runs.push(`run ${n + 1}: ${g.got}${g.why ? ` (${g.why})` : ''}`);
});
for (const [id, w] of Object.entries(wrong).sort((a, b) => b[1].runs.length - a[1].runs.length)) console.log(`\n${id}: wrong in ${w.runs.length} of ${runs.length}; key ${w.key.pile}${w.key.also ? ` or ${w.key.also}` : ''} (by ${w.key.by})\n  ${w.runs.join('\n  ')}`);
process.exitCode = lostAny ? 1 : openAny ? 2 : 0;
