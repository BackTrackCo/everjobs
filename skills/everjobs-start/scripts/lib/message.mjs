// What a text must fit: something in it, and the form's or the channel's length.
export function checkDraft(text, { limit = null } = {}) {
  const t = String(text || '');
  return [...(t.trim() ? [] : ['empty']), ...(limit && t.length > limit ? [`over the ${limit} character limit`] : [])];
}

const GREETING = /^\s*(?:hi|hello|hey|dear|greetings)\b[ \t]*([^,\n!]*)/i;
const GENERIC = new Set(['there', 'all', 'everyone', 'folks', 'team', 'and', '&', 'the', 'hiring', 'recruiting', 'people', 'manager']);
const words = (s) => String(s || '').toLowerCase().match(/[\p{L}][\p{L}'-]*/gu) || [];

// The names a greeting may use: `text` is the post the person wrote (the whole post of a lead), `name` a contact's own name from a people
// search or a team page. `handles` are usernames and handles, which are never names. A contact made from a post has only its username.
export const recordOf = ({ text = '', name = '', handles = [] } = {}) => ({ text: String(text || ''), name: String(name || ''), handles: handles.map((h) => String(h || '').replace(/^@/, '').toLowerCase()).filter(Boolean) });

// Problems with a message from the person. `record` is who it goes to (see recordOf); the first name comes from the profile facts. An
// email must end with that name; a greeting names only a person whose name is in the record.
export function checkMessage(text, { channel = null, subject = null, profile = {}, record = recordOf() } = {}) {
  const problems = checkDraft(text);
  if (channel === 'email' && subject !== null) {
    if (/[\r\n]/.test(subject)) problems.push('the subject must be one line');
    problems.push(...checkDraft(subject).map((reason) => `subject: ${reason}`));
  }
  const t = String(text || '');
  const g = GREETING.exec(t);
  if (g) {
    const raw = g[1].trim();
    if (/[@_\d]/.test(raw)) problems.push('the greeting uses a handle, not a name');
    else {
      const known = new Set([...words(record.name), ...words(record.text)]);
      // a greeting that ends in "team" ("Hi Acme team", "Hi Maria and the Acme team") names a person only before its "and" or "&"
      const teamGreeting = /\bteam\s*$/i.test(raw);
      const named = teamGreeting ? (/\band\b|&/i.test(raw) ? raw.split(/\band\b|&/i)[0] : '') : raw;
      if (named) {
        for (const w of words(named)) {
          if (GENERIC.has(w)) continue;
          if (record.handles.includes(w) && !words(record.text).includes(w)) problems.push('the greeting uses a handle, not a name');
          else if (!known.has(w)) problems.push(`the greeting name "${w}" is not in the record of that person`);
        }
      }
    }
  }
  const first = String((profile.facts || {}).first_name || '').trim();
  if (channel === 'email' && first) {
    const last = t.trim().split('\n').map((l) => l.trim()).filter(Boolean).pop() || '';
    if (!` ${words(last).join(' ')} `.includes(` ${words(first).join(' ')} `)) problems.push(`an email ends with the first name of the person ("${first}")`);
  }
  return [...new Set(problems)];
}
