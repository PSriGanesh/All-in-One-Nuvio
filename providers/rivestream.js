/**
 * RiveStream Provider Plugin for Nuvio / Universal Streaming Architecture
 *
 * Queries RiveStream's direct scraper API (https://scrapper.rivestream.app)
 * with OkHttp-safe bounded concurrency across verified direct providers
 * (Fortress, Electra, Ridge, Citadel, Astron, Armis, Kismet, Ionis, AsiaCloud, Arcturus),
 * unwraps cors.corsflix.net targets with automatic live proxy fallback, rejects broken
 * 404/fake-PNG/HTML upstreams before returning to ExoPlayer, aggregates RezeSubs &
 * provider VTT subtitles with required Origin/Referer headers, and sanitizes IDs &
 * headers for NuvioMobile Android QuickJS + OkHttp compatibility.
 */

var SCRAPPER_BASE_URL = 'https://scrapper.rivestream.app';
var RIVE_REFERER = 'https://www.rivestream.app/';
var RIVE_ORIGIN = 'https://www.rivestream.app';
var REZESUBS_BASE_URL = 'https://rezesubs.com';
var TMDB_PROXY_URL = 'https://db.wecollege.net/3';
var TMDB_DIRECT_URL = 'https://api.themoviedb.org/3';
var TMDB_API_KEY = '439c478a771f35c05022f9feabcca01c';

var DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
var RIVE_API_HEADERS = {
    'User-Agent': DEFAULT_UA,
    'Accept': 'application/json',
    'Origin': RIVE_ORIGIN,
    'Referer': RIVE_REFERER
};
var REZE_SUB_HEADERS = {
    'User-Agent': DEFAULT_UA,
    'Origin': RIVE_ORIGIN,
    'Referer': RIVE_REFERER
};

// Fast, ExoPlayer-compatible providers ordered by reliability.
var CURATED_PROVIDERS = [
    'fortress',
    'electra',
    'ridge',
    'citadel',
    'astron',
    'armis',
    'kismet',
    'ionis',
    'asiacloud',
    'arcturus'
];

// Known dead (403/502/empty), hanging (15s+), or ExoPlayer-incompatible (fake PNG TS) providers.
var SKIPPED_PROVIDERS = {
    'faye': true,
    'primetime': true,
    'horizon': true,
    'primevids': true,
    'auris': true,
    'pulse': true,
    'bellatrix': true,
    'lumen': true,
    'riona': true,
    'rune': true
};

var HIGH_RELIABILITY_PROVIDERS = {
    'fortress': true,
    'electra': true,
    'ridge': true,
    'citadel': true,
    'astron': true
};

// Hosts whose TLS/anti-bot check rejects direct client requests and require Rive proxy.
var PROXY_REQUIRED_HOST_RE = /minochinos\.com/i;

var MAX_SUBTITLES_PER_STREAM = 8;
var API_CONCURRENCY = 4;
var VALIDATE_CONCURRENCY = 5;

