import { randomUUID } from 'node:crypto';

// Projects stay in the flat profile that both writers already read. Only applicant input goes
// through this merge. The writer can point at a project, but cannot contribute any of its facts.
export const isProject = (key) => typeof key === 'string' && /^project_[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(key);
export const projectsOf = (profile) => Object.fromEntries(Object.entries(profile.facts || {}).filter(([k]) => isProject(k)));
export const projectField = (q) => q && ['textarea', 'input_text', 'text'].includes(q.type || 'input_text') && !q.options?.length && !q.parts?.length;
const clean = (s) => s.normalize('NFC').trim().replace(/\s+/gu, ' ');

export function withProject(profile, key, detail, { replace = false, remove = false } = {}) {
  if (!isProject(key)) throw new Error('Use a project_<short_name> key.');
  const facts = { ...profile.facts };
  if (remove) {
    if (!Object.hasOwn(facts, key)) throw new Error('Unknown project. Run J fact projects.');
    delete facts[key];
  } else {
    if (typeof detail !== 'string' || !detail.trim()) throw new Error('A project detail is required.');
    const lines = facts[key] != null ? String(facts[key]).split('\n') : [];
    if (replace) {
      const at = typeof replace === 'string' ? lines.findIndex((line) => clean(line) === clean(replace)) : -1;
      if (at < 0) throw new Error('The previous detail was not found. Run J fact projects before correcting it.');
      lines.splice(at, 1);
    }
    const seen = new Set(lines.map(clean));
    for (const line of detail.split(/\r?\n/).map(clean)) {
      if (!line || seen.has(line)) continue;
      lines.push(line);
      seen.add(line);
    }
    facts[key] = lines.join('\n');
  }
  return { ...profile, facts };
}

// Use a fixed question for each kind of gap. No model-written question, instructions or
// proposed answer can reach the person through this channel.
const questions = {
  role: (name) => 'What did you personally do on ' + name + '?',
  tools: (name) => 'Which tools did you personally use on ' + name + ', and what did you do with them?',
  check: (name) => 'How did you check your work on ' + name + '? What did you compare it with?',
  result: (name) => 'What changed as a result of your work on ' + name + '?',
};
export const projectQuestion = (gap) => questions[gap.missing](gap.name);

// Existing keys take precedence. A project named only on the resume must be a literal
// title from it. Never let a job post or a generated slug create a new profile entry.
export function projectReference(title, profile) {
  if (typeof title !== 'string') return null;
  const ref = title.trim();
  let key, name;
  if (isProject(ref)) {
    if (!Object.hasOwn(profile.facts || {}, ref)) return null;
    key = ref;
    name = ref.slice(8).replace(/[_-]+/g, ' ');
  } else {
    if (!/^[\p{L}\p{N}][\p{L}\p{N} .&+()'’#_-]{1,79}$/u.test(ref) || !profile.resumeText?.includes(ref)) return null;
    name = ref;
    key = 'project_' + clean(name).toLowerCase().replace(/\+/g, '_plus').replace(/#/g, '_sharp').replace(/[^\p{L}\p{N}]+/gu, '_').replace(/_$/, '');
    if (!isProject(key)) return null;
  }
  return { key, name };
}

export function projectGap(value, profile) {
  if (typeof value?.missing !== 'string' || !Object.hasOwn(questions, value.missing)) return null;
  const ref = projectReference(value.project, profile);
  return ref && { id: 'project:' + randomUUID(), ...ref, missing: value.missing };
}

export function queueProject(job, label, key, once = null) {
  delete job.projectGaps?.[label];
  job.projectReplies = { ...job.projectReplies, [label]: { id: 'rewrite:' + randomUUID(), key, ...(once ? { once } : {}) } };
}

// The job stays prepared and unapproved until its one pending answer passes the sheet
// check. An opaque request key distinguishes a rewrite from a late first-round result.
export function pendingProject(job) {
  if (job.status !== 'prepared') return null;
  const field = job.sheet?.unanswered?.find((u) => u.rewrite);
  if (!field) return null;
  const reply = job.projectReplies?.[field.label];
  const question = job.questions?.find((q) => q.label === field.label);
  return reply && question ? { ...reply, question } : null;
}

export function nextProject(state) {
  for (const job of Object.values(state.jobs)) {
    const reply = pendingProject(job);
    if (reply) return { job, ...reply };
  }
  return null;
}

// An applicant can restrict a detail to one answer. It is only added to the isolated
// request and its draft checks, never to the profile, other fields or outreach.
export const projectProfile = (profile, reply) => reply?.once ? withProject(profile, reply.key, reply.once) : profile;
