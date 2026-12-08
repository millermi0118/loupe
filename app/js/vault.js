// Keeps the style profile between visits, so past edits are uploaded once.
//  - Signed in with Google (Supabase): the user's own rows and private thumbnail folder,
//    protected by Row Level Security. Follows them to every device.
//  - Inside the published Claude artifact: the viewer's private space in the artifact database.
//  - Otherwise (guests): this browser's IndexedDB.
// Only a small thumbnail (320px) and the measurements are stored, never the original file.
// Each backend also keeps the creator's stated preferences ("Your aesthetic").

export const MAX_REFS = 150;
const FEAT_KEYS = ['meanL', 'stdL', 'meanA', 'stdA', 'meanB', 'stdB', 'chroma', 'colorfulness', 'clutter', 'skinFrac', 'comp', 'aspect', 'centroid', 'q', 'palette'];
const round = (v) => (Array.isArray(v) ? v.map(round) : typeof v === 'number' ? +v.toFixed(4) : v);
const roundObj = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v && typeof v === 'object' && !Array.isArray(v) ? roundObj(v) : round(v)]));

export function serializeRef(r) {
  const feat = {};
  for (const k of FEAT_KEYS) feat[k] = round(r.feat[k]);
  feat.emb = Array.from(r.feat.emb, (v) => +v.toFixed(4));
  return {
    id: r.id, name: r.name, addedAt: r.addedAt || Date.now(), thumb: r.small,
    feat, skin: r.skin ? Object.fromEntries(Object.entries(r.skin).map(([k, v]) => [k, round(v)])) : null,
    faceChecked: !!r.faceChecked,
    shape: r.shape ? roundObj(r.shape) : null, // face proportions, for Match my proportions
    shapeChecked: !!r.shapeChecked,
  };
}

function dataUrlBlob(url) {
  const [head, b64] = url.split(',');
  const bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: head.slice(5, head.indexOf(';')) || 'image/jpeg' });
}

export function hydrateRef(d) {
  return {
    ...d, feat: { ...d.feat, emb: Float32Array.from(d.feat.emb) },
    small: d.thumb, url: d.thumb, thumb: dataUrlBlob(d.thumb), stored: true,
  };
}

/* ---- account database ---- */

function dbBackend(db, uid) {
  const root = `data/users/${uid}`;
  const refs = db.collection(`${root}/profile/refs`);
  const taste = db.doc(`${root}/taste`);
  const stated = db.doc(`${root}/stated`);
  let tasteChain = Promise.resolve(), pendingTaste = null;
  return {
    kind: 'account',
    async loadStated() { const s = await stated.get(); return s.exists ? s.data() : null; },
    saveStated: (v) => stated.set(v).catch(() => {}),
    async loadRefs() { return (await refs.limit(MAX_REFS).get()).docs.map((d) => d.data()); },
    putRef: (r) => refs.doc(r.id).set(r),
    delRef: (id) => refs.doc(id).delete(),
    async clear() { for (const d of (await refs.limit(MAX_REFS).get()).docs) await refs.doc(d.id).delete(); },
    async loadTaste() { const s = await taste.get(); return s.exists ? s.data() : null; },
    // one write at a time to the taste doc; rapid answers collapse into the latest
    saveTaste(v) {
      const first = !pendingTaste;
      pendingTaste = v;
      if (first) tasteChain = tasteChain.then(() => { const x = pendingTaste; pendingTaste = null; return taste.set(x); }).catch(() => {});
      return tasteChain;
    },
  };
}

/* ---- this browser ---- */

function idbBackend() {
  return new Promise((resolve) => {
    let req;
    try { req = indexedDB.open('loupe', 1); } catch (e) { resolve(null); return; }
    req.onupgradeneeded = () => {
      req.result.createObjectStore('refs', { keyPath: 'id' });
      req.result.createObjectStore('kv');
    };
    req.onerror = () => resolve(null);
    req.onsuccess = () => {
      const idb = req.result;
      const run = (store, mode, fn) => new Promise((res, rej) => {
        const tx = idb.transaction(store, mode), r = fn(tx.objectStore(store));
        tx.oncomplete = () => res(r?.result);
        tx.onerror = () => rej(tx.error);
      });
      resolve({
        kind: 'browser',
        loadRefs: () => run('refs', 'readonly', (s) => s.getAll()),
        putRef: (r) => run('refs', 'readwrite', (s) => s.put(r)),
        delRef: (id) => run('refs', 'readwrite', (s) => s.delete(id)),
        clear: () => run('refs', 'readwrite', (s) => s.clear()),
        loadTaste: () => run('kv', 'readonly', (s) => s.get('taste')),
        saveTaste: (v) => run('kv', 'readwrite', (s) => s.put(v, 'taste')).catch(() => {}),
        loadStated: () => run('kv', 'readonly', (s) => s.get('stated')),
        saveStated: (v) => run('kv', 'readwrite', (s) => s.put(v, 'stated')).catch(() => {}),
      });
    };
  });
}

