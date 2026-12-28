// What a posting says, as one hash, so that every path that stores a job sees the same change. And what a job is judged against.
import { FIRST, LAST } from './block.mjs';
import { documentFile, readOr, sha } from './store.mjs';

export const contentHash = (job) => sha([job.title, job.company, job.city, job.region, job.country, job.remote, job.type, job.salary, job.desc, ...(job.rawLocation ? [job.rawLocation] : [])].join('\u0001')).slice(0, 16);

// The words of the document that a job is judged against: the section "What fits me", else all of it outside the block.
export function noteText() {
  const lines = (readOr(documentFile()) || '').replace(/<!--(?:(?!<!--)[\s\S])*?-->/g, '').split(/\r?\n/);
  const at = lines.findIndex((l) => l.trim() === '## What fits me');
  if (at >= 0) {
    const to = lines.findIndex((l, i) => i > at && l.startsWith('## '));
    return lines.slice(at + 1, to < 0 ? undefined : to).join('\n').trim();
  }
  const first = lines.findIndex((l) => l.trim() === FIRST);
  const end = first < 0 ? -1 : lines.findIndex((l, i) => i > first && l.trim() === LAST);
  return (first < 0 ? lines : [...lines.slice(0, first), ...(end < 0 ? [] : lines.slice(end + 1))]).join('\n').trim();
}
