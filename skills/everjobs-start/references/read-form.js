// The one script a browser helper may run (SKILL.md gate 8). It only reads the form: no click, fill, request, storage or cookie.
(() => {
  const CONTROL = 'input:not([type=hidden], [type=submit], [type=button], [type=reset], [type=image]), textarea, select, [role=textbox][contenteditable=true], [role=radio], [role=checkbox], button[aria-pressed]';
  const MARK = /[*✱∗＊]|\(required\)/i;
  const clean = (s) => String(s).replace(/\s+/g, ' ').trim();
  const bare = (s) => clean(s).replace(/^[*✱∗＊]+|[*✱∗＊]+$/g, '').trim();
  const shown = (e) => getComputedStyle(e).display === 'contents' || e.checkVisibility();
  const text = (node) => {
    if (node.nodeType === 3) return node.nodeValue;
    if (node.nodeType !== 1 || node.matches('input, textarea, select, option, button, script, style, svg, [role=listbox]') || !shown(node)) return '';
    const t = [...node.childNodes].map(text).join('');
    return getComputedStyle(node).display.startsWith('inline') ? t : ` ${t} `;
  };
  // An element's own words: the parts that hold no control, so a label around its field gives only the label.
  const parts = (el) => [...el.childNodes].filter((n) => !(n.nodeType === 1 && (n.matches(CONTROL) || n.querySelector(CONTROL))));
  const own = (el) => clean(parts(el).map(text).join('')) || clean(text(el));
  const byIds = (ids) => (ids || '').split(/\s+/).map((id) => id && document.getElementById(id)).filter(Boolean);
  const labelled = (c) => (byIds(c.getAttribute('aria-labelledby')).length ? byIds(c.getAttribute('aria-labelledby')) : [...(c.labels || [])]);
  const choice = (c) => c.matches('[type=radio], [type=checkbox], [role=radio], [role=checkbox], button');
  const all = [...document.querySelectorAll(CONTROL)];
  const controls = all.filter((c) => {
    if (c.getAttribute('aria-hidden') === 'true') return false;
    // The hidden box a Yes/No button pair writes to is not a second question.
    if (c.tabIndex === -1 && choice(c) && c.parentElement.querySelector('button[aria-pressed]') && !c.matches('button')) return false;
    if (c.type === 'file') return (c.id || c.name || labelled(c).length) && shown(c.parentElement);
    return shown(c) || labelled(c).some(shown);
  });
  // A fieldset's legend or label is the question of these controls only when the fieldset holds no other control.
  const onlyThese = (box, members) => controls.filter((o) => box.contains(o)).every((o) => members.includes(o));
  // The text before a field or a group of choices, for a form with no label element. It never reaches past another field.
  const before = (start, members) => {
    const names = (e) => e.matches('label, legend') && !(e.matches('legend') && !onlyThese(e.parentElement, members));
    for (let n = start; n && n !== document.body; n = n.parentElement) {
      const found = [];
      for (let s = n.previousElementSibling; s; s = s.previousElementSibling) {
        const inside = controls.filter((c) => s === c || s.contains(c));
        if (inside.some((c) => !members.includes(c))) return found.find(names) || found[0] || null;
        if (!inside.length && clean(text(s))) found.push(s);
      }
      if (found.length) return found.find(names) || found[0];
      if (controls.some((c) => !members.includes(c) && n.parentElement && n.parentElement.contains(c))) return null;
    }
    return null;
  };
  // One tick box with words of its own, under a question of its own, is a question with one choice (an "I acknowledge"), not a lone box.
  // The question is the legend or label of the fieldset that holds only this box, or the text before a list that holds only this box.
  const questionOf = (c) => {
    if (!c.matches('[type=checkbox], [role=checkbox]') || !labelled(c).some(own)) return null;
    const box = c.closest('fieldset, [role=group], [role=radiogroup]');
    const head = box && onlyThese(box, [c]) && [...box.children].find((h) => h.matches('legend, label') && !labelled(c).includes(h) && own(h));
    if (head) return head;
    const list = c.closest('ul, ol');
    const text = list && onlyThese(list, [c]) ? before(list, [c]) : null;
    return text && !labelled(c).includes(text) ? text : null;
  };
  const groups = new Map();
  for (const c of controls) {
    let key = c;
    if (choice(c)) {
      const box = c.closest('fieldset, [role=group], [role=radiogroup]');
      const sameKind = box && controls.filter((o) => box.contains(o)).every(choice);
      if (c.matches('button, [role=radio]')) key = box || c.parentElement;
      // Radios of two names are two questions, whatever box holds them.
      else if (sameKind && controls.filter((o) => box.contains(o)).length > 1 && new Set(controls.filter((o) => o.type === 'radio' && box.contains(o)).map((o) => o.name)).size < 2) key = box;
      else if (c.name && controls.filter((o) => o.type === c.type && o.name === c.name && o.form === c.form).length > 1) key = `${c.type}:${c.name}`;
    }
    groups.set(key, [...(groups.get(key) || []), c]);
  }
  const marked = (el) => MARK.test(parts(el).map(text).join('')) || [el, ...el.querySelectorAll('*')].filter((n) => !n.matches(CONTROL) && !n.querySelector(CONTROL))
    .some((n) => ['::before', '::after'].some((p) => MARK.test(getComputedStyle(n, p).content)));
  // Where a mark for this field could stand: the largest box that holds no other field, and what stands beside it up to the next field.
  const aroundField = (members) => {
    const holds = (n) => controls.some((o) => !members.includes(o) && (n === o || n.contains(o)));
    let n = members[0];
    while (n.parentElement && n.parentElement !== document.body && !holds(n.parentElement)) n = n.parentElement;
    const near = [n];
    for (const side of ['previousElementSibling', 'nextElementSibling']) for (let s = n[side]; s && !holds(s); s = s[side]) near.push(s);
    return near;
  };
  // A long text or list is cut into pieces the browser tool passes on whole: it stops a string at 1,000 characters and a list at 100 items.
  const pieces = (s) => (s.length > 1000 ? s.match(/[\s\S]{1,1000}/g) : s);
  const hundreds = (a) => (a.length > 100 ? Array.from({ length: Math.ceil(a.length / 100) }, (_, i) => a.slice(i * 100, (i + 1) * 100)) : a);
  // A label around a whole group is the group's question; an option's own label holds no other control.
  const around = (els, members) => els.find((el) => members.length > 1 && members.every((m) => el.contains(m)));
  const optionText = (c) => {
    const els = labelled(c).filter((el) => !controls.some((o) => o !== c && el.contains(o)));
    if (!els.length) return clean(c.textContent || c.getAttribute('aria-label') || c.value);
    const inline = els.map((el) => clean(parts(el).filter((n) => n.nodeType === 3 || getComputedStyle(n).display.startsWith('inline')).map(text).join(''))).join(' ');
    return clean(inline) || els.map(own).join(' ');
  };
  // A list that the page draws itself: its options come only when it opens, and what stands in it may be a choice, a prompt or typed words.
  const drawn = (c) => c.matches('[role=combobox]') && !c.matches('select');
  // Words in a list that still stands open are typed, not picked: the page drops them when the focus leaves.
  const typed = (c) => c.getAttribute('aria-expanded') === 'true' && Boolean(c.value);
  const shows = (c) => {
    let n = c;
    while (n.parentElement !== document.body && n.parentElement.children.length === 1) n = n.parentElement;
    const beside = [...n.parentElement.children].filter((s) => s !== n && !s.matches('label') && !s.querySelector(CONTROL));
    return clean([typed(c) ? '' : c.value || '', ...beside.map(text)].join(' '));
  };
  // What the form holds now: an empty box is '', no pick is [] or false. No value when it cannot be read from the
  // control (a password is never read, a file input or a list the page draws itself says only what it `shows`).
  const picked = (m) => Boolean(m.checked) || m.getAttribute('aria-checked') === 'true' || m.getAttribute('aria-pressed') === 'true';
  const held = (members, group) => {
    const c = members[0];
    if (c.type === 'password') return undefined;
    if (c.type === 'file') return c.files.length ? [...c.files].map((f) => f.name) : undefined;
    if (choice(c)) return group ? members.filter(picked).map(optionText) : picked(c);
    if (c.matches('select')) {
      const chosen = [...c.selectedOptions].filter((o) => o.value !== '').map((o) => clean(o.textContent));
      return c.multiple ? chosen : chosen[0] ?? '';
    }
    if (drawn(c)) return typed(c) && !shows(c) ? '' : undefined; // nothing picked stands beside the typed words
    return pieces(c.matches('input, textarea') ? c.value : c.innerText.trim());
  };
  const read = [...groups.values()].map((members) => {
    const c = members[0];
    const box = c.closest('fieldset, [role=group], [role=radiogroup]');
    const only = members.length === 1 ? questionOf(c) : null;
    const group = members.length > 1 || c.matches('button, [role=radio]') || Boolean(only);
    const whole = box && onlyThese(box, members) ? box : null;
    let asks = [];
    if (only) asks = [only];
    else if (group || (c.type === 'file' && box && controls.filter((o) => box.contains(o)).length === 1)) {
      const head = whole && (byIds(whole.getAttribute('aria-labelledby'))[0] || whole.querySelector(':scope > legend, :scope > label'));
      const wrap = around(labelled(c), members);
      asks = wrap ? [wrap] : head && !members.some((m) => labelled(m).includes(head)) ? [head] : [];
      if (!asks.length && !whole?.getAttribute('aria-label')) asks = [before(c, members)].filter(Boolean);
    } else {
      asks = labelled(c).filter(own); // a label with no words names nothing
      if (!asks.length && !c.getAttribute('aria-label')) asks = [before(c, members)].filter(Boolean);
    }
    const words = asks.map(own).join(' ') || (group && whole?.getAttribute('aria-label')) || c.getAttribute('aria-label') || c.placeholder || c.name || '';
    const required = members.some((m) => m.required || m.getAttribute('aria-required') === 'true') || whole?.getAttribute('aria-required') === 'true'
      || MARK.test(words) || asks.some(marked) || Boolean(only && labelled(c).some((el) => MARK.test(own(el)) || marked(el)));
    let type = 'input_text';
    if (c.type === 'file') type = 'input_file';
    else if (c.matches('textarea, [role=textbox]')) type = 'textarea';
    else if (c.matches('select')) type = c.multiple ? 'multi_value_multi_select' : 'multi_value_single_select';
    else if (c.matches('[role=combobox]') || c.matches('button, [role=radio], [type=radio]')) type = 'multi_value_single_select';
    else if (choice(c)) type = group ? 'multi_value_multi_select' : 'checkbox';
    const options = c.matches('select') ? [...c.options].filter((o) => o.value !== '').map((o) => clean(o.textContent)) : choice(c) && group ? members.map(optionText) : [];
    const id = group && choice(c) ? (members.every((m) => m.name === c.name) && c.name) || c.id : c.id || c.name;
    const value = held(members, group);
    const field = {
      ...(id ? { id } : {}),
      label: pieces(bare(words)), required, type,
      ...(c.maxLength > 0 ? { maxLength: c.maxLength } : {}),
      ...(options.length ? { options: hundreds(options.map(pieces)) } : {}),
      ...(drawn(c) ? { drawn: true, shows: pieces(shows(c)) } : {}),
      ...(value === undefined ? {} : { value }),
    };
    return { field, members, group };
  });
  // A choice question (radios, a button pair, several boxes, or one box under a question of its own) has a seen mark when it came out
  // required: the control's or its fieldset's required or aria-required, or a mark in the words or styling of its question. One such mark
  // shows this script can read the form's marks on choices, so a choice question with none is optional. A mark near a field (inside the
  // largest box that holds no other field, or beside it up to the next field) that is not its own leaves it not stated.
  const choicesMarked = read.some((r) => r.group && r.field.required);
  const fields = read.map(({ field, members, group }) => {
    if (!field.required && ((group && !choicesMarked) || aroundField(members).some(marked))) delete field.required;
    return field;
  });
  // Every application marks something. A form where nothing came out required has marks this script cannot see, so it states none.
  if (!fields.some((f) => f.required)) for (const f of fields) delete f.required;
  // The frames that show now. A site loads its bot check hidden with every form, and only `read_page` names such a frame.
  const frames = [...document.querySelectorAll('iframe')].flatMap((f) => {
    const { width, height, right, bottom } = f.getBoundingClientRect();
    const shows = width > 1 && height > 1 && right + scrollX > 0 && bottom + scrollY > 0 && f.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    return shows ? [{ title: clean(f.title), size: `${Math.round(width)}x${Math.round(height)}` }] : [];
  });
  // Each field says its number of how many, so a list that was cut on its way shows it. The browser tool passes on 50 KB: the longest
  // lists of options give way before that, and `many` says how long such a list is.
  const out = { fields: fields.map((f, i) => ({ n: `${i + 1}/${fields.length}`, ...f })), frames };
  const bytes = (v) => new TextEncoder().encode(JSON.stringify(v)).length;
  while (bytes(out) > 30000) {
    const longest = out.fields.filter((f) => f.options).sort((a, b) => bytes(b.options) - bytes(a.options))[0];
    if (!longest) break;
    longest.many = longest.options.flat().length;
    delete longest.options;
  }
  return out;
})()
