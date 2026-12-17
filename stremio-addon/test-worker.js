/**
 * Local & Live Verification Suite for All-in-One-Nuvio Stremio Addon (Cloudflare Worker)
 *
 * Tests:
 * 1. Offline Worker Shim Verification (simulates wrangler.toml [alias] for crypto & crypto-js)
 * 2. Offline Manifest, Subrequest Budget, Configurator HTML, CORS & Routing Verification
 * 3. Live HiStream Indian/Bigg Boss Catalog + Meta + Direct Stream + Image Proxy
 * 4. Live Stream Resolution across all 5 Free-Worker-Safe Packs (all 9 providers)
 *    while measuring actual external fetch() subrequest counts per invocation!
 *
 * Pass `--offline` to skip network checks during CI/sandbox validation.
 */

const Module = require('module');
const path = require('path');

// Simulate Cloudflare Workers [alias] BEFORE loading router/providers:
// Forces castle.js to use ./src/shims/crypto.js and moviebox.js to use ./src/shims/empty.js
const origLoad = Module._load;
const cryptoShimPath = path.resolve(__dirname, 'src/shims/crypto.js');
const emptyShimPath = path.resolve(__dirname, 'src/shims/empty.js');
Module._load = function (request, parent, isMain) {
  if (request === 'crypto' && parent && parent.filename && parent.filename.indexOf(path.sep + 'providers' + path.sep) >= 0) {
    return origLoad.call(this, cryptoShimPath, parent, isMain);
  }
  if (request === 'crypto-js') {
    return origLoad.call(this, emptyShimPath, parent, isMain);
  }
  return origLoad.apply(this, arguments);
};

// Track subrequests cleanly across each live test call
const origFetch = globalThis.fetch;
let currentFetchCount = 0;
globalThis.fetch = function (url, opts) {
  currentFetchCount++;
  return origFetch(url, opts);
};

const router = require('./src/router.js');
const pMod = require('./src/providers.js');

function assert(cond, msg) {
  if (!cond) throw new Error('Assertion failed: ' + msg);
}

async function reqJson(pathname) {
  currentFetchCount = 0;
  const t0 = Date.now();
  const res = await router.handleRequest(new Request('https://addon.example.workers.dev' + pathname));
  const json = await res.json();
  return {
    status: res.status,
    cors: res.headers.get('access-control-allow-origin'),
    json: json,
    fetches: currentFetchCount,
    ms: Date.now() - t0
  };
}