var LANGUAGE_MAP = {
    'en': { name: 'English', tag: 'ENG', code: 'en' },
    'eng': { name: 'English', tag: 'ENG', code: 'en' },
    'english': { name: 'English', tag: 'ENG', code: 'en' },
    'hi': { name: 'Hindi', tag: 'HIN', code: 'hi' },
    'hin': { name: 'Hindi', tag: 'HIN', code: 'hi' },
    'hindi': { name: 'Hindi', tag: 'HIN', code: 'hi' },
    'ja': { name: 'Japanese', tag: 'JPN', code: 'ja' },
    'jpn': { name: 'Japanese', tag: 'JPN', code: 'ja' },
    'japanese': { name: 'Japanese', tag: 'JPN', code: 'ja' },
    'ta': { name: 'Tamil', tag: 'TAM', code: 'ta' },
    'tam': { name: 'Tamil', tag: 'TAM', code: 'ta' },
    'tamil': { name: 'Tamil', tag: 'TAM', code: 'ta' },
    'te': { name: 'Telugu', tag: 'TEL', code: 'te' },
    'tel': { name: 'Telugu', tag: 'TEL', code: 'te' },
    'telugu': { name: 'Telugu', tag: 'TEL', code: 'te' },
    'ml': { name: 'Malayalam', tag: 'MAL', code: 'ml' },
    'malayalam': { name: 'Malayalam', tag: 'MAL', code: 'ml' },
    'kn': { name: 'Kannada', tag: 'KAN', code: 'kn' },
    'kannada': { name: 'Kannada', tag: 'KAN', code: 'kn' },
    'ko': { name: 'Korean', tag: 'KOR', code: 'ko' },
    'kor': { name: 'Korean', tag: 'KOR', code: 'ko' },
    'korean': { name: 'Korean', tag: 'KOR', code: 'ko' },
    'es': { name: 'Spanish', tag: 'SPA', code: 'es' },
    'spa': { name: 'Spanish', tag: 'SPA', code: 'es' },
    'spanish': { name: 'Spanish', tag: 'SPA', code: 'es' },
    'fr': { name: 'French', tag: 'FRA', code: 'fr' },
    'fra': { name: 'French', tag: 'FRA', code: 'fr' },
    'french': { name: 'French', tag: 'FRA', code: 'fr' },
    'de': { name: 'German', tag: 'GER', code: 'de' },
    'ger': { name: 'German', tag: 'GER', code: 'de' },
    'german': { name: 'German', tag: 'GER', code: 'de' },
    'it': { name: 'Italian', tag: 'ITA', code: 'it' },
    'ita': { name: 'Italian', tag: 'ITA', code: 'it' },
    'italian': { name: 'Italian', tag: 'ITA', code: 'it' },
    'pt': { name: 'Portuguese', tag: 'POR', code: 'pt' },
    'por': { name: 'Portuguese', tag: 'POR', code: 'pt' },
    'portuguese': { name: 'Portuguese', tag: 'POR', code: 'pt' },
    'ru': { name: 'Russian', tag: 'RUS', code: 'ru' },
    'rus': { name: 'Russian', tag: 'RUS', code: 'ru' },
    'russian': { name: 'Russian', tag: 'RUS', code: 'ru' },
    'ar': { name: 'Arabic', tag: 'ARA', code: 'ar' },
    'ara': { name: 'Arabic', tag: 'ARA', code: 'ar' },
    'arabic': { name: 'Arabic', tag: 'ARA', code: 'ar' },
    'id': { name: 'Indonesian', tag: 'IND', code: 'id' },
    'indonesian': { name: 'Indonesian', tag: 'IND', code: 'id' },
    'zh': { name: 'Chinese', tag: 'CHI', code: 'zh' },
    'chi': { name: 'Chinese', tag: 'CHI', code: 'zh' },
    'chinese': { name: 'Chinese', tag: 'CHI', code: 'zh' },
    'multi': { name: 'Multi', tag: 'MULTI', code: 'multi' }
};

function sanitizeInputId(rawId) {
    var s = String(rawId || '').trim();
    if (!s) return '';
    s = s.replace(/^(?:tmdb|imdb|series|movie):/i, '');
    s = s.replace(/^(tt\d+|\d+):\d+:\d+$/i, '$1');
    return s;
}

function getLanguageInfo(code) {
    if (!code) return { name: 'English', tag: 'ENG', code: 'en' };
    var lower = String(code).toLowerCase().trim().replace(/[_-]+.*$/, '');
    if (LANGUAGE_MAP[lower]) return LANGUAGE_MAP[lower];
    var fullLower = String(code).toLowerCase().trim();
    if (LANGUAGE_MAP[fullLower]) return LANGUAGE_MAP[fullLower];
    return {
        name: fullLower.charAt(0).toUpperCase() + fullLower.slice(1),
        tag: fullLower.slice(0, 3).toUpperCase(),
        code: fullLower.slice(0, 2)
    };
}

function fetchWithTimeout(url, options, timeoutMs) {
    var ms = timeoutMs || 5500;
    var timer;
    var timeoutPromise = new Promise(function(_, reject) {
        timer = setTimeout(function() {
            reject(new Error('Request timeout (' + ms + 'ms)'));
        }, ms);
    });
    return Promise.race([
        fetch(url, options || {}),
        timeoutPromise
    ]).then(function(res) {
        clearTimeout(timer);
        return res;
    }, function(err) {
        clearTimeout(timer);
        throw err;
    });
}

function raceSuccess(promises) {
    return new Promise(function(resolve, reject) {
        var remaining = promises.length;
        var settled = false;
        if (!remaining) {
            reject(new Error('No promises'));
            return;
        }
        promises.forEach(function(p) {
            Promise.resolve(p).then(function(val) {
                if (!settled && val) {
                    settled = true;
                    resolve(val);
                } else if (--remaining === 0 && !settled) {
                    reject(new Error('All failed'));
                }
            }, function() {
                if (--remaining === 0 && !settled) {
                    reject(new Error('All failed'));
                }
            });
        });
    });
}

async function mapWithConcurrency(items, limit, worker) {
    if (!Array.isArray(items) || items.length === 0) return [];
    var results = new Array(items.length);
    var cursor = 0;
    async function runner() {
        while (cursor < items.length) {
            var idx = cursor++;
            try {
                results[idx] = await worker(items[idx], idx);
            } catch (e) {
                results[idx] = null;
            }
        }
    }
    var workers = [];
    var count = Math.min(limit, items.length);
    for (var i = 0; i < count; i++) workers.push(runner());
    await Promise.all(workers);
    return results;
}

