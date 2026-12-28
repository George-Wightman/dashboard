// The family tree's pictures (js/family-images.js): the small ones on a person's sheet and on their
// card, and the viewer that opens one over the tree, where a tap brings it up to reading size.

import { h } from './dom.js';

const KIND = { person: 'Photograph', document: 'Document', place: 'Place', thing: 'Picture' };
const AWAY = 'This picture isn\'t on this device yet. It comes down when you\'re online.';

// An <img> that fills itself in once its file is here. `failed` runs if it can't be had.
function picture(load, file, attrs, failed) {
  const img = h('img', { decoding: 'async', ...attrs });
  img.classList.add('waiting');
  img.addEventListener('load', () => img.classList.remove('waiting'));
  Promise.resolve().then(() => load(file)).then((url) => { img.src = url; }, () => failed?.(img));
  return img;
}

// The small square on someone's card.
export const cardPicture = (im, load) => picture(load, im.thumb ?? im.file, { class: 'ft-face', alt: '', draggable: 'false' }, (img) => img.remove());

// The pictures on a person's sheet; `open(i)` shows one large.
export const gallery = (images, load, open) => h('ul', { class: 'ft-pics' }, images.map((im, i) => h('li', {},
  h('button', { type: 'button', 'aria-label': `${KIND[im.kind]}: ${im.title}. Open it`, onclick: () => open(i) },
    picture(load, im.file, { alt: '', class: im.kind === 'document' ? 'doc' : '' }, (img) => img.replaceWith(h('span', { class: 'ft-pic-away' }, 'Not downloaded yet'))),
    h('span', {}, im.title)))));

// One picture over the tree, with what it is and where it came from. `person(id)` goes to someone else
// in it. Returns { el, key(event) }: arrows move between pictures; the caller handles Escape.
export function viewer({ images, at, load, close, person, nameOf }) {
  let i = at;
  const frame = h('div', { class: 'ft-view-frame' });
  const words = h('div', { class: 'ft-view-words' });
  const count = h('span', { class: 'ft-view-n', role: 'status' });
  const step = (d) => { i = (i + d + images.length) % images.length; draw(); };
  const many = images.length > 1;
  const el = h('div', { class: 'ft-view', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Picture' },
    h('div', { class: 'ft-view-bar' },
      many ? h('button', { class: 'ft-btn', type: 'button', onclick: () => step(-1) }, 'Previous') : null,
      many ? h('button', { class: 'ft-btn', type: 'button', onclick: () => step(1) }, 'Next') : null,
      count, h('button', { class: 'ft-btn ft-view-x', type: 'button', onclick: close }, 'Close')),
    frame, words);

  function draw() {
    const im = images[i];
    const zoom = h('button', { type: 'button', class: 'ft-view-zoom', 'aria-label': 'Make it larger', 'aria-pressed': 'false' });
    zoom.append(picture(load, im.file, { alt: im.title, draggable: 'false' }, () => { zoom.replaceWith(h('p', { class: 'ft-view-away' }, AWAY)); }));
    // To reading size and back, keeping the spot that was tapped under the finger.
    zoom.addEventListener('click', (e) => {
      const r = zoom.getBoundingClientRect();
      const fx = e.detail ? (e.clientX - r.left) / r.width : 0.5; const fy = e.detail ? (e.clientY - r.top) / r.height : 0;
      const on = frame.classList.toggle('large');
      zoom.setAttribute('aria-pressed', String(on));
      zoom.setAttribute('aria-label', on ? 'Fit it to the screen' : 'Make it larger');
      frame.scrollLeft = fx * zoom.offsetWidth - frame.clientWidth / 2;
      frame.scrollTop = fy * zoom.offsetHeight - frame.clientHeight / 2;
    });
    frame.classList.remove('large');
    frame.replaceChildren(zoom);
    const from = [im.credit, im.url ? h('a', { href: im.url, target: '_blank', rel: 'noopener noreferrer' }, 'See where it came from') : null].filter(Boolean);
    words.replaceChildren(h('h3', {}, im.title), im.text ? h('p', {}, im.text) : '',
      h('div', { class: 'ft-who' }, im.people.map((id) => h('button', { type: 'button', onclick: () => person(id) }, nameOf(id)))),
      from.length ? h('p', { class: 'ft-src' }, from.map((x, n) => [n ? ' ' : '', x])) : '');
    count.textContent = many ? `${i + 1} of ${images.length}` : '';
  }
  draw();
  return {
    el,
    key(e) {
      if (many && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !frame.classList.contains('large')) { e.preventDefault(); step(e.key === 'ArrowRight' ? 1 : -1); }
      if (e.key !== 'Tab') return;
      // Tab stays inside while the picture is open.
      const stops = [...el.querySelectorAll('button, a')];
      const n = stops.indexOf(document.activeElement);
      if (n < 0 || (e.shiftKey ? n === 0 : n === stops.length - 1)) { e.preventDefault(); stops.at(e.shiftKey ? -1 : 0).focus(); }
    },
  };
}
