/**
 * Provider Bridge & Pack Orchestrator for All-in-One-Nuvio Stremio Addon
 *
 * Bridges all 9 standalone providers (`providers/*.js`), performs a single shared
 * TMDB metadata lookup per request to conserve Cloudflare Workers subrequests,
 * defines Free-tier-safe packs (each strictly under 50 subrequests/invocation),
 * and converts Nuvio stream outputs into Stremio Addon stream objects.
 */

if (typeof globalThis !== 'undefined' && typeof globalThis.global === 'undefined') {
  globalThis.global = globalThis;
}

var castle = require('../../providers/castle.js');
var net77 = require('../../providers/net77.js');
var bingr = require('../../providers/bingr.js');
var moviebox = require('../../providers/moviebox.js');
var anifam = require('../../providers/anifam.js');
var rivestream = require('../../providers/rivestream.js');
var streamrip = require('../../providers/streamrip.js');
var vidbox = require('../../providers/vidbox.js');
var histream = require('../../providers/histream.js');

var TMDB_DIRECT_URL = 'https://api.themoviedb.org/3';
var TMDB_PROXY_URL = 'https://db.wecollege.net/3';
var TMDB_API_KEY = '439c478a771f35c05022f9feabcca01c';
var DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
var PER_PROVIDER_TIMEOUT_MS = 22000;

var PROVIDER_REGISTRY = {
  histream: {
    id: 'histream',
    label: '🍿 HiStream Direct & Hindi',
    shortName: '🍿 HiStream',
    desc: 'Direct R2 MKV/MP4 + Hindi, Dual Audio & Bigg Boss/Indian catalog',
    estFetches: 22,
    hasCatalog: true,
    fn: histream.getStreams
  },
  castle: {
    id: 'castle',
    label: '🏰 Castle VIP',
    shortName: '🏰 Castle',
    desc: 'Fast Bollywood, Hollywood & Hindi dubbed HLS/MP4',
    estFetches: 5,
    fn: castle.getStreams
  },
  bingr: {
    id: 'bingr',
    label: '⚡ Bingr Multi-Source',
    shortName: '⚡ Bingr',
    desc: 'Vidbolt, Punkflix, Flikhub & Filmu multi-audio streams',
    estFetches: 7,
    fn: bingr.getStreams
  },
  net77: {
    id: 'net77',
    label: '🌐 NetMirror Net77',
    shortName: '🌐 Net77',
    desc: 'Netflix, Prime Video & JioHotstar multi-OTT adaptive HLS',
    estFetches: 8,
    fn: net77.getStreams
  },
  streamrip: {
    id: 'streamrip',
    label: '📦 Streamrip Direct',
    shortName: '📦 Streamrip',
    desc: 'Direct Cloudflare R2 & Drive 4K/1080p MKV playback & download',
    estFetches: 17,
    fn: streamrip.getStreams
  },
  anifam: {
    id: 'anifam',
    label: '⛩️ AniFam Anime',
    shortName: '⛩️ AniFam',
    desc: 'Direct Anime HLS (Japanese Sub & English Dub)',
    estFetches: 22,
    fn: anifam.getStreams
  },
  moviebox: {
    id: 'moviebox',
    label: '🎬 MovieBox',
    shortName: '🎬 MovieBox',
    desc: 'High-speed MP4/DASH 4K & Hindi/Tamil/Telugu downloads',
    estFetches: 26,
    fn: moviebox.getStreams
  },
  vidbox: {
    id: 'vidbox',
    label: '🎥 Vidbox Multi-Source',
    shortName: '🎥 Vidbox',
    desc: 'vidbox.ac multi-audio HLS + direct MKV/MP4 downloads',
    estFetches: 35,
    fn: vidbox.getStreams
  },
  rivestream: {
    id: 'rivestream',
    label: '🌊 RiveStream Multi',
    shortName: '🌊 RiveStream',
    desc: 'Multi-server adaptive HLS & MP4 with Hindi & English audio',
    estFetches: 42,
    fn: rivestream.getStreams
  }
};

