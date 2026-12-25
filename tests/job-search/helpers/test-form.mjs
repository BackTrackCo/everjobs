// A job application page of our own, served on this machine only, and a small stand-in for the browser tab that fills it. The page counts
// what reaches it, so a test sees what an employer would get: how many applications, and with which values.
import http from 'node:http';

export const CONFIRMATION = 'Thank you, we received your application. Reference TF-1.';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const plain = (s) => s.replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

// fields: [{ id?, label, parent?, required?, type?, options?, shows? }]. `shows: 'money'` is a box that rewrites what is typed in it
// (150000 becomes $150,000), `shows: 'phone'` one that writes a phone number its own way. A field without `id` gives the page none.
const control = (f, n) => {
  const attrs = `name="c${n}"${f.id ? ` id="${esc(f.id)}"` : ''}${f.shows ? ` data-shows="${f.shows}"` : ''}${f.required ? ' required' : ''}`;
  if (f.options) return `<select ${attrs}><option value=""></option>${f.options.map((o) => `<option>${esc(o)}</option>`).join('')}</select>`;
  return `<input type="${f.type || 'text'}" ${attrs}>`;
};
const page = (fields) => `<!doctype html><title>Test application form</title><h1>Test application form</h1><form method="post" action="/submit">
${fields.map((f, n) => `<p data-parent="${esc(f.parent || '')}"><label>${esc(f.label)}</label>${control(f, n)}</p>`).join('\n')}
<button>Submit application</button></form>`;

// Listens on 127.0.0.1 at a free port. The skill only fills https pages, so the page has an https address too (`url`, on a name that does not
// exist), and only `openTab` knows where that is on this machine. `received` holds every application that was submitted. `fields` can be changed between two reads.
const served = new Map();
export async function testForm(fields) {
  const form = { fields, received: [] };
  const server = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/submit') {
      let body = '';
      req.on('data', (d) => { body += d; });
      req.on('end', () => { form.received.push(JSON.parse(body)); res.end(`<h1>${CONFIRMATION}</h1>`); });
      return;
    }
    res.setHeader('content-type', 'text/html');
    res.end(page(form.fields));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  form.url = `https://form-${served.size + 1}.test/apply`;
  served.set(form.url, `http://127.0.0.1:${server.address().port}/apply`);
  form.close = () => new Promise((done) => { server.closeAllConnections(); server.close(done); });
  return form;
}

const digits = (v) => String(v).replace(/\D/g, '');
const SHOWS = {
  money: (v) => (/^\d+$/.test(v) ? `$${Number(v).toLocaleString('en-US')}` : v),
  phone: (v) => digits(v).replace(/^1?(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3'),
};
let tabs = 0;
export async function openTab(url) {
  const html = await (await fetch(served.get(url))).text();
  const controls = [...html.matchAll(/<p data-parent="([^"]*)"><label>([^<]*)<\/label><(input|select)([^>]*)>(.*?)<\/p>/g)].map(([, parent, label, tag, attrs, rest]) => ({
    id: (/ id="([^"]*)"/.exec(attrs) || [])[1], label: plain(label), ...(parent ? { parent: plain(parent) } : {}), required: / required/.test(attrs),
    type: tag === 'select' ? 'select' : (/type="(\w+)"/.exec(attrs) || [])[1], options: [...rest.matchAll(/<option>([^<]*)/g)].map((m) => plain(m[1])), shows: (/data-shows="(\w+)"/.exec(attrs) || [])[1], value: '',
  }));
  // what a helper reads of a control: the page's own id, when it has one
  const read = (c) => ({ ...(c.id ? { id: c.id } : {}), label: c.label, ...(c.parent ? { parent: c.parent } : {}) });
  return {
    id: `tab-${(tabs += 1)}`, url,
    live: () => controls.map((c) => ({ ...read(c), required: c.required, type: c.type, options: c.options })),
    // types each value in the control with that id; a control the page gives no id is found by its label, the last one with it
    fill: (fields, file) => { for (const f of fields) { const c = controls.find((x) => x.id === f.id) || controls.findLast((x) => x.label === f.label); const v = f.value === '<resume>' ? file : f.value; c.value = (SHOWS[c.shows] || String)(String(v)); } },
    set: (id, value) => { controls.find((c) => c.id === id).value = value; },
    // a question that the page shows only after the fill
    add: (f) => { controls.push({ type: 'text', options: [], value: '', ...f }); },
    read: () => controls.map((c) => ({ ...read(c), required: c.required, value: c.value })),
    submit: async () => (await (await fetch(new URL('/submit', served.get(url)), { method: 'POST', body: JSON.stringify(Object.fromEntries(controls.map((c, n) => [c.id || `pos-${n + 1}`, c.value]))) })).text()).replace(/<[^>]*>/g, ''),
  };
}
