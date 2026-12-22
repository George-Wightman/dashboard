// Draws the family tree's citations (js/cites.js): (Census, 1851) in the text, each part a link to
// its source, and the full references in a list that opens.

import { h } from './dom.js';
import { citeParts } from '../cites.js';

const link = (s, label, attrs = {}) => (s.url ? h('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer', ...attrs }, label) : h('span', attrs, label));
const inOrder = (a, b) => a.ref.localeCompare(b.ref, 'en', { numeric: true });

// (White, 1832; 1851 Census), or null when none of the ids is a source.
export function citation(ids, sources) {
  const known = (ids ?? []).map((id) => sources?.[id]).filter(Boolean);
  if (!known.length) return null;
  return h('span', { class: 'cite' }, '(', known.map((s, i) => [i ? '; ' : '', link(s, s.cite, { title: s.ref })]), ')');
}

// Some text with its citations drawn; `draw` turns the words between them into nodes.
export const citedText = (s, sources, draw = (x) => x) => citeParts(s).map((x) => (typeof x === 'string' ? draw(x) : citation(x.refs, sources)));

export function references(ids, sources) {
  const list = ids.map((id) => sources?.[id]).filter(Boolean).sort(inOrder);
  return list.length ? h('details', { class: 'refs' }, h('summary', {}, `References (${list.length})`), h('ul', {}, list.map((s) => h('li', {}, link(s, s.ref))))) : null;
}
