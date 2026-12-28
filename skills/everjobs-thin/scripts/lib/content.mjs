// What a posting says, as one hash, so that every path that stores a job sees the same change.
import { sha } from './store.mjs';

export const contentHash = (job) => sha([job.title, job.company, job.city, job.region, job.country, job.remote, job.type, job.salary, job.desc, ...(job.rawLocation ? [job.rawLocation] : [])].join('\u0001')).slice(0, 16);
