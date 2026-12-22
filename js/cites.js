// Short citations for the family tree and its story. The private tree file lists its sources once:
//   sources: { <id>: { cite: 'Census, 1851', ref: the full APA reference, url? } }
// and any of a person's or the story's text can cite them with a marker, [@id] or [@id; @id], which
// the app shows as (Census, 1851), linked to where the source can be read. A timeline event carries
// its own as `refs: [id]`. A source with no public page has no url, and shows unlinked. Pure.

const MARK = /\[@([^\]]*)\]/g;
const ids = (inner) => inner.split(';').map((x) => x.trim().replace(/^@/, '').trim()).filter(Boolean);
const obj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const text = (v) => typeof v === 'string' && v.trim() !== '';

// The text in order, as strings and { refs: [id] }.
export function citeParts(s) {
  const out = []; let at = 0; const t = String(s ?? '');
  for (const m of t.matchAll(MARK)) {
    if (m.index > at) out.push(t.slice(at, m.index));
    out.push({ refs: ids(m[1]) });
    at = m.index + m[0].length;
  }
  if (at < t.length) out.push(t.slice(at));
  return out;
}

// Every source cited in some text, a list or a whole object (in its markers and its `refs`), once each, as first met.
export function citedIn(v) {
  const seen = new Set();
  const walk = (x) => {
    if (typeof x === 'string') { for (const m of x.matchAll(MARK)) ids(m[1]).forEach((id) => seen.add(id)); } else if (Array.isArray(x)) x.forEach(walk);
    else if (obj(x)) for (const [k, y] of Object.entries(x)) { if (k === 'refs' && Array.isArray(y)) y.forEach((id) => seen.add(id)); else walk(y); }
  };
  walk(v);
  return [...seen];
}

// The same text or object with its markers put through `turn(ids)` → the ids to keep. One left with none goes, and the space before it.
export function mapCites(v, turn) {
  if (typeof v === 'string') return v.includes('[@') ? v.replace(/(\s*)\[@([^\]]*)\]/g, (all, gap, inner) => { const kept = turn(ids(inner)); return kept.length ? `${gap}[${kept.map((id) => `@${id}`).join('; ')}]` : ''; }) : v;
  if (Array.isArray(v)) return v.map((x) => mapCites(x, turn));
  if (!obj(v)) return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'refs' && Array.isArray(x) ? turn(x) : mapCites(x, turn)]));
}

// What's wrong with one source, or null. A link has to be a web address.
export const sourceProblem = (s) => (!obj(s) || !text(s.cite) || !text(s.ref) ? 'needs a cite and a ref'
  : s.url != null && !/^https?:\/\/\S+$/.test(s.url) ? 'has a url that isn\'t a web address' : null);

// The sources that can be shown. A bad link is dropped and the source kept.
export function soundSources(sources) {
  const out = {};
  for (const [id, s] of Object.entries(obj(sources) ? sources : {})) {
    if (!sourceProblem(s)) out[id] = s;
    else if (obj(s) && !sourceProblem({ cite: s.cite, ref: s.ref })) out[id] = { cite: s.cite, ref: s.ref };
  }
  return out;
}
