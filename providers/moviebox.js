/**
 * MovieBox Provider Plugin for Nuvio / Universal Streaming Architecture
 *
 * Standalone Zero-Server extraction for MovieBox (aoneroom / moviebox):
 *  - Pure-JS MD5 / HMAC-MD5 / Base64 fallback (works with or without crypto-js)
 *  - Dynamic visitor-login / x-user session bootstrap with X-Client-Build signing
 *  - Supports Movies, TV Series (all seasons/episodes), and Anime (with TMDB & IMDb IDs)
 *  - Multi-quality extraction (4K/2160p, 1080p, 720p, 480p, 360p) across MP4 & DASH
 *  - Multi-Audio dub discovery (Hindi, English, Tamil, Telugu, Malayalam, Japanese, etc.)
 *  - Subtitle extraction with anti-placeholder filtering
 */

(function () {
  'use strict';

  var HOST_POOL = [
    'https://api.inmoviebox.com',
    'https://api4.aoneroom.com',
    'https://api3.aoneroom.com',
    'https://api6.aoneroom.com',
    'https://api5.aoneroom.com'
  ];

  var H5_HOST_POOL = [
    'https://123moviesfree.club',
    'https://h5-api.aoneroom.com'
  ];

  var BOOTSTRAP_FALLBACK_URL =
    'https://apig.inmoviebox.com/wefeed-mobile-bff/tab/ranking-list?tabId=0&categoryType=4516404531735022304&page=1&perPage=1';

  var TMDB_KEYS = [
    '1865f43a0549ca50d341dd9ab8b29f49',
    '439c478a771f35c05022f9feabcca01c',
    '6dc830f9624b43261325bed3bf7d0dfa',
    '5f39fd16e987a9e3fce30d55cf09b438'
  ];
  var TMDB_BASE_URL = 'https://api.themoviedb.org/3';
  var TMDB_MIRROR_URL = 'https://db.wecollege.net/3';

  var SECRET_KEY_DEFAULT_B64 = 'NzZpUmwwN3MweFNOOWpxbUVXQXQ3OUVCSlp1bElRSXNWNjRGWnIyTw==';
  var STOCK_CERT_SHA256 = '03d4b741632d136bc23e2de4c6adcdb7712f1980b619c183221801730bbd0410';
  var BUILD_TAG_SALT = 'oneroom';
  var DASH_STREAM_REFERER = 'https://sportslive.wine';

  var PACKAGE_NAME = 'com.community.oneroom';
  var VERSION_NAME = '4.0.01.0813.03';
  var VERSION_CODES = [50020117, 50020118, 50020119, 50020120, 50020121];
  var ANDROID_VERSIONS = [
    ['11', 'RP1A.200720.011'],
    ['12', 'S1B.220414.015'],
    ['13', 'TQ2A.230405.003']
  ];
  var DEVICE_MODELS = [
    ['Redmi', '23078RKD5C'],
    ['Redmi', '2201117TY'],
    ['Redmi', '2201117TG'],
    ['Redmi', '22101316G'],
    ['Redmi', 'M2012K11AG']
  ];
  var IP_PREFIXES = ['103.241', '49.36', '117.195', '106.198', '122.162', '157.32', '182.70', '103.58'];

  var RETRY_STATUSES = { 403: 1, 406: 1, 407: 1, 429: 1, 500: 1, 502: 1, 503: 1, 504: 1 };
  var REQUEST_TIMEOUT_MS = 6000;
  var MAX_HOST_ATTEMPTS = 3;
  var h5Disabled = false;

  var OptionalCryptoJS = null;
  if (typeof require === 'function') {
    try {
      OptionalCryptoJS = require('crypto-js');
    } catch (e) {}
  }

  /* =========================================================================
     Pure-JS UTF-8, Base64, MD5, and HMAC-MD5 (zero external dependencies)
     ========================================================================= */

  function utf8ToBytes(str) {
    var out = [];
    var s = String(str);
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) {
        out.push(c);
      } else if (c < 0x800) {
        out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        var c2 = s.charCodeAt(++i);
        var cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
        out.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f)
        );
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return out;
  }

  function bytesToUtf8(bytes) {
    var out = '';
    var i = 0;
    while (i < bytes.length) {
      var b1 = bytes[i++];
      if (b1 < 0x80) {
        out += String.fromCharCode(b1);
      } else if ((b1 & 0xe0) === 0xc0) {
        var b2 = bytes[i++];
        out += String.fromCharCode(((b1 & 0x1f) << 6) | (b2 & 0x3f));
      } else if ((b1 & 0xf0) === 0xe0) {
        var b2e = bytes[i++];
        var b3e = bytes[i++];
        out += String.fromCharCode(((b1 & 0x0f) << 12) | ((b2e & 0x3f) << 6) | (b3e & 0x3f));
      } else {
        var b2f = bytes[i++];
        var b3f = bytes[i++];
        var b4f = bytes[i++];
        var cp = (((b1 & 0x07) << 18) | ((b2f & 0x3f) << 12) | ((b3f & 0x3f) << 6) | (b4f & 0x3f)) - 0x10000;
        out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
      }
    }
    return out;
  }

  var B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

  function base64DecodeBytes(input) {
    var clean = String(input || '').replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/=]/g, '');
    while (clean.length % 4 !== 0) clean += '=';
    var out = [];
    for (var i = 0; i < clean.length; i += 4) {
      var e1 = B64_CHARS.indexOf(clean.charAt(i));
      var e2 = B64_CHARS.indexOf(clean.charAt(i + 1));
      var e3 = clean.charAt(i + 2) === '=' ? -1 : B64_CHARS.indexOf(clean.charAt(i + 2));
      var e4 = clean.charAt(i + 3) === '=' ? -1 : B64_CHARS.indexOf(clean.charAt(i + 3));
      out.push((e1 << 2) | (e2 >> 4));
      if (e3 !== -1) out.push(((e2 & 15) << 4) | (e3 >> 2));
      if (e4 !== -1) out.push(((e3 & 3) << 6) | e4);
    }
    return out;
  }

  function base64EncodeBytes(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i += 3) {
      var b1 = bytes[i];
      var has2 = i + 1 < bytes.length;
      var has3 = i + 2 < bytes.length;
      var b2 = has2 ? bytes[i + 1] : 0;
      var b3 = has3 ? bytes[i + 2] : 0;
      out += B64_CHARS.charAt(b1 >> 2);
      out += B64_CHARS.charAt(((b1 & 3) << 4) | (b2 >> 4));
      out += has2 ? B64_CHARS.charAt(((b2 & 15) << 2) | (b3 >> 6)) : '=';
      out += has3 ? B64_CHARS.charAt(b3 & 63) : '=';
    }
    return out;
  }

  var MD5_S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
  ];
  var MD5_K = [
    0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
    0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
    0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
    0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
    0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
    0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
    0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
    0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391
  ];

  function md5Bytes(inputBytes) {
    var msg = inputBytes.slice();
    var origBitLen = msg.length * 8;
    msg.push(0x80);
    while (msg.length % 64 !== 56) msg.push(0);
    var lowBits = origBitLen >>> 0;
    var highBits = Math.floor(origBitLen / 4294967296) >>> 0;
    for (var b = 0; b < 4; b++) msg.push((lowBits >>> (b * 8)) & 0xff);
    for (var b2 = 0; b2 < 4; b2++) msg.push((highBits >>> (b2 * 8)) & 0xff);

    var a0 = 0x67452301;
    var b0 = 0xefcdab89;
    var c0 = 0x98badcfe;
    var d0 = 0x10325476;

    for (var offset = 0; offset < msg.length; offset += 64) {
      var M = new Array(16);
      for (var j = 0; j < 16; j++) {
        var idx = offset + j * 4;
        M[j] = msg[idx] | (msg[idx + 1] << 8) | (msg[idx + 2] << 16) | (msg[idx + 3] << 24);
      }

      var A = a0;
      var B = b0;
      var C = c0;
      var D = d0;

      for (var i = 0; i < 64; i++) {
        var F;
        var g;
        if (i < 16) {
          F = (B & C) | (~B & D);
          g = i;
        } else if (i < 32) {
          F = (D & B) | (~D & C);
          g = (5 * i + 1) % 16;
        } else if (i < 48) {
          F = B ^ C ^ D;
          g = (3 * i + 5) % 16;
        } else {
          F = C ^ (B | ~D);
          g = (7 * i) % 16;
        }
        var sum = (A + F + MD5_K[i] + M[g]) | 0;
        var s = MD5_S[i];
        var rot = (sum << s) | (sum >>> (32 - s));
        A = D;
        D = C;
        C = B;
        B = (B + rot) | 0;
      }

      a0 = (a0 + A) | 0;
      b0 = (b0 + B) | 0;
      c0 = (c0 + C) | 0;
      d0 = (d0 + D) | 0;
    }

    var words = [a0, b0, c0, d0];
    var digest = [];
    for (var w = 0; w < 4; w++) {
      digest.push(
        words[w] & 0xff,
        (words[w] >>> 8) & 0xff,
        (words[w] >>> 16) & 0xff,
        (words[w] >>> 24) & 0xff
      );
    }
    return digest;
  }

  function md5HexFromBytes(bytes) {
    var d = md5Bytes(bytes);
    var hex = '';
    for (var i = 0; i < d.length; i++) {
      var h = d[i].toString(16);
      hex += h.length === 1 ? '0' + h : h;
    }
    return hex;
  }

  function hmacMd5Bytes(keyBytes, messageBytes) {
    var k = keyBytes.slice();
    if (k.length > 64) k = md5Bytes(k);
    while (k.length < 64) k.push(0);
    var oPad = new Array(64);
    var iPad = new Array(64);
    for (var i = 0; i < 64; i++) {
      oPad[i] = k[i] ^ 0x5c;
      iPad[i] = k[i] ^ 0x36;
    }
    var inner = md5Bytes(iPad.concat(messageBytes));
    return md5Bytes(oPad.concat(inner));
  }

  var SECRET_KEY_BYTES = (function () {
    var first = bytesToUtf8(base64DecodeBytes(SECRET_KEY_DEFAULT_B64));
    return base64DecodeBytes(first);
  })();

  function hmacMd5Base64(canonicalString) {
    if (OptionalCryptoJS && OptionalCryptoJS.HmacMD5 && OptionalCryptoJS.enc) {
      try {
        var keyWordArr = OptionalCryptoJS.enc.Base64.parse(
          OptionalCryptoJS.enc.Base64.parse(SECRET_KEY_DEFAULT_B64).toString(OptionalCryptoJS.enc.Utf8)
        );
        return OptionalCryptoJS.HmacMD5(canonicalString, keyWordArr).toString(OptionalCryptoJS.enc.Base64);
      } catch (e) {}
    }
    return base64EncodeBytes(hmacMd5Bytes(SECRET_KEY_BYTES, utf8ToBytes(canonicalString)));
  }

  /* =========================================================================
     Session, Client Identity, and Request Signing
     ========================================================================= */

  var sessionIdentity = null;
  var bearerToken = '';
  var bootstrapPromise = null;
  var activeHostIndex = 0;
  var activeH5HostIndex = 0;

  function randomHex(len) {
    var chars = '0123456789abcdef';
    var out = '';
    for (var i = 0; i < len; i++) {
      out += chars.charAt(Math.floor(Math.random() * 16));
    }
    return out;
  }

  function pickRandom(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  function getSessionIdentity() {
    if (sessionIdentity) return sessionIdentity;
    var android = pickRandom(ANDROID_VERSIONS);
    var device = pickRandom(DEVICE_MODELS);
    var versionCode = pickRandom(VERSION_CODES);
    var gaid = randomHex(8) + '-' + randomHex(4) + '-' + randomHex(4) + '-' + randomHex(4) + '-' + randomHex(12);
    var ipPrefix = pickRandom(IP_PREFIXES);
    var ipC = Math.floor(Math.random() * 250) + 1;
    var ipD = Math.floor(Math.random() * 250) + 1;

    sessionIdentity = {
      deviceId: randomHex(32),
      gaid: gaid,
      brand: device[0],
      model: device[1],
      osVersion: android[0],
      buildId: android[1],
      versionCode: versionCode,
      spoofedIp: ipPrefix + '.' + ipC + '.' + ipD,
      userAgent:
        PACKAGE_NAME + '/' + versionCode +
        ' (Linux; U; Android ' + android[0] + '; en_US; ' + device[1] +
        '; Build/' + android[1] + '; Cronet/135.0.7012.3)'
    };
    return sessionIdentity;
  }

  function decodeJwtExpiry(token) {
    try {
      var parts = String(token || '').split('.');
      if (parts.length < 2) return 0;
      var payload = JSON.parse(bytesToUtf8(base64DecodeBytes(parts[1])));
      return Number(payload && payload.exp) || 0;
    } catch (e) {
      return 0;
    }
  }

  function isTokenValid(token) {
    if (!token) return false;
    var exp = decodeJwtExpiry(token);
    if (!exp) return true;
    return exp > Math.floor(Date.now() / 1000) + 3600;
  }

  function generateXClientToken(ts) {
    var tsStr = String(ts);
    var rev = tsStr.split('').reverse().join('');
    return tsStr + ',' + md5HexFromBytes(utf8ToBytes(rev));
  }

  function generateXClientBuild(ts) {
    var sec = Math.floor(ts / 1000);
    var ms = String(ts % 1000);
    while (ms.length < 3) ms = '0' + ms;
    var rand = Math.floor(Math.random() * 1000);
    var stamp = String(sec) + ms + '000' + String(rand);
    var hash = md5HexFromBytes(utf8ToBytes(STOCK_CERT_SHA256 + BUILD_TAG_SALT + stamp));
    return stamp + '.' + hash;
  }

  function decodeQueryComponentSafe(s) {
    var str = String(s || '').replace(/\+/g, '%20');
    try {
      return decodeURIComponent(str);
    } catch (e) {
      return String(s || '');
    }
  }

  function parseUrlParts(urlStr) {
    var clean = String(urlStr || '').split('#')[0];
    var hostMatch = clean.match(/^https?:\/\/([^/]+)/i);
    var noProto = clean.replace(/^https?:\/\/[^/]+/i, '');
    if (!noProto || noProto.charAt(0) === '?') {
      noProto = '/' + noProto;
    }
    var qIdx = noProto.indexOf('?');
    var path = qIdx === -1 ? noProto : noProto.slice(0, qIdx);
    var query = qIdx === -1 ? '' : noProto.slice(qIdx + 1);
    if (query) {
      var pairs = query.split('&').filter(Boolean).map(function (seg) {
        var eq = seg.indexOf('=');
        if (eq === -1) return [decodeQueryComponentSafe(seg), ''];
        return [decodeQueryComponentSafe(seg.slice(0, eq)), decodeQueryComponentSafe(seg.slice(eq + 1))];
      });
      pairs.sort(function (a, b) {
        return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
      });
      query = pairs.map(function (kv) { return kv[0] + '=' + kv[1]; }).join('&');
    }
    return {
      host: hostMatch ? hostMatch[1] : '',
      canonicalPath: query ? path + '?' + query : path,
      raw: null
    };
  }

  function generateXTrSignature(method, accept, contentType, url, body, ts) {
    var parsed = parseUrlParts(url);
    var bodyLength = '';
    var bodyHash = '';
    if (body !== null && body !== undefined && body !== '') {
      var allBytes = utf8ToBytes(body);
      bodyLength = String(allBytes.length);
      var slice = allBytes.length > 102400 ? allBytes.slice(0, 102400) : allBytes;
      bodyHash = md5HexFromBytes(slice);
    }
    var canonical = [
      method.toUpperCase(),
      accept || '',
      contentType || '',
      bodyLength,
      String(ts),
      bodyHash,
      parsed.canonicalPath
    ].join('\n');
    return String(ts) + '|2|' + hmacMd5Base64(canonical);
  }

  function buildSignedHeaders(method, url, body, customHeaders, includeAuth) {
    var id = getSessionIdentity();
    var ts = Date.now();
    var headersIn = customHeaders || {};
    var accept = headersIn.Accept || 'application/json';
    var contentType = headersIn['Content-Type'] || (body !== null ? 'application/json; charset=utf-8' : 'application/json');
    var buildTag = generateXClientBuild(ts);

    var clientInfo = JSON.stringify({
      package_name: PACKAGE_NAME,
      version_name: VERSION_NAME,
      version_code: id.versionCode,
      os: 'android',
      os_version: id.osVersion,
      install_ch: 'ps',
      device_id: id.deviceId,
      install_store: 'ps',
      gaid: id.gaid,
      brand: id.brand,
      model: id.model,
      system_language: 'en',
      net: 'NETWORK_WIFI',
      region: 'US',
      timezone: 'Asia/Kolkata',
      sp_code: '40401',
      'X-Play-Mode': '2',
      'X-Client-Build': buildTag
    });

    var headers = {
      'User-Agent': id.userAgent,
      'Accept': accept,
      'Content-Type': contentType,
      'x-client-token': generateXClientToken(ts),
      'x-tr-signature': generateXTrSignature(method, accept, contentType, url, body, ts),
      'x-client-build': buildTag,
      'x-client-info': clientInfo,
      'x-client-status': '0',
      'x-forwarded-for': id.spoofedIp
    };

    for (var key in headersIn) {
      if (Object.prototype.hasOwnProperty.call(headersIn, key)) {
        headers[key] = headersIn[key];
      }
    }
    if (includeAuth && bearerToken) {
      headers.Authorization = 'Bearer ' + bearerToken;
    }
    return headers;
  }

  function fetchWithTimeout(url, options, timeoutMs) {
    var ms = timeoutMs || REQUEST_TIMEOUT_MS;
    var timer;
    var timeoutPromise = new Promise(function (_, reject) {
      timer = setTimeout(function () {
        reject(new Error('Request timeout (' + ms + 'ms)'));
      }, ms);
    });
    return Promise.race([fetch(url, options), timeoutPromise]).then(
      function (res) {
        clearTimeout(timer);
        return res;
      },
      function (err) {
        clearTimeout(timer);
        throw err;
      }
    );
  }

  function absorbXUserHeader(res) {
    if (!res || !res.headers || typeof res.headers.get !== 'function') return '';
    var xUser = res.headers.get('x-user');
    if (!xUser) return '';
    try {
      var parsed = JSON.parse(xUser);
      if (parsed && parsed.token) {
        bearerToken = parsed.token;
        return parsed.token;
      }
    } catch (e) {}
    return '';
  }

  function replaceUrlOrigin(urlStr, newBase) {
    return String(urlStr).replace(/^https?:\/\/[^/]+/, newBase);
  }

  function sendRawSignedRequest(method, pathOrUrl, body, customHeaders, includeAuth) {
    var isFullUrl = /^https?:\/\//i.test(pathOrUrl);
    var parsed = isFullUrl ? parseUrlParts(pathOrUrl) : null;
    var targets;

    if (isFullUrl && parsed && HOST_POOL.every(function (h) { return h.indexOf(parsed.host) === -1; })) {
      targets = [pathOrUrl];
    } else {
      var relPath = isFullUrl ? String(pathOrUrl).replace(/^https?:\/\/[^/]+/, '') : pathOrUrl;
      targets = [];
      var hostCount = Math.min(MAX_HOST_ATTEMPTS, HOST_POOL.length);
      for (var i = 0; i < hostCount; i++) {
        var idx = (activeHostIndex + i) % HOST_POOL.length;
        targets.push(HOST_POOL[idx] + relPath);
      }
    }

    var attemptIndex = 0;
    function tryNext() {
      if (attemptIndex >= targets.length) {
        return Promise.resolve({ ok: false, status: 0, data: null, authError: false });
      }
      var targetUrl = targets[attemptIndex];
      var hostOffset = (activeHostIndex + attemptIndex) % HOST_POOL.length;
      attemptIndex++;

      var headers = buildSignedHeaders(method, targetUrl, body, customHeaders, includeAuth);
      var opts = { method: method, headers: headers };
      if (body !== null && body !== undefined) opts.body = body;

      return fetchWithTimeout(targetUrl, opts, REQUEST_TIMEOUT_MS).then(function (res) {
        absorbXUserHeader(res);
        var status = res.status;
        if (RETRY_STATUSES[status]) {
          if (status === 401 || status === 403) {
            return tryNext().then(function (nextRes) {
              if (!nextRes.ok) nextRes.authError = true;
              return nextRes;
            });
          }
          return tryNext();
        }
        if (status === 401) {
          return { ok: false, status: 401, data: null, authError: true };
        }
        if (!res.ok) {
          return { ok: false, status: status, data: null, authError: false };
        }
        return res.text().then(function (text) {
          var parsedJson = null;
          try {
            parsedJson = JSON.parse(text);
          } catch (e) {
            parsedJson = text;
          }
          if (targets.length > 1) activeHostIndex = hostOffset;
          if (parsedJson && typeof parsedJson.code === 'number' && parsedJson.code !== 0) {
            var msg = String(parsedJson.message || '');
            var isAuthMsg = /token|auth|login/i.test(msg);
            if (isAuthMsg) return { ok: false, status: status, data: parsedJson, authError: true };
            return tryNext();
          }
          return { ok: true, status: status, data: parsedJson, authError: false };
        });
      }).catch(function () {
        return tryNext();
      });
    }

    return tryNext();
  }

  function ensureSession(forceRefresh) {
    if (!forceRefresh && isTokenValid(bearerToken) && bearerToken) {
      return Promise.resolve(bearerToken);
    }
    if (forceRefresh) {
      bearerToken = '';
    }
    if (bootstrapPromise) return bootstrapPromise;

    bootstrapPromise = sendRawSignedRequest('POST', '/wefeed-mobile-bff/user-api/visitor-login', '{}', null, false)
      .then(function (res) {
        if (res.ok && res.data && res.data.data && res.data.data.token) {
          bearerToken = res.data.data.token;
          return bearerToken;
        }
        if (bearerToken) return bearerToken;
        return sendRawSignedRequest('GET', '/wefeed-mobile-bff/tab-operating?page=1&tabId=0&version=', null, null, false)
          .then(function () {
            if (bearerToken) return bearerToken;
            return sendRawSignedRequest('GET', BOOTSTRAP_FALLBACK_URL, null, null, false)
              .then(function () { return bearerToken; });
          });
      })
      .catch(function () {
        return bearerToken;
      })
      .then(function (tok) {
        bootstrapPromise = null;
        return tok;
      }, function () {
        bootstrapPromise = null;
        return bearerToken;
      });

    return bootstrapPromise;
  }

  function movieBoxRequest(method, pathOrUrl, body, customHeaders) {
    return ensureSession(false).then(function () {
      return sendRawSignedRequest(method, pathOrUrl, body, customHeaders, true);
    }).then(function (res) {
      if (!res.ok && res.authError) {
        return ensureSession(true).then(function () {
          return sendRawSignedRequest(method, pathOrUrl, body, customHeaders, true);
        });
      }
      return res;
    }).then(function (res) {
      return res && res.ok ? res.data : null;
    });
  }

  /* =========================================================================
     TMDB & IMDb Metadata Resolution
     ========================================================================= */

  function fetchJsonSafe(url) {
    return fetchWithTimeout(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
        'Accept': 'application/json'
      }
    }, 6000).then(function (res) {
      if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : 0));
      return res.json();
    });
  }

  function raceSuccess(promises) {
    if (!promises || promises.length === 0) {
      return Promise.reject(new Error('All attempts failed'));
    }
    return new Promise(function (resolve, reject) {
      var remaining = promises.length;
      var settled = false;
      var lastErr = null;
      promises.forEach(function (p) {
        Promise.resolve(p).then(function (val) {
          if (!settled && val) {
            settled = true;
            resolve(val);
          } else {
            remaining--;
            if (!settled && remaining === 0) {
              reject(lastErr || new Error('All attempts failed'));
            }
          }
        }, function (err) {
          lastErr = err;
          remaining--;
          if (!settled && remaining === 0) {
            reject(lastErr || new Error('All attempts failed'));
          }
        });
      });
    });
  }

  function resolveImdbToTmdb(imdbId, mediaType) {
    var isTv = /^(tv|series|show|anime|tvshow|tv_show)$/i.test(String(mediaType || ''));
    return fetchTmdbPath('/find/' + encodeURIComponent(imdbId) + '?external_source=imdb_id')
      .then(function (data) {
        var rows = isTv ? (data && data.tv_results) : (data && data.movie_results);
        if (rows && rows[0] && rows[0].id) return String(rows[0].id);
        var altRows = isTv ? (data && data.movie_results) : (data && data.tv_results);
        if (altRows && altRows[0] && altRows[0].id) return String(altRows[0].id);
        return null;
      })
      .catch(function () {
        return null;
      });
  }

  function parseTmdbPayload(data, mediaType, resolvedId, imdbId) {
    var isTv = mediaType !== 'movie';
    var title = isTv ? (data.name || data.original_name || data.title) : (data.title || data.original_title || data.name);
    var originalTitle = isTv ? (data.original_name || data.name) : (data.original_title || data.title);
    var relDate = data.release_date || data.first_air_date || '';
    var year = relDate ? relDate.substring(0, 4) : '';
    var origLang = data.original_language || '';
    var isAnime = mediaType === 'anime' || origLang === 'ja';
    if (!isAnime && Array.isArray(data.genres)) {
      isAnime = data.genres.some(function (g) {
        return g && (g.id === 16 || (g.name && g.name.toLowerCase() === 'animation'));
      });
    }
    return {
      title: title || '',
      originalTitle: originalTitle || '',
      year: year,
      originalLanguage: origLang,
      isAnime: isAnime,
      tmdbId: resolvedId ? String(resolvedId) : '',
      imdbId: imdbId ? String(imdbId) : (data && data.imdb_id ? String(data.imdb_id) : ''),
      seasons: Array.isArray(data && data.seasons) ? data.seasons : null
    };
  }

  function fetchTmdbPath(tmdbPath) {
    var sep = tmdbPath.indexOf('?') === -1 ? '?' : '&';
    var mirrorUrl = TMDB_MIRROR_URL + tmdbPath + sep + 'language=en-US';
    var primaryUrl = TMDB_BASE_URL + tmdbPath + sep + 'api_key=' + encodeURIComponent(TMDB_KEYS[0]);

    function tryRemainingKeys(idx) {
      if (idx >= TMDB_KEYS.length) {
        return Promise.reject(new Error('All TMDB endpoints failed'));
      }
      var url = TMDB_BASE_URL + tmdbPath + sep + 'api_key=' + encodeURIComponent(TMDB_KEYS[idx]);
      return fetchJsonSafe(url).catch(function () {
        return tryRemainingKeys(idx + 1);
      });
    }

    return raceSuccess([
      fetchJsonSafe(mirrorUrl),
      fetchJsonSafe(primaryUrl)
    ]).catch(function () {
      return tryRemainingKeys(1);
    });
  }

  function fetchTmdbDetails(id, mediaType, extraArgs) {
    var extra = extraArgs || {};
    var idStr = String(id || '').trim();
    if (!idStr) return Promise.resolve(null);

    var isImdb = /^tt\d+$/i.test(idStr);
    if (extra.title || extra.name) {
      var yearFromExtra = extra.year || (extra.releaseDate ? String(extra.releaseDate).substring(0, 4) : '');
      var origLang = extra.originalLanguage || extra.original_language || '';
      var hasAnimeFlag = extra.isAnime !== undefined || Boolean(origLang);
      if (yearFromExtra && (mediaType === 'movie' || hasAnimeFlag)) {
        return Promise.resolve({
          title: extra.title || extra.name,
          originalTitle: extra.originalTitle || extra.original_title || extra.title || extra.name,
          year: String(yearFromExtra),
          originalLanguage: origLang,
          isAnime: Boolean(extra.isAnime || mediaType === 'anime' || origLang === 'ja'),
          tmdbId: isImdb ? '' : idStr,
          imdbId: isImdb ? idStr : (extra.imdbId || ''),
          seasons: Array.isArray(extra.seasons) ? extra.seasons : null
        });
      }
    }

    var tmdbIdPromise = isImdb ? resolveImdbToTmdb(idStr, mediaType) : Promise.resolve(idStr);

    return tmdbIdPromise.then(function (resolvedId) {
      var tType = mediaType === 'movie' ? 'movie' : 'tv';
      var knownImdb = isImdb ? idStr : (extra.imdbId || '');
      if (!resolvedId) {
        if (!isImdb) return null;
        var cUrl = 'https://v3-cinemeta.strem.io/meta/' + (tType === 'tv' ? 'series' : 'movie') + '/' + encodeURIComponent(idStr) + '.json';
        return fetchJsonSafe(cUrl).then(function (c) {
          if (!c || !c.meta || !c.meta.name) return null;
          var genres = Array.isArray(c.meta.genres) ? c.meta.genres : [];
          return {
            title: c.meta.name,
            originalTitle: c.meta.name,
            year: c.meta.year ? String(c.meta.year).substring(0, 4) : '',
            originalLanguage: '',
            isAnime: mediaType === 'anime' || genres.indexOf('Animation') >= 0,
            tmdbId: '',
            imdbId: idStr,
            seasons: null,
            cinemetaVideos: Array.isArray(c.meta.videos) ? c.meta.videos : null
          };
        }).catch(function () { return null; });
      }

      return fetchTmdbPath('/' + tType + '/' + encodeURIComponent(resolvedId))
        .then(function (data) { return parseTmdbPayload(data, mediaType, resolvedId, knownImdb); })
        .catch(function () { return null; });
    });
  }

  function sumPriorSeasonEpisodes(seasons, targetSeason) {
    if (!Array.isArray(seasons)) return 0;
    var total = 0;
    for (var i = 0; i < seasons.length; i++) {
      var s = seasons[i];
      if (!s) continue;
      var sNum = Number(s.season_number);
      if (sNum >= 1 && sNum < targetSeason) {
        total += Number(s.episode_count || 0);
      }
    }
    return total;
  }

  function resolveAbsoluteFromCinemeta(imdbId, season, episode, cachedVideos) {
    var videosPromise = Array.isArray(cachedVideos)
      ? Promise.resolve(cachedVideos)
      : (imdbId
        ? fetchJsonSafe('https://v3-cinemeta.strem.io/meta/series/' + encodeURIComponent(imdbId) + '.json')
            .then(function (c) { return (c && c.meta && Array.isArray(c.meta.videos)) ? c.meta.videos : null; })
            .catch(function () { return null; })
        : Promise.resolve(null));

    return videosPromise.then(function (videos) {
      if (!Array.isArray(videos) || videos.length === 0) return null;
      var priorCount = 0;
      var matched = null;
      for (var i = 0; i < videos.length; i++) {
        var v = videos[i];
        if (!v) continue;
        var vSe = Number(v.season || 0);
        if (vSe >= 1 && vSe < season) {
          priorCount++;
        } else if (vSe === season && Number(v.episode) === episode) {
          matched = v;
        }
      }
      if (!matched) return null;
      return { absoluteEpisode: priorCount + episode, relativeEpisode: episode, title: matched.name || '' };
    });
  }

  function resolveEpisodeMapping(tmdbId, details, season, episode) {
    var d = details || {};
    var idStr = String(d.tmdbId || tmdbId || '').trim();
    var isImdb = /^tt\d+$/i.test(idStr);
    var tmdbIdPromise = (d.tmdbId)
      ? Promise.resolve(d.tmdbId)
      : (isImdb ? resolveImdbToTmdb(idStr, 'tv') : Promise.resolve(idStr));

    return tmdbIdPromise.then(function (resolvedId) {
      var imdbId = d.imdbId || (isImdb ? idStr : '');
      if (!resolvedId) {
        return resolveAbsoluteFromCinemeta(imdbId, season, episode, d.cinemetaVideos).then(function (cm) {
          return {
            absoluteEpisode: cm ? cm.absoluteEpisode : episode,
            relativeEpisode: episode
          };
        });
      }

      var seasonsPromise = Array.isArray(d.seasons)
        ? Promise.resolve(d.seasons)
        : fetchTmdbPath('/tv/' + encodeURIComponent(resolvedId))
            .then(function (showData) {
              if (showData && Array.isArray(showData.seasons)) {
                d.seasons = showData.seasons;
                return showData.seasons;
              }
              return null;
            })
            .catch(function () { return null; });

      var seasonEpPromise = fetchTmdbPath('/tv/' + encodeURIComponent(resolvedId) + '/season/' + encodeURIComponent(season))
        .catch(function () { return null; });

      return Promise.all([seasonsPromise, seasonEpPromise]).then(function (pair) {
        var seasons = pair[0];
        var seasonData = pair[1];
        var priorCount = sumPriorSeasonEpisodes(seasons, season);
        var episodes = (seasonData && Array.isArray(seasonData.episodes)) ? seasonData.episodes : [];

        if (episodes.length > 0) {
          var firstEpNum = Number(episodes[0].episode_number || 0);
          var usesContinuousNumbering = firstEpNum > 1 && (priorCount === 0 || firstEpNum >= Math.max(2, Math.floor(priorCount * 0.7)));

          if (usesContinuousNumbering) {
            var matchIdx = -1;
            for (var i = 0; i < episodes.length; i++) {
              if (Number(episodes[i].episode_number) === episode) {
                matchIdx = i;
                break;
              }
            }
            if (matchIdx !== -1) {
              return { absoluteEpisode: episode, relativeEpisode: matchIdx + 1 };
            }
            if (episode >= 1 && episode <= episodes.length) {
              var epObj = episodes[episode - 1];
              var absNum = Number(epObj && epObj.episode_number);
              return {
                absoluteEpisode: absNum > 0 ? absNum : (priorCount + episode),
                relativeEpisode: episode
              };
            }
            // If the requested episode already exceeds priorCount (continuous numbering), keep it as-is
            if (episode >= firstEpNum || (priorCount > 0 && episode > priorCount)) {
              return {
                absoluteEpisode: episode,
                relativeEpisode: priorCount > 0 ? Math.max(1, episode - priorCount) : episode
              };
            }
            // Fallback for minor season boundary discrepancies (e.g. Cinemeta vs TMDB)
            return resolveAbsoluteFromCinemeta(imdbId, season, episode, d.cinemetaVideos).then(function (cm) {
              if (cm && cm.title) {
                var targetName = normalizeTitle(cm.title);
                for (var j = 0; j < episodes.length; j++) {
                  if (normalizeTitle(episodes[j].name) === targetName) {
                    return {
                      absoluteEpisode: Number(episodes[j].episode_number) || (priorCount + j + 1),
                      relativeEpisode: j + 1
                    };
                  }
                }
              }
              return { absoluteEpisode: priorCount + episode, relativeEpisode: episode };
            });
          }

          if (episode >= 1 && episode <= episodes.length) {
            return { absoluteEpisode: priorCount + episode, relativeEpisode: episode };
          }
          if (priorCount > 0 && episode > priorCount) {
            return { absoluteEpisode: episode, relativeEpisode: Math.max(1, episode - priorCount) };
          }
          return { absoluteEpisode: priorCount + episode, relativeEpisode: episode };
        }

        if (priorCount > 0) {
          var fallbackAbs = episode > priorCount ? episode : (priorCount + episode);
          return { absoluteEpisode: fallbackAbs, relativeEpisode: episode };
        }

        return resolveAbsoluteFromCinemeta(imdbId, season, episode, d.cinemetaVideos).then(function (cm) {
          return {
            absoluteEpisode: cm ? cm.absoluteEpisode : episode,
            relativeEpisode: episode
          };
        });
      });
    });
  }

  /* =========================================================================
     Search & Candidate Scoring (Movies, Series, Anime vs Live Action)
     ========================================================================= */

  function normalizeTitle(s) {
    if (!s) return '';
    return String(s)
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\bS\d+(?:-S\d+)?\b/gi, ' ')
      .replace(/\b(dub|dubbed|sub|subbed|hd|4k|hindi|tamil|telugu|malayalam|kannada|english|dual audio|netflix)\b/gi, ' ')
      .toLowerCase()
      .replace(/:/g, ' ')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function searchMovieBox(query) {
    var payload = JSON.stringify({ keyword: query, page: 1, perPage: 20, subjectType: 0 });
    return movieBoxRequest('POST', '/wefeed-mobile-bff/subject-api/search', payload)
      .then(function (res) {
        var items = res && res.data && (res.data.items || res.data.list);
        if (Array.isArray(items) && items.length > 0) return items;
        var payloadV2 = JSON.stringify({ page: 1, perPage: 20, keyword: query, restrictKid: 0 });
        return movieBoxRequest('POST', '/wefeed-mobile-bff/subject-api/search/v2', payloadV2)
          .then(function (resV2) {
            var groups = resV2 && resV2.data && resV2.data.results;
            if (!Array.isArray(groups)) return [];
            var all = [];
            groups.forEach(function (g) {
              if (g && Array.isArray(g.subjects)) all = all.concat(g.subjects);
            });
            return all;
          });
      });
  }

  function findBestMatch(subjects, details, mediaType) {
    if (!Array.isArray(subjects) || subjects.length === 0) return null;
    var normTarget = normalizeTitle(details.title);
    var normOrig = details.originalTitle ? normalizeTitle(details.originalTitle) : '';
    var targetType = mediaType === 'movie' ? 1 : 2;
    var targetYear = details.year ? parseInt(details.year, 10) : 0;

    var bestMatch = null;
    var bestScore = 0;

    for (var i = 0; i < subjects.length; i++) {
      var s = subjects[i];
      if (!s || s.subjectType !== targetType) continue;

      var rawTitle = String(s.title || '');
      var normCand = normalizeTitle(rawTitle);
      if (!normCand) continue;

      var score = 0;
      if (normCand === normTarget || (normOrig && normCand === normOrig)) {
        score += 60;
      } else if (
        normCand.indexOf(normTarget) !== -1 ||
        normTarget.indexOf(normCand) !== -1 ||
        (normOrig && (normCand.indexOf(normOrig) !== -1 || normOrig.indexOf(normCand) !== -1))
      ) {
        score += 25;
      } else {
        continue;
      }

      var candYearStr = s.year || (s.releaseDate ? String(s.releaseDate).substring(0, 4) : '');
      var candYear = candYearStr ? parseInt(candYearStr, 10) : 0;
      if (targetYear && candYear) {
        var diff = Math.abs(targetYear - candYear);
        if (diff === 0) score += 40;
        else if (diff === 1) score += 25;
        else if (diff >= 3) score -= 50;
      }

      var genreStr = String(s.genre || '').toLowerCase();
      var titleLower = rawTitle.toLowerCase();
      var isCandAnime = genreStr.indexOf('anime') !== -1 || genreStr.indexOf('animation') !== -1;
      var isCandNetflixLive = titleLower.indexOf('[netflix]') !== -1 || titleLower.indexOf('live action') !== -1 || titleLower.indexOf('live-action') !== -1;

      if (details.isAnime) {
        if (isCandAnime) score += 50;
        if (isCandNetflixLive) score -= 60;
      } else {
        if (isCandAnime) score -= 60;
        if (isCandNetflixLive) score += 20;
      }

      if (s.hasResource === false) score -= 25;
      else if (s.hasResource === true) score += 15;

      // Slightly prefer un-tagged base entry when available (it lists all dubs via subject-api/get)
      if (!/\[[^\]]+\]/.test(rawTitle)) score += 3;

      if (score > bestScore) {
        bestScore = score;
        bestMatch = s;
      }
    }

    return bestScore >= 45 ? bestMatch : null;
  }

  /* =========================================================================
     Stream Helpers, Placeholder Filtering & Formatters
     ========================================================================= */

  function isPlaceholderStream(url) {
    if (!url || typeof url !== 'string') return true;
    var lower = url.toLowerCase();
    if (lower.indexOf('macdn.aoneroom.com') !== -1 && lower.indexOf('/other/') !== -1) return true;
    if (lower.indexOf('b164fbfb4347792950bdfbfb563d39d9') !== -1) return true;
    if (lower.indexOf('1c7de0bd3393702d9191801f15f88f8d') !== -1) return true;
    if (lower.indexOf('9a0461bc39da389663bf3dbb17091d3f') !== -1) return true;
    return /\/notice\.mp4(?:$|[?#])/i.test(lower);
  }

  function isPreviewStream(url) {
    return /\/preview\//i.test(String(url || ''));
  }

  function isDummySubtitle(cap) {
    if (!cap || !cap.url) return true;
    var url = String(cap.url).toLowerCase();
    if (url.indexOf('aa348f2541d13ffe') !== -1) return true;
    var size = parseInt(cap.size || '0', 10) || 0;
    if (size > 0 && size <= 50) return true;
    var lanName = String(cap.lanName || '').trim().toLowerCase();
    if (lanName === 'in' && (size === 0 || size <= 100)) return true;
    return false;
  }

  function parseQualityNumber(value) {
    var m = String(value || '').match(/(\d{3,4})/);
    return m ? parseInt(m[1], 10) : 0;
  }

  function normalizeQualityLabel(num) {
    if (!num) return 'Auto';
    if (num >= 2160) return '4K';
    return num + 'p';
  }

  function formatBytes(bytesVal) {
    var bytes = Number(bytesVal);
    if (!isFinite(bytes) || bytes <= 0) return '';
    if (bytes >= 1073741824) return (bytes / 1073741824).toFixed(2) + ' GB';
    if (bytes >= 1048576) return Math.round(bytes / 1048576) + ' MB';
    return Math.round(bytes / 1024) + ' KB';
  }

  function getFormatType(url, declared) {
    if (declared) {
      var d = String(declared).toUpperCase();
      if (d === 'DASH' || d === 'HLS' || d === 'MP4' || d === 'MKV') return d;
    }
    var u = String(url || '').toLowerCase();
    if (u.indexOf('.mpd') !== -1) return 'DASH';
    if (u.indexOf('.m3u8') !== -1) return 'HLS';
    if (u.indexOf('.mkv') !== -1) return 'MKV';
    if (u.indexOf('.mp4') !== -1) return 'MP4';
    return 'MP4';
  }

  var LANG_MAP = {
    ar: 'Arabic',
    bn: 'Bengali',
    de: 'German',
    en: 'English',
    es: 'Spanish',
    esla: 'Spanish (LatAm)',
    fr: 'French',
    hi: 'Hindi',
    id: 'Indonesian',
    it: 'Italian',
    ja: 'Japanese',
    kn: 'Kannada',
    ko: 'Korean',
    ml: 'Malayalam',
    mr: 'Marathi',
    pt: 'Portuguese',
    ptbr: 'Portuguese (BR)',
    ru: 'Russian',
    ta: 'Tamil',
    te: 'Telugu',
    th: 'Thai',
    tr: 'Turkish',
    ur: 'Urdu',
    vi: 'Vietnamese',
    zh: 'Chinese'
  };

  function resolveAudioMeta(rawLang, lanCode, isSubOnly) {
    var code = String(lanCode || '').toLowerCase().trim();
    var cleaned = String(rawLang || '')
      .replace(/\b(dub|dubbed|audio|channel)\b/gi, ' ')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    var label = '';
    if (code && LANG_MAP[code]) {
      label = LANG_MAP[code];
    } else {
      var tokenMatch = cleaned.match(/^([a-z]{2,4})(?:\s|$)/i);
      var key = tokenMatch ? tokenMatch[1].toLowerCase() : '';
      if (key && LANG_MAP[key]) {
        label = LANG_MAP[key];
        code = key;
      } else if (cleaned && cleaned.toLowerCase() !== 'original') {
        label = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
      } else {
        label = 'Original';
        if (!code) code = 'en';
      }
    }

    if (isSubOnly && label.toLowerCase().indexOf('sub') === -1) {
      label += ' Sub';
    }
    return {
      label: label,
      code: code === 'esla' ? 'es' : (code || 'en')
    };
  }

  function extractPolicyResource(signCookie) {
    if (!signCookie || typeof signCookie !== 'string') return null;
    var edgeMatch = signCookie.match(/Edge-Cache-Cookie=urlprefix=([^:;\s]+)/);
    if (edgeMatch) {
      try {
        var decoded = bytesToUtf8(base64DecodeBytes(edgeMatch[1])).replace(/\/+$/, '');
        if (decoded && /^https?:\/\//i.test(decoded)) return decoded + '/index.mpd';
      } catch (e) {}
    }
    var cfMatch = signCookie.match(/CloudFront-Policy=([^;]+)/);
    if (cfMatch) {
      try {
        var raw = cfMatch[1].replace(/~/g, '/').replace(/_/g, '=').replace(/-/g, '+');
        var root = JSON.parse(bytesToUtf8(base64DecodeBytes(raw)));
        var res = root && root.Statement && root.Statement[0] && root.Statement[0].Resource;
        if (res && typeof res === 'string') {
          var trimmed = res.replace(/[*/]+$/, '');
          return /\.mpd$/i.test(trimmed) ? trimmed : trimmed + '/index.mpd';
        }
      } catch (e) {}
    }
    return null;
  }

  function buildMediaHeaders(url, signCookie, signHeaderKey, mediaReferer, mediaOrigin) {
    var id = getSessionIdentity();
    var isAdaptive = /\.(mpd|m3u8)(?:$|[?#])/i.test(String(url || ''));
    var isDirectMp4 = /\.mp4(?:$|[?#])/i.test(String(url || ''));
    if (isDirectMp4 && !signCookie && !mediaReferer) {
      return {};
    }
    var headers = {
      'User-Agent': (isAdaptive || mediaReferer)
        ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36'
        : id.userAgent,
      'Accept': '*/*'
    };
    if (mediaReferer) {
      headers.Referer = mediaReferer;
      if (mediaOrigin) headers.Origin = mediaOrigin;
    } else if (isAdaptive) {
      headers.Referer = DASH_STREAM_REFERER;
    }
    if (signCookie) {
      headers[signHeaderKey || 'Cookie'] = signCookie;
    }
    return headers;
  }

  function extractDetailPath(subjectData) {
    if (!subjectData) return '';
    if (subjectData.detailPath) return String(subjectData.detailPath).trim();
    var detailUrl = String(subjectData.detailUrl || '').split('?')[0].replace(/\/+$/, '');
    if (!detailUrl) return '';
    var idx = detailUrl.lastIndexOf('/');
    return idx === -1 ? detailUrl : detailUrl.slice(idx + 1);
  }

  var h5DisabledUntil = 0;

  function fetchH5Play(subjectId, season, episode, detailPath) {
    if (!detailPath || Date.now() < h5DisabledUntil) return Promise.resolve(null);

    function attemptH5(allowRefresh) {
      return ensureSession(false).then(function (tok) {
        if (!tok) return null;
        var hostCount = Math.min(H5_HOST_POOL.length, 2);
        var attemptIdx = 0;

        function tryNextHost() {
          if (attemptIdx >= hostCount) {
            h5DisabledUntil = Date.now() + 60000;
            return Promise.resolve(null);
          }
          var offset = (activeH5HostIndex + attemptIdx) % H5_HOST_POOL.length;
          var host = H5_HOST_POOL[offset];
          attemptIdx++;

          var playUrl = host + '/wefeed-h5api-bff/subject/play?subjectId=' + encodeURIComponent(subjectId) +
            '&se=' + encodeURIComponent(season) +
            '&ep=' + encodeURIComponent(episode) +
            '&detailPath=' + encodeURIComponent(detailPath) +
            '&streamSignType=1&supportCodecs%5Bhevc%5D=1&supportCodecs%5Bh264%5D=1';
          var referer = host + '/movies/' + detailPath + '?id=' + encodeURIComponent(subjectId) + '&type=/movie/detail&lang=en';

          return fetchWithTimeout(playUrl, {
            method: 'GET',
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',
              'Referer': referer,
              'Accept': 'application/json',
              'x-client-info': '{"timezone":"Asia/Kolkata"}',
              'x-request-lang': 'en',
              'x-vip-restrict': '0',
              'x-no-high-risk-restrict': '0',
              'x-source': 'moviebox',
              'Authorization': 'Bearer ' + bearerToken
            }
          }, 3800).then(function (res) {
            if (!res) return tryNextHost();
            if (res.status === 401 && allowRefresh) {
              return ensureSession(true).then(function () { return attemptH5(false); });
            }
            if (!res.ok) return tryNextHost();
            return res.text().then(function (text) {
              var parsed;
              try {
                parsed = JSON.parse(text);
              } catch (e) {
                return tryNextHost();
              }
              if (!parsed || typeof parsed !== 'object') return tryNextHost();
              if (typeof parsed.code === 'number' && parsed.code !== 0) {
                if (/token|auth|login/i.test(String(parsed.message || '')) && allowRefresh) {
                  return ensureSession(true).then(function () { return attemptH5(false); });
                }
                return tryNextHost();
              }
              activeH5HostIndex = offset;
              h5DisabledUntil = 0;
              var data = parsed.data || {};
              return {
                streams: Array.isArray(data.streams) ? data.streams : [],
                dash: Array.isArray(data.dash) ? data.dash : [],
                captions: Array.isArray(data.captions) ? data.captions : [],
                mediaHost: host
              };
            });
          }).catch(function () {
            return tryNextHost();
          });
        }

        return tryNextHost();
      });
    }

    return attemptH5(true);
  }

  /* =========================================================================
     Subtitles & Multi-Endpoint Stream Extraction
     ========================================================================= */

  var MAX_SUBTITLES_PER_STREAM = 6;

  function subtitleLanguageRank(code, name) {
    var c = String(code || '').toLowerCase();
    var n = String(name || '').toLowerCase();
    if (c === 'en' || n.indexOf('english') === 0) return 100;
    if (c === 'hi' || n.indexOf('hindi') === 0) return 90;
    if (c === 'ta' || n.indexOf('tamil') === 0) return 75;
    if (c === 'te' || n.indexOf('telugu') === 0) return 70;
    if (c === 'ja' || n.indexOf('japanese') === 0) return 65;
    if (c === 'es' || n.indexOf('spanish') === 0) return 55;
    if (c === 'ar' || n.indexOf('arabic') === 0) return 45;
    return 20;
  }

  function formatSubtitleEntry(cap, langLabel) {
    var langName = cap.lanName || LANG_MAP[cap.lan] || cap.language || 'English';
    var code = cap.lan || cap.language || langName;
    return {
      url: cap.url,
      language: code,
      name: langName + (langLabel ? ' (' + langLabel + ')' : ''),
      _rank: subtitleLanguageRank(code, langName)
    };
  }

  function dedupAndLimitSubtitles(subsList) {
    var seenPaths = {};
    var seenLangs = {};
    var unique = [];
    (subsList || []).forEach(function (s) {
      if (!s || !s.url) return;
      var pathKey = String(s.url).split('?')[0];
      var langKey = String(s.language || '').toLowerCase() + '|' + String(s.name || '').toLowerCase();
      if (seenPaths[pathKey] || seenLangs[langKey]) return;
      seenPaths[pathKey] = true;
      seenLangs[langKey] = true;
      unique.push({
        url: s.url,
        language: s.language,
        name: s.name,
        _rank: s._rank || subtitleLanguageRank(s.language, s.name)
      });
    });

    unique.sort(function (a, b) {
      return (b._rank || 0) - (a._rank || 0);
    });

    return unique.slice(0, MAX_SUBTITLES_PER_STREAM).map(function (s) {
      return { url: s.url, language: s.language, name: s.name };
    });
  }

  function fetchDubSubtitles(subjectId, captionResourceId, episode, langLabel) {
    var epNum = episode || 0;
    var tasks = [];

    if (captionResourceId) {
      tasks.push(
        movieBoxRequest(
          'GET',
          '/wefeed-mobile-bff/subject-api/get-stream-captions?subjectId=' + encodeURIComponent(subjectId) +
            '&streamId=' + encodeURIComponent(captionResourceId)
        ).catch(function () { return null; })
      );
      tasks.push(
        movieBoxRequest(
          'GET',
          '/wefeed-mobile-bff/subject-api/get-ext-captions?subjectId=' + encodeURIComponent(subjectId) +
            '&resourceId=' + encodeURIComponent(captionResourceId) + '&episode=' + encodeURIComponent(epNum)
        ).catch(function () { return null; })
      );
    }

    if (tasks.length === 0) return Promise.resolve([]);

    return Promise.all(tasks).then(function (results) {
      var subs = [];
      results.forEach(function (res) {
        var data = res && res.data;
        var list = Array.isArray(data) ? data : (data && (data.extCaptions || data.captions)) || [];
        list.forEach(function (cap) {
          if (isDummySubtitle(cap)) return;
          subs.push(formatSubtitleEntry(cap, langLabel));
        });
      });
      return dedupAndLimitSubtitles(subs);
    });
  }

  function recoverResourceUrl(subjectId, item) {
    if (item.resourceLink && !isPlaceholderStream(item.resourceLink)) {
      return Promise.resolve(item);
    }
    if (!item.resourceId) return Promise.resolve(null);

    var rpPath = '/wefeed-mobile-bff/subject-api/resource-position/v2?subjectId=' + encodeURIComponent(subjectId) +
      '&resourceId=' + encodeURIComponent(item.resourceId) +
      (item.postId ? '&postId=' + encodeURIComponent(item.postId) : '') +
      '&failUrl=' + encodeURIComponent(item.resourceLink || '') +
      '&failCode=404&resourceNum=0&isVip=true';

    return movieBoxRequest('GET', rpPath).then(function (rpRes) {
      var rpData = rpRes && rpRes.data;
      if (!rpData) return null;

      if (Array.isArray(rpData.list)) {
        var directMatch = rpData.list.find(function (cand) {
          return cand && String(cand.resourceId) === String(item.resourceId) &&
            cand.resourceLink && !isPlaceholderStream(cand.resourceLink);
        });
        if (directMatch) return directMatch;
      }

      var pos = parseInt(rpData.position || '0', 10);
      if (!pos || pos <= 0) return null;

      var page = Math.max(1, Math.ceil(pos / 10));
      var resFilter = item.resolution ? '&resolution=' + encodeURIComponent(item.resolution) : '';
      var r1Path = '/wefeed-mobile-bff/subject-api/resource?subjectId=' + encodeURIComponent(subjectId) +
        '&page=' + page + '&perPage=10' + resFilter;

      return movieBoxRequest('GET', r1Path).then(function (r1Res) {
        var list = r1Res && r1Res.data && r1Res.data.list;
        if (!Array.isArray(list)) return null;
        var found = list.find(function (cand) {
          return cand && String(cand.resourceId) === String(item.resourceId) &&
            cand.resourceLink && !isPlaceholderStream(cand.resourceLink);
        });
        if (found) return found;
        return list.find(function (cand) {
          return cand && Number(cand.se || 0) === Number(item.se || 0) &&
            Number(cand.ep || 0) === Number(item.ep || 0) &&
            cand.resourceLink && !isPlaceholderStream(cand.resourceLink);
        }) || null;
      });
    }).catch(function () {
      return null;
    });
  }

  function buildResourceV2Path(subjectId, season, episode, resVal) {
    return '/wefeed-mobile-bff/subject-api/resource/v2?subjectId=' + encodeURIComponent(subjectId) +
      '&page=1&perPage=20&all=0&startPosition=1&endPosition=1&pagerMode=2&resolution=' + resVal +
      '&se=' + encodeURIComponent(season) + '&epFrom=' + encodeURIComponent(episode) +
      '&epTo=' + encodeURIComponent(episode) + '&isVip=true';
  }

  function fetchResourcesForSubject(subjectId, season, episode, resList) {
    var isMovie = season === 0 && episode === 0;
    if (isMovie) {
      return movieBoxRequest(
        'GET',
        '/wefeed-mobile-bff/subject-api/resource?subjectId=' + encodeURIComponent(subjectId) + '&page=1&perPage=10'
      ).then(function (res) {
        var list = res && res.data && res.data.list;
        if (Array.isArray(list) && list.length > 0) return list;
        return movieBoxRequest('GET', buildResourceV2Path(subjectId, 0, 0, 0)).then(function (r2Res) {
          return (r2Res && r2Res.data && r2Res.data.list) || [];
        });
      });
    }

    // For TV/Anime recovery, query compact tier set cleanly within OkHttp concurrency budget
    var targetResolutions = Array.isArray(resList) && resList.length ? resList : [0, 1080, 720, 480];
    return Promise.all(
      targetResolutions.map(function (resVal) {
        return movieBoxRequest('GET', buildResourceV2Path(subjectId, season, episode, resVal))
          .catch(function () { return null; });
      })
    ).then(function (responses) {
      var byId = {};
      var candidates = [];

      responses.forEach(function (r) {
        var list = r && r.data && r.data.list;
        if (!Array.isArray(list)) return;
        list.forEach(function (item) {
          if (!item) return;
          if (Number(item.se || 0) !== Number(season) || Number(item.ep || 0) !== Number(episode)) return;
          var key = String(item.resourceId || item.resourceLink || (item.resolution + ':' + item.size));
          if (!byId[key]) {
            byId[key] = item;
            candidates.push(item);
          } else if ((!byId[key].resourceLink || isPlaceholderStream(byId[key].resourceLink)) &&
            item.resourceLink && !isPlaceholderStream(item.resourceLink)) {
            byId[key] = item;
          }
        });
      });

      return Promise.all(
        candidates.map(function (item) {
          var key = String(item.resourceId || item.resourceLink || (item.resolution + ':' + item.size));
          return recoverResourceUrl(subjectId, byId[key]);
        })
      ).then(function (resolved) {
        return resolved.filter(Boolean);
      });
    });
  }

  function parsePlayStreamResolution(resStr, url, fallbackRes) {
    var nums = String(resStr || '').split(',').map(parseQualityNumber).filter(function (n) { return n > 0; });
    var topRes = nums.length ? Math.max.apply(null, nums) : (fallbackRes || 0);
    var lowCapMatch = String(url || '').match(/\/low\/(\d{3,4})p\//i);
    if (lowCapMatch) {
      var lowCap = parseInt(lowCapMatch[1], 10);
      if (lowCap > 0) topRes = topRes ? Math.min(topRes, lowCap) : lowCap;
    }
    return topRes;
  }

  function isDashStreamEntry(url, signCookie, declaredFormat, forceDash) {
    if (forceDash) return true;
    if (String(declaredFormat || '').toUpperCase() === 'DASH') return true;
    if (/Edge-Cache-Cookie|CloudFront-Policy/i.test(String(signCookie || ''))) return true;
    return /^https?:\/\/sbcdn\d*\./i.test(String(url || ''));
  }

  function appendPlayStreamEntries(rawEntries, list, mediaReferer, mediaOrigin, inlineCaptions, forceDash) {
    var firstId = null;
    if (!Array.isArray(list)) return firstId;
    list.forEach(function (st) {
      if (!st || st.vipLocked) return;
      var rawUrl = st.url || st.playUrl || st.resourceLink || '';
      var signCookie = st.signCookie || null;
      var isDash = isDashStreamEntry(rawUrl, signCookie, st.format, forceDash);
      var finalUrl = isDash ? (extractPolicyResource(signCookie) || rawUrl) : rawUrl;
      if (!finalUrl || isPlaceholderStream(finalUrl)) {
        finalUrl = extractPolicyResource(signCookie);
      }
      if (!finalUrl || isPlaceholderStream(finalUrl)) return;
      if (isDash && !/\.mpd(?:$|[?#])/i.test(finalUrl)) {
        finalUrl = finalUrl.replace(/\/+$/, '') + '/index.mpd';
      }
      if (!firstId && st.id) firstId = String(st.id);

      var formatType = isDash ? 'DASH' : getFormatType(finalUrl, st.format);
      rawEntries.push({
        id: st.id ? String(st.id) : null,
        url: finalUrl,
        format: formatType,
        resNum: parsePlayStreamResolution(st.resolutions || st.resolution, finalUrl, 0),
        sizeBytes: Number(st.size || 0),
        signCookie: signCookie,
        signHeaderKey: st.signHeaderKey || st.sign_header_key || 'Cookie',
        mediaReferer: mediaReferer || '',
        mediaOrigin: mediaOrigin || '',
        isPreview: isPreviewStream(finalUrl),
        inlineCaptions: Array.isArray(inlineCaptions) ? inlineCaptions : []
      });
    });
    return firstId;
  }

  function isOpenCdnUrl(url) {
    return /^https?:\/\/bcdn\d*\.hakunaymatata\.com\//i.test(String(url || ''));
  }

  function appendResourceEntries(rawEntries, items, season, episode) {
    var firstId = null;
    if (!Array.isArray(items)) return firstId;
    var filterEp = season > 0 || episode > 0;
    items.forEach(function (item) {
      if (!item) return;
      var link = item.resourceLink || item.downloadUrl || item.url;
      if (!link || isPlaceholderStream(link)) return;
      if (filterEp && item.se !== undefined && (Number(item.se || 0) !== season || Number(item.ep || 0) !== episode)) {
        return;
      }
      if (!firstId && item.resourceId) firstId = String(item.resourceId);
      rawEntries.push({
        id: item.resourceId ? String(item.resourceId) : null,
        url: link,
        format: getFormatType(link, item.format),
        resNum: parseQualityNumber(item.resolution),
        sizeBytes: Number(item.size || 0),
        signCookie: null,
        signHeaderKey: 'Cookie',
        mediaReferer: '',
        mediaOrigin: '',
        isPreview: isPreviewStream(link),
        inlineCaptions: Array.isArray(item.extCaptions) ? item.extCaptions : []
      });
    });
    return firstId;
  }

  function extractDubStreams(dubItem, season, episode, details, primarySubjectData, displaySeason, displayEpisode, fetchCaptionsFlag) {
    var sid = dubItem.id;
    var dispSe = displaySeason !== undefined ? displaySeason : season;
    var dispEp = displayEpisode !== undefined ? displayEpisode : episode;
    var isMovie = season === 0 && episode === 0;
    var isTopDub = (dubItem.langPriority || 0) >= 80;
    var playPath = '/wefeed-mobile-bff/subject-api/play-info/v2?subjectId=' + encodeURIComponent(sid) +
      '&se=' + encodeURIComponent(season) + '&ep=' + encodeURIComponent(episode);
    var quickResourcePromise;
    if (isMovie) {
      quickResourcePromise = movieBoxRequest(
        'GET',
        '/wefeed-mobile-bff/subject-api/resource?subjectId=' + encodeURIComponent(sid) + '&page=1&perPage=25'
      ).then(function (r) { return (r && r.data && r.data.list) || []; }).catch(function () { return []; });
    } else {
      // Query base + HD open-CDN tiers on top priority dubs so headerless [Direct] MP4s remain available alongside H5 links
      var tvQuickRes = isTopDub ? [0, 480, 720, 1080] : [0];
      quickResourcePromise = Promise.all(
        tvQuickRes.map(function (resVal) {
          return movieBoxRequest('GET', buildResourceV2Path(sid, season, episode, resVal))
            .then(function (r) { return (r && r.data && r.data.list) || []; })
            .catch(function () { return []; });
        })
      ).then(function (lists) {
        var combined = [];
        lists.forEach(function (lst) { combined = combined.concat(lst); });
        return combined;
      });
    }

    var dubDetailPromise = (primarySubjectData && String(sid) === String(primarySubjectData.subjectId))
      ? Promise.resolve(primarySubjectData)
      : movieBoxRequest('GET', '/wefeed-mobile-bff/subject-api/get?subjectId=' + encodeURIComponent(sid))
          .then(function (r) { return r && r.data; })
          .catch(function () { return null; });

    // Query lightweight Mobile play-info/v2 & base resource in parallel with H5 so open-CDN (headerless/ExoPlayer-safe)
    // direct MP4 fallback streams remain available alongside high-res H5 links.
    var h5AndMobPromise = Promise.all([
      dubDetailPromise.then(function (dubData) {
        var detailPath = extractDetailPath(dubData);
        return fetchH5Play(sid, season, episode, detailPath).catch(function () { return null; });
      }),
      movieBoxRequest('GET', playPath).catch(function () { return null; }),
      quickResourcePromise
    ]);

    return h5AndMobPromise.then(function (triple) {
      var h5Res = triple[0];
      var playRes = triple[1];
      var quickResourceItems = triple[2];
      var rawEntries = [];
      var captionResourceId = null;

      if (h5Res) {
        var cdnHost = (!h5Res.mediaHost || /aoneroom\.com/i.test(h5Res.mediaHost))
          ? 'https://123moviesfree.club'
          : h5Res.mediaHost;
        var mediaReferer = cdnHost + '/';
        captionResourceId = appendPlayStreamEntries(rawEntries, h5Res.streams, mediaReferer, '', h5Res.captions, false);

        // Use H5 DASH only if H5 gave no direct MP4s
        if (rawEntries.length === 0) {
          var dashCapId = appendPlayStreamEntries(rawEntries, h5Res.dash, mediaReferer, cdnHost, h5Res.captions, true);
          if (!captionResourceId && dashCapId) captionResourceId = dashCapId;
        }
      }

      var hasFullH5 = h5Res && (
        (h5Res.streams.length === 0 && h5Res.dash.length === 0) ||
        rawEntries.some(function (entry) { return !entry.isPreview && entry.format !== 'DASH'; })
      );

      var playData = playRes && playRes.data;
      var playStreams = (playData && Array.isArray(playData.streams)) ? playData.streams : [];
      var mobCapId = appendPlayStreamEntries(rawEntries, playStreams, '', '', [], false);
      if (!captionResourceId && mobCapId) captionResourceId = mobCapId;

      var quickResCapId = appendResourceEntries(rawEntries, quickResourceItems, season, episode);
      if (!captionResourceId && quickResCapId) captionResourceId = quickResCapId;

      // Skip expensive multi-tier resource/v2 + resource-position/v2 recovery if H5 or lightweight calls already succeeded,
      // or for secondary dubs when primary dubs handle recovery.
      if (!isTopDub || hasFullH5 || rawEntries.some(function (entry) { return !entry.isPreview && entry.format !== 'DASH'; })) {
        return { rawEntries: rawEntries, captionResourceId: captionResourceId };
      }

      // Full resource recovery only on top-priority dubs when H5/lightweight failed
      return (isMovie ? Promise.resolve([]) : fetchResourcesForSubject(sid, season, episode).catch(function () { return []; }))
        .then(function (resourceItems) {
          var resCapId = appendResourceEntries(rawEntries, resourceItems, season, episode);
          if (!captionResourceId && resCapId) captionResourceId = resCapId;

          // Fallback to resourceDetectors on primary subject
          if (rawEntries.length === 0 && primarySubjectData && String(sid) === String(primarySubjectData.subjectId)) {
            var detectors = primarySubjectData.resourceDetectors;
            if (Array.isArray(detectors)) {
              detectors.forEach(function (det) {
                if (!det || !Array.isArray(det.resolutionList)) return;
                var detCapId = appendResourceEntries(rawEntries, det.resolutionList, season, episode);
                if (!captionResourceId && detCapId) captionResourceId = detCapId;
              });
            }
          }

          return { rawEntries: rawEntries, captionResourceId: captionResourceId };
        });
    }).then(function (resolved) {
      var rawEntries = resolved.rawEntries;
      var captionResourceId = resolved.captionResourceId;
      if (rawEntries.length === 0) return [];

      // Drop short preview streams if any full stream exists, and drop un-downloadable DASH manifests when direct MP4s exist
      var fullEntries = rawEntries.filter(function (entry) { return !entry.isPreview; });
      var chosenEntries = fullEntries.length > 0 ? fullEntries : rawEntries;
      var nonDashEntries = chosenEntries.filter(function (entry) { return entry.format !== 'DASH'; });
      if (nonDashEntries.length > 0) {
        chosenEntries = nonDashEntries;
      }

      var audioMeta = resolveAudioMeta(dubItem.lang, dubItem.lanCode, dubItem.isSubOnly);
      var epTag = dispSe > 0 ? ('S' + String(dispSe).padStart(2, '0') + 'E' + String(dispEp).padStart(2, '0')) : '';
      var titleSuffix = epTag ? ' ' + epTag : (details.year ? ' (' + details.year + ')' : '');

      var subPromise = (fetchCaptionsFlag && captionResourceId)
        ? fetchDubSubtitles(sid, captionResourceId, episode, audioMeta.label)
        : Promise.resolve([]);

      return subPromise.then(function (fetchedSubs) {
        var inlineSubs = [];
        chosenEntries.forEach(function (entry) {
          entry.inlineCaptions.forEach(function (cap) {
            if (isDummySubtitle(cap)) return;
            inlineSubs.push(formatSubtitleEntry(cap, audioMeta.label));
          });
        });
        var mergedSubs = dedupAndLimitSubtitles(fetchedSubs.concat(inlineSubs));

        var seenUrls = {};
        var resNeedsDirectTag = {};
        chosenEntries.forEach(function (entry) {
          if (entry.mediaReferer && entry.resNum > 0) {
            resNeedsDirectTag[entry.resNum] = true;
          }
        });

        var formatted = [];
        chosenEntries.forEach(function (entry) {
          var isOpenDirect = isOpenCdnUrl(entry.url) && !entry.mediaReferer;
          var hostGroup = isOpenDirect ? 'open' : (String(entry.url).split('/')[2] || 'cdn');
          var pathPart = entry.url.replace(/^https?:\/\/[^/]+/, '').split('?')[0];
          var dedupKey = hostGroup + ':' + pathPart;
          if (seenUrls[dedupKey]) return;
          seenUrls[dedupKey] = true;

          var quality = normalizeQualityLabel(entry.resNum);
          var badge = quality === '4K' ? '4K UHD' : (quality === '1080p' ? '1080p FHD' : (quality === '720p' ? '720p HD' : quality));
          var sizeStr = formatBytes(entry.sizeBytes);
          var sizeDisplay = sizeStr || entry.format;
          var directTag = (isOpenDirect && resNeedsDirectTag[entry.resNum]) ? ' [Direct]' : '';
          var streamHeaders = buildMediaHeaders(entry.url, entry.signCookie, entry.signHeaderKey, entry.mediaReferer, entry.mediaOrigin);
          var mp4Filename = entry.format !== 'DASH' && entry.format !== 'HLS'
            ? (details.title + titleSuffix + ' [' + audioMeta.label + '] ' + quality + '.mp4').replace(/[\\/:*?"<>|]+/g, '_')
            : '';

          formatted.push({
            name: 'MovieBox | ' + audioMeta.label + ' • ' + badge + (sizeStr ? ' (' + sizeStr + ')' : '') + directTag + (entry.isPreview ? ' [Preview]' : ''),
            title: details.title + titleSuffix + ' [' + audioMeta.label + '] - MovieBox [' + quality + ' | ' + entry.format + ']',
            url: entry.url,
            downloadUrl: entry.format !== 'DASH' && entry.format !== 'HLS' ? entry.url : undefined,
            download: entry.format !== 'DASH' && entry.format !== 'HLS',
            quality: quality,
            size: sizeDisplay,
            type: entry.format === 'DASH' ? 'mpd' : (entry.format === 'HLS' ? 'm3u8' : 'mp4'),
            format: entry.format.toLowerCase(),
            provider: 'moviebox',
            language: audioMeta.code,
            headers: Object.keys(streamHeaders).length > 0 ? streamHeaders : undefined,
            subtitles: mergedSubs,
            behaviorHints: mp4Filename ? { filename: mp4Filename } : undefined,
            _resNum: entry.resNum,
            _sizeBytes: entry.sizeBytes,
            _langPriority: dubItem.langPriority || 20,
            _isDirect: entry.format !== 'DASH',
            _isOpenDirect: isOpenDirect,
            _isPreview: entry.isPreview
          });
        });

        return formatted;
      });
    });
  }

  function prioritizeDubs(dubsList, primarySubjectId, primaryLang, isAnime) {
    var list = [];
    var seen = {};

    function pushDub(id, lang, lanCode, isSubOnly) {
      var sid = String(id || '');
      if (!sid || seen[sid]) return;
      seen[sid] = true;
      list.push({ id: sid, lang: lang || 'Original', lanCode: lanCode || '', isSubOnly: Boolean(isSubOnly) });
    }

    if (Array.isArray(dubsList)) {
      dubsList.forEach(function (d) {
        if (!d || !d.subjectId) return;
        pushDub(d.subjectId, d.lanName, d.lanCode, d.type === 1);
      });
    }
    if (!seen[String(primarySubjectId)]) {
      pushDub(primarySubjectId, primaryLang || 'Original', '', false);
    }

    function dubPriority(item) {
      var l = (item.lang + ' ' + item.lanCode).toLowerCase();
      if (isAnime && (item.lanCode === 'ja' || l.indexOf('original') !== -1 || l.indexOf('japanese') !== -1)) return 100;
      if (item.lanCode === 'en' || l.indexOf('english') !== -1) return 90;
      if (l.indexOf('original') !== -1) return 85;
      if (item.lanCode === 'hi' || l.indexOf('hindi') !== -1) return 80;
      if (item.lanCode === 'ta' || l.indexOf('tamil') !== -1) return 60;
      if (item.lanCode === 'te' || l.indexOf('telugu') !== -1) return 55;
      if (item.lanCode === 'ml' || l.indexOf('malayalam') !== -1) return 50;
      if (item.lanCode === 'kn' || l.indexOf('kannada') !== -1) return 45;
      return 20;
    }

    list.sort(function (a, b) {
      return dubPriority(b) - dubPriority(a);
    });
    return list.slice(0, 5).map(function (item) {
      item.langPriority = dubPriority(item);
      return item;
    });
  }

  function getStreamLinks(subjectId, season, episode, details, rawTmdbId, deadlineMs) {
    return movieBoxRequest('GET', '/wefeed-mobile-bff/subject-api/get?subjectId=' + encodeURIComponent(subjectId))
      .then(function (detailRes) {
        var subjectData = detailRes && detailRes.data;
        if (!subjectData) return [];

        var dubs = prioritizeDubs(subjectData.dubs, subjectId, subjectData.language, details.isAnime);
        var seNum = Number(subjectData.seNum || 0);

        function queryDubBatches(querySeason, queryEpisode) {
          var allStreams = [];
          var batchSize = 2;
          var index = 0;

          function runBatch() {
            if (index >= dubs.length) return Promise.resolve();
            if (deadlineMs && allStreams.length > 0 && Date.now() >= deadlineMs) return Promise.resolve();
            var startIndex = index;
            var slice = dubs.slice(index, index + batchSize);
            index += batchSize;
            return Promise.all(
              slice.map(function (dubItem, localIdx) {
                var fetchCaps = (startIndex + localIdx) < 2;
                return extractDubStreams(dubItem, querySeason, queryEpisode, details, subjectData, season, episode, fetchCaps)
                  .catch(function () { return []; });
              })
            ).then(function (groups) {
              groups.forEach(function (g) {
                if (Array.isArray(g)) allStreams = allStreams.concat(g);
              });
              return runBatch();
            });
          }

          return runBatch().then(function () {
            // If any non-preview stream exists across dubs, drop preview-only streams
            var nonPreview = allStreams.filter(function (s) { return !s._isPreview; });
            var finalStreams = nonPreview.length > 0 ? nonPreview : allStreams;

            // If some dubs lacked subtitles, share any discovered subtitle list as fallback
            var fallbackSubs = [];
            for (var i = 0; i < finalStreams.length; i++) {
              if (finalStreams[i].subtitles && finalStreams[i].subtitles.length > 0) {
                fallbackSubs = finalStreams[i].subtitles;
                break;
              }
            }
            finalStreams.forEach(function (s) {
              if ((!s.subtitles || s.subtitles.length === 0) && fallbackSubs.length > 0) {
                s.subtitles = fallbackSubs;
              }
            });

            finalStreams.sort(function (a, b) {
              if (a._isPreview !== b._isPreview) return a._isPreview ? 1 : -1;
              if (a._resNum !== b._resNum) return b._resNum - a._resNum;
              if (a._isDirect !== b._isDirect) return a._isDirect ? -1 : 1;
              if ((a._langPriority || 0) !== (b._langPriority || 0)) return (b._langPriority || 0) - (a._langPriority || 0);
              if (a._isOpenDirect !== b._isOpenDirect) return a._isOpenDirect ? -1 : 1;
              return (b._sizeBytes || 0) - (a._sizeBytes || 0);
            });

            return finalStreams.map(function (s) {
              delete s._resNum;
              delete s._sizeBytes;
              delete s._langPriority;
              delete s._isDirect;
              delete s._isOpenDirect;
              delete s._isPreview;
              return s;
            });
          });
        }

        // Single-season MovieBox entries (e.g. One Piece) store all episodes continuously under se=1
        if (season > 1 && seNum === 1) {
          return resolveEpisodeMapping(rawTmdbId, details, season, episode).then(function (mapped) {
            var absEp = mapped && mapped.absoluteEpisode ? mapped.absoluteEpisode : episode;
            console.log('[MovieBox] Single-season entry (seNum=1); mapping S' + season + 'E' + episode + ' -> S1E' + absEp);
            return queryDubBatches(1, absEp);
          });
        }

        return queryDubBatches(season, episode).then(function (streams) {
          if (streams.length > 0 || season <= 1) return streams;
          return resolveEpisodeMapping(rawTmdbId, details, season, episode).then(function (mapped) {
            if (!mapped) return [];
            if ((seNum === 0 || season > seNum) && mapped.absoluteEpisode && mapped.absoluteEpisode !== episode) {
              console.log('[MovieBox] Fallback mapping S' + season + 'E' + episode + ' -> S1E' + mapped.absoluteEpisode);
              return queryDubBatches(1, mapped.absoluteEpisode);
            }
            if (mapped.relativeEpisode && mapped.relativeEpisode !== episode) {
              console.log('[MovieBox] Fallback relative episode S' + season + 'E' + episode + ' -> S' + season + 'E' + mapped.relativeEpisode);
              return queryDubBatches(season, mapped.relativeEpisode);
            }
            return [];
          });
        });
      });
  }

  /* =========================================================================
     Main Entrypoint
     ========================================================================= */

  function sanitizeInputId(rawId) {
    var s = String(rawId || '').trim();
    if (!s) return '';
    s = s.replace(/^(?:tmdb|imdb|series|movie):/i, '');
    var stremioMatch = s.match(/^(tt\d+|\d+):\d+:\d+$/i);
    if (stremioMatch) return stremioMatch[1];
    return s;
  }

  function getStreams(tmdbId, mediaType, seasonNum, episodeNum, extraArgs) {
    var callArgs = (typeof globalThis !== 'undefined' && globalThis.__CALL_ARGS__) || {};
    var mergedExtra = Object.assign({}, callArgs, extraArgs || {});
    var cleanTmdbId = sanitizeInputId(tmdbId);
    var type = mediaType || 'movie';
    var isMovie = type === 'movie';
    var season = isMovie ? 0 : (parseInt(seasonNum, 10) || 1);
    var episode = isMovie ? 0 : (parseInt(episodeNum, 10) || 1);
    var deadlineMs = Date.now() + 36000;

    console.log('[MovieBox] Querying streams for ' + type + ' ID: ' + cleanTmdbId + (isMovie ? '' : ' (S:' + season + ' E:' + episode + ')'));

    return fetchTmdbDetails(cleanTmdbId, type, mergedExtra)
      .then(function (details) {
        if (!details || !details.title) return null;
        return searchMovieBox(details.title).then(function (subjects) {
          var bestMatch = findBestMatch(subjects, details, type);
          if (!bestMatch && details.originalTitle && details.originalTitle !== details.title) {
            return searchMovieBox(details.originalTitle).then(function (origSubjects) {
              return { details: details, bestMatch: findBestMatch(origSubjects, details, type) };
            });
          }
          return { details: details, bestMatch: bestMatch };
        }).then(function (resolved) {
          if (!resolved.bestMatch && resolved.details.title.indexOf(':') !== -1) {
            var shortTitle = resolved.details.title.split(':')[0].trim();
            if (shortTitle) {
              return searchMovieBox(shortTitle).then(function (shortSubjects) {
                return { details: resolved.details, bestMatch: findBestMatch(shortSubjects, resolved.details, type) };
              });
            }
          }
          return resolved;
        });
      })
      .then(function (resolved) {
        if (!resolved || !resolved.bestMatch) {
          console.log('[MovieBox] No matching content found for TMDB: ' + cleanTmdbId);
          return [];
        }
        if (!isMovie && season > 1) {
          var seasonQuery = resolved.details.title + ' Season ' + season;
          return searchMovieBox(seasonQuery).then(function (seasonSubjects) {
            var seasonMatch = null;
            var seasonToken = 'season ' + season;
            for (var si = 0; si < seasonSubjects.length; si++) {
              var candidate = seasonSubjects[si];
              if (!candidate || candidate.subjectType !== 2) continue;
              var candTitle = normalizeTitle(candidate.title || '');
              if (candTitle.indexOf(seasonToken) !== -1 ||
                  candTitle.indexOf(normalizeTitle(resolved.details.title) + ' ' + seasonToken) !== -1) {
                seasonMatch = candidate;
                break;
              }
            }
            if (seasonMatch) {
              console.log('[MovieBox] Selected season-specific subject: ' + (seasonMatch.title || seasonMatch.subjectId));
              return getStreamLinks(seasonMatch.subjectId, season, episode, resolved.details, cleanTmdbId, deadlineMs);
            }
            return getStreamLinks(resolved.bestMatch.subjectId, season, episode, resolved.details, cleanTmdbId, deadlineMs);
          });
        }
        return getStreamLinks(resolved.bestMatch.subjectId, season, episode, resolved.details, cleanTmdbId, deadlineMs);
      })
      .catch(function (err) {
        console.error('[MovieBox] Unexpected error:', err && err.message ? err.message : err);
        return [];
      });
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
})();