var PROVIDER_ORDER = ['histream', 'castle', 'bingr', 'net77', 'streamrip', 'moviebox', 'anifam', 'vidbox', 'rivestream'];

var RECOMMENDED_PACKS = [
  {
    key: 'histream',
    title: 'Pack 1: HiStream Direct & Indian Catalog',
    subtitle: 'Hindi/Dual R2 MKV + Bigg Boss, JioHotstar, MX Player Search',
    providers: ['histream']
  },
  {
    key: 'castle,net77,bingr,streamrip',
    title: 'Pack 2: Fast Core & R2 Direct (4 Providers)',
    subtitle: 'Castle + Net77 OTT + Bingr + Streamrip R2 4K/1080p',
    providers: ['castle', 'net77', 'bingr', 'streamrip']
  },
  {
    key: 'moviebox',
    title: 'Pack 3: MovieBox 4K & Hindi Downloads',
    subtitle: 'High-speed MovieBox multi-audio MP4 & DASH downloads',
    providers: ['moviebox']
  },
  {
    key: 'anifam',
    title: 'Pack 4: AniFam Direct Anime',
    subtitle: 'Anime series & movies (Japanese Sub & English Dub)',
    providers: ['anifam']
  },
  {
    key: 'vidbox',
    title: 'Pack 5: Vidbox Multi-Source',
    subtitle: 'Vidbox multi-audio HLS & direct MKV downloads',
    providers: ['vidbox']
  },
  {
    key: 'rivestream',
    title: 'Pack 6: RiveStream Multi',
    subtitle: 'RiveStream multi-server HLS & MP4 fallback streams',
    providers: ['rivestream']
  }
];

var DEFAULT_PACK_KEY = 'histream,castle,bingr';

function parsePackParam(packParam) {
  var raw = String(packParam || '').trim().toLowerCase();
  if (!raw || raw === 'default') raw = DEFAULT_PACK_KEY;
  if (raw === 'all') return PROVIDER_ORDER.slice();

  var tokens = raw.split(/[,+\s]+/).filter(Boolean);
  var out = [];
  var seen = {};
  for (var i = 0; i < tokens.length; i++) {
    var id = tokens[i];
    if (PROVIDER_REGISTRY[id] && !seen[id]) {
      seen[id] = true;
      out.push(id);
    }
  }
  return out.length ? out : ['histream', 'castle', 'bingr'];
}

function estimateSubrequests(providerIds) {
  var sum = 0;
  for (var i = 0; i < providerIds.length; i++) {
    var p = PROVIDER_REGISTRY[providerIds[i]];
    if (p) sum += p.estFetches;
  }
  return sum;
}

function withTimeout(promise, ms, label) {
  var timer;
  return Promise.race([
    promise,
    new Promise(function (resolve) {
      timer = setTimeout(function () {
        resolve([]);
      }, ms);
    })
  ]).then(function (val) {
    clearTimeout(timer);
    return Array.isArray(val) ? val : [];
  }, function () {
    clearTimeout(timer);
    return [];
  });
}

async function fetchTmdbJsonSequenced(path) {
  var sep = path.indexOf('?') === -1 ? '?' : '&';
  var directUrl = TMDB_DIRECT_URL + path + sep + 'api_key=' + TMDB_API_KEY + '&language=en-US';
  var proxyUrl = TMDB_PROXY_URL + path + sep + 'language=en-US';
  var hdrs = { 'User-Agent': DEFAULT_UA, 'Accept': 'application/json' };

  var urls = [directUrl, proxyUrl];
  for (var i = 0; i < urls.length; i++) {
    try {
      var res = await Promise.race([
        fetch(urls[i], { headers: hdrs }),
        new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout')); }, 4500); })
      ]);
      if (res && res.ok) return await res.json();
    } catch (e) {}
  }
  return null;
}

