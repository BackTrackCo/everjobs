// A page made of plain objects, with as much of a browser as read-form.js uses, so that the script runs with no browser.
// `h('input', { id: 'a', required: '' })` makes an element. `$` has what only a browser knows: { hidden, invisible, inline, size: [w, h], at: [x, y], value, checked }.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { SKILL } from './env.mjs';

const split = (s) => { // at the commas that stand in no bracket
  const out = ['']; let depth = 0;
  for (const c of s) { depth += '(['.includes(c) ? 1 : ')]'.includes(c) ? -1 : 0; if (c === ',' && !depth) out.push(''); else out[out.length - 1] += c; }
  return out.map((x) => x.trim());
};
const PART = /^(?::not\(((?:[^()]|\([^()]*\))*)\)|\[([\w-]+)(?:=([^\]]*))?\]|([\w-]+|\*))/;
function one(el, selector) {
  for (let s = selector; s;) {
    const m = PART.exec(s);
    if (!m) throw new Error(`The made page does not know the selector ${selector}`);
    const [whole, not, attr, value, tag] = m;
    if (not !== undefined ? el.matches(not) : attr ? !(attr in el.attrs) || (value !== undefined && el.attrs[attr] !== value) : tag !== '*' && el.tag !== tag) return false;
    s = s.slice(whole.length);
  }
  return true;
}
class El {
  nodeType = 1;
  constructor(tag, { $ = {}, ...attrs }, kids) {
    Object.assign(this, { tag, attrs, $, childNodes: kids.flat().map((k) => (typeof k === 'string' ? { nodeType: 3, nodeValue: k, textContent: k } : k)) });
    for (const k of this.childNodes) k.parentElement = this;
    this.checked = $.checked ?? false;
    this.files = $.files ?? [];
    this.typed = $.value;
  }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get all() { return this.children.flatMap((c) => [c, ...c.all]); }
  get root() { return this.parentElement ? this.parentElement.root : this; }
  beside(step) { const list = this.parentElement?.children || []; return list[list.indexOf(this) + step] || null; }
  get previousElementSibling() { return this.beside(-1); }
  get nextElementSibling() { return this.beside(1); }
  matches(s) { return split(s).some((x) => one(this, x)); }
  closest(s) { return this.matches(s) ? this : this.parentElement?.closest(s) ?? null; }
  contains(n) { return n === this || this.all.includes(n); }
  querySelectorAll(s) { return s.includes(':scope >') ? this.children.filter((c) => c.matches(s.replaceAll(':scope >', ''))) : this.all.filter((c) => c.matches(s)); }
  querySelector(s) { return this.querySelectorAll(s)[0] ?? null; }
  getAttribute(a) { return this.attrs[a] ?? null; }
  get id() { return this.attrs.id ?? ''; }
  get name() { return this.attrs.name ?? ''; }
  get title() { return this.attrs.title ?? ''; }
  get type() { return this.attrs.type ?? (this.tag === 'input' ? 'text' : this.tag); }
  get placeholder() { return this.attrs.placeholder ?? ''; }
  get required() { return 'required' in this.attrs; }
  get multiple() { return 'multiple' in this.attrs; }
  get maxLength() { return Number(this.attrs.maxlength ?? -1); }
  get tabIndex() { return Number(this.attrs.tabindex ?? 0); }
  get form() { return this.closest('form'); }
  get textContent() { return this.childNodes.map((n) => n.textContent).join(''); }
  get innerText() { return this.textContent; }
  get value() { return this.typed ?? (this.tag === 'option' ? this.attrs.value ?? this.textContent : this.attrs.value ?? (this.type === 'checkbox' || this.type === 'radio' ? 'on' : '')); }
  get options() { return this.all.filter((o) => o.tag === 'option'); }
  get selectedOptions() { const o = this.options.filter((x) => x.$.checked); return o.length || this.multiple ? o : this.options.slice(0, 1); }
  get labels() { return this.root.all.filter((l) => l.tag === 'label' && (l.attrs.for ? l.attrs.for === this.id : l.contains(this))); }
  checkVisibility(o = {}) { return !this.$.hidden && !(o.visibilityProperty && this.$.invisible) && !(o.opacityProperty && this.$.clear) && (this.parentElement ? this.parentElement.checkVisibility(o) : true); }
  getBoundingClientRect() { const [width, height] = this.$.size ?? [100, 20]; const [left, top] = this.$.at ?? [0, 0]; return { left, top, width, height, right: left + width, bottom: top + height }; }
}
export const h = (tag, attrs, ...kids) => new El(tag, attrs ?? {}, kids);
const INLINE = ['span', 'a', 'b', 'label', 'input', 'button'];
// What the script gives back for a page with these elements in its body, as the browser tool hands it on: `cut` is where that tool stops.
export function readForm(...body) {
  const page = h('body', {}, body);
  const document = { body: page, querySelectorAll: (s) => page.querySelectorAll(s), getElementById: (id) => page.all.find((e) => e.id === id) ?? null };
  const getComputedStyle = (e, part) => (part ? { content: 'none' } : { display: e.$.hidden ? 'none' : INLINE.includes(e.tag) ? 'inline' : 'block' });
  const text = JSON.stringify(vm.runInNewContext(fs.readFileSync(path.join(SKILL, 'references/read-form.js'), 'utf8'), { document, getComputedStyle, TextEncoder, scrollX: 0, scrollY: 0 }));
  return { text, ...(({ fields, frames }) => ({ fields, frames }))(JSON.parse(text)) };
}
