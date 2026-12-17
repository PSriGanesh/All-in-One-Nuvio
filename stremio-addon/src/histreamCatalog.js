/**
 * HiStream Catalog, Meta & Direct Stream Resolver for Stremio Addon
 *
 * Powers browsing & searching Indian/Hindi shows (e.g. Bigg Boss S13-S20, Bigg Boss OTT,
 * JioHotstar, MX Player, K-Drama, Bollywood & Hollywood) directly from HiStream without
 * requiring TMDB episode coverage, and resolves direct Cloudflare R2 MKV/MP4 playback URLs.
 */

var HISTREAM_BASE = 'https://histream.lol';
var HISTREAM_REFERER = 'https://histream.app/';
var DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
var SESSION_TTL_MS = 12 * 60 * 60 * 1000;

var BLOCKED_OPTS = { ten: true, pixel: true };
var PREFERRED_OPTS = ['fsl2', 'fsl', 'server1', 'gdirect'];

var cachedCookie = '';
var cachedAt = 0;
var inflightSession = null;

function fetchWithTimeout(url, options, timeoutMs) {
  var ms = timeoutMs || 8000;
  var timer;
  var timeoutPromise = new Promise(function (_, reject) {
    timer = setTimeout(function () {
      reject(new Error('Request timeout (' + ms + 'ms)'));
    }, ms);
  });
  return Promise.race([
    fetch(url, options || {}),
    timeoutPromise
  ]).then(function (res) {
    clearTimeout(timer);
    return res;
  }, function (err) {
    clearTimeout(timer);
    throw err;
  });
}

function extractCookie(headers) {
  if (!headers) return '';
  var list = [];
  try {
    if (typeof headers.getSetCookie === 'function') {
      var raw = headers.getSetCookie();
      if (Array.isArray(raw)) list = raw;
    }
  } catch (e) {}
  if (!list.length && typeof headers.get === 'function') {
    var single = headers.get('set-cookie');
    if (single) list = [single];
  }
  for (var i = 0; i < list.length; i++) {
    var m = String(list[i] || '').match(/hs_pass=([^;,\s]+)/);
    if (m && m[1]) return 'hs_pass=' + m[1];
  }
  return '';
}

async function ensureSession(force) {
  var now = Date.now();
  if (!force && cachedCookie && (now - cachedAt) < SESSION_TTL_MS) return cachedCookie;
  if (!force && inflightSession) return inflightSession;

  inflightSession = (async function () {
    try {
      var res = await fetchWithTimeout(HISTREAM_BASE + '/enter', {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': DEFAULT_UA,
          'Referer': HISTREAM_REFERER,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
        }
      }, 8000);
      var ck = extractCookie(res && res.headers);
      if (ck) {
        cachedCookie = ck;
        cachedAt = Date.now();
      }
      return cachedCookie;
    } catch (e) {
      return cachedCookie;
    } finally {
      inflightSession = null;
    }
  })();

  return inflightSession;
}

async function fetchHiStreamJson(path, allowRetry) {
  try {
    var ck = await ensureSession(false);
    var hdrs = {
      'User-Agent': DEFAULT_UA,
      'Accept': 'application/json, text/plain, */*',
      'Referer': HISTREAM_BASE + '/'
    };
    if (ck) hdrs.Cookie = ck;

    var res = await fetchWithTimeout(HISTREAM_BASE + path, { headers: hdrs }, 8500);
    if ((res.status === 401 || res.status === 403 || res.status === 302) && allowRetry !== false) {
      ck = await ensureSession(true);
      if (ck) hdrs.Cookie = ck;
      res = await fetchWithTimeout(HISTREAM_BASE + path, { headers: hdrs }, 8500);
    }
    if (!res || !res.ok) return null;

    var txt = String(await res.text() || '').trim();
    if (!txt || txt.charAt(0) === '<') {
      if (allowRetry !== false) {
        ck = await ensureSession(true);
        if (ck) hdrs.Cookie = ck;
        var retry = await fetchWithTimeout(HISTREAM_BASE + path, { headers: hdrs }, 8500);
        if (!retry || !retry.ok) return null;
        txt = String(await retry.text() || '').trim();
        if (!txt || txt.charAt(0) === '<') return null;
      } else {
        return null;
      }
    }
    return JSON.parse(txt);
  } catch (e) {
    return null;
  }
}

