// What a posting says, as one hash, so that every path that stores a job sees the same change. And what a job is judged against.
import { FIRST, LAST } from './block.mjs';
import { documentFile, readOr, sha } from './store.mjs';

export const contentHash = (job) => sha([job.title, job.company, job.city, job.region, job.country, job.remote, job.type, job.salary, job.desc, ...(job.rawLocation ? [job.rawLocation] : [])].join('\u0001')).slice(0, 16);

const lines = () => (readOr(documentFile()) || '').replace(/<!--(?:(?!<!--)[\s\S])*?-->/g, '').split(/\r?\n/);
function sectionLines(all, name) {
  const at = all.findIndex((l) => l.trim() === `## ${name}`);
  if (at < 0) return null;
  const to = all.findIndex((l, i) => i > at && l.startsWith('## '));
  return all.slice(at + 1, to < 0 ? undefined : to).join('\n').trim();
}
export const sectionText = (name) => sectionLines(lines(), name) || '';
// The words of the document that a job is judged against: the section "What fits me", else all of it outside the block.
export function noteText() {
  const all = lines();
  const fits = sectionLines(all, 'What fits me');
  if (fits !== null) return fits;
  const first = all.findIndex((l) => l.trim() === FIRST);
  const end = first < 0 ? -1 : all.findIndex((l, i) => i > first && l.trim() === LAST);
  return (first < 0 ? all : [...all.slice(0, first), ...(end < 0 ? [] : all.slice(end + 1))]).join('\n').trim();
}
