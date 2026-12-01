'use strict';
(() => {
const $ = id => document.getElementById(id);
const say = t => { $('s').textContent = t; console.log('crate: ' + t); };
// The installed app is its cache, crate-app-<v> (v.json's version): every file under app/<path>,
// each saying the blob it came from (X-Crate-Blob), the app's page put last, so a cache that has
// its page is complete. Nothing else is kept about it.
const APP = 'crate-app-';
const PAGE = 'index.html';
const BLOB = 'X-Crate-Blob';
// The installed version: `want`'s cache if it is complete, else the first complete one.
async function installed(want) {
  let first = null;
  for (const k of await caches.keys()) {
    if (!k.startsWith(APP)) continue;
    const v = k.slice(APP.length);
    const page = await (await caches.open(k)).match('app/' + PAGE);
    if (!page || !page.headers.get(BLOB)) continue;
    if (v === want) return v;
    first = first || v;
  }
  return first;
}
async function fetchBlob(name) {
  const r = await fetch('b/' + name + '.bin', { cache: 'no-store' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return new Uint8Array(await r.arrayBuffer());
}
// Throws when the index cannot be fetched (network, server mid-publish).
async function readIndex(meta) {
  return JSON.parse(new TextDecoder().decode(await fetchBlob(meta.i)));
}
function retryLater(msg) {
  say(msg);
  const b = document.createElement('button');
  b.textContent = 'Retry';
  b.onclick = () => location.reload();
  $('ui').appendChild(b);
}
function open() {
  location.replace('app/' + PAGE + location.search);
}
async function install(meta, index, have) {
  const name = APP + meta.v;
  await caches.delete(name);
  const cache = await caches.open(name);
  // Files whose blob is unchanged since the installed version are copied from its cache: an
  // update downloads only what changed.
  const old = have ? await caches.open(APP + have) : null;
  const kept = new Map();
  for (const f of index) {
    const r = old && await old.match('app/' + f.p);
    if (r && r.headers.get(BLOB) === f.b) kept.set(f.p, r);
  }
  // A gzip twin (f.z) downloads instead of the file where the browser can inflate it.
  const gz = typeof DecompressionStream === 'function';
  const fetchTotal = index.reduce((a, f) => a + (kept.has(f.p) ? 0 : (gz && f.z ? f.zn : f.n)), 0);
  const verb = old ? 'Updating ' : 'Installing ';
  let bytes = 0;
  async function inflate(z) {
    return new Uint8Array(await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  }
  async function put(f) {
    const req = new Request('app/' + f.p);
    const r = kept.get(f.p);
    if (r) {
      await cache.put(req, r);
      return;
    }
    let plain = null;
    if (gz && f.z) {
      try {
        plain = await inflate(await fetchBlob(f.z));
        if (plain.length !== f.n) plain = null;
        else bytes += f.zn;
      } catch (e) { plain = null; }
    }
    if (!plain) {
      plain = await fetchBlob(f.b);
      bytes += f.n;
    }
    await cache.put(req, new Response(plain, { headers: { 'Content-Type': f.t, [BLOB]: f.b } }));
    say(verb + Math.min(100, Math.floor(100 * bytes / Math.max(1, fetchTotal))) + '%');
  }
  const page = index.find(f => f.p === PAGE);
  if (!page) throw new Error('the index has no ' + PAGE);
  const rest = index.filter(f => f !== page);
  let next = 0;
  async function worker() {
    while (next < rest.length) await put(rest[next++]);
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  // The page last: from here on this cache is the installed app.
  await put(page);
  for (const k of await caches.keys()) if (k.startsWith(APP) && k !== name) await caches.delete(k);
}
async function main() {
  console.log('crate: start');
  if ('serviceWorker' in navigator) {
    try { await navigator.serviceWorker.register('sw.js'); await Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(r, 3000))]); } catch (e) { console.log('crate: sw ' + e); }
  }
  console.log('crate: sw done');
  if (navigator.storage && navigator.storage.persist) { navigator.storage.persist().catch(() => {}); }
  console.log('crate: persist done');
  let meta = null;
  try { const r = await fetch('v.json?n=' + Date.now(), { cache: 'no-store' }); if (r.ok) meta = await r.json(); } catch (e) {}
  console.log('crate: meta ' + (meta ? meta.v : 'none'));
  const have = await installed(meta && meta.v);
  console.log('crate: have ' + have);
  if (have && (!meta || meta.v === have)) { open(); return; }
  if (!meta) { say('Offline. Open once while online to install.'); return; }
  const index = await readIndex(meta);
  say('Installing...');
  try { await install(meta, index, have); } catch (e) {
    if (have) { open(); return; }
    retryLater('Install failed (' + e.message + ').');
    return;
  }
  open();
}
main().catch(e => {
  installed(null).catch(() => null).then(have => {
    if (have) open();
    else retryLater('Could not download (' + e.message + ').');
  });
});
})();
