// Scores two-people runs against the key: node evals/score.mjs <person> <state.json> [<state.json> ...]
// For each run (its saved state.json, kept with --keep-temp): postings in the right pile out of all, the two bad mistakes (a job put
// in strong that is not strong, a strong job skipped) and the postings the review never reached. Then each posting that was wrong in
// any run, with the pile it got and the review's reason in each run.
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
const pileOf = (j) => (!j || j.status === 'new' ? 'not reviewed' : j.status === 'skipped' ? 'no' : j.status === 'closed' ? 'closed' : { fit: 'strong', possible: 'maybe' }[j.mark] || 'no mark');
const wrong = {};
runs.forEach((file, n) => {
  const state = read(file).jobs;
  const got = jobs.map((j) => ({ id: j.id, ...key[j.id], got: pileOf(state[j.url]), why: (state[j.url] || {}).skipReason || (state[j.url] || {}).fitLine || '' }));
  const right = got.filter((g) => g.got === g.pile || g.got === g.also);
  const names = (list) => list.map((g) => g.id).join(', ') || 'none';
  console.log(`run ${n + 1}: ${right.length}/${jobs.length} right; strong but not strong: ${names(got.filter((g) => g.got === 'strong' && g.pile !== 'strong'))}; strong skipped: ${names(got.filter((g) => g.pile === 'strong' && g.got === 'no'))}; not reviewed: ${got.filter((g) => g.got === 'not reviewed').length}`);
  for (const g of got.filter((x) => !right.includes(x))) (wrong[g.id] ||= { key: g, runs: [] }).runs.push(`run ${n + 1}: ${g.got}${g.why ? ` (${g.why})` : ''}`);
});
for (const [id, w] of Object.entries(wrong).sort((a, b) => b[1].runs.length - a[1].runs.length)) console.log(`\n${id}: wrong in ${w.runs.length} of ${runs.length}; key ${w.key.pile}${w.key.also ? ` or ${w.key.also}` : ''} (by ${w.key.by})\n  ${w.runs.join('\n  ')}`);
