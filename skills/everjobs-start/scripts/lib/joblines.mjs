import { warningsOf } from './store.mjs';

// One job in a report for the person: the company and title with the link, what is saved about it, and the reason on its own line below.

// Where the job is, in a few words: the city (else the region or the country), and remote when the job is remote.
const placeShort = (j) => {
  const at = String(j.office || j.city || j.region || j.country || '').trim();
  if (!j.remote || /\bremote\b/i.test(at)) return at;
  return at ? `${at} or remote` : 'Remote';
};

export const jobLine = (j) => {
  const name = `${j.company}, ${j.title}`;
  const facts = [j.url ? `[${name}](${j.url})` : name, placeShort(j), String(j.salary || '').replace(/\s+/g, ' ').trim(), j.type, j.posted && `posted ${String(j.posted).slice(0, 10)}`, j.mark === 'possible' && 'possible fit', ...warningsOf(j), j.status === 'closed' && 'closed now'].filter(Boolean).join(' · ');
  return j.fitLine ? `${facts}\n   - ${j.fitLine}` : facts;
};