async function resolveSharedTmdbContext(rawBaseId, stremioType) {
  var str = String(rawBaseId || '').trim().replace(/^(?:tmdb|imdb|series|movie):/i, '');
  var tmdbType = (stremioType === 'movie') ? 'movie' : 'tv';
  var numericId = /^\d+$/.test(str) ? str : '';
  var imdbId = /^tt\d+$/i.test(str) ? str : '';
  var title = '';
  var originalTitle = '';
  var year = '';
  var origLang = '';
  var totalSeasons = '';
  var isAnime = false;

  if (imdbId) {
    var findJson = await fetchTmdbJsonSequenced('/find/' + encodeURIComponent(imdbId) + '?external_source=imdb_id');
    if (findJson) {
      var hits = tmdbType === 'movie' ? (findJson.movie_results || []) : (findJson.tv_results || []);
      if (!hits.length) hits = (findJson.movie_results || []).concat(findJson.tv_results || []);
      if (hits[0] && hits[0].id) {
        numericId = String(hits[0].id);
        title = hits[0].title || hits[0].name || '';
        originalTitle = hits[0].original_title || hits[0].original_name || '';
        var rel0 = hits[0].release_date || hits[0].first_air_date || '';
        if (rel0) year = rel0.slice(0, 4);
        if (hits[0].original_language) origLang = hits[0].original_language;
      }
    }
  }

  if (numericId && (!title || !year || !origLang || !imdbId)) {
    var meta = await fetchTmdbJsonSequenced('/' + tmdbType + '/' + numericId + '?append_to_response=external_ids');
    if (meta) {
      title = title || meta.title || meta.name || meta.original_title || meta.original_name || '';
      originalTitle = originalTitle || meta.original_title || meta.original_name || '';
      var rel = meta.release_date || meta.first_air_date || '';
      if (!year && rel) year = rel.slice(0, 4);
      if (!origLang && meta.original_language) origLang = meta.original_language;
      if (!imdbId && meta.external_ids && meta.external_ids.imdb_id) imdbId = meta.external_ids.imdb_id;
      if (!imdbId && meta.imdb_id) imdbId = meta.imdb_id;
      if (meta.number_of_seasons) totalSeasons = String(meta.number_of_seasons);
      if (Array.isArray(meta.genres)) {
        isAnime = origLang === 'ja' || meta.genres.some(function (g) {
          return g && (g.id === 16 || String(g.name || '').toLowerCase() === 'animation');
        });
      }
    }
  }

  return {
    idForProviders: numericId || str,
    extraArgs: {
      title: title,
      name: title,
      originalTitle: originalTitle,
      original_title: originalTitle,
      year: year,
      releaseDate: year,
      originalLanguage: origLang,
      original_language: origLang,
      imdbId: imdbId,
      imdb_id: imdbId,
      totalSeasons: totalSeasons,
      resolvedTmdbId: numericId,
      isAnime: isAnime
    }
  };
}

