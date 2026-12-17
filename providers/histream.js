/**
 * HiStream (https://histream.lol) Provider Plugin for Nuvio / Universal Streaming Architecture
 *
 * Authenticates via the lightweight /enter session cookie handshake (hs_pass), searches
 * HiStream's catalog using TMDB/IMDb metadata (supporting both combined multi-season series
 * like From and per-season Indian/Hindi series like Bigg Boss), traverses title groups ->
 * episode hosts -> download options -> /sapi/go?m=u direct storage URLs, filters out HTML/429
 * dead links via Range: bytes=0-63 magic-byte verification (favoring Cloudflare R2 MKV/MP4),
 * attaches multi-language external subtitles, and exposes direct Android DownloadManager links.
 */

var HISTREAM_BASE_URL = 'https://histream.lol';
var HISTREAM_REFERER = 'https://histream.app/';

var TMDB_PROXY_URL = 'https://db.wecollege.net/3';
var TMDB_DIRECT_URL = 'https://api.themoviedb.org/3';
var TMDB_API_KEY = '439c478a771f35c05022f9feabcca01c';
var REZESUBS_BASE_URL = 'https://rezesubs.com';
var WYZIE_SUB_KEY = 'wyzie-bdc33980f1590134693cda293930eade';

var DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
var SESSION_TTL_MS = 12 * 60 * 60 * 1000;
var MAX_GROUPS_TO_RESOLVE = 5;
var RESOLVE_BATCH_SIZE = 3;
var MAX_SUBTITLES_PER_STREAM = 8;

var PREFERRED_OPTIONS = ['fsl2', 'fsl', 'server1', 'gdirect'];
var BLOCKED_OPTIONS = { 'ten': true, 'pixel': true };

var cachedCookie = '';
var cachedCookieAt = 0;
var inflightSessionPromise = null;

var SUB_LANGUAGE_MAP = {
    'en': { name: 'English', code: 'en' },
    'eng': { name: 'English', code: 'en' },
    'english': { name: 'English', code: 'en' },
    'hi': { name: 'Hindi', code: 'hi' },
    'hin': { name: 'Hindi', code: 'hi' },
    'hindi': { name: 'Hindi', code: 'hi' },
    'ta': { name: 'Tamil', code: 'ta' },
    'tam': { name: 'Tamil', code: 'ta' },
    'tamil': { name: 'Tamil', code: 'ta' },
    'te': { name: 'Telugu', code: 'te' },
    'tel': { name: 'Telugu', code: 'te' },
    'telugu': { name: 'Telugu', code: 'te' },
    'ml': { name: 'Malayalam', code: 'ml' },
    'malayalam': { name: 'Malayalam', code: 'ml' },
    'kn': { name: 'Kannada', code: 'kn' },
    'kannada': { name: 'Kannada', code: 'kn' },
    'ja': { name: 'Japanese', code: 'ja' },
    'jpn': { name: 'Japanese', code: 'ja' },
    'japanese': { name: 'Japanese', code: 'ja' },
    'ko': { name: 'Korean', code: 'ko' },
    'korean': { name: 'Korean', code: 'ko' },
    'es': { name: 'Spanish', code: 'es' },
    'spanish': { name: 'Spanish', code: 'es' },
    'fr': { name: 'French', code: 'fr' },
    'french': { name: 'French', code: 'fr' },
    'de': { name: 'German', code: 'de' },
    'german': { name: 'German', code: 'de' }
};