async function runTests() {
  const offlineOnly = process.argv.indexOf('--offline') >= 0;

  console.log('=== 1. Offline Worker Shims, Configurator UI, CORS & Manifests ===');
  const preflight = await router.handleRequest(new Request('https://addon.example.workers.dev/manifest.json', { method: 'OPTIONS' }));
  assert(preflight.status === 204 && preflight.headers.get('access-control-allow-origin') === '*', 'OPTIONS CORS preflight');

  const home = await router.handleRequest(new Request('https://addon.example.workers.dev/'));
  const html = await home.text();
  assert(home.status === 200 && html.indexOf('All-in-One-Nuvio Stremio Addon') >= 0, 'Configurator HTML 200');
  pMod.PROVIDER_ORDER.forEach((id) => {
    assert(html.indexOf(id) >= 0, 'UI contains provider ' + id);
  });
  console.log('✅ Configurator UI & CORS OPTIONS passed (all 9 providers rendered)');

  const rootManifest = await reqJson('/manifest.json');
  assert(rootManifest.status === 200 && rootManifest.json.version === '2.1.0', 'Root manifest ok');
  assert(rootManifest.json.catalogs.length === 2, 'Root manifest includes HiStream catalogs');

  const allManifest = await reqJson('/p/all/manifest.json');
  assert(allManifest.json.name.indexOf('All 9 Providers') >= 0, '/p/all manifest includes all 9 providers');

  for (const pack of pMod.RECOMMENDED_PACKS) {
    const pm = await reqJson('/p/' + pack.key + '/manifest.json');
    assert(pm.status === 200 && pm.cors === '*', 'Pack manifest ok: ' + pack.key);
    const est = pMod.estimateSubrequests(pack.providers);
    assert(est <= 50, 'Pack ' + pack.key + ' exceeds 50 est subrequests: ' + est);
    console.log(`✅ Manifest OK [${pack.key}] -> ${pm.json.name} (est=${est}/50 fetches)`);
  }

  if (offlineOnly) {
    console.log('🏁 Offline Worker validation PASSED!');
    return;
  }

  console.log('\n=== 2. Live HiStream Catalog, Bigg Boss Search, Meta, Direct Stream & Image Proxy ===');
  const browseCat = await reqJson('/p/histream/catalog/series/histream-indian.json');
  assert(browseCat.status === 200 && Array.isArray(browseCat.json.metas) && browseCat.json.metas.length > 0, 'HiStream Indian browse catalog populated');
  console.log(`✅ Browse Indian Catalog: ${browseCat.json.metas.length} series (${browseCat.fetches} fetches, ${browseCat.ms}ms) | top="${browseCat.json.metas[0].name}"`);

  const searchBB = await reqJson('/p/histream/catalog/series/histream-indian/search=Bigg%20Boss.json');
  assert(searchBB.status === 200 && searchBB.json.metas.length > 0, 'HiStream Bigg Boss search populated');
  console.log(`✅ Search "Bigg Boss": ${searchBB.json.metas.length} items (${searchBB.fetches} fetches, ${searchBB.ms}ms) | top="${searchBB.json.metas[0].name}" (${searchBB.json.metas[0].id})`);

  const proxiedPoster = searchBB.json.metas.find((m) => m.poster && m.poster.indexOf('/img?src=') >= 0);
  if (proxiedPoster) {
    const imgUrl = new URL(proxiedPoster.poster);
    const imgRes = await router.handleRequest(new Request('https://addon.example.workers.dev' + imgUrl.pathname + imgUrl.search));
    assert(imgRes.status === 200 && (imgRes.headers.get('content-type') || '').indexOf('image/') === 0, 'Poster proxy image/');
    console.log(`✅ Poster Image Proxy OK (${imgRes.headers.get('content-type')})`);
  }

  // Pick a Bigg Boss entry (prefer S20 or first result) and load Meta + Stream directly via histream: ID
  const bbEntry = searchBB.json.metas.find((m) => /S20/i.test(m.name)) || searchBB.json.metas[0];
  const bbMeta = await reqJson('/p/histream/meta/series/' + encodeURIComponent(bbEntry.id) + '.json');
  assert(bbMeta.status === 200 && bbMeta.json.meta && Array.isArray(bbMeta.json.meta.videos) && bbMeta.json.meta.videos.length > 0, 'Bigg Boss meta & videos populated');
  console.log(`✅ Meta for "${bbMeta.json.meta.name}": ${bbMeta.json.meta.videos.length} episodes (${bbMeta.fetches} fetches, ${bbMeta.ms}ms)`);

  const firstEpId = bbMeta.json.meta.videos[0].id;
  const bbStream = await reqJson('/p/histream/stream/series/' + encodeURIComponent(firstEpId) + '.json');
  assert(bbStream.status === 200 && bbStream.json.streams.length > 0, 'Direct histream: ID episode playable streams');
  console.log(`✅ Direct HiStream Stream (${firstEpId}): ${bbStream.json.streams.length} streams (${bbStream.fetches} fetches, ${bbStream.ms}ms) | top="${bbStream.json.streams[0].title.split('\n')[0]}"`);

  console.log('\n=== 3. Live 6-Pack Stream Tests (All 9 Providers via IMDb IDs + Subrequest Budget Check) ===');
  const livePackCases = [
    { key: 'histream', path: '/p/histream/stream/movie/tt0816692.json', label: 'Pack 1 (HiStream • Interstellar)' },
    { key: 'castle,net77,bingr,streamrip', path: '/p/castle,net77,bingr,streamrip/stream/movie/tt0816692.json', label: 'Pack 2 (Castle+Net77+Bingr+Streamrip • Interstellar)' },
    { key: 'moviebox', path: '/p/moviebox/stream/series/tt0388629%3A1%3A1.json', label: 'Pack 3 (MovieBox • One Piece S01E01)' },
    { key: 'anifam', path: '/p/anifam/stream/series/tt0388629%3A1%3A1.json', label: 'Pack 4 (AniFam • One Piece S01E01)' },
    { key: 'vidbox', path: '/p/vidbox/stream/movie/tt0816692.json', label: 'Pack 5 (Vidbox • Interstellar)' },
    { key: 'rivestream', path: '/p/rivestream/stream/movie/tt0816692.json', label: 'Pack 6 (RiveStream • Interstellar)' }
  ];

  let anyIssue = false;
  for (const c of livePackCases) {
    const out = await reqJson(c.path);
    const streams = out.json.streams || [];
    const withinFreeLimit = out.fetches <= 50;
    const ok = out.status === 200 && streams.length > 0 && withinFreeLimit;
    if (!ok) anyIssue = true;
    console.log(
      `${ok ? '✅' : '❌'} ${c.label}: ${streams.length} streams | actual_fetches=${out.fetches}/50 ${withinFreeLimit ? '(CF Free Safe)' : '(OVER 50!)'} | ${out.ms}ms`
    );
    if (streams.length > 0) {
      console.log(`   Sample: ${streams[0].name.replace(/\n/g, ' ')} | ${streams[0].url.slice(0, 75)}`);
    }
  }

  if (anyIssue) {
    process.exitCode = 1;
    console.log('❌ WORKER_LIVE_TESTS_HAD_ISSUES');
  } else {
    console.log('\n🏁 ALL WORKER STREMIO ADDON TESTS PASSED!');
  }
}

runTests().catch((err) => {
  console.error('❌ Test error:', err);
  process.exit(1);
});
