// What no input of a paid call holds: the person's own name, email, phone and profile link, by exact comparison with their resume, their
// document and their saved facts. `J paid` looks before the call, `J find web` when a paid search is stored. Neither can stop a call: that is made with EverVerb's tool.
const undated = (t) => t.replace(/\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?)?/g, ' '); // a date and time is no phone number
const bare = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(); // with no accents
const open = (t) => t.replace(/(?:%[0-9a-f]{2})+/gi, (x) => { try { return decodeURIComponent(x); } catch { return x; } });
const plain = (t) => ` ${bare(open(t)).split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')} `;
const PROFILE = /(?:linkedin\.com\/in|github\.com)\/([\p{L}\p{N}_-]{5,})(?=\/?(?:[\s)\],;|?#.!:]|$))/giu;
const PHONE = /\+?\d[\d ()./-]{5,}\d/g;
const valuesOf = (v, key = '') => (v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => valuesOf(x, Array.isArray(v) ? key : k)) : [{ key, v: open(String(v ?? '')) }]);
const parsed = (text) => { try { return JSON.parse(/[[{].*[\]}]/s.exec(text)[0]); } catch { return null; } };

function ownOf(resume, document) {
  const both = undated(`${resume}\n${document}`);
  const line = (name) => [...document.matchAll(new RegExp(`^[\\s*-]*${name}:\\s*(.+?)\\s*$`, 'gim'))].map((m) => m[1]);
  const emails = both.match(/[\w.%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi) || [];
  const phones = [...(both.match(PHONE) || []).filter((p) => /^(\D*\d){10,15}\D*$/.test(p) && !/^(?:\d{4}[\s.-]+)+\d{4}$|^\d+00\s*-\s*\d+00$/.test(p.trim())), ...line('(?:tel|phone|mobile)(?: number)?')];
  // A company named by its page in the document is no profile of theirs, so there a GitHub page counts only on a line for it.
  const profiles = [resume, ...line('(?:linkedin|github)[^:]*'), ...(open(document).match(/linkedin\.com\/in\/\S+/gi) || [])].map(open).flatMap((t) => [...t.matchAll(PROFILE)].map((m) => m[1]));
  // The name is a part of the first lines of a resume that their first email is made of (rvale, robin.vale, valer). A title is not.
  const mail = (emails[0] || '').split('@')[0];
  const made = bare(mail).replace(/[^a-z]/g, '');
  const top = resume.split('\n').slice(0, 5).flatMap((l) => l.split(/[|,•·]| [-–] /)).map((p) => p.replace(/^[\s#*]+|[\s*]+$/g, '').split(/\s+/))
    .find((w) => { const [a, z] = [w[0], w.at(-1)].map(bare); return w.length > 1 && w.length < 5 && a && z && [a, z, a + z, z + a, a[0] + z, a + z[0], z + a[0]].includes(made); });
  const names = [...line('(?:full )?name'), [...line('first name'), ...line('last name')].join(' '), (top || []).join(' '), ...(/^[a-z]{2,}([._-][a-z]{2,})+$/i.test(mail) ? [mail] : [])];
  return { emails, phones: phones.map((p) => p.replace(/\D/g, '').slice(-10)).filter((d) => d.length >= 7), profiles, names: names.map((n) => plain(n).trim().split(' ')).filter((w) => w.length > 1) };
}
// The kind of own detail that the input holds, or null.
export function ownIn(input, resume, document) {
  const own = ownOf(resume, document);
  const all = valuesOf(typeof input === 'string' ? [input, parsed(input)] : input);
  const has = (list, holds) => list.some((x) => all.some(({ v }) => holds(v, x)));
  if (has(own.emails, (v, e) => v.toLowerCase().includes(e.toLowerCase()))) return 'email';
  if (has(own.phones, (v, d) => (undated(v).match(PHONE) || []).some((p) => p.replace(/\D/g, '').includes(d)))) return 'phone';
  if (has(own.profiles, (v, h) => v.toLowerCase().split(/[^\p{L}\p{N}_-]+/u).includes(h.toLowerCase()))) return 'profile link';
  // First name first or last, with or without a middle one, also in two fields that are named for a name.
  const fields = plain(all.filter((x) => /name/i.test(x.key) && !/company|employer|country|job/i.test(x.key)).map((x) => x.v).join(' '));
  const named = own.names.some((w) => [w, [w[0], w.at(-1)], [w.at(-1), w[0]], [w.at(-1), ...w.slice(0, -1)]].some((f) => all.some(({ v }) => plain(v).includes(` ${f.join(' ')} `))) || [w[0], w.at(-1)].every((x) => fields.includes(` ${x} `)));
  return named ? 'name' : null;
}