function fetchWithTimeout(url, options, timeoutMs) {
    var ms = timeoutMs || 7000;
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
        if (!remaining) return reject(new Error('All failed'));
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

function sanitizeInputId(rawId) {
    var s = String(rawId || '').trim();
    if (!s) return '';
    s = s.replace(/^(?:tmdb|imdb|series|movie):/i, '');
    var stremioMatch = s.match(/^(tt\d+|\d+):\d+:\d+$/i);
    if (stremioMatch) return stremioMatch[1];
    return s;
}

function normalizeText(str) {
    return String(str || '')
        .toLowerCase()
        .replace(/&/g, ' and ')
        .replace(/['"`.,:;!?()\[\]{}\-_/+]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function formatBytes(bytes) {
    var n = Number(bytes);
    if (!n || !isFinite(n) || n <= 0) return null;
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
    return Math.round(n / 1048576) + ' MB';
}

function parseSizeToMb(sizeStr) {
    if (!sizeStr) return 0;
    var m = String(sizeStr).match(/([\d.]+)\s*(TB|GB|MB|KB)/i);
    if (!m) return 0;
    var val = parseFloat(m[1]);
    var unit = m[2].toUpperCase();
    if (unit === 'TB') return val * 1024 * 1024;
    if (unit === 'GB') return val * 1024;
    if (unit === 'MB') return val;
    if (unit === 'KB') return val / 1024;
    return 0;
}

function parseQualityInfo(rawText) {
    var s = String(rawText || '').toUpperCase();
    if (s.indexOf('2160') >= 0 || /\b4K\b/.test(s)) return { label: '4K', score: 4 };
    if (s.indexOf('1080') >= 0) return { label: '1080p', score: 3 };
    if (s.indexOf('720') >= 0) return { label: '720p', score: 2 };
    if (s.indexOf('480') >= 0) return { label: '480p', score: 1 };
    if (s.indexOf('360') >= 0) return { label: '360p', score: 0 };
    return { label: 'HD', score: 1 };
}

function detectLanguageMeta(text, isIndianTitle) {
    var s = String(text || '');
    var lower = s.toLowerCase();

    var hasHindi = /\b(?:hindi|hin|hi)\b/i.test(lower);
    var hasEnglish = /\b(?:english|eng|en)\b/i.test(lower);
    var hasTamil = /\b(?:tamil|tam)\b/i.test(lower);
    var hasTelugu = /\b(?:telugu|tel)\b/i.test(lower);
    var hasMalayalam = /\b(?:malayalam|mal)\b/i.test(lower);
    var hasKannada = /\b(?:kannada|kan)\b/i.test(lower);
    var hasJapanese = /\b(?:japanese|jpn|jap)\b/i.test(lower);
    var hasKorean = /\b(?:korean|kor)\b/i.test(lower);
    var hasDual = /\bdual\b/i.test(lower);
    var hasMulti = /\bmulti\b/i.test(lower);

    var found = [];
    if (hasHindi) found.push({ name: 'Hindi', tag: 'HIN' });
    if (hasEnglish) found.push({ name: 'English', tag: 'ENG' });
    if (hasTamil) found.push({ name: 'Tamil', tag: 'TAM' });
    if (hasTelugu) found.push({ name: 'Telugu', tag: 'TEL' });
    if (hasMalayalam) found.push({ name: 'Malayalam', tag: 'MAL' });
    if (hasKannada) found.push({ name: 'Kannada', tag: 'KAN' });
    if (hasJapanese) found.push({ name: 'Japanese', tag: 'JPN' });
    if (hasKorean) found.push({ name: 'Korean', tag: 'KOR' });

    if (found.length === 0 && hasDual) {
        return { name: 'Hindi + English', tag: 'DUAL', priority: 95 };
    }
    if (found.length === 0 && hasMulti) {
        return { name: 'Multi Audio', tag: 'MULTI', priority: 75 };
    }
    if (found.length === 0) {
        if (isIndianTitle) return { name: 'Hindi', tag: 'HIN', priority: 85 };
        return { name: 'Original / Multi', tag: 'MULTI', priority: 45 };
    }

    var names = [];
    var tags = [];
    for (var i = 0; i < found.length && i < 4; i++) {
        names.push(found[i].name);
        tags.push(found[i].tag);
    }

    var prio = 40;
    if (hasHindi && found.length > 1) prio = 100;
    else if (hasHindi) prio = 92;
    else if (hasMulti || hasDual || found.length > 1) prio = 75;
    else if (hasEnglish) prio = 65;

    return {
        name: names.join(' + '),
        tag: tags.join(' \u00b7 '),
        priority: prio
    };
}

function getSubLanguageInfo(raw) {
    var key = String(raw || 'English').trim().toLowerCase();
    if (SUB_LANGUAGE_MAP[key]) return SUB_LANGUAGE_MAP[key];
    var parts = key.split(/[\s_-]+/);
    if (parts[0] && SUB_LANGUAGE_MAP[parts[0]]) return SUB_LANGUAGE_MAP[parts[0]];
    var clean = String(raw || 'English').trim();
    return {
        name: clean.charAt(0).toUpperCase() + clean.slice(1),
        code: key.slice(0, 2) || 'en'
    };
}

function extractFilenameFromUrlOrText(url, fileHint) {
    var candidate = String(fileHint || '').trim();
    if (candidate && /\.(?:mkv|mp4|avi|webm)$/i.test(candidate)) {
        return candidate.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
    }
    var urlNoQuery = String(url || '').split('?')[0].split('#')[0];
    var lastSeg = urlNoQuery.substring(urlNoQuery.lastIndexOf('/') + 1);
    if (lastSeg) {
        try {
            lastSeg = decodeURIComponent(lastSeg);
        } catch (e) {}
        if (lastSeg.length > 3 && lastSeg.indexOf('.') >= 0) return lastSeg;
    }
    return candidate || null;
}

/* =========================================================================
   HISTREAM SESSION COOKIE & API CLIENT
   ========================================================================= */

function extractHsPassCookie(headers) {
    if (!headers) return '';
    var cookies = [];
    try {
        if (typeof headers.getSetCookie === 'function') {
            var arr = headers.getSetCookie();
            if (Array.isArray(arr)) cookies = arr;
        }
    } catch (e) {}

    if (!cookies.length && typeof headers.get === 'function') {
        var single = headers.get('set-cookie');
        if (single) cookies = [single];
    }

    for (var i = 0; i < cookies.length; i++) {
        var m = String(cookies[i] || '').match(/hs_pass=([^;,\s]+)/);
        if (m && m[1]) return 'hs_pass=' + m[1];
    }
    return '';
}

async function ensureSession(forceRefresh) {
    var now = Date.now();
    if (!forceRefresh && cachedCookie && (now - cachedCookieAt) < SESSION_TTL_MS) {
        return cachedCookie;
    }
    if (!forceRefresh && inflightSessionPromise) {
        return inflightSessionPromise;
    }

    inflightSessionPromise = (async function() {
        try {
            var res = await fetchWithTimeout(HISTREAM_BASE_URL + '/enter', {
                method: 'GET',
                redirect: 'manual',
                headers: {
                    'User-Agent': DEFAULT_UA,
                    'Referer': HISTREAM_REFERER,
                    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
                }
            }, 8000);
            var cookie = extractHsPassCookie(res && res.headers);
            if (!cookie && res && res.status >= 300 && res.status < 400 && res.headers && typeof res.headers.get === 'function') {
                cookie = extractHsPassCookie(res.headers);
            }
            if (cookie) {
                cachedCookie = cookie;
                cachedCookieAt = Date.now();
            }
            return cachedCookie;
        } catch (e) {
            return cachedCookie;
        } finally {
            inflightSessionPromise = null;
        }
    })();

    return inflightSessionPromise;
}

async function fetchHiStreamJson(path, allowRetry) {
    try {
        var cookie = await ensureSession(false);
        var headers = {
            'User-Agent': DEFAULT_UA,
            'Accept': 'application/json, text/plain, */*',
            'Referer': HISTREAM_BASE_URL + '/'
        };
        if (cookie) headers['Cookie'] = cookie;

        var res = await fetchWithTimeout(HISTREAM_BASE_URL + path, { headers: headers }, 8500);
        if ((res.status === 401 || res.status === 403 || res.status === 302) && allowRetry !== false) {
            cookie = await ensureSession(true);
            if (cookie) headers['Cookie'] = cookie;
            res = await fetchWithTimeout(HISTREAM_BASE_URL + path, { headers: headers }, 8500);
        }

        if (!res || !res.ok) return null;
        var text = await res.text();
        var trimmed = String(text || '').trim();
        if (!trimmed || trimmed.charAt(0) === '<') {
            if (allowRetry !== false) {
                cookie = await ensureSession(true);
                if (cookie) headers['Cookie'] = cookie;
                var retryRes = await fetchWithTimeout(HISTREAM_BASE_URL + path, { headers: headers }, 8500);
                if (!retryRes || !retryRes.ok) return null;
                trimmed = String(await retryRes.text() || '').trim();
                if (!trimmed || trimmed.charAt(0) === '<') return null;
            } else {
                return null;
            }
        }

        return JSON.parse(trimmed);
    } catch (e) {
        return null;
    }
}

/* =========================================================================
   TMDB METADATA & SUBTITLES
   ========================================================================= */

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

async function resolveMetadata(rawId, mediaType, extraArgs) {
    extraArgs = extraArgs || {};
    var strId = sanitizeInputId(rawId);
    var tmdbType = (mediaType === 'movie') ? 'movie' : 'tv';
    var imdbId = extraArgs.imdbId || extraArgs.imdb_id || '';
    var title = extraArgs.title || extraArgs.name || '';
    var originalTitle = extraArgs.originalTitle || extraArgs.original_title || '';
    var year = extraArgs.year ? String(extraArgs.year) : '';
    var origLang = extraArgs.originalLanguage || extraArgs.original_language || '';

    if (/^tt\d+$/i.test(strId)) {
        imdbId = strId;
        var findJson = await fetchTmdbJson('/find/' + encodeURIComponent(strId) + '?external_source=imdb_id');
        if (findJson) {
            var hits = tmdbType === 'movie' ? (findJson.movie_results || []) : (findJson.tv_results || []);
            if (!hits.length) hits = (findJson.movie_results || []).concat(findJson.tv_results || []);
            if (hits[0] && hits[0].id) {
                strId = String(hits[0].id);
                if (!title) title = hits[0].title || hits[0].name || '';
                if (!originalTitle) originalTitle = hits[0].original_title || hits[0].original_name || '';
                if (!year && (hits[0].release_date || hits[0].first_air_date)) {
                    year = String(hits[0].release_date || hits[0].first_air_date).slice(0, 4);
                }
                if (!origLang && hits[0].original_language) origLang = hits[0].original_language;
            }
        }
    }

    if (/^\d+$/.test(strId) && (!title || !imdbId || !year || !origLang)) {
        var meta = await fetchTmdbJson('/' + tmdbType + '/' + strId + '?append_to_response=external_ids');
        if (meta) {
            if (!title) title = meta.title || meta.name || meta.original_title || meta.original_name || '';
            if (!originalTitle) originalTitle = meta.original_title || meta.original_name || '';
            var rel = meta.release_date || meta.first_air_date || '';
            if (!year && rel) year = rel.slice(0, 4);
            if (!origLang && meta.original_language) origLang = meta.original_language;
            if (!imdbId && meta.external_ids && meta.external_ids.imdb_id) imdbId = meta.external_ids.imdb_id;
            if (!imdbId && meta.imdb_id) imdbId = meta.imdb_id;
        }
    }

    var isIndian = /^(hi|ta|te|ml|kn|mr|pa|bn)$/i.test(origLang);
    return {
        tmdbId: strId,
        imdbId: imdbId,
        title: title,
        originalTitle: originalTitle,
        year: year,
        origLang: origLang,
        isIndian: isIndian
    };
}

async function fetchExternalSubtitles(tmdbId, isMovie, season, episode) {
    if (!tmdbId || !/^\d+$/.test(String(tmdbId))) return [];
    var out = [];
    var seenUrl = {};
    var seenLang = {};

    function addSub(url, lang, headers) {
        if (!url || !/^https?:\/\//i.test(url) || seenUrl[url]) return;
        var info = getSubLanguageInfo(lang || 'English');
        var lk = info.name.toLowerCase();
        var count = seenLang[lk] || 0;
        if (count >= 2) return;
        seenUrl[url] = true;
        seenLang[lk] = count + 1;
        var label = count > 0 ? (info.name + ' (' + (count + 1) + ')') : info.name;
        var subObj = {
            url: url,
            language: label,
            name: label,
            lang: info.code,
            type: /\.srt\b/i.test(url) ? 'srt' : 'vtt'
        };
        if (headers) subObj.headers = headers;
        out.push(subObj);
    }

    var rezeUrl = isMovie
        ? (REZESUBS_BASE_URL + '/data/subs/movie/' + encodeURIComponent(tmdbId))
        : (REZESUBS_BASE_URL + '/data/subs/tv/' + encodeURIComponent(tmdbId) + '/' + season + '/' + episode);
    var wyzieUrl = 'https://sub.wyzie.io/search?id=' + encodeURIComponent(tmdbId) +
        (!isMovie ? ('&season=' + season + '&episode=' + episode) : '') +
        '&key=' + WYZIE_SUB_KEY;

    var results = await Promise.allSettled([
        fetchWithTimeout(rezeUrl, { headers: { 'User-Agent': DEFAULT_UA, 'Referer': 'https://vidbox.ac/' } }, 3800)
            .then(function(r) { return r && r.ok ? r.json() : null; }),
        fetchWithTimeout(wyzieUrl, { headers: { 'User-Agent': DEFAULT_UA } }, 3800)
            .then(function(r) { return r && r.ok ? r.json() : null; })
    ]);

    var rezeJson = results[0].status === 'fulfilled' ? results[0].value : null;
    if (rezeJson && Array.isArray(rezeJson.subtitles)) {
        rezeJson.subtitles.forEach(function(s) {
            if (!s) return;
            var u = s.url || s.file || s.src || '';
            if (u.charAt(0) === '/') u = REZESUBS_BASE_URL + u;
            addSub(u, s.lang || s.language || s.label, { 'User-Agent': DEFAULT_UA, 'Origin': 'https://vidbox.ac', 'Referer': 'https://vidbox.ac/' });
        });
    }

    var wyzieList = results[1].status === 'fulfilled' ? results[1].value : null;
    if (Array.isArray(wyzieList)) {
        wyzieList.forEach(function(s) {
            if (!s || !s.url) return;
            addSub(s.url, s.display || s.language || 'English', null);
        });
    }

    out.sort(function(a, b) {
        var score = function(x) {
            var l = x.language.toLowerCase();
            if (l.indexOf('english') === 0) return 100;
            if (l.indexOf('hindi') === 0) return 90;
            return 20;
        };
        return score(b) - score(a);
    });
    return out.slice(0, MAX_SUBTITLES_PER_STREAM);
}

/* =========================================================================
   CATALOG SEARCH, SEASON MATCHING & GROUP/HOST RESOLUTION
   ========================================================================= */

function matchSeasonSpec(specStr, reqSeason) {
    if (specStr === null || specStr === undefined || specStr === '') return 'unknown';
    var s = String(specStr).trim();
    if (!s) return 'unknown';

    var rangeRe = /(\d+)\s*[-to]+\s*(\d+)/gi;
    var rMatch;
    var sawExplicit = false;
    while ((rMatch = rangeRe.exec(s)) !== null) {
        sawExplicit = true;
        var a = parseInt(rMatch[1], 10);
        var b = parseInt(rMatch[2], 10);
        if (reqSeason >= Math.min(a, b) && reqSeason <= Math.max(a, b)) return 'exact';
    }

    var numRe = /\b(?:S|Season\s*)?0*(\d+)\b/gi;
    var nMatch;
    var nums = [];
    while ((nMatch = numRe.exec(s)) !== null) {
        var val = parseInt(nMatch[1], 10);
        if (val > 0 && val < 100) {
            sawExplicit = true;
            nums.push(val);
            if (val === reqSeason) return 'exact';
        }
    }

    return sawExplicit ? 'mismatch' : 'unknown';
}

function matchItemSeason(item, reqSeason) {
    if (item.season !== null && item.season !== undefined && item.season !== '') {
        var direct = matchSeasonSpec(item.season, reqSeason);
        if (direct !== 'unknown') return direct;
    }
    var fullText = String(item.full || '');
    var seasonTag = fullText.match(/(?:Season|S)\s*0*\d+(?:\s*[-–]\s*0*\d+)?/i);
    if (seasonTag) {
        return matchSeasonSpec(seasonTag[0], reqSeason);
    }
    return 'unknown';
}

function scoreTitleSimilarity(targetTitle, candidateTitle, candidateFull) {
    var normTarget = normalizeText(targetTitle);
    var normCand = normalizeText(candidateTitle);
    if (!normTarget || !normCand) return 0;
    if (normTarget === normCand) return 800;

    var strippedFull = normalizeText(String(candidateFull || '').replace(/\(\d{4}\).*$/, '').replace(/\bSeason\s*\d+.*$/i, ''));
    if (strippedFull === normTarget) return 750;

    var targetWords = normTarget.split(' ').filter(Boolean);
    var candWords = normCand.split(' ').filter(Boolean);
    var candMap = {};
    for (var i = 0; i < candWords.length; i++) candMap[candWords[i]] = true;

    var overlap = 0;
    for (var j = 0; j < targetWords.length; j++) {
        if (candMap[targetWords[j]]) overlap++;
    }
    if (overlap === 0) return 0;

    var ratio = overlap / Math.max(targetWords.length, candWords.length);
    return Math.round(ratio * 600);
}

function scoreSearchItem(item, meta, isMovie, reqSeason) {
    if (!item || !item.id) return -9999;
    var score = 0;

    var itemKind = String(item.kind || '').toLowerCase();
    if (isMovie) {
        if (itemKind === 'movie') score += 500;
        else if (itemKind === 'series' || itemKind === 'tv') score -= 600;
    } else {
        if (itemKind === 'series' || itemKind === 'tv') score += 500;
        else if (itemKind === 'movie') score -= 600;
    }

    var targetImdb = String(meta.imdbId || '').toLowerCase();
    var itemImdb = String(item.imdb || '').toLowerCase();
    if (targetImdb && itemImdb) {
        if (targetImdb === itemImdb) score += 2000;
        else score -= 1800;
    }

    var tScore1 = scoreTitleSimilarity(meta.title, item.title, item.full);
    var tScore2 = meta.originalTitle ? scoreTitleSimilarity(meta.originalTitle, item.title, item.full) : 0;
    var titleScore = Math.max(tScore1, tScore2);
    if (titleScore === 0 && (!targetImdb || targetImdb !== itemImdb)) return -9999;
    score += titleScore;

    if (meta.year && item.year) {
        var yDiff = Math.abs(parseInt(meta.year, 10) - parseInt(item.year, 10));
        if (isFinite(yDiff)) {
            if (yDiff === 0) score += 160;
            else if (yDiff <= 1) score += 90;
            else if (isMovie && yDiff >= 3) score -= 350;
        }
    }

    if (!isMovie && reqSeason > 0) {
        var sm = matchItemSeason(item, reqSeason);
        if (sm === 'exact') score += 1200;
        else if (sm === 'mismatch') score -= 450;
    }

    return score;
}

function groupMatchesSeason(group, reqSeason) {
    if (!group) return false;
    if (group.season !== null && group.season !== undefined && group.season !== '') {
        var gs = Number(group.season);
        if (isFinite(gs) && gs > 0) return gs === reqSeason;
        var res = matchSeasonSpec(String(group.season), reqSeason);
        if (res === 'exact') return true;
        if (res === 'mismatch') return false;
    }
    var head = String(group.head || '');
    var sm = head.match(/\b(?:Season|S)\s*0*(\d+)\b/i);
    if (sm) return parseInt(sm[1], 10) === reqSeason;
    return true;
}

function selectTargetGroups(groups, isMovie, reqSeason, isIndianTitle) {
    var filtered = [];
    for (var i = 0; i < groups.length; i++) {
        var g = groups[i];
        if (!g || !g.k) continue;
        if (!isMovie && !groupMatchesSeason(g, reqSeason)) continue;
        var q = parseQualityInfo((g.quality || '') + ' ' + (g.head || ''));
        var lang = detectLanguageMeta(g.head || '', isIndianTitle);
        var mb = parseSizeToMb(g.size);
        var sizeBonus = (mb >= 250 && mb <= 18000) ? 10 : 0;
        filtered.push({
            group: g,
            q: q,
            lang: lang,
            rank: lang.priority * 10 + q.score * 40 + sizeBonus
        });
    }

    filtered.sort(function(a, b) { return b.rank - a.rank; });
    return filtered.slice(0, MAX_GROUPS_TO_RESOLVE);
}

function findEpisodeHosts(items, isMovie, reqEpisode) {
    if (!Array.isArray(items) || !items.length) return [];
    var targetItem = null;
    if (isMovie) {
        targetItem = items[0];
    } else {
        for (var i = 0; i < items.length; i++) {
            var it = items[i];
            if (!it) continue;
            var epNum = parseInt(String(it.ep || '').replace(/\D+/g, ''), 10);
            if (isFinite(epNum) && epNum === reqEpisode) {
                targetItem = it;
                break;
            }
        }
    }
    if (!targetItem || !Array.isArray(targetItem.hosts)) return [];

    var hosts = targetItem.hosts.filter(function(h) { return h && h.k; });
    hosts.sort(function(a, b) {
        var scoreHost = function(h) {
            var id = String(h.id || '').toLowerCase();
            if (id === 'vcloud') return 100;
            if (id === 'gdirect') return 30;
            return 50;
        };
        return scoreHost(b) - scoreHost(a);
    });
    return hosts;
}

function orderDownloadOptions(options) {
    if (!Array.isArray(options)) return [];
    var valid = [];
    for (var i = 0; i < options.length; i++) {
        var opt = options[i];
        if (!opt) continue;
        var optKey = opt.ks || opt.k;
        var id = String(opt.id || '').toLowerCase();
        if (!optKey || BLOCKED_OPTIONS[id]) continue;
        var prio = 10;
        var idx = PREFERRED_OPTIONS.indexOf(id);
        if (idx >= 0) prio = 100 - idx * 15;
        else if (opt.kind === 'direct') prio = 60;
        valid.push({ opt: opt, optKey: optKey, id: id, prio: prio });
    }
    valid.sort(function(a, b) { return b.prio - a.prio; });
    return valid;
}

async function probeDirectStream(url, fileHint) {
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
        if (ct.indexOf('text/html') >= 0 || ct.indexOf('application/json') >= 0 ||
            ct.indexOf('text/plain') >= 0 || ct.indexOf('application/xml') >= 0) {
            return null;
        }

        var ext = /\.mkv(?:$|\?)/i.test(url) || /\.mkv$/i.test(String(fileHint || '')) || ct.indexOf('matroska') >= 0 ? 'mkv' : 'mp4';
        var totalBytes = null;
        if (res.headers && typeof res.headers.get === 'function') {
            var cr = res.headers.get('content-range') || '';
            var totalMatch = cr.match(/\/(\d+)$/);
            if (totalMatch) totalBytes = Number(totalMatch[1]);
            if (!totalBytes && res.status === 200) {
                var cl = Number(res.headers.get('content-length') || 0);
                if (cl > 0) totalBytes = cl;
            }
        }

        if (typeof res.arrayBuffer === 'function') {
            var buf = await res.arrayBuffer();
            if (!buf || buf.byteLength < 8) return null;
            var b = new Uint8Array(buf);
            // Reject HTML (<, <!, <h, <?), or JSON ({, [) masquerading as binary
            if (b[0] === 0x3c && (b[1] === 0x21 || b[1] === 0x68 || b[1] === 0x48 || b[1] === 0x3f)) return null;
            if (b[0] === 0x7b || b[0] === 0x5b) return null;
            if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) ext = 'mkv';
            else if (b.length >= 8 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) ext = 'mp4';
        }

        var isR2 = /r2\.cloudflarestorage\.com/i.test(url);
        return {
            url: url,
            ext: ext,
            totalBytes: totalBytes,
            isRangeSeekable: res.status === 206,
            isR2: isR2
        };
    } catch (e) {
        return null;
    }
}

async function resolveGroupItem(entry, isMovie, reqEpisode, isIndianTitle) {
    var g = entry.group;
    var gJson = await fetchHiStreamJson('/sapi/g?k=' + encodeURIComponent(g.k), true);
    if (!gJson || !Array.isArray(gJson.items)) return null;

    var hosts = findEpisodeHosts(gJson.items, isMovie, reqEpisode);
    if (!hosts.length) return null;

    for (var hIdx = 0; hIdx < hosts.length; hIdx++) {
        var host = hosts[hIdx];
        var dlJson = await fetchHiStreamJson('/sapi/dl?k=' + encodeURIComponent(host.k), true);
        if (!dlJson || dlJson.error || !Array.isArray(dlJson.options)) continue;

        var orderedOpts = orderDownloadOptions(dlJson.options);
        for (var oIdx = 0; oIdx < orderedOpts.length; oIdx++) {
            var optEntry = orderedOpts[oIdx];
            var goJson = await fetchHiStreamJson('/sapi/go?k=' + encodeURIComponent(optEntry.optKey) + '&m=u', true);
            if (!goJson || !goJson.url || !/^https?:\/\//i.test(goJson.url)) continue;

            var probed = await probeDirectStream(goJson.url, dlJson.file);
            if (!probed) continue;

            var combinedInfoText = [g.head || '', dlJson.file || '', g.quality || ''].join(' ');
            var qInfo = parseQualityInfo(combinedInfoText);
            var finalQ = qInfo.score >= entry.q.score ? qInfo : entry.q;
            var langMeta = detectLanguageMeta(combinedInfoText, isIndianTitle);
            var sizeStr = formatBytes(probed.totalBytes) || dlJson.size || g.size || null;
            var filename = extractFilenameFromUrlOrText(probed.url, dlJson.file);

            var hostTag = probed.isR2 ? 'R2 Direct' : (optEntry.id ? optEntry.id.toUpperCase() : 'Direct');
            var displayName = 'HiStream | ' + hostTag + ' \u2022 ' + langMeta.name + ' [' + langMeta.tag + '] (' +
                finalQ.label + (sizeStr ? (' - ' + sizeStr) : '') + ')';

            var streamObj = {
                name: displayName,
                title: displayName,
                url: probed.url,
                quality: finalQ.label,
                size: sizeStr,
                type: probed.ext,
                format: probed.ext,
                provider: 'HiStream',
                language: langMeta.name,
                download: true,
                downloadUrl: probed.url
            };
            if (filename) {
                streamObj.behaviorHints = { filename: filename };
            }

            streamObj._rank = (probed.isR2 ? 300 : 120) +
                (probed.isRangeSeekable ? 200 : 0) +
                langMeta.priority * 3 +
                finalQ.score * 45 +
                optEntry.prio / 5;

            return streamObj;
        }
    }

    return null;
}

async function resolveGroupsInBatches(entries, isMovie, reqEpisode, isIndianTitle) {
    var out = [];
    for (var i = 0; i < entries.length; i += RESOLVE_BATCH_SIZE) {
        var batch = entries.slice(i, i + RESOLVE_BATCH_SIZE);
        var resolved = await Promise.all(batch.map(function(entry) {
            return resolveGroupItem(entry, isMovie, reqEpisode, isIndianTitle);
        }));
        for (var j = 0; j < resolved.length; j++) {
            if (resolved[j]) out.push(resolved[j]);
        }
    }
    return out;
}

async function searchCandidates(meta, isMovie, reqSeason) {
    var queries = [];
    var seenQ = {};
    function pushQuery(q) {
        var clean = String(q || '').replace(/\(\d{4}\)/g, '').replace(/\s+/g, ' ').trim();
        if (!clean || seenQ[clean.toLowerCase()]) return;
        seenQ[clean.toLowerCase()] = true;
        queries.push(clean);
    }

    pushQuery(meta.title);
    if (meta.title) pushQuery(meta.title.replace(/[:\-!?]+/g, ' '));
    if (meta.originalTitle && meta.originalTitle !== meta.title) pushQuery(meta.originalTitle);

    var allItems = {};
    for (var i = 0; i < queries.length; i++) {
        var json = await fetchHiStreamJson('/sapi/search?q=' + encodeURIComponent(queries[i]) + '&page=1', true);
        var list = (json && Array.isArray(json.items)) ? json.items : [];
        for (var j = 0; j < list.length; j++) {
            var it = list[j];
            if (it && it.id && !allItems[it.id]) {
                allItems[it.id] = it;
            }
        }
        var rankedSoFar = Object.keys(allItems).map(function(k) {
            var item = allItems[k];
            return { item: item, score: scoreSearchItem(item, meta, isMovie, reqSeason) };
        }).filter(function(x) { return x.score >= 300; });
        if (rankedSoFar.length > 0 && i === 0) break;
    }

    var scored = Object.keys(allItems).map(function(k) {
        var item = allItems[k];
        return { item: item, score: scoreSearchItem(item, meta, isMovie, reqSeason) };
    }).filter(function(x) { return x.score >= 250; });

    scored.sort(function(a, b) { return b.score - a.score; });
    return scored.slice(0, 3);
}

async function getStreams(tmdbId, mediaType, season, episode, extraArgs) {
    try {
        var meta = await resolveMetadata(tmdbId, mediaType, extraArgs);
        if (!meta.title) return [];

        var isMovie = (mediaType === 'movie');
        var reqSeason = season ? parseInt(season, 10) : 1;
        var reqEpisode = episode ? parseInt(episode, 10) : 1;

        var subsPromise = fetchExternalSubtitles(meta.tmdbId, isMovie, reqSeason, reqEpisode);
        var candidates = await searchCandidates(meta, isMovie, reqSeason);
        if (!candidates.length) return [];

        var streams = [];
        for (var c = 0; c < candidates.length; c++) {
            var cand = candidates[c].item;
            var titleJson = await fetchHiStreamJson('/sapi/t?c=' + encodeURIComponent(cand.id), true);
            if (!titleJson || !Array.isArray(titleJson.groups) || !titleJson.groups.length) continue;

            var targetGroups = selectTargetGroups(titleJson.groups, isMovie, reqSeason, meta.isIndian);
            if (!targetGroups.length) continue;

            var resolved = await resolveGroupsInBatches(targetGroups, isMovie, reqEpisode, meta.isIndian);
            if (resolved.length > 0) {
                streams = resolved;
                break;
            }
        }

        if (!streams.length) return [];

        var externalSubs = await subsPromise;
        var seenUrl = {};
        var deduped = [];
        for (var i = 0; i < streams.length; i++) {
            var sObj = streams[i];
            if (seenUrl[sObj.url]) continue;
            seenUrl[sObj.url] = true;
            if (externalSubs.length > 0) sObj.subtitles = externalSubs;
            deduped.push(sObj);
        }

        deduped.sort(function(a, b) { return b._rank - a._rank; });
        for (var j = 0; j < deduped.length; j++) {
            delete deduped[j]._rank;
        }

        return deduped;
    } catch (err) {
        console.error('[HiStream] Fatal error:', err);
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
