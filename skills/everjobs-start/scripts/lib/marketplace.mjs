// The posting shape of a freelance marketplace project, for the free readers (freelance.mjs).
// A marketplace project has no employer name: the employer is the site's client, and the project's own link is its only key. Each one
// is "apply yourself": the person opens it and answers on the site. `marketplace` names the site; results.mjs reads it.
const plain = (html) => String(html || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim();
export const plainText = plain;
export const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
