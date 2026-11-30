'use strict';
(() => {
const $ = id => document.getElementById(id);
const say = t => { $('s').textContent = t; console.log('crate: ' + t); };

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
async function install(meta, index) {
  const name = 'crate-app-' + meta.v;
  await caches.delete(name);
  const cache = await caches.open(name);
  // Files whose blob is unchanged since the installed version are copied from its cache:
  // an update downloads only what changed.
  const haveV = localStorage.getItem('crate:v');
  let prev = {};
  try { prev = JSON.parse(localStorage.getItem('crate:index') || '{}'); } catch (e) {}
  const old = haveV && haveV !== meta.v && await caches.has('crate-app-' + haveV) ? await caches.open('crate-app-' + haveV) : null;
  // A gzip twin (f.z) downloads instead of the file where the browser can inflate it.
  const gz = typeof DecompressionStream === 'function';
  const fetchTotal = index.reduce((a, f) => a + (old && prev[f.p] === f.b ? 0 : (gz && f.z ? f.zn : f.n)), 0);
  const verb = old ? 'Updating ' : 'Installing ';
  let bytes = 0;
  let next = 0;
  async function inflate(z) {
    return new Uint8Array(await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  }
  async function worker() {
    while (next < index.length) {
      const f = index[next++];
      const req = new Request('app/' + f.p);
      if (old && prev[f.p] === f.b) {
        const r = await old.match(req);
        if (r) { await cache.put(req, r); continue; }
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
      await cache.put(req, new Response(plain, { headers: { 'Content-Type': f.t } }));
      say(verb + Math.min(100, Math.floor(100 * bytes / Math.max(1, fetchTotal))) + '%');
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  for (const k of await caches.keys()) if (k.startsWith('crate-app-') && k !== name) await caches.delete(k);
  const map = {};
  for (const f of index) map[f.p] = f.b;
  localStorage.setItem('crate:index', JSON.stringify(map));
  localStorage.setItem('crate:v', meta.v);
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
  const have = localStorage.getItem('crate:v');
  const haveCache = have ? await caches.has('crate-app-' + have) : false;
  if (haveCache && (!meta || meta.v === have)) { location.replace('app/index.html' + location.search); return; }
  if (!meta) { say(haveCache ? '' : 'Offline. Open once while online to install.'); return; }
  console.log('crate: have ' + have + ' ' + haveCache);
  const index = await readIndex(meta);
  say('Installing...');
  try { await install(meta, index); } catch (e) {
    if (haveCache) { location.replace('app/index.html' + location.search); return; }
    retryLater('Install failed (' + e.message + ').');
    return;
  }
  location.replace('app/index.html' + location.search);
}
main().catch(e => {
  const have = localStorage.getItem('crate:v');
  (have ? caches.has('crate-app-' + have) : Promise.resolve(false)).then(ok => {
    if (ok) location.replace('app/index.html' + location.search);
    else retryLater('Could not download (' + e.message + ').');
  });
});
})();
