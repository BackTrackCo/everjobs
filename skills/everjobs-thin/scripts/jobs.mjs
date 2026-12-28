#!/usr/bin/env node
// Stands where the earlier skill had its command. A session that was open during the update passes each of its calls to the file of this
// name in the new version. Every command, also one that only reads, gets the same answer: nothing is read, sent, paid or changed here.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const name = path.basename(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const say = `EverVerb was updated while this session was open, and this session still follows the old instructions. Stop the job search here: send nothing, submit no form that is open, start no watcher and do not run this command again. Tell the person: "The job search was updated. Please start a new session and run /${name}. Your jobs, what was sent and your settings are kept." If a form was submitted here and its result was not recorded, tell them which one, so that they can say so in the new session.`;
if (process.argv[2] === 'watch') process.stdout.write(`stop: ${say}\n`); // the old watcher's output is read as a line
else {
  process.stdout.write(`${JSON.stringify({ ok: false, why: 'updated', error: say, instructions: say }, null, 1)}\n`);
  process.exitCode = 4; // the old skill's "refused"
}