function resolvePosterUrl(rawPoster, origin) {
  if (!rawPoster) return undefined;
  var p = String(rawPoster).trim();
  if (/^https?:\/\//i.test(p)) return p;
  if (p.charAt(0) === '/') {
    return (origin || '') + '/img?src=' + encodeURIComponent(p);
  }
  return undefined;
}

function toMetaPreview(item, targetType, origin) {
  var label = item.title || 'Unknown Title';
  if (item.season && String(item.season).trim()) {
    label += ' (S' + String(item.season).trim() + ')';
  }
  if (item.latest && String(item.latest).trim()) {
    label += ' [' + String(item.latest).trim() + ']';
  }
  return {
    id: 'histream:' + item.id,
    type: targetType === 'movie' ? 'movie' : 'series',
    name: label,
    poster: resolvePosterUrl(item.poster, origin),
    posterShape: 'poster',
    releaseInfo: item.year ? String(item.year) : undefined,
    description: item.full || undefined
  };
}

async function getHiStreamCatalog(type, catalogId, extra, origin) {
  extra = extra || {};
  var targetKind = type === 'movie' ? 'movie' : 'series';
  var skip = extra.skip ? parseInt(extra.skip, 10) : 0;
  if (!isFinite(skip) || skip < 0) skip = 0;

  if (extra.search && String(extra.search).trim()) {
    var page = Math.floor(skip / 20) + 1;
    var sJson = await fetchHiStreamJson(
      '/sapi/search?q=' + encodeURIComponent(String(extra.search).trim()) + '&page=' + page,
      true
    );
    var hits = (sJson && Array.isArray(sJson.items)) ? sJson.items : [];
    var filtered = hits.filter(function (it) {
      if (!it || !it.id) return false;
      var k = String(it.kind || '').toLowerCase();
      if (targetKind === 'movie') return k === 'movie';
      return k === 'series' || k === 'tv' || !k;
    });
    if (!filtered.length) filtered = hits.filter(function (it) { return it && it.id; });
    return {
      metas: filtered.map(function (it) { return toMetaPreview(it, targetKind, origin); })
    };
  }

  var homeJson = await fetchHiStreamJson('/sapi/home', true);
  var rows = (homeJson && Array.isArray(homeJson.rows)) ? homeJson.rows : [];
  var seen = {};
  var list = [];

  for (var r = 0; r < rows.length; r++) {
    var row = rows[r];
    if (!row || !Array.isArray(row.items)) continue;
    for (var i = 0; i < row.items.length; i++) {
      var item = row.items[i];
      if (!item || !item.id || seen[item.id]) continue;
      var k = String(item.kind || '').toLowerCase();
      var matches = targetKind === 'movie' ? (k === 'movie') : (k === 'series' || k === 'tv');
      if (!matches) continue;
      seen[item.id] = true;
      list.push(toMetaPreview(item, targetKind, origin));
    }
  }

  return {
    metas: list.slice(skip, skip + 30)
  };
}

function parseGroupSeasonNumber(group) {
  if (group && group.season !== null && group.season !== undefined && group.season !== '') {
    var n = parseInt(String(group.season).replace(/\D+/g, ''), 10);
    if (isFinite(n) && n > 0) return n;
  }
  var hm = String((group && group.head) || '').match(/\b(?:Season|S)\s*0*(\d+)\b/i);
  if (hm) return parseInt(hm[1], 10);
  return 1;
}

async function getHiStreamMeta(rawId, type, origin) {
  var id = String(rawId || '').replace(/^histream:/i, '').split(':')[0];
  if (!id) return { meta: null };

  var tJson = await fetchHiStreamJson('/sapi/t?c=' + encodeURIComponent(id), true);
  if (!tJson) return { meta: null };

  var targetType = (tJson.kind === 'movie' || type === 'movie') ? 'movie' : 'series';
  var shots = Array.isArray(tJson.shots) ? tJson.shots : [];
  var poster = resolvePosterUrl(tJson.poster || shots[0], origin);
  var background = resolvePosterUrl(shots[1] || shots[0], origin);

  var metaObj = {
    id: 'histream:' + id,
    type: targetType,
    name: tJson.title || 'HiStream Title',
    poster: poster,
    background: background,
    releaseInfo: tJson.year ? String(tJson.year) : undefined,
    description: tJson.plot || tJson.full || undefined,
    imdb_id: /^tt\d+$/i.test(String(tJson.imdb || '')) ? String(tJson.imdb) : undefined
  };

  if (targetType === 'series' && Array.isArray(tJson.groups) && tJson.groups.length) {
    // Pick one representative group per distinct season to stay lightweight in subrequests
    var seasonReps = {};
    for (var i = 0; i < tJson.groups.length; i++) {
      var g = tJson.groups[i];
      if (!g || !g.k) continue;
      var sNum = parseGroupSeasonNumber(g);
      if (!seasonReps[sNum]) seasonReps[sNum] = g;
    }

    var seasonKeys = Object.keys(seasonReps).map(Number).sort(function (a, b) { return a - b; }).slice(0, 6);
    var groupResults = await Promise.allSettled(seasonKeys.map(function (sNum) {
      var rep = seasonReps[sNum];
      return fetchHiStreamJson('/sapi/g?k=' + encodeURIComponent(rep.k), true).then(function (gJson) {
        return { season: sNum, gJson: gJson };
      });
    }));

    var videos = [];
    for (var k = 0; k < groupResults.length; k++) {
      if (groupResults[k].status !== 'fulfilled' || !groupResults[k].value.gJson) continue;
      var entry = groupResults[k].value;
      var epItems = Array.isArray(entry.gJson.items) ? entry.gJson.items : [];
      for (var e = 0; e < epItems.length; e++) {
        var epObj = epItems[e];
        if (!epObj) continue;
        var epNum = parseInt(String(epObj.ep || '').replace(/\D+/g, ''), 10);
        if (!isFinite(epNum) || epNum <= 0) epNum = e + 1;
        videos.push({
          id: 'histream:' + id + ':' + entry.season + ':' + epNum,
          title: 'Episode ' + epNum,
          season: entry.season,
          episode: epNum,
          released: tJson.year ? (tJson.year + '-01-01T00:00:00.000Z') : '2024-01-01T00:00:00.000Z'
        });
      }
    }
    videos.sort(function (a, b) {
      return a.season !== b.season ? a.season - b.season : a.episode - b.episode;
    });
    metaObj.videos = videos;
  }

  return { meta: metaObj };
}

function formatBytes(bytes) {
  var n = Number(bytes);
  if (!n || !isFinite(n) || n <= 0) return null;
  if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
  return Math.round(n / 1048576) + ' MB';
}

function orderOptions(options) {
  if (!Array.isArray(options)) return [];
  return options
    .filter(function (o) {
      return o && (o.ks || o.k) && !BLOCKED_OPTS[String(o.id || '').toLowerCase()];
    })
    .map(function (o) {
      var id = String(o.id || '').toLowerCase();
      var idx = PREFERRED_OPTS.indexOf(id);
      var prio = idx >= 0 ? (100 - idx * 15) : (o.kind === 'direct' ? 60 : 10);
      return { opt: o, key: o.ks || o.k, id: id, prio: prio };
    })
    .sort(function (a, b) { return b.prio - a.prio; });
}

async function probeMediaRange(url, fileHint) {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  try {
    var res = await fetchWithTimeout(url, {
      method: 'GET',
      headers: {
        'User-Agent': DEFAULT_UA,
        'Accept-Encoding': 'identity',
        'Range': 'bytes=0-63'
      }
    }, 6000);
    if (!res || (res.status !== 200 && res.status !== 206)) return null;
    var ct = String(res.headers && res.headers.get ? res.headers.get('content-type') : '').toLowerCase();
    if (ct.indexOf('text/html') >= 0 || ct.indexOf('application/json') >= 0 || ct.indexOf('text/plain') >= 0) return null;

    var ext = /\.mkv(?:$|\?)/i.test(url) || /\.mkv$/i.test(String(fileHint || '')) ? 'mkv' : 'mp4';
    var totalBytes = null;
    var cr = res.headers && res.headers.get ? (res.headers.get('content-range') || '') : '';
    var tm = cr.match(/\/(\d+)$/);
    if (tm) totalBytes = Number(tm[1]);

    if (typeof res.arrayBuffer === 'function') {
      var buf = await res.arrayBuffer();
      if (!buf || buf.byteLength < 8) return null;
      var b = new Uint8Array(buf);
      if (b[0] === 0x3c && (b[1] === 0x21 || b[1] === 0x68 || b[1] === 0x48 || b[1] === 0x3f)) return null;
      if (b[0] === 0x7b || b[0] === 0x5b) return null;
      if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) ext = 'mkv';
      else if (b.length >= 8 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) ext = 'mp4';
    }
    return {
      url: url,
      ext: ext,
      totalBytes: totalBytes,
      isR2: /r2\.cloudflarestorage\.com/i.test(url)
    };
  } catch (e) {
    return null;
  }
}

