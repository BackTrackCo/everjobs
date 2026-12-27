// Child process for the store's lock tests: writes N ops through the store.
import { applyOps } from '../../../skills/everjobs-start/scripts/lib/store.mjs';
const [tag, n] = process.argv.slice(2);
for (let i = 0; i < Number(n); i++) applyOps([{ op: 'contact', key: 'writer', name: `${tag}-${i}`, title: 'Engineer', sourceUrl: 'https://example.test/team', how: 'team page', cares: 'small tools' }]);
