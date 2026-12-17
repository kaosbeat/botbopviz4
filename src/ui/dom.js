export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null) continue;
    if (key === 'class') node.className = value;
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2), value);
    } else node.setAttribute(key, String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) continue;
    node.appendChild(typeof child === 'object' ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function button(label, onclick, attrs = {}) {
  return h('button', { ...attrs, onclick }, label);
}

export function textInput(value, onchange, attrs = {}) {
  const input = h('input', { type: 'text', ...attrs });
  input.value = value == null ? '' : String(value);
  if (onchange) input.addEventListener('change', () => onchange(input.value));
  return input;
}

export function numberInput(value, onchange, opts = {}) {
  const input = h('input', {
    type: 'number',
    min: opts.min,
    max: opts.max,
    step: opts.step,
    placeholder: opts.placeholder
  });
  input.value = value == null ? '' : String(value);
  if (onchange) {
    input.addEventListener('change', () => {
      const raw = input.value.trim();
      onchange(raw === '' ? (opts.nullable ? null : 0) : Number(raw));
    });
  }
  return input;
}

export function colorInput(value, onchange) {
  const input = h('input', { type: 'color' });
  input.value = /^#[0-9a-f]{6}$/i.test(String(value)) ? value : '#ffffff';
  input.addEventListener('change', () => onchange(input.value));
  return input;
}

export function checkbox(checked, onchange) {
  const input = h('input', { type: 'checkbox' });
  input.checked = !!checked;
  input.addEventListener('change', () => onchange(input.checked));
  return input;
}

export function select(options, value, onchange) {
  const node = h('select');
  for (const [optValue, label] of options) {
    const opt = h('option', { value: optValue }, label);
    if (optValue === value) opt.selected = true;
    node.appendChild(opt);
  }
  if (onchange) node.addEventListener('change', () => onchange(node.value));
  return node;
}

export function sectionBox(title, ...children) {
  return h('section', { class: 'panel-section' }, h('h2', {}, title), ...children);
}

export function row(...children) {
  return h('div', { class: 'panel-row' }, ...children);
}

export function hint(text) {
  return h('p', { class: 'panel-hint' }, text);
}