async function getHiStreamDirectStreams(rawId, type, season, episode) {
  var parts = String(rawId || '').replace(/^histream:/i, '').split(':');
  var candId = parts[0];
  var reqSeason = parts[1] ? parseInt(parts[1], 10) : (season ? parseInt(season, 10) : 1);
  var reqEp = parts[2] ? parseInt(parts[2], 10) : (episode ? parseInt(episode, 10) : 1);
  if (!candId) return [];

  var tJson = await fetchHiStreamJson('/sapi/t?c=' + encodeURIComponent(candId), true);
  if (!tJson || !Array.isArray(tJson.groups)) return [];

  var isMovie = (type === 'movie' || tJson.kind === 'movie');
  var groups = tJson.groups.filter(function (g) {
    if (!g || !g.k) return false;
    if (isMovie) return true;
    return parseGroupSeasonNumber(g) === reqSeason;
  });
  if (!groups.length && !isMovie) groups = tJson.groups.slice(0, 4);
  groups = groups.slice(0, 4);

  var settled = await Promise.all(groups.map(async function (g) {
    var gJson = await fetchHiStreamJson('/sapi/g?k=' + encodeURIComponent(g.k), true);
    if (!gJson || !Array.isArray(gJson.items) || !gJson.items.length) return null;

    var epEntry = null;
    if (isMovie) {
      epEntry = gJson.items[0];
    } else {
      for (var i = 0; i < gJson.items.length; i++) {
        var epVal = parseInt(String(gJson.items[i].ep || '').replace(/\D+/g, ''), 10);
        if (isFinite(epVal) && epVal === reqEp) {
          epEntry = gJson.items[i];
          break;
        }
      }
      if (!epEntry && gJson.items.length === 1 && gJson.items[0].ep === null && reqEp === 1) {
        epEntry = gJson.items[0];
      }
    }
    if (!epEntry || !Array.isArray(epEntry.hosts) || !epEntry.hosts.length) return null;

    var hosts = epEntry.hosts.filter(function (h) { return h && h.k; }).sort(function (a, b) {
      return (a.id === 'vcloud' ? -1 : 0) - (b.id === 'vcloud' ? -1 : 0);
    });

    for (var h = 0; h < hosts.length; h++) {
      var dl = await fetchHiStreamJson('/sapi/dl?k=' + encodeURIComponent(hosts[h].k), true);
      if (!dl || dl.error || !Array.isArray(dl.options)) continue;
      var opts = orderOptions(dl.options);
      for (var o = 0; o < opts.length; o++) {
        var go = await fetchHiStreamJson('/sapi/go?k=' + encodeURIComponent(opts[o].key) + '&m=u', true);
        if (!go || !go.url) continue;
        var probed = await probeMediaRange(go.url, dl.file);
        if (!probed) continue;
        var sz = formatBytes(probed.totalBytes) || dl.size || g.size || '';
        var qual = g.quality || 'HD';
        var hostTag = probed.isR2 ? 'R2 Direct' : opts[o].id.toUpperCase();
        var titleText = 'HiStream | ' + hostTag + ' \u2022 ' + (g.head || tJson.title) + ' (' + qual + (sz ? (' - ' + sz) : '') + ')';
        return {
          name: titleText,
          title: titleText,
          url: probed.url,
          quality: qual,
          size: sz || null,
          type: probed.ext,
          format: probed.ext,
          provider: 'HiStream',
          language: 'Hindi / Multi',
          download: true,
          downloadUrl: probed.url,
          behaviorHints: dl.file ? { filename: dl.file } : undefined
        };
      }
    }
    return null;
  }));

  return settled.filter(Boolean);
}

