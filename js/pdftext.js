// The text of a PDF, page by page, with where each piece sits: what js/statements.js reads. Uses
// Mozilla's pdf.js (js/vendor/pdfjs, Apache-2.0), loaded only when a statement is picked, so the app
// itself never waits for it. Everything stays on the device.

let lib = null;
async function load(base) {
  if (lib) return lib;
  const url = new URL('./vendor/pdfjs/pdf.min.mjs', base);
  lib = await import(url.href);
  lib.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', base).href;
  return lib;
}

// `data` is the file's bytes (an ArrayBuffer or Uint8Array). Returns [{ items: [{ str, x, y, w }] }].
export async function pdfPages(data, { base = import.meta.url, pdfjs = null } = {}) {
  const pdf = pdfjs ?? await load(base);
  const task = pdf.getDocument({ data: data instanceof Uint8Array ? data : new Uint8Array(data), isEvalSupported: false });
  const doc = await task.promise;
  try {
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      pages.push({ items: content.items.filter((i) => typeof i.str === 'string').map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5], w: i.width })) });
      page.cleanup();
    }
    return pages;
  } finally {
    await task.destroy();
  }
}
