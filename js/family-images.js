// Pictures for the family tree: a page of an old register, a photograph of someone, the lane they
// lived in. The private tree file (family/tree.json) lists them once, each naming who it belongs to:
//   images: [{ file, thumb?, kind, title, text?, credit?, url?, people: [id] }]
//     file, thumb: names in family/images/ in the sync repo. A changed picture gets a new name, because
//       a device keeps the copy it has. thumb is a small square for the card on the tree.
//     kind: person | document | place | thing
//     title: what it is. text: what it shows, and why it's here. credit: who made it, and its licence.
//     url: the page it came from
// The pictures themselves are never in this public repo. They come down with the sync key the first
// time they're looked at, and are kept on the device (IndexedDB) so they open offline after that.

export const IMAGE_DIR = 'family/images';
export const IMAGE_KINDS = ['person', 'document', 'place', 'thing'];

const NAME = /^[a-z0-9][a-z0-9-]*\.(jpg|png|webp)$/;
const obj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const text = (v) => typeof v === 'string' && v.trim() !== '';

// What's wrong with one picture, or null.
export function imageProblem(im, people) {
  if (!obj(im)) return 'isn\'t an object';
  for (const k of ['file', ...(im.thumb == null ? [] : ['thumb'])]) if (typeof im[k] !== 'string' || !NAME.test(im[k])) return `has a ${k} that isn't a plain .jpg, .png or .webp name in small letters`;
  if (!IMAGE_KINDS.includes(im.kind)) return `has the kind "${im.kind}", not one of ${IMAGE_KINDS.join(', ')}`;
  if (!text(im.title)) return 'has no title';
  for (const k of ['text', 'credit']) if (im[k] != null && !text(im[k])) return `has a ${k} that isn't text`;
  if (im.url != null && !/^https?:\/\/\S+$/.test(im.url)) return 'has a url that isn\'t a web address';
  if (!Array.isArray(im.people) || !im.people.length) return 'names no people';
  const missing = im.people.find((id) => typeof id !== 'string' || !Object.hasOwn(people, id));
  return missing === undefined ? null : `names "${missing}", who isn't one of the people`;
}

// The first thing wrong with the list, in words, or null.
export function imagesProblem(images, people) {
  if (images == null) return null;
  if (!Array.isArray(images)) return 'images isn\'t a list';
  for (const [i, im] of images.entries()) { const bad = imageProblem(im, people); if (bad) return `picture ${i + 1} ${bad}`; }
  return null;
}

// The pictures that can be shown, and what was mended: people who have gone are dropped from a
// picture, and a picture that still can't be shown is left out. The same list when nothing was wrong.
export function tidyImages(images, people) {
  if (imagesProblem(images, people) === null) return { images, fixes: [] };
  if (!Array.isArray(images)) return { images: undefined, fixes: ['images isn\'t a list'] };
  const fixes = [];
  const kept = images.flatMap((im, i) => {
    const bad = imageProblem(im, people);
    if (!bad) return [im];
    fixes.push(`picture ${i + 1} ${bad}`);
    if (!obj(im) || !Array.isArray(im.people)) return [];
    const mended = { ...im, people: im.people.filter((id) => typeof id === 'string' && Object.hasOwn(people, id)) };
    return imageProblem(mended, people) ? [] : [mended];
  });
  return { images: kept, fixes };
}

// Someone's pictures: any of them first, then the documents, then the places.
export const imagesOf = (doc, id) => (doc.images ?? []).filter((im) => im.people.includes(id))
  .sort((a, b) => IMAGE_KINDS.indexOf(a.kind) - IMAGE_KINDS.indexOf(b.kind));

// One picture from the sync repo, as a Blob.
export async function fetchImage({ token, repo, file, fetch = (...a) => globalThis.fetch(...a) }) {
  const res = await fetch(`https://api.github.com/repos/${repo}/contents/${IMAGE_DIR}/${file}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github.raw+json', 'X-GitHub-Api-Version': '2022-11-28' },
  });
  if (!res.ok) throw new Error(`Couldn't get the picture (${res.status})`);
  return new Blob([await res.arrayBuffer()], { type: `image/${file.endsWith('.png') ? 'png' : file.endsWith('.webp') ? 'webp' : 'jpeg'}` });
}

// Pictures by name, as addresses an <img> can use. `kept` ({ get, put }) is this device's copies and
// `get(file)` downloads one. Each is made once a visit, two asks at once share one download, and one
// that failed is tried again the next time it's asked for.
export function createImageLoader({ kept, get, toUrl = (blob) => URL.createObjectURL(blob) }) {
  const urls = new Map();
  const load = async (file) => {
    const had = await Promise.resolve(kept.get(file)).catch(() => null);
    if (had) return toUrl(had);
    const blob = await get(file);
    Promise.resolve(kept.put(file, blob)).catch(() => { /* full: this visit only */ });
    return toUrl(blob);
  };
  return (file) => {
    if (!urls.has(file)) {
      const p = load(file);
      urls.set(file, p);
      p.catch(() => urls.delete(file));
    }
    return urls.get(file);
  };
}