async function proxyHiStreamImage(rawPath) {
  var path = String(rawPath || '').trim();
  if (path.indexOf('/sapi/img/') !== 0) {
    return new Response('Invalid image path', { status: 400 });
  }
  var ck = await ensureSession(false);
  var hdrs = {
    'User-Agent': DEFAULT_UA,
    'Referer': HISTREAM_BASE + '/',
    'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
  };
  if (ck) hdrs.Cookie = ck;

  var upstream = await fetchWithTimeout(HISTREAM_BASE + path, { headers: hdrs }, 8000);
  if ((upstream.status === 401 || upstream.status === 403) && ck) {
    ck = await ensureSession(true);
    if (ck) hdrs.Cookie = ck;
    upstream = await fetchWithTimeout(HISTREAM_BASE + path, { headers: hdrs }, 8000);
  }
  if (!upstream || !upstream.ok) {
    return new Response('Image unavailable', { status: upstream ? upstream.status : 502 });
  }
  var outHeaders = new Headers();
  outHeaders.set('Content-Type', upstream.headers.get('content-type') || 'image/jpeg');
  outHeaders.set('Cache-Control', 'public, max-age=86400');
  outHeaders.set('Access-Control-Allow-Origin', '*');
  return new Response(upstream.body, { status: 200, headers: outHeaders });
}

module.exports = {
  getHiStreamCatalog: getHiStreamCatalog,
  getHiStreamMeta: getHiStreamMeta,
  getHiStreamDirectStreams: getHiStreamDirectStreams,
  proxyHiStreamImage: proxyHiStreamImage
};