function normalizeStremioSubtitles(subs) {
  if (!Array.isArray(subs) || !subs.length) return undefined;
  var out = [];
  var seen = {};
  for (var i = 0; i < subs.length && out.length < 8; i++) {
    var s = subs[i];
    if (!s || !s.url || !/^https?:\/\//i.test(s.url) || seen[s.url]) continue;
    // Skip subtitles requiring private custom referers Stremio subtitle parser doesn't pass
    if (s.headers && (s.headers.Referer || s.headers.Origin || s.headers.Cookie)) continue;
    seen[s.url] = true;
    var rawLang = String(s.lang || s.language || s.name || 'eng').trim().toLowerCase();
    var code = rawLang.slice(0, 3);
    if (rawLang.indexOf('en') === 0 || rawLang === 'english') code = 'eng';
    else if (rawLang.indexOf('hi') === 0 || rawLang === 'hindi') code = 'hin';
    else if (rawLang.indexOf('ta') === 0 || rawLang === 'tamil') code = 'tam';
    else if (rawLang.indexOf('te') === 0 || rawLang === 'telugu') code = 'tel';
    else if (rawLang.indexOf('ja') === 0 || rawLang === 'japanese') code = 'jpn';
    out.push({
      id: 'sub-' + (out.length + 1),
      url: s.url,
      lang: code || 'eng'
    });
  }
  return out.length ? out : undefined;
}

function toStremioStream(providerId, raw) {
  if (!raw || !raw.url || !/^https?:\/\//i.test(raw.url)) return null;
  var pMeta = PROVIDER_REGISTRY[providerId];
  var shortName = pMeta ? pMeta.shortName : providerId;
  var qual = raw.quality ? String(raw.quality) : 'HD';
  var fmt = raw.format || raw.type || '';
  var fmtTag = fmt ? (' • ' + String(fmt).toUpperCase()) : '';

  var nameLine = shortName + '\n' + qual + fmtTag;
  var titleText = raw.name || raw.title || shortName;
  if (raw.download && titleText.indexOf('Download') === -1) {
    titleText += '\n📥 Direct Play & Download';
  }

  var streamObj = {
    name: nameLine,
    title: titleText,
    url: raw.url
  };

  var subs = normalizeStremioSubtitles(raw.subtitles);
  if (subs) streamObj.subtitles = subs;

  var hints = {
    bingeGroup: 'nuvio-' + providerId + '-' + qual.toLowerCase().replace(/[^a-z0-9]+/g, '')
  };
  if (raw.behaviorHints && raw.behaviorHints.filename) {
    hints.filename = raw.behaviorHints.filename;
  }

  if (raw.headers && typeof raw.headers === 'object') {
    var reqHeaders = {};
    var keys = Object.keys(raw.headers);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (raw.headers[k]) reqHeaders[k] = String(raw.headers[k]);
    }
    if (Object.keys(reqHeaders).length > 0) {
      hints.notWebReady = true;
      hints.proxyHeaders = { request: reqHeaders };
    }
  }

  streamObj.behaviorHints = hints;
  return streamObj;
}

async function runProvidersForStremio(providerIds, rawId, stremioType) {
  var parts = String(rawId || '').trim().split(':');
  var isTmdbPrefix = /^tmdb$/i.test(parts[0]);
  var baseId = isTmdbPrefix ? (parts[1] || '') : (parts[0] || '');
  var season = isTmdbPrefix ? (parts[2] ? parseInt(parts[2], 10) : 1) : (parts[1] ? parseInt(parts[1], 10) : 1);
  var episode = isTmdbPrefix ? (parts[3] ? parseInt(parts[3], 10) : 1) : (parts[2] ? parseInt(parts[2], 10) : 1);
  var mediaType = (stremioType === 'movie') ? 'movie' : 'tv';

  var ctx = await resolveSharedTmdbContext(baseId, stremioType);
  var targetId = ctx.idForProviders || baseId;

  var results = await Promise.all(providerIds.map(function (pid) {
    var entry = PROVIDER_REGISTRY[pid];
    if (!entry || typeof entry.fn !== 'function') return Promise.resolve([]);
    var perArgs = pid === 'vidbox'
      ? Object.assign({}, ctx.extraArgs, { maxScrapers: 7, maxCandidates: 9 })
      : ctx.extraArgs;
    return withTimeout(
      Promise.resolve().then(function () {
        return entry.fn(targetId, mediaType, season, episode, perArgs);
      }),
      PER_PROVIDER_TIMEOUT_MS,
      pid
    ).then(function (list) {
      return list.map(function (s) { return toStremioStream(pid, s); }).filter(Boolean);
    });
  }));

  var merged = [];
  var seenUrl = {};
  for (var i = 0; i < results.length; i++) {
    var list = results[i];
    for (var j = 0; j < list.length; j++) {
      if (!seenUrl[list[j].url]) {
        seenUrl[list[j].url] = true;
        merged.push(list[j]);
      }
    }
  }
  return merged;
}

module.exports = {
  PROVIDER_REGISTRY: PROVIDER_REGISTRY,
  PROVIDER_ORDER: PROVIDER_ORDER,
  RECOMMENDED_PACKS: RECOMMENDED_PACKS,
  DEFAULT_PACK_KEY: DEFAULT_PACK_KEY,
  parsePackParam: parsePackParam,
  estimateSubrequests: estimateSubrequests,
  toStremioStream: toStremioStream,
  runProvidersForStremio: runProvidersForStremio
};
