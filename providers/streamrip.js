/**
 * Streamrip Provider Plugin for Nuvio / Universal Streaming Architecture
 *
 * Extracts direct high-speed MKV/MP4 download & streaming links from Streamrip
 * (https://streamrip.fun) using SSR TMDB routes (/movie/{id}, /tv/{id}/{s}/{e}),
 * filtering out known broken Summit (&via=lh3) links, resolving /get?t= tokens
 * politely via manual-redirect HEAD requests to Cloudflare R2 (206 Range-capable)
 * and direct Google Drive storage (HEAD-verified), with headerless playback and
 * Android DownloadManager compatibility.
 */

var STREAMRIP_BASE_URL = 'https://streamrip.fun';
var TMDB_PROXY_URL = 'https://db.wecollege.net/3';
var TMDB_DIRECT_URL = 'https://api.themoviedb.org/3';
var TMDB_API_KEY = '439c478a771f35c05022f9feabcca01c';

var DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
var PAGE_HEADERS = {
    'User-Agent': DEFAULT_UA,
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
};

var MAX_CANDIDATES_TO_RESOLVE = 8;
var RESOLVE_BATCH_SIZE = 4;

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

function decodeHtmlEntities(str) {
    return String(str || '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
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

function qualityScore(q) {
    var upper = String(q || '').toUpperCase();
    if (upper.indexOf('4K') >= 0 || upper.indexOf('2160') >= 0) return 4;
    if (upper.indexOf('1080') >= 0) return 3;
    if (upper.indexOf('720') >= 0) return 2;
    if (upper.indexOf('480') >= 0) return 1;
    return 0;
}

function hostReliabilityScore(serverName) {
    var lower = String(serverName || '').toLowerCase();
    if (lower.indexOf('beacon') >= 0) return 300;
    if (lower.indexOf('harbor') >= 0) return 240;
    if (lower.indexOf('vault') >= 0) return 120;
    return 80;
}

function normalizeLanguageSummary(rawLang) {
    var s = String(rawLang || '').trim();
    if (!s || /size unknown|unknown/i.test(s)) return { name: 'Multi Audio', tag: 'MULTI', priority: 40 };
    var hasHindi = /\bhindi\b|\bhin\b/i.test(s);
    var hasEnglish = /\benglish\b|\beng\b/i.test(s);
    var hasMulti = s.indexOf('+') >= 0 || /\bmulti\b|\bdual\b/i.test(s);
    var tag = s.split(/\s*\+\s*/).map(function(part) {
        return part.trim().slice(0, 3).toUpperCase();
    }).filter(Boolean).slice(0, 4).join(' \u00b7 ');
    if (hasHindi && hasEnglish) return { name: s, tag: tag || 'HIN \u00b7 ENG', priority: 100 };
    if (hasHindi) return { name: s, tag: tag || 'HIN', priority: 90 };
    if (hasMulti) return { name: s, tag: tag || 'MULTI', priority: 75 };
    if (hasEnglish) return { name: s, tag: tag || 'ENG', priority: 60 };
    return { name: s, tag: tag || s.slice(0, 3).toUpperCase(), priority: 30 };
}

function sanitizeInputId(rawId) {
    var s = String(rawId || '').trim();
    if (!s) return '';
    s = s.replace(/^(?:tmdb|imdb|series|movie):/i, '');
    var stremioMatch = s.match(/^(tt\d+|\d+):\d+:\d+$/i);
    if (stremioMatch) return stremioMatch[1];
    return s;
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

async function resolveTmdbId(rawId, mediaType) {
    var strId = sanitizeInputId(rawId);
    if (!/^tt\d+$/i.test(strId)) return strId;
    var tmdbType = (mediaType === 'movie') ? 'movie' : 'tv';
    var hdrs = { 'User-Agent': DEFAULT_UA, 'Accept': 'application/json' };
    var proxyUrl = TMDB_PROXY_URL + '/find/' + encodeURIComponent(strId) + '?external_source=imdb_id';
    var directUrl = TMDB_DIRECT_URL + '/find/' + encodeURIComponent(strId) + '?api_key=' + TMDB_API_KEY + '&external_source=imdb_id';
    function tryFind(u) {
        return fetchWithTimeout(u, { headers: hdrs }, 6500).then(function(res) {
            if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : 0));
            return res.json();
        }).then(function(data) {
            var hits = tmdbType === 'movie' ? (data.movie_results || []) : (data.tv_results || []);
            if (!hits.length) hits = (data.movie_results || []).concat(data.tv_results || []);
            if (hits.length > 0 && hits[0].id) return String(hits[0].id);
            throw new Error('No hit');
        });
    }
    try {
        return await raceSuccess([tryFind(proxyUrl), tryFind(directUrl)]);
    } catch (e) {}
    return strId;
}

function parseStreamripCards(html) {
    if (!html) return [];
    var cards = [];
    var seenHref = {};
    var anchorRe = /<a[^>]+href="((?:https?:\/\/(?:www\.)?streamrip\.fun)?\/get\?t=[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    var match;

    while ((match = anchorRe.exec(html)) !== null) {
        var href = decodeHtmlEntities(match[1]).replace(/^https?:\/\/(?:www\.)?streamrip\.fun/i, '');
        if (!href || seenHref[href]) continue;
        seenHref[href] = true;

        var innerHtml = match[2] || '';
        var spans = [];
        var spanRe = /<span[^>]*>([^<]+)<\/span>/gi;
        var spMatch;
        while ((spMatch = spanRe.exec(innerHtml)) !== null) {
            var cleaned = decodeHtmlEntities(spMatch[1]);
            if (cleaned) spans.push(cleaned);
        }

        var fullText = decodeHtmlEntities(innerHtml.replace(/<[^>]+>/g, ' '));
        var quality = 'HD';
        var server = 'Stream';
        var lang = '';
        var size = '';

        for (var i = 0; i < spans.length; i++) {
            var tok = spans[i];
            if (/^(?:4K|2160p|1440p|1080p|720p|480p|360p|CAM|HDRip)$/i.test(tok)) {
                quality = tok.toUpperCase() === '4K' ? '4K' : tok.toLowerCase();
            } else if (/^(?:Summit|Vault|Harbor|Beacon)$/i.test(tok)) {
                server = tok.charAt(0).toUpperCase() + tok.slice(1).toLowerCase();
            } else if (/^[\d.]+\s*(?:TB|GB|MB|KB)$/i.test(tok)) {
                size = tok;
            } else if (/^Size unknown$/i.test(tok)) {
                size = '';
            } else if (tok && !lang && !/^(?:MKV|MP4|AVI)$/i.test(tok)) {
                lang = tok;
            }
        }

        if (server === 'Stream') {
            var srvM = fullText.match(/\b(Summit|Vault|Harbor|Beacon)\b/i);
            if (srvM) server = srvM[1].charAt(0).toUpperCase() + srvM[1].slice(1).toLowerCase();
        }
        if (quality === 'HD') {
            var qM = fullText.match(/\b(4K|2160p|1440p|1080p|720p|480p|360p)\b/i);
            if (qM) quality = qM[1].toUpperCase() === '4K' ? '4K' : qM[1].toLowerCase();
        }
        if (!size) {
            var szM = fullText.match(/\b([\d.]+\s*(?:TB|GB|MB|KB))\b/i);
            if (szM) size = szM[1];
        }

        // Summit links consistently resolve to &via=lh3 googleusercontent URLs returning HTTP 400
        if (/^Summit$/i.test(server)) continue;

        cards.push({
            href: href,
            quality: quality,
            qScore: qualityScore(quality),
            server: server,
            lang: lang,
            size: size || null,
            sizeMb: parseSizeToMb(size)
        });
    }

    return cards;
}

function selectBalancedCandidates(cards) {
    if (!cards.length) return [];

    // Rank individually for tie-breaking (prefer Beacon/Harbor, reasonable playable file sizes, rich audio)
    var scored = cards.map(function(card, idx) {
        var langMeta = normalizeLanguageSummary(card.lang);
        var hostScore = hostReliabilityScore(card.server);
        var bloatPenalty = (card.sizeMb > 18000) ? -45 : (card.sizeMb > 35000 ? -80 : 0);
        var compactBonus = (card.qScore === 3 && card.sizeMb > 0 && card.sizeMb <= 6500) ? 35 : 0;
        return {
            card: card,
            idx: idx,
            score: hostScore + card.qScore * 25 + langMeta.priority + compactBonus + bloatPenalty
        };
    });

    scored.sort(function(a, b) {
        return b.score - a.score || a.idx - b.idx;
    });

    // Ensure representation across quality buckets (4K, 1080p, 720p, 480p) before capping
    var picked = [];
    var pickedHref = {};
    var tierLimits = [
        { qScore: 4, limit: 2 },
        { qScore: 3, limit: 4 },
        { qScore: 2, limit: 2 },
        { qScore: 1, limit: 1 }
    ];

    for (var t = 0; t < tierLimits.length; t++) {
        var tier = tierLimits[t];
        var count = 0;
        for (var i = 0; i < scored.length && count < tier.limit && picked.length < MAX_CANDIDATES_TO_RESOLVE; i++) {
            var c = scored[i].card;
            if (c.qScore === tier.qScore && !pickedHref[c.href]) {
                pickedHref[c.href] = true;
                picked.push(c);
                count++;
            }
        }
    }

    for (var j = 0; j < scored.length && picked.length < MAX_CANDIDATES_TO_RESOLVE; j++) {
        var extra = scored[j].card;
        if (!pickedHref[extra.href]) {
            pickedHref[extra.href] = true;
            picked.push(extra);
        }
    }

    return picked;
}

function extractInlineSubtitles(html) {
    if (!html) return [];
    var subs = [];
    var m = html.match(/\\?"subtitles\\?":(\[[\s\S]*?\])/);
    if (!m) return [];
    try {
        var cleaned = m[1].replace(/\\"/g, '"');
        var arr = JSON.parse(cleaned);
        if (Array.isArray(arr)) {
            for (var i = 0; i < arr.length && subs.length < 6; i++) {
                var item = arr[i];
                var url = item && (item.uri || item.url);
                if (url && /^https?:\/\//i.test(url)) {
                    var langName = item.language || item.title || 'English';
                    subs.push({
                        url: url,
                        language: langName,
                        name: langName,
                        type: item.type || (/\.vtt/i.test(url) ? 'vtt' : 'srt')
                    });
                }
            }
        }
    } catch (e) {}
    return subs;
}

function parseFilenameAndExt(mediaUrl) {
    var cleanUrl = String(mediaUrl || '');
    var dispMatch = cleanUrl.match(/[?&]response-content-disposition=([^&]+)/i);
    var filename = '';
    if (dispMatch) {
        try {
            filename = decodeURIComponent(dispMatch[1])
                .replace(/^(?:attachment|inline)\s*;\s*/i, '')
                .replace(/^filename\*?=(?:UTF-8'')?/i, '')
                .replace(/["']/g, '')
                .trim();
        } catch (e) {}
    }
    if (!filename) {
        var pathPart = cleanUrl.split('?')[0].split('#')[0];
        var lastSeg = pathPart.substring(pathPart.lastIndexOf('/') + 1);
        if (/\.(?:mkv|mp4|webm|avi)$/i.test(lastSeg)) {
            try {
                filename = decodeURIComponent(lastSeg);
            } catch (e) {
                filename = lastSeg;
            }
        }
    }
    if (filename) {
        // Guard against Latin-1 mojibake from presigned R2 disposition strings
        filename = filename.replace(/[^\x20-\x7E]/g, '').replace(/\s+/g, ' ').trim();
    }
    var ext = /\.mp4\b/i.test(filename || cleanUrl) ? 'mp4' : 'mkv';
    return { filename: filename, ext: ext };
}

async function fetchWithRetry(url, options, timeoutMs, retries) {
    var attempts = retries || 1;
    var lastErr = null;
    for (var i = 0; i <= attempts; i++) {
        try {
            var res = await fetchWithTimeout(url, options, timeoutMs);
            if (res && res.status >= 500 && i < attempts) {
                await new Promise(function(r) { setTimeout(r, 350); });
                continue;
            }
            return res;
        } catch (err) {
            lastErr = err;
            if (i < attempts) {
                await new Promise(function(r) { setTimeout(r, 350); });
            }
        }
    }
    if (lastErr) throw lastErr;
    return null;
}

async function resolveAndValidateCard(card) {
    var getUrl = STREAMRIP_BASE_URL + card.href;
    var loc = '';

    // Step 1: HEAD with manual redirect (cheap; works where the runtime exposes the Location header)
    try {
        var res = await fetchWithRetry(getUrl, {
            method: 'HEAD',
            redirect: 'manual',
            headers: { 'User-Agent': DEFAULT_UA }
        }, 6500, 1);

        if (res && res.status >= 300 && res.status < 400) {
            loc = res.headers && typeof res.headers.get === 'function' ? (res.headers.get('location') || '') : '';
        } else if (res && (res.status === 200 || res.status === 206) && res.url && res.url.indexOf('streamrip.fun') < 0) {
            loc = res.url;
        }
    } catch (e) {}

    // Step 2 (fallback): some runtimes (e.g. React Native) ignore redirect:'manual' and follow it, and a HEAD
    // on a presigned GET URL is rejected. Use a 1-byte ranged GET, let it follow redirects, and read the final URL.
    if (!loc) {
        try {
            var res2 = await fetchWithRetry(getUrl, {
                method: 'GET',
                headers: { 'User-Agent': DEFAULT_UA, 'Range': 'bytes=0-0' }
            }, 7000, 1);
            if (res2 && (res2.status === 200 || res2.status === 206) && res2.url && res2.url.indexOf('streamrip.fun') < 0) {
                loc = res2.url;
            }
        } catch (e) {}
    }

    if (!loc || !/^https?:\/\//i.test(loc)) return null;
    if (/[?&]via=lh3\b/i.test(loc) || /challenges\.cloudflare\.com/i.test(loc)) return null;

    var isR2 = /\.r2\.cloudflarestorage\.com/i.test(loc);
    var isGDrive = /video-downloads\.googleusercontent\.com/i.test(loc);
    var resolvedSize = card.size;
    var fileMeta = parseFilenameAndExt(loc);
    var isRangeSeekable = false;

    try {
        var mediaProbe = await fetchWithTimeout(loc, {
            method: 'GET',
            headers: { 'User-Agent': DEFAULT_UA, 'Range': 'bytes=0-63' }
        }, 5000);
        if (!mediaProbe || (mediaProbe.status !== 206 && mediaProbe.status !== 200)) return null;
        if (mediaProbe.headers && typeof mediaProbe.headers.get === 'function') {
            var mCt = String(mediaProbe.headers.get('content-type') || '').toLowerCase();
            if (mCt.indexOf('text/html') >= 0 || mCt.indexOf('application/json') >= 0 || mCt.indexOf('application/xml') >= 0) {
                return null;
            }
            if (isGDrive) {
                if (mCt.indexOf('mp4') >= 0) fileMeta.ext = 'mp4';
                else if (mCt.indexOf('mkv') >= 0 || mCt.indexOf('matroska') >= 0) fileMeta.ext = 'mkv';
            }
            if (!resolvedSize) {
                var cr = mediaProbe.headers.get('content-range') || '';
                var totalMatch = cr.match(/\/(\d+)$/);
                if (totalMatch) resolvedSize = formatBytes(totalMatch[1]);
                if (!resolvedSize) resolvedSize = formatBytes(mediaProbe.headers.get('content-length'));
            }
        }
        isRangeSeekable = !isGDrive && mediaProbe.status === 206;
    } catch (e) {
        return null;
    }

    var langMeta = normalizeLanguageSummary(card.lang);
    var sizeDisplay = resolvedSize || 'Direct';
    var qLabel = card.quality || 'HD';
    var serverLabel = card.server + (isRangeSeekable ? ' R2' : '');
    var titleText = 'Streamrip | ' + serverLabel + ' \u2022 ' + langMeta.name + ' [' + langMeta.tag + '] (' + qLabel + ' - ' + sizeDisplay + ')';

    var streamObj = {
        name: titleText,
        title: titleText,
        url: loc,
        quality: qLabel,
        size: resolvedSize || null,
        type: fileMeta.ext,
        format: fileMeta.ext,
        provider: 'Streamrip',
        language: langMeta.name,
        download: true,
        downloadUrl: loc
    };
    if (fileMeta.filename) {
        streamObj.behaviorHints = { filename: fileMeta.filename };
    }

    streamObj._rank = (isRangeSeekable ? 400 : 100)
        + card.qScore * 40
        + langMeta.priority
        + hostReliabilityScore(card.server) / 10;

    return streamObj;
}

async function resolveCandidatesInBatches(candidates) {
    var out = [];
    for (var i = 0; i < candidates.length; i += RESOLVE_BATCH_SIZE) {
        var batch = candidates.slice(i, i + RESOLVE_BATCH_SIZE);
        var settled = await Promise.all(batch.map(resolveAndValidateCard));
        for (var j = 0; j < settled.length; j++) {
            if (settled[j]) out.push(settled[j]);
        }
    }
    return out;
}

async function getStreams(tmdbId, mediaType, season, episode, extraArgs) {
    try {
        var cleanId = await resolveTmdbId(tmdbId, mediaType);
        if (!cleanId || !/^\d+$/.test(cleanId)) return [];

        var isMovie = (mediaType === 'movie');
        var s = season ? parseInt(season, 10) : 1;
        var e = episode ? parseInt(episode, 10) : 1;

        var pageUrl = isMovie
            ? (STREAMRIP_BASE_URL + '/movie/' + cleanId)
            : (STREAMRIP_BASE_URL + '/tv/' + cleanId + '/' + s + '/' + e);

        var pageRes = await fetchWithRetry(pageUrl, { headers: PAGE_HEADERS }, 10000, 2);
        if (!pageRes || !pageRes.ok) return [];

        var html = await pageRes.text();
        if (!html || /cf-turnstile|turnstile\.render/i.test(html)) return [];

        var allCards = parseStreamripCards(html);
        if (!allCards.length) return [];

        var selectedCards = selectBalancedCandidates(allCards);
        var inlineSubs = extractInlineSubtitles(html);

        var streams = await resolveCandidatesInBatches(selectedCards);
        if (!streams.length) return [];

        var seenUrl = {};
        var deduped = [];
        for (var i = 0; i < streams.length; i++) {
            var item = streams[i];
            if (seenUrl[item.url]) continue;
            seenUrl[item.url] = true;
            if (inlineSubs.length > 0) item.subtitles = inlineSubs;
            deduped.push(item);
        }

        deduped.sort(function(a, b) {
            return b._rank - a._rank;
        });
        for (var j = 0; j < deduped.length; j++) {
            delete deduped[j]._rank;
        }

        return deduped;
    } catch (err) {
        console.error('[Streamrip] Fatal error:', err);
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