function parseQueryParamRaw(urlStr, key) {
    if (!urlStr) return '';
    var qIdx = urlStr.indexOf('?');
    if (qIdx < 0) return '';
    var hashIdx = urlStr.indexOf('#', qIdx);
    var query = hashIdx >= 0 ? urlStr.slice(qIdx + 1, hashIdx) : urlStr.slice(qIdx + 1);
    var parts = query.split('&');
    for (var i = 0; i < parts.length; i++) {
        var eqIdx = parts[i].indexOf('=');
        var k = eqIdx >= 0 ? parts[i].slice(0, eqIdx) : parts[i];
        if (k === key) {
            var val = eqIdx >= 0 ? parts[i].slice(eqIdx + 1) : '';
            try {
                return decodeURIComponent(val.replace(/\+/g, '%20'));
            } catch (e) {
                return val;
            }
        }
    }
    return '';
}

function extractHostname(urlStr) {
    var m = String(urlStr || '').match(/^https?:\/\/([^\/:?#]+)/i);
    return m ? m[1].toLowerCase() : '';
}

function resolveRelativeUrl(ref, baseUrl) {
    if (!ref) return '';
    if (/^https?:\/\//i.test(ref)) return ref;
    if (ref.indexOf('//') === 0) return 'https:' + ref;
    var originMatch = String(baseUrl || '').match(/^(https?:\/\/[^\/]+)/i);
    var origin = originMatch ? originMatch[1] : '';
    if (ref.charAt(0) === '/') return origin ? (origin + ref) : ref;
    var cleanBase = String(baseUrl || '').split('?')[0].split('#')[0];
    return cleanBase.replace(/\/[^\/]*$/, '/') + ref;
}

function normalizeHeaderCasing(hdrObj) {
    var clean = {};
    if (hdrObj && typeof hdrObj === 'object') {
        var keys = Object.keys(hdrObj);
        for (var i = 0; i < keys.length; i++) {
            var k = String(keys[i] || '').trim();
            var v = hdrObj[keys[i]];
            if (!k || v === undefined || v === null) continue;
            var outKey = /^user-agent$/i.test(k) ? 'User-Agent' : k;
            clean[outKey] = String(v);
        }
    }
    if (!clean['User-Agent']) clean['User-Agent'] = DEFAULT_UA;
    return clean;
}

async function fetchTmdbJson(path) {
    var sep = path.indexOf('?') === -1 ? '?' : '&';
    var proxyUrl = TMDB_PROXY_URL + path + sep + 'language=en-US';
    var directUrl = TMDB_DIRECT_URL + path + sep + 'api_key=' + TMDB_API_KEY + '&language=en-US';
    var hdrs = { 'User-Agent': DEFAULT_UA, 'Accept': 'application/json' };
    function fetchOne(u) {
        return fetchWithTimeout(u, { headers: hdrs }, 6500).then(function(r) {
            if (!r || !r.ok) throw new Error('HTTP ' + (r ? r.status : 0));
            return r.json();
        });
    }
    return raceSuccess([fetchOne(proxyUrl), fetchOne(directUrl)]).catch(function() { return null; });
}

async function resolveTmdbIdAndLang(rawId, mediaType, extraArgs) {
    extraArgs = extraArgs || {};
    var origLang = extraArgs.originalLanguage || extraArgs.original_language || '';
    var isAnime = Boolean(extraArgs.isAnime || mediaType === 'anime' || origLang === 'ja');
    var strId = sanitizeInputId(rawId);
    var tmdbType = (mediaType === 'movie') ? 'movie' : 'tv';

    if (/^tt\d+$/i.test(strId)) {
        var findJson = await fetchTmdbJson('/find/' + encodeURIComponent(strId) + '?external_source=imdb_id');
        if (findJson) {
            var hits = tmdbType === 'movie' ? (findJson.movie_results || []) : (findJson.tv_results || []);
            if (!hits.length) hits = (findJson.movie_results || []).concat(findJson.tv_results || []);
            if (hits.length > 0 && hits[0].id) {
                strId = String(hits[0].id);
                if (!origLang && hits[0].original_language) origLang = hits[0].original_language;
                if (origLang === 'ja') isAnime = true;
            }
        }
    }

    if ((!origLang || !isAnime) && /^\d+$/.test(strId)) {
        var metaJson = await fetchTmdbJson('/' + tmdbType + '/' + strId);
        if (metaJson) {
            if (!origLang && metaJson.original_language) origLang = metaJson.original_language;
            if (origLang === 'ja') isAnime = true;
            if (!isAnime && Array.isArray(metaJson.genres)) {
                isAnime = metaJson.genres.some(function(g) {
                    return g && (g.id === 16 || (g.name && g.name.toLowerCase() === 'animation'));
                });
            }
        }
    }

    return { tmdbId: strId, origLang: origLang, isAnime: isAnime };
}

/**
 * Computes candidate stream targets (direct unwrapped + optional corsflix fallback)
 * so broken/timeout direct links seamlessly fall back to proxy and vice versa.
 */
function buildCandidateTargets(rawUrl, explicitHeaders) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    var urlStr = rawUrl.trim();
    if (urlStr.indexOf('//') === 0) urlStr = 'https:' + urlStr;
    if (!/^https?:\/\//i.test(urlStr)) return null;

    var host = extractHostname(urlStr);
    if (host.indexOf('corsflix.') >= 0) {
        var inner = parseQueryParamRaw(urlStr, 'url') || parseQueryParamRaw(urlStr, 'destination');
        var innerHdrRaw = parseQueryParamRaw(urlStr, 'headers');
        var innerHdr = null;
        if (innerHdrRaw) {
            try { innerHdr = JSON.parse(innerHdrRaw); } catch (e) { innerHdr = null; }
        }
        var proxyTarget = {
            url: urlStr,
            headers: {
                'User-Agent': DEFAULT_UA,
                'Origin': RIVE_ORIGIN,
                'Referer': RIVE_REFERER
            },
            proxied: true
        };
        if (inner && /^https?:\/\//i.test(inner)) {
            var directHdr;
            if (innerHdr && typeof innerHdr === 'object' && Object.keys(innerHdr).length > 0) {
                directHdr = normalizeHeaderCasing(innerHdr);
            } else if (/hakunaymatata\.com/i.test(inner)) {
                directHdr = undefined;
            } else {
                directHdr = normalizeHeaderCasing(explicitHeaders);
            }
            var directTarget = { url: inner, headers: directHdr, proxied: false };
            if (PROXY_REQUIRED_HOST_RE.test(inner)) {
                return { primary: proxyTarget, fallback: null };
            }
            return { primary: directTarget, fallback: proxyTarget };
        }
        return { primary: proxyTarget, fallback: null };
    }

    var mergedHeaders = explicitHeaders && typeof explicitHeaders === 'object' && Object.keys(explicitHeaders).length > 0
        ? normalizeHeaderCasing(explicitHeaders)
        : undefined;
    return { primary: { url: urlStr, headers: mergedHeaders, proxied: false }, fallback: null };
}

async function probeTargetPlayable(target, isMp4Hint) {
    if (!target || !target.url) return false;
    var hdrs = normalizeHeaderCasing(target.headers);
    hdrs['Accept-Encoding'] = 'identity';
    var isMp4 = isMp4Hint || /\.mp4(?:\?|$)/i.test(target.url);

    try {
        if (isMp4) {
            var mp4Res = await fetchWithTimeout(target.url, {
                method: 'GET',
                headers: Object.assign({ 'Range': 'bytes=0-63' }, hdrs)
            }, 4800);
            if (!mp4Res || (!mp4Res.ok && mp4Res.status !== 206)) return false;
            var ct = String(mp4Res.headers && mp4Res.headers.get ? mp4Res.headers.get('content-type') : '').toLowerCase();
            if (ct.indexOf('text/html') >= 0 || ct.indexOf('application/json') >= 0) return false;
            if (typeof mp4Res.arrayBuffer === 'function') {
                var mp4Buf = await mp4Res.arrayBuffer();
                if (mp4Buf && mp4Buf.byteLength >= 8) {
                    var mp4Bytes = new Uint8Array(mp4Buf);
                    if (mp4Bytes[0] === 0x89 && mp4Bytes[1] === 0x50 && mp4Bytes[2] === 0x4e && mp4Bytes[3] === 0x47) return false;
                    if (mp4Bytes[0] === 0x3c && (mp4Bytes[1] === 0x21 || mp4Bytes[1] === 0x68 || mp4Bytes[1] === 0x48)) return false;
                    if (mp4Bytes[0] === 0x7b) return false;
                }
            }
            return true;
        }

        var mRes = await fetchWithTimeout(target.url, { method: 'GET', headers: hdrs }, 6000);
        if (!mRes || !mRes.ok) return false;
        var mTxt = await mRes.text();
        if (!mTxt || mTxt.indexOf('#EXTM3U') === -1) return false;

        var lines = mTxt.split(/\r?\n/);
        var firstChildPlaylist = '';
        var firstSegUrl = '';
        var hasKey = /#EXT-X-KEY:/i.test(mTxt);
        var plBase = mRes.url || target.url;

        for (var i = 0; i < lines.length; i++) {
            var line = lines[i].trim();
            if (!line || line.charAt(0) === '#') continue;
            var abs = resolveRelativeUrl(line, plBase);
            var prev = i > 0 ? lines[i - 1].trim() : '';
            if (prev.indexOf('#EXT-X-STREAM-INF') === 0 || /\.m3u8(?:$|\?)/i.test(abs)) {
                firstChildPlaylist = abs;
            } else {
                firstSegUrl = abs;
            }
            break;
        }

        if (firstChildPlaylist) {
            var cRes = await fetchWithTimeout(firstChildPlaylist, { method: 'GET', headers: hdrs }, 5200);
            if (!cRes || !cRes.ok) return false;
            var cTxt = await cRes.text();
            if (!cTxt || cTxt.indexOf('#EXTM3U') === -1) return false;
            if (/#EXT-X-KEY:/i.test(cTxt)) hasKey = true;
            var cBase = cRes.url || firstChildPlaylist;
            var cLines = cTxt.split(/\r?\n/);
            for (var j = 0; j < cLines.length; j++) {
                var cl = cLines[j].trim();
                if (!cl || cl.charAt(0) === '#') continue;
                firstSegUrl = resolveRelativeUrl(cl, cBase);
                break;
            }
        }

        // Verify first segment is reachable and not fake-PNG (\x89PNG) or HTML error
        if (firstSegUrl && typeof ArrayBuffer !== 'undefined') {
            var sRes = await fetchWithTimeout(firstSegUrl, {
                method: 'GET',
                headers: Object.assign({ 'Range': 'bytes=0-127' }, hdrs)
            }, 5200);
            if (!sRes || (!sRes.ok && sRes.status !== 206)) return false;
            var ab = await sRes.arrayBuffer();
            if (!ab || ab.byteLength < 8) return false;
            var bytes = new Uint8Array(ab);
            // Reject PNG header (\x89PNG) used by broken anti-bot CDNs that break ExoPlayer
            if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return false;
            // Reject HTML error bodies (<!DO or <htm)
            if (bytes[0] === 0x3c && (bytes[1] === 0x21 || bytes[1] === 0x68 || bytes[1] === 0x48)) return false;
            if (!hasKey && bytes[0] === 0x7b) return false; // JSON error
        }

        return true;
    } catch (e) {
        return false;
    }
}

async function resolveAndValidateStream(candidate) {
    var specs = buildCandidateTargets(candidate.src.url, candidate.src.headers);
    if (!specs) return null;
    var rawFmt = String(candidate.src.format || '').toLowerCase();
    var isMp4Hint = rawFmt === 'mp4';

    if (await probeTargetPlayable(specs.primary, isMp4Hint)) {
        return { item: candidate, target: specs.primary };
    }
    if (specs.fallback && await probeTargetPlayable(specs.fallback, isMp4Hint)) {
        return { item: candidate, target: specs.fallback };
    }
    return null;
}

function unwrapCaptionUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    var trimmed = rawUrl.trim();
    if (!trimmed) return '';
    if (trimmed.charAt(0) === '/') {
        return REZESUBS_BASE_URL + trimmed;
    }
    var host = extractHostname(trimmed);
    if (host.indexOf('corsflix.') >= 0) {
        var dest = parseQueryParamRaw(trimmed, 'destination') || parseQueryParamRaw(trimmed, 'url');
        if (dest && /^https?:\/\//i.test(dest)) {
            return dest;
        }
    }
    return trimmed;
}

function parseQualityAndLang(rawQuality, origLang) {
    var qStr = String(rawQuality || '').trim();
    var langPart = '';
    var resPart = qStr;

    if (qStr.indexOf('|') >= 0) {
        var splitParts = qStr.split('|');
        resPart = splitParts[0].trim();
        langPart = splitParts.slice(1).join(' ').trim();
    }

    var normQuality = 'Auto';
    if (/\b(?:4k|2160p)\b/i.test(resPart)) normQuality = '4K';
    else if (/\b1440p\b/i.test(resPart)) normQuality = '1440p';
    else if (/\b1080p\b/i.test(resPart)) normQuality = '1080p';
    else if (/\b720p\b/i.test(resPart)) normQuality = '720p';
    else if (/\b480p\b/i.test(resPart)) normQuality = '480p';
    else if (/\b360p\b/i.test(resPart)) normQuality = '360p';
    else if (/^\d{3,4}p$/i.test(resPart)) normQuality = resPart.toLowerCase();
    else if (/\bHD\b/i.test(resPart)) normQuality = '1080p';
    else if (langPart === '' && qStr && LANGUAGE_MAP[qStr.toLowerCase()]) {
        langPart = qStr;
        normQuality = 'Auto';
    } else if (resPart) {
        normQuality = resPart;
    }

    var langInfo = langPart ? getLanguageInfo(langPart) : getLanguageInfo(origLang || 'en');
    return { quality: normQuality, langInfo: langInfo };
}

function qualityRank(quality) {
    var q = String(quality || '').toUpperCase();
    if (q.indexOf('4K') >= 0 || q.indexOf('2160') >= 0) return 500;
    if (q.indexOf('1440') >= 0) return 400;
    if (q.indexOf('1080') >= 0) return 300;
    if (q.indexOf('720') >= 0) return 200;
    if (q.indexOf('480') >= 0) return 100;
    if (q.indexOf('360') >= 0) return 50;
    return 150;
}

function subtitleLangRank(langName, url) {
    var l = String(langName || '').toLowerCase();
    var u = String(url || '').toLowerCase();
    var hostBonus = (/rezesubs\.com|bhcxy\.com|fhxod\.com|acek-cdn\.com|earn-\d+\.workers\.dev/.test(u)) ? 30 : 0;
    if (l.indexOf('english') === 0 || l === 'en' || l === 'eng') return 100 + hostBonus;
    if (l.indexOf('hindi') >= 0 || l === 'hi' || l === 'hin') return 90 + hostBonus;
    if (l.indexOf('spanish') >= 0 || l.indexOf('french') >= 0 || l.indexOf('german') >= 0 || l.indexOf('japanese') >= 0) return 50 + hostBonus;
    return 10 + hostBonus;
}

function normalizeCaptionEntry(cap) {
    if (!cap || typeof cap !== 'object') return null;
    var rawUrl = cap.url || cap.file || '';
    var subUrl = unwrapCaptionUrl(rawUrl);
    if (!subUrl || !/^https?:\/\//i.test(subUrl)) return null;
    if (/vidsync-shard\.vs-deals\d*\.workers\.dev/i.test(subUrl)) return null;

    var rawLabel = String(cap.label || cap.language || cap.lang || cap.display || 'English').trim();
    rawLabel = rawLabel.replace(/\s*-\s*(?:Fortress|Kismet|Faye|Ionis|Citadel|AsiaCloud|Horizon|Electra|Ridge|Armis|Astron)\s*$/i, '').trim();
    if (!rawLabel || rawLabel.toLowerCase() === 'und') {
        var fileMatch = subUrl.match(/\/([a-zA-Z]+)(?:_\d+)?\.(?:vtt|srt)/i);
        rawLabel = fileMatch ? fileMatch[1] : 'Subtitle';
    }
    var info = getLanguageInfo(rawLabel);
    var langDisplay = info.name || rawLabel;
    var subObj = {
        url: subUrl,
        language: langDisplay,
        name: langDisplay,
        lang: info.code || 'en',
        type: /\.srt\b/i.test(subUrl) ? 'srt' : 'vtt'
    };
    if (/rezesubs\.com/i.test(subUrl)) {
        subObj.headers = REZE_SUB_HEADERS;
    } else if (/rousav\.tech/i.test(subUrl)) {
        subObj.headers = { 'User-Agent': DEFAULT_UA, 'Referer': 'https://rousav.tech/' };
    }
    return subObj;
}

function dedupAndLimitSubtitles(rawSubs) {
    if (!Array.isArray(rawSubs) || rawSubs.length === 0) return [];
    var seenUrl = {};
    var seenLangCount = {};
    var normalized = [];
    for (var i = 0; i < rawSubs.length; i++) {
        var norm = normalizeCaptionEntry(rawSubs[i]);
        if (!norm || seenUrl[norm.url]) continue;
        seenUrl[norm.url] = true;
        normalized.push(norm);
    }
    normalized.sort(function(a, b) {
        return subtitleLangRank(b.language, b.url) - subtitleLangRank(a.language, a.url);
    });
    var result = [];
    for (var j = 0; j < normalized.length && result.length < MAX_SUBTITLES_PER_STREAM; j++) {
        var item = normalized[j];
        var langKey = item.language.toLowerCase();
        var count = seenLangCount[langKey] || 0;
        if (count >= 2) continue;
        seenLangCount[langKey] = count + 1;
        if (count > 0) {
            item = {
                url: item.url,
                language: item.language + ' (' + (count + 1) + ')',
                name: item.language + ' (' + (count + 1) + ')',
                lang: item.lang,
                type: item.type
            };
            if (normalized[j].headers) item.headers = normalized[j].headers;
        }
        result.push(item);
    }
    return result;
}

async function fetchActiveProviders() {
    try {
        var res = await fetchWithTimeout(SCRAPPER_BASE_URL + '/api/providers', { headers: RIVE_API_HEADERS }, 3000);
        if (res && res.ok) {
            var json = await res.json();
            var list = Array.isArray(json && json.data) ? json.data : (Array.isArray(json) ? json : []);
            var filtered = [];
            for (var i = 0; i < list.length; i++) {
                var name = String(list[i] || '').toLowerCase().trim();
                if (name && !SKIPPED_PROVIDERS[name]) filtered.push(name);
            }
            if (filtered.length > 0) return filtered;
        }
    } catch (e) {}
    return CURATED_PROVIDERS;
}

async function fetchProviderResult(providerName, tmdbId, isMovie, season, episode) {
    var cb = (providerName === 'primevids' || providerName === 'citadel') ? ('&cb=' + Math.floor(Date.now() / 300000)) : '';
    var endpoint = isMovie
        ? (SCRAPPER_BASE_URL + '/api/provider?provider=' + encodeURIComponent(providerName) + '&id=' + encodeURIComponent(tmdbId) + cb)
        : (SCRAPPER_BASE_URL + '/api/provider?provider=' + encodeURIComponent(providerName) + '&id=' + encodeURIComponent(tmdbId) + '&season=' + season + '&episode=' + episode + cb);

    var attempts = HIGH_RELIABILITY_PROVIDERS[providerName] ? 2 : 1;
    for (var attempt = 0; attempt < attempts; attempt++) {
        try {
            var res = await fetchWithTimeout(endpoint, { headers: RIVE_API_HEADERS }, 5500);
            if (!res) continue;
            if (res.status >= 400 && res.status < 500 && res.status !== 429) return null;
            if (!res.ok) continue;
            var json = await res.json();
            var data = (json && json.data) ? json.data : json;
            if (!data || !Array.isArray(data.sources) || data.sources.length === 0) return null;
            var sources = data.sources.map(function(src) {
                if (!src || typeof src !== 'object') return null;
                var normalized = Object.assign({}, src);
                normalized.url = src.url || src.src || src.link || src.file || '';
                normalized.quality = src.quality || src.resolution || src.label || 'Auto';
                normalized.format = src.format || (/\.(?:mp4)(?:\?|$)/i.test(normalized.url) ? 'mp4' : 'hls');
                return normalized;
            }).filter(function(src) { return src && /^https?:\/\//i.test(src.url); });
            if (sources.length === 0) return null;
            return {
                provider: providerName,
                sources: sources,
                captions: Array.isArray(data.captions) ? data.captions : []
            };
        } catch (e) {
            // retry transient failure if attempt remains
        }
    }
    return null;
}

async function fetchRezeSubtitles(tmdbId, isMovie, season, episode) {
    var url = isMovie
        ? (REZESUBS_BASE_URL + '/data/subs/movie/' + encodeURIComponent(tmdbId))
        : (REZESUBS_BASE_URL + '/data/subs/tv/' + encodeURIComponent(tmdbId) + '/' + season + '/' + episode);
    try {
        var res = await fetchWithTimeout(url, { headers: RIVE_API_HEADERS }, 4000);
        if (!res || !res.ok) return [];
        var json = await res.json();
        if (!json || json.status !== 'present' || !Array.isArray(json.subtitles)) return [];
        return json.subtitles.map(function(s) {
            return {
                url: s && (s.url || s.file || s.src) ? (s.url || s.file || s.src) : '',
                language: s && (s.lang || s.language || s.label) ? (s.lang || s.language || s.label) : 'English'
            };
        });
    } catch (e) {
        return [];
    }
}

async function getStreams(tmdbId, mediaType, season, episode, extraArgs) {
    try {
        var rawCleanId = sanitizeInputId(tmdbId);
        if (!rawCleanId) return [];

        var isMovie = (mediaType === 'movie');
        var s = season ? parseInt(season, 10) : 1;
        var e = episode ? parseInt(episode, 10) : 1;
        var isNumericId = /^\d+$/.test(rawCleanId);

        // When ID is already numeric TMDB ID, run metadata + RezeSubs + curated providers simultaneously!
        var metaPromise = resolveTmdbIdAndLang(rawCleanId, mediaType, extraArgs);
        var cleanId = rawCleanId;
        var origLang = (extraArgs && (extraArgs.originalLanguage || extraArgs.original_language)) || '';
        var isAnime = Boolean((extraArgs && extraArgs.isAnime) || mediaType === 'anime' || origLang === 'ja');

        if (!isNumericId) {
            var resolvedFirst = await metaPromise;
            cleanId = resolvedFirst.tmdbId;
            origLang = resolvedFirst.origLang;
            isAnime = resolvedFirst.isAnime;
            if (!cleanId) return [];
        }

        var rezeSubsPromise = fetchRezeSubtitles(cleanId, isMovie, s, e);
        var providerTasks = mapWithConcurrency(CURATED_PROVIDERS, API_CONCURRENCY, function(p) {
            return fetchProviderResult(p, cleanId, isMovie, s, e);
        });

        var settled = await Promise.all([metaPromise, rezeSubsPromise, providerTasks]);
        var metaResolved = settled[0] || {};
        if (!origLang && metaResolved.origLang) origLang = metaResolved.origLang;
        if (!isAnime && metaResolved.isAnime) isAnime = metaResolved.isAnime;

        var rawCaptions = settled[1] || [];
        var results = settled[2] || [];

        // If curated providers returned nothing, discover any newly added live providers
        var hasAnySource = results.some(function(r) { return r && Array.isArray(r.sources) && r.sources.length > 0; });
        if (!hasAnySource) {
            var liveList = await fetchActiveProviders();
            var curatedSet = {};
            CURATED_PROVIDERS.forEach(function(p) { curatedSet[p] = true; });
            var extraProviders = liveList.filter(function(p) { return !curatedSet[p]; });
            if (extraProviders.length > 0) {
                results = await mapWithConcurrency(extraProviders, API_CONCURRENCY, function(p) {
                    return fetchProviderResult(p, cleanId, isMovie, s, e);
                });
            }
        }

        var rawCandidates = [];
        var seenCandidateKeys = {};
        for (var rIdx = 0; rIdx < results.length; rIdx++) {
            var resItem = results[rIdx];
            if (!resItem) continue;
            if (Array.isArray(resItem.captions) && resItem.captions.length > 0) {
                rawCaptions = rawCaptions.concat(resItem.captions);
            }
            for (var sIdx = 0; sIdx < resItem.sources.length; sIdx++) {
                var src = resItem.sources[sIdx];
                if (!src || !src.url) continue;
                var candidateKey = (parseQueryParamRaw(src.url, 'url') || parseQueryParamRaw(src.url, 'destination') || src.url).trim();
                if (seenCandidateKeys[candidateKey]) continue;
                seenCandidateKeys[candidateKey] = true;
                rawCandidates.push({ provider: resItem.provider, src: src });
            }
        }

        if (rawCandidates.length === 0) return [];

        var sharedSubtitles = dedupAndLimitSubtitles(rawCaptions);

        // Live-verify deduplicated master + child playlists + segment magic bytes in parallel
        var verifiedList = await mapWithConcurrency(rawCandidates, 6, resolveAndValidateStream);

        var streams = [];
        var seenUrls = {};

        for (var i = 0; i < verifiedList.length; i++) {
            var entry = verifiedList[i];
            if (!entry || !entry.target) continue;

            var target = entry.target;
            var item = entry.item;
            var src = item.src;

            if (seenUrls[target.url]) continue;
            seenUrls[target.url] = true;

            var parsedInfo = parseQualityAndLang(src.quality, origLang);
            var qLabel = parsedInfo.quality;
            var langInfo = parsedInfo.langInfo;
            var serverName = src.source || (item.provider.charAt(0).toUpperCase() + item.provider.slice(1));

            var rawFormat = String(src.format || '').toLowerCase();
            var isMp4 = rawFormat === 'mp4' || /\.mp4(?:\?|$)/i.test(target.url);
            var fmt = isMp4 ? 'mp4' : 'hls';
            var typeStr = isMp4 ? 'mp4' : 'm3u8';

            var streamName = 'RiveStream | ' + serverName + ' \u2022 ' + langInfo.name + ' [' + langInfo.tag + '] (' + qLabel + ')';
            var streamObj = {
                name: streamName,
                title: streamName,
                url: target.url,
                quality: qLabel,
                size: src.size || null,
                type: typeStr,
                format: fmt,
                provider: 'RiveStream',
                language: langInfo.name
            };
            if (isMp4) {
                streamObj.download = true;
                streamObj.downloadUrl = target.url;
                streamObj.behaviorHints = {
                    filename: ('RiveStream ' + serverName + ' S' + String(s).padStart(2, '0') + 'E' + String(e).padStart(2, '0') + ' ' + qLabel + '.mp4').replace(/[\\/:*?"<>|]+/g, '_')
                };
                if (isMovie) {
                    streamObj.behaviorHints.filename = ('RiveStream ' + serverName + ' ' + qLabel + '.mp4').replace(/[\\/:*?"<>|]+/g, '_');
                }
            }
            if (target.headers && Object.keys(target.headers).length > 0) {
                streamObj.headers = target.headers;
            }
            if (sharedSubtitles.length > 0) {
                streamObj.subtitles = sharedSubtitles;
            }

            // Note: on anime, Arcturus sometimes serves MovieBox live-action matches; deprioritize behind verified HLS anime hosts
            var animeLivePenalty = (isAnime && item.provider === 'arcturus' && /hakunaymatata\.com/i.test(target.url)) ? -220 : 0;

            streamObj._rank = qualityRank(qLabel)
                + (langInfo.code === 'hi' ? 120 : (langInfo.code === 'multi' ? 90 : (langInfo.code === 'en' ? 60 : 20)))
                + (target.proxied ? -10 : 15)
                + (item.provider === 'fortress' || item.provider === 'electra' || item.provider === 'ridge' ? 25 : (item.provider === 'citadel' ? 20 : (item.provider === 'kismet' || item.provider === 'asiacloud' ? -15 : 0)))
                + animeLivePenalty;

            streams.push(streamObj);
        }

        streams.sort(function(a, b) {
            return b._rank - a._rank;
        });
        for (var k = 0; k < streams.length; k++) {
            delete streams[k]._rank;
        }

        return streams;
    } catch (err) {
        console.error('[RiveStream] Fatal error:', err);
        return [];
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { getStreams: getStreams };
}
if (typeof globalThis !== 'undefined') {
    globalThis.getStreams = getStreams;
}
if (typeof window !== 'undefined') {
    window.getStreams = getStreams;
}
