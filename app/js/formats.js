// Upload formats beyond what the browser decodes natively:
//  - HEIC/HEIF (iPhone): Safari decodes it; elsewhere it's converted to JPEG with heic2any (libheif).
//  - PDF: each page is rendered to a JPEG frame with pdf.js (contact sheets, exported proofs).
// Everything runs in the browser; the libraries load from the CDN only when such a file shows up.
// Capture time and camera for HEIC are read with exifr, since the conversion drops metadata.

const HEIC2ANY = 'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js';
const EXIFR = 'https://cdn.jsdelivr.net/npm/exifr@7.1.3/dist/full.umd.js';
const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.min.mjs';
const PDFJS_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.worker.min.mjs';

export const ACCEPT = 'image/*,.heic,.heif,.pdf,application/pdf';
export const MAX_PDF_PAGES = 40;

export const isHeic = (f) => /image\/hei[cf]/i.test(f.type) || /\.hei[cf]$/i.test(f.name);
export const isPdf = (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
export const isSupported = (f) => /^image\//.test(f.type) || isPdf(f) || /\.(jpe?g|png|webp|gif|bmp|avif|hei[cf])$/i.test(f.name);

const loaded = {};
function loadScript(src, globalName) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  return (loaded[src] ||= new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src; el.async = true; el.crossOrigin = 'anonymous';
    el.onload = () => (window[globalName] ? resolve(window[globalName]) : reject(new Error(`${globalName} failed to load`)));
    el.onerror = () => { delete loaded[src]; reject(new Error(`Couldn't load ${globalName}`)); };
    document.head.appendChild(el);
  }));
}

async function canDecode(blob) {
  try { const b = await createImageBitmap(blob); b.close?.(); return true; } catch (e) { return false; }
}

// exifr output -> the shape exif.js produces for JPEGs
async function heicExif(file) {
  try {
    const exifr = await loadScript(EXIFR, 'exifr');
    const x = await exifr.parse(file, { gps: true, pick: ['DateTimeOriginal', 'CreateDate', 'Make', 'Model', 'FocalLength', 'FNumber', 'ISO', 'ExposureTime', 'latitude', 'longitude'] });
    if (!x) return {};
    const d = x.DateTimeOriginal || x.CreateDate;
    return {
      time: d instanceof Date && !Number.isNaN(+d) ? +d : undefined,
      make: x.Make, model: x.Model, focal: x.FocalLength, fnum: x.FNumber, iso: x.ISO, shutter: x.ExposureTime,
      lat: x.latitude, lon: x.longitude,
    };
  } catch (e) { return {}; }
}

async function heicToJpeg(file) {
  if (await canDecode(file)) return file; // Safari: native
  const heic2any = await loadScript(HEIC2ANY, 'heic2any');
  const out = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.92 });
  return Array.isArray(out) ? out[0] : out; // bursts / live photos: first frame
}

async function pdfPages(file, onPage) {
  const pdfjs = await import(PDFJS);
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
  const n = Math.min(doc.numPages, MAX_PDF_PAGES);
  const base = file.name.replace(/\.pdf$/i, '');
  const out = [];
  for (let i = 1; i <= n; i++) {
    onPage?.(i, n);
    const page = await doc.getPage(i);
    const v1 = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(4, 2000 / Math.max(v1.width, v1.height)) });
    const c = document.createElement('canvas');
    c.width = Math.round(viewport.width); c.height = Math.round(viewport.height);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    // 'print' intent: pdf.js paces on-screen rendering with requestAnimationFrame, which browsers
    // pause in background tabs, so a PDF dropped and left to load would stall until refocused
    await page.render({ canvasContext: ctx, viewport, intent: 'print' }).promise;
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
    out.push({ blob, name: `${base}-p${String(i).padStart(2, '0')}.jpg`, exif: {}, source: { kind: 'pdf', file: file.name, page: i, pages: doc.numPages } });
    page.cleanup();
  }
  await doc.destroy();
  return { frames: out, skipped: doc.numPages - n };
}

// One uploaded file -> one or more frames ready for ingest (blob the browser can decode).
export async function expandFile(file, onProgress) {
  if (isPdf(file)) return pdfPages(file, (i, n) => onProgress?.(`${file.name} · ${i}/${n}`));
  if (isHeic(file)) {
    onProgress?.(file.name);
    const [blob, exif] = await Promise.all([heicToJpeg(file), heicExif(file)]);
    return { frames: [{ blob, name: file.name, exif, source: { kind: 'heic' } }], skipped: 0 };
  }
  return { frames: [{ blob: file, name: file.name }], skipped: 0 };
}
