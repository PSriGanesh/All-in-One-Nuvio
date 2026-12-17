/**
 * Stremio Addon HTTP Router (Cloudflare Worker & Node Compatible)
 */

var pMod = require('./providers.js');
var hsCat = require('./histreamCatalog.js');
var uiMod = require('./ui.js');

var CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': '*'
};

function jsonResponse(payload, status, cacheMaxAge) {
  var hdrs = Object.assign({
    'Content-Type': 'application/json; charset=utf-8'
  }, CORS_HEADERS);
  if (cacheMaxAge > 0) {
    hdrs['Cache-Control'] = 'public, max-age=' + cacheMaxAge;
  } else {
    hdrs['Cache-Control'] = 'no-store';
  }
  return new Response(JSON.stringify(payload), { status: status || 200, headers: hdrs });
}

function htmlResponse(html) {
  return new Response(html, {
    status: 200,
    headers: Object.assign({
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store'
    }, CORS_HEADERS)
  });
}

function buildManifest(providerIds, packRaw) {
  var includeCatalog = providerIds.indexOf('histream') >= 0;
  var est = pMod.estimateSubrequests(providerIds);
  var namesList = providerIds.map(function (id) {
    var p = pMod.PROVIDER_REGISTRY[id];
    return p ? p.shortName.replace(/^[^\w\s]+\s*/, '') : id;
  });

  var suffix = providerIds.length === pMod.PROVIDER_ORDER.length
    ? 'All 9 Providers'
    : namesList.join(' + ');

  var idSuffix = (packRaw || providerIds.join(',')).replace(/[^a-z0-9_-]+/gi, '.').slice(0, 40);

  var resources = ['stream'];
  var catalogs = [];
  if (includeCatalog) {
    resources = ['catalog', 'meta', 'stream'];
    catalogs = [
      {
        type: 'series',
        id: 'histream-indian',
        name: 'HiStream Indian & OTT',
        extra: [{ name: 'search', isRequired: false }, { name: 'skip', isRequired: false }]
      },
      {
        type: 'movie',
        id: 'histream-movies',
        name: 'HiStream Bollywood & Dual',
        extra: [{ name: 'search', isRequired: false }, { name: 'skip', isRequired: false }]
      }
    ];
  }

  return {
    id: 'community.allinonenuvio.' + idSuffix,
    version: '2.1.0',
    name: 'Nuvio • ' + suffix,
    description: 'All-in-One-Nuvio Stremio Addon (' + namesList.join(', ') + ') [~' + est + ' fetch budget]',
    logo: 'https://img.icons8.com/color/256/cinema-.png',
    types: ['movie', 'series', 'anime'],
    resources: resources,
    catalogs: catalogs,
    idPrefixes: includeCatalog ? ['tt', 'tmdb', 'histream'] : ['tt', 'tmdb'],
    behaviorHints: {
      configurable: true,
      configurationRequired: false
    }
  };
}

function parseExtraString(rawExtra) {
  var out = {};
  if (!rawExtra) return out;
  var parts = String(rawExtra).split('&');
  for (var i = 0; i < parts.length; i++) {
    var eq = parts[i].indexOf('=');
    if (eq > 0) {
      var k = decodeURIComponent(parts[i].slice(0, eq));
      var v = decodeURIComponent(parts[i].slice(eq + 1));
      out[k] = v;
    }
  }
  return out;
}

function normalizePathname(rawPathname) {
  // Support optional /p/<pack> prefix before standard Stremio routes
  var packParam = '';
  var subPath = rawPathname || '/';
  var m = subPath.match(/^\/p\/([^/]+)(\/.*)?$/);
  if (m) {
    packParam = decodeURIComponent(m[1]);
    subPath = m[2] || '/';
  }
  return { packParam: packParam, subPath: subPath };
}

async function handleRequest(request) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  var url = new URL(request.url);
  var origin = url.origin;
  var parsed = normalizePathname(url.pathname);
  var providerIds = pMod.parsePackParam(parsed.packParam);
  var subPath = parsed.subPath;

  if (subPath === '/' || subPath === '/configure' || subPath === '/configure/') {
    return htmlResponse(uiMod.renderConfigureHtml(origin, parsed.packParam ? providerIds : null));
  }

  if (subPath === '/img') {
    var rawSrc = url.searchParams.get('src') || '';
    return hsCat.proxyHiStreamImage(rawSrc);
  }

  if (subPath === '/manifest.json') {
    return jsonResponse(buildManifest(providerIds, parsed.packParam), 200, 1800);
  }

  // /catalog/:type/:id.json or /catalog/:type/:id/:extra.json
  var catMatch = subPath.match(/^\/catalog\/([^/]+)\/([^/]+?)(?:\/([^/]+))?\.json$/);
  if (catMatch) {
    var catType = decodeURIComponent(catMatch[1]);
    var catId = decodeURIComponent(catMatch[2]);
    var extraObj = parseExtraString(catMatch[3] || '');
    if (catId === 'histream-indian' || catId === 'histream-movies') {
      var catRes = await hsCat.getHiStreamCatalog(catType, catId, extraObj, origin);
      return jsonResponse(catRes, 200, extraObj.search ? 300 : 900);
    }
    return jsonResponse({ metas: [] }, 200, 300);
  }

  // /meta/:type/:id.json
  var metaMatch = subPath.match(/^\/meta\/([^/]+)\/([^/]+)\.json$/);
  if (metaMatch) {
    var metaType = decodeURIComponent(metaMatch[1]);
    var metaId = decodeURIComponent(metaMatch[2]);
    if (/^histream:/i.test(metaId)) {
      var metaRes = await hsCat.getHiStreamMeta(metaId, metaType, origin);
      return jsonResponse(metaRes, 200, 1800);
    }
    return jsonResponse({ meta: null }, 200, 300);
  }

  // /stream/:type/:id.json
  var streamMatch = subPath.match(/^\/stream\/([^/]+)\/([^/]+)\.json$/);
  if (streamMatch) {
    var stType = decodeURIComponent(streamMatch[1]);
    var stId = decodeURIComponent(streamMatch[2]);

    if (/^histream:/i.test(stId)) {
      var rawDirect = await hsCat.getHiStreamDirectStreams(stId, stType);
      var directStreams = rawDirect.map(function (s) { return pMod.toStremioStream('histream', s); }).filter(Boolean);
      return jsonResponse({ streams: directStreams }, 200, 300);
    }

    var streams = await pMod.runProvidersForStremio(providerIds, stId, stType);
    return jsonResponse({ streams: streams }, 200, 300);
  }

  return jsonResponse({ error: 'Not found', configure: origin + '/configure' }, 404, 0);
}

module.exports = {
  handleRequest: handleRequest,
  buildManifest: buildManifest
};