/* ---- Supabase account (signed in with Google) ---- */

const BUCKET = 'reference-thumbs';
const blobToDataUrl = (b) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(b); });

export function cloudBackend(sb, uid) {
  const must = ({ data, error }) => { if (error) throw Object.assign(new Error(error.message), { code: error.code }); return data; };
  const thumbPath = (id) => `${uid}/${id}.jpg`;
  // one preferences write at a time; rapid changes collapse into the latest
  const queue = (field) => {
    let chain = Promise.resolve(), pending = null;
    return (v) => {
      const first = pending === null;
      pending = v;
      if (first) chain = chain.then(async () => { const x = pending; pending = null; must(await sb.from('style_preferences').upsert({ user_id: uid, [field]: x }, { onConflict: 'user_id' })); }).catch(() => {});
      return chain;
    };
  };
  const prefs = async () => must(await sb.from('style_preferences').select('explicit, taste').eq('user_id', uid).maybeSingle()) || {};
  return {
    kind: 'cloud',
    async loadRefs() {
      const rows = must(await sb.from('reference_photos').select('*').eq('user_id', uid).order('added_at').limit(MAX_REFS));
      const paths = rows.map((r) => r.thumb_path).filter(Boolean);
      const signed = paths.length ? must(await sb.storage.from(BUCKET).createSignedUrls(paths, 600)) : [];
      const urlOf = new Map(signed.filter((x) => x.signedUrl).map((x) => [x.path, x.signedUrl]));
      const out = [];
      await Promise.all(rows.map(async (r) => {
        const url = urlOf.get(r.thumb_path);
        if (!url) return; // thumbnail missing: skip rather than show a broken profile entry
        try {
          const thumb = await blobToDataUrl(await (await fetch(url)).blob());
          out.push({ id: r.id, name: r.name, addedAt: Date.parse(r.added_at), thumb, feat: r.feat, skin: r.skin, faceChecked: r.face_checked, shape: r.shape, shapeChecked: r.shape_checked });
        } catch (e) { /* skip unreadable thumbnail */ }
      }));
      return out.sort((a, b) => a.addedAt - b.addedAt);
    },
    async putRef(r) {
      if (!r.thumb) throw new Error('missing thumbnail');
      must(await sb.storage.from(BUCKET).upload(thumbPath(r.id), dataUrlBlob(r.thumb), { upsert: true, contentType: 'image/jpeg' }));
      must(await sb.from('reference_photos').upsert({
        user_id: uid, id: r.id, name: r.name, added_at: new Date(r.addedAt || Date.now()).toISOString(),
        feat: r.feat, skin: r.skin, shape: r.shape, face_checked: !!r.faceChecked, shape_checked: !!r.shapeChecked, thumb_path: thumbPath(r.id),
      }, { onConflict: 'user_id,id' }));
    },
    async delRef(id) {
      must(await sb.from('reference_photos').delete().eq('user_id', uid).eq('id', id));
      await sb.storage.from(BUCKET).remove([thumbPath(id)]);
    },
    async clear() {
      const rows = must(await sb.from('reference_photos').select('id').eq('user_id', uid));
      must(await sb.from('reference_photos').delete().eq('user_id', uid));
      if (rows.length) await sb.storage.from(BUCKET).remove(rows.map((r) => thumbPath(r.id)));
    },
    async loadTaste() { const p = await prefs(); return p.taste && Object.keys(p.taste).length ? p.taste : null; },
    saveTaste: queue('taste'),
    async loadStated() { const p = await prefs(); return p.explicit && Object.keys(p.explicit).length ? p.explicit : null; },
    saveStated: queue('explicit'),
    async addFeedback(rows) { must(await sb.from('selection_feedback').insert(rows)); },
  };
}

export async function openVault(capability) {
  const [db, user] = await Promise.all([capability('db'), capability('user')]);
  let uid = null;
  try { uid = db && user ? await user.id() : null; } catch (e) { uid = null; }
  if (db && uid) return dbBackend(db, uid);
  return (await idbBackend()) || null;
}
