// What the moved files take from the old store, profile, rules and paths, over the thin store.
import fs from 'node:fs';
import path from 'node:path';
import * as store from '../store.mjs';

const filled = (state) => {
  const search = (state.search ||= {});
  search.boards ||= [];
  search.history ||= [];
  state.posts ||= [];
  state.postsDone ||= {};
  state.hn ||= {};
  state.yc ||= {};
  return state;
};
export const loadState = () => filled(store.loadState());
export const updateState = (fn) => store.updateState((state) => fn(filled(state)));

export const YC_ROLES = ['software-engineer', 'science', 'designer', 'product-manager', 'recruiting-hr', 'sales-manager', 'marketing', 'support', 'operations'];
// The person as the old readers name them, from what `J read --person` saved.
export function profileOf(state) {
  const p = state.person || {};
  return { places: p.places || [], freelance: p.freelance || 'off', search: { role: p.role || '', roleWords: p.roleWords || [], remote: p.remote } };
}
export const placesOf = (profile = {}) => profile.places || [];
export const remoteOf = (profile = {}) => { const r = (profile.search || {}).remote; return typeof r === 'boolean' ? r : null; };
// There are no rules in code: no job is dropped for a word, and the look-back is the caller's.
export const effectiveProfile = (profile) => ({ ...profile });
export const applyRulesToJob = () => ({ drops: [], warnings: [] });
export const loadOverlay = () => ({ rules: [] });

export const stateDir = () => path.join(store.home(), 'find');
export const readJson = (file, fallback) => { const text = store.readOr(file); return text === null ? fallback : JSON.parse(text); };
export const writeJsonAtomic = (file, value) => store.writeAtomic(file, JSON.stringify(value));

export const normLabel = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const companyTitleKey = (job) => `${normLabel(job.company)}|${normLabel(job.title)}`;
