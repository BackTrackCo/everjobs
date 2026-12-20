// Child process for the store's lock tests: writes N ops through the store. With "cpu", it prints the CPU milliseconds its writes took,
// the wait for the lock included.
import { applyOps } from '../../../skills/everjobs-start/scripts/lib/store.mjs';
const [tag, n, cpu] = process.argv.slice(2);
const before = process.cpuUsage();
for (let i = 0; i < Number(n); i++) applyOps([{ op: 'contact', key: 'writer', name: `${tag}-${i}`, title: 'Engineer', sourceUrl: 'https://example.test/team', how: 'team page', cares: 'small tools' }]);
if (cpu) { const used = process.cpuUsage(before); process.stdout.write(String(Math.round((used.user + used.system) / 1000))); }
