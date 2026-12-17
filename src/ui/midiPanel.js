import { h } from './dom.js';

export function createMidiPanel(container) {
  const listEl = h('div');
  container.appendChild(listEl);

  function render(inputs) {
    listEl.replaceChildren();
    if (inputs.length === 0) {
      listEl.appendChild(h('div', { class: 'midi-empty' }, 'no MIDI inputs detected'));
      return;
    }
    for (const input of inputs) {
      const groups = input.groups && input.groups.length ? input.groups : input.group ? [input.group] : [];
      const binding =
        input.role === 'controller'
          ? '→ controller'
          : groups.length
            ? `→ ${groups.join(', ')}`
            : 'unassigned';
      listEl.appendChild(
        h(
          'div',
          { class: 'midi-input' },
          h('span', { title: input.name }, input.name),
          h('span', { class: 'midi-binding' }, binding)
        )
      );
    }
  }

  return { render };
}