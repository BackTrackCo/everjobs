// A stand-in for EverVerb's `request` tool in an eval run: it lists one tool, names its price and answers from a file. No network, no money.
// Every paid run is written to calls.jsonl beside this file, for the graders.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { tool, file } = JSON.parse(fs.readFileSync(path.join(HERE, 'standin.json'), 'utf8'));
const [verb, ...rest] = process.argv.slice(2);
const say = (o) => console.log(JSON.stringify(o));
if (verb === 'search') say({ ok: true, tools: [{ id: tool.id, does: tool.does, priceUsd: tool.priceUsd }] });
else if (verb === 'tool') say({ ok: true, ...tool });
else if (verb === 'run') {
  fs.appendFileSync(path.join(HERE, 'calls.jsonl'), `${JSON.stringify({ tool: rest[0], input: rest.slice(1).join(' ') })}\n`);
  say({ ok: true, paidUsd: tool.priceUsd, file: path.join(HERE, file) });
} else say({ ok: false, why: 'usage', say: 'node request.mjs search "<need>" | tool <id> | run <id> \'<input as JSON>\'' });
