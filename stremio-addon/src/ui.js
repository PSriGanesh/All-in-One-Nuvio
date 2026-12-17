/**
 * Stremio Addon Configurator Web UI
 *
 * Served directly from the Cloudflare Worker (GET / and GET /configure).
 * Lets users install the 5 Free-Worker-safe addon packs covering all 9 providers,
 * copy individual provider URLs, or toggle custom combinations with real-time
 * subrequest budget tracking (against Cloudflare Workers' 50-subrequest Free limit).
 */

var pMod = require('./providers.js');

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderConfigureHtml(origin, initialPackIds) {
  var providersJson = JSON.stringify(
    pMod.PROVIDER_ORDER.map(function (id) {
      var p = pMod.PROVIDER_REGISTRY[id];
      return {
        id: p.id,
        label: p.label,
        desc: p.desc,
        estFetches: p.estFetches,
        hasCatalog: Boolean(p.hasCatalog)
      };
    })
  );
  var packsJson = JSON.stringify(pMod.RECOMMENDED_PACKS);
  var initialJson = JSON.stringify(initialPackIds || pMod.parsePackParam(''));
  var safeOrigin = escapeHtml(origin);

  return '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<title>All-in-One-Nuvio • Stremio Addon (Cloudflare Worker)</title>\n<style>\n' +
    ':root{--bg:#090d16;--card:#111827;--border:#1f2937;--accent:#7c3aed;--accent2:#06b6d4;--text:#f8fafc;--muted:#94a3b8;--ok:#10b981;--warn:#f59e0b;--bad:#ef4444}\n' +
    '*{box-sizing:border-box}body{margin:0;background:radial-gradient(circle at top,#161e31 0%,var(--bg) 55%);color:var(--text);font:15px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:24px 16px 56px}\n' +
    '.wrap{max-width:920px;margin:0 auto}.hero{text-align:center;margin-bottom:28px}\n' +
    '.badge{display:inline-block;padding:4px 12px;border-radius:999px;background:rgba(124,58,237,.2);border:1px solid rgba(124,58,237,.5);color:#c4b5fd;font-size:12px;font-weight:600;letter-spacing:.3px}\n' +
    'h1{margin:12px 0 8px;font-size:clamp(26px,4vw,38px);line-height:1.15;background:linear-gradient(90deg,#fff,#38bdf8,#c084fc);-webkit-background-clip:text;-webkit-text-fill-color:transparent}\n' +
    '.sub{color:var(--muted);max-width:680px;margin:0 auto;font-size:14px}\n' +
    '.section{background:rgba(17,24,39,.88);border:1px solid var(--border);border-radius:16px;padding:20px;margin-bottom:20px;backdrop-filter:blur(8px)}\n' +
    '.section h2{margin:0 0 6px;font-size:18px;display:flex;align-items:center;gap:8px}\n' +
    '.note{font-size:13px;color:var(--muted);margin:0 0 14px}\n' +
    '.pack-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}\n' +
    '.card{background:#0b1120;border:1px solid #1e293b;border-radius:12px;padding:14px;display:flex;flex-direction:column;justify-content:space-between;gap:10px}\n' +
    '.card h3{margin:0;font-size:15px}.card p{margin:3px 0 0;font-size:12px;color:var(--muted)}\n' +
    '.row-actions{display:flex;gap:8px;flex-wrap:wrap}\n' +
    '.btn{cursor:pointer;border:0;border-radius:8px;padding:8px 12px;font-size:12px;font-weight:600;text-decoration:none;display:inline-flex;align-items:center;gap:6px;transition:.15s}\n' +
    '.btn-primary{background:linear-gradient(135deg,var(--accent),#2563eb);color:#fff}.btn-primary:hover{opacity:.92}\n' +
    '.btn-ghost{background:#1e293b;color:var(--text)}.btn-ghost:hover{background:#334155}\n' +
    '.prov-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:10px;margin:14px 0}\n' +
    '.prov{display:flex;align-items:flex-start;gap:10px;background:#0b1120;border:1px solid #1e293b;border-radius:10px;padding:10px 12px;cursor:pointer}\n' +
    '.prov:hover{border-color:#3b82f6}.prov input{margin-top:3px;accent-color:var(--accent);width:16px;height:16px}\n' +
    '.prov b{font-size:14px;display:block}.prov small{font-size:12px;color:var(--muted);display:block}\n' +
    '.pill{font-size:11px;padding:2px 7px;border-radius:999px;background:#1e293b;color:#cbd5e1;margin-left:auto;white-space:nowrap}\n' +
    '.meter{margin:14px 0;padding:12px 14px;border-radius:10px;background:#0b1120;border:1px solid #1e293b}\n' +
    '.bar{height:8px;border-radius:999px;background:#1e293b;overflow:hidden;margin:8px 0}\n' +
    '.fill{height:100%;transition:width .2s,background .2s}\n' +
    '.urlbox{width:100%;background:#020617;color:#e2e8f0;border:1px solid #334155;border-radius:8px;padding:10px 12px;font:12px ui-monospace,SFMono-Regular,Menlo,monospace}\n' +
    '.toast{position:fixed;bottom:20px;right:20px;background:#10b981;color:#052e16;padding:10px 16px;border-radius:10px;font-weight:700;font-size:13px;display:none;box-shadow:0 10px 25px rgba(0,0,0,.4)}\n' +
    '</style>\n</head>\n<body>\n<div class="wrap">\n' +
    '<div class="hero">\n' +
    '<span class="badge">v2.1.0 • ALL 9 PROVIDERS • FREE CLOUDFLARE WORKER READY</span>\n' +
    '<h1>All-in-One-Nuvio Stremio Addon</h1>\n' +
    '<p class="sub">Movie, Series, Anime, 4K Direct R2 Downloads &amp; HiStream Indian/Bigg Boss Catalog powered by your Cloudflare Worker.</p>\n' +
    '</div>\n\n' +
    '<div class="section">\n' +
    '<h2>⚡ Free Cloudflare Plan: 1-Click 6-Pack Setup (All 9 Providers)</h2>\n' +
    '<p class="note">Cloudflare Free Workers enforce <b>50 external fetch() calls per request</b>. Install these 6 lightweight packs (1 click each) to get <b>all 9 providers + HiStream Bigg Boss/Indian catalog</b> reliably at ₹0 cost.</p>\n' +
    '<div id="packs" class="pack-grid"></div>\n' +
    '</div>\n\n' +
    '<div class="section">\n' +
    '<h2>🎛️ Custom Addon Builder</h2>\n' +
    '<p class="note">Pick any combination below to generate a custom Stremio manifest URL. Keep estimated fetches &le; 48 for Cloudflare Free tier.</p>\n' +
    '<div id="providers" class="prov-list"></div>\n' +
    '<div class="meter">\n' +
    '<div style="display:flex;justify-content:space-between;font-size:13px"><span id="budgetText">Estimated subrequests: 0 / 50</span><span id="statusBadge"></span></div>\n' +
    '<div class="bar"><div id="budgetFill" class="fill" style="width:0%"></div></div>\n' +
    '</div>\n' +
    '<input id="customUrl" class="urlbox" readonly value="' + safeOrigin + '/manifest.json">\n' +
    '<div class="row-actions" style="margin-top:10px">\n' +
    '<a id="installBtn" class="btn btn-primary" href="#">🚀 Install in Stremio</a>\n' +
    '<button id="copyBtn" class="btn btn-ghost" type="button">📋 Copy Manifest URL</button>\n' +
    '<a class="btn btn-ghost" href="' + safeOrigin + '/p/all/manifest.json" target="_blank">🌐 Full 9-Provider URL (Self-Hosted / Paid Workers)</a>\n' +
    '</div>\n' +
    '</div>\n</div>\n<div id="toast" class="toast">Copied to clipboard!</div>\n\n' +
    '<script>\n' +
    'var ORIGIN=' + JSON.stringify(origin) + ';\n' +
    'var PROVIDERS=' + providersJson + ';\n' +
    'var PACKS=' + packsJson + ';\n' +
    'var selected=new Set(' + initialJson + ');\n' +
    'function toast(msg){var t=document.getElementById("toast");t.textContent=msg;t.style.display="block";setTimeout(function(){t.style.display="none"},1800);}\n' +
    'function copyTxt(v){navigator.clipboard.writeText(v).then(function(){toast("Copied URL!");});}\n' +
    'function renderPacks(){var root=document.getElementById("packs");root.innerHTML="";PACKS.forEach(function(pk){\n' +
    'var sum=pk.providers.reduce(function(a,id){var f=PROVIDERS.find(function(x){return x.id===id});return a+(f?f.estFetches:0);},0);\n' +
    'var mUrl=ORIGIN+"/p/"+pk.key+"/manifest.json";var sUrl=mUrl.replace(/^https?:/,"stremio:");\n' +
    'var div=document.createElement("div");div.className="card";\n' +
    'div.innerHTML="<div><h3>"+pk.title+"</h3><p>"+pk.subtitle+" <span class=\\"pill\\">~"+sum+"/50 fetches</span></p></div>"+' +
    '"<div class=\\"row-actions\\"><a class=\\"btn btn-primary\\" href=\\""+sUrl+"\\">Install</a>"+' +
    '"<button class=\\"btn btn-ghost\\" data-copy=\\""+mUrl+"\\">Copy URL</button></div>";\n' +
    'div.querySelector("button").onclick=function(){copyTxt(mUrl);};\n' +
    'root.appendChild(div);});}\n' +
    'function updateBuilder(){var arr=PROVIDERS.filter(function(p){return selected.has(p.id);});\n' +
    'var est=arr.reduce(function(a,p){return a+p.estFetches;},0);\n' +
    'var ids=arr.map(function(p){return p.id;}).join(",")||"histream";\n' +
    'var mUrl=ORIGIN+"/p/"+ids+"/manifest.json";\n' +
    'document.getElementById("customUrl").value=mUrl;\n' +
    'document.getElementById("installBtn").href=mUrl.replace(/^https?:/,"stremio:");\n' +
    'document.getElementById("budgetText").textContent="Estimated external subrequests: ~"+est+" / 50 (CF Free limit)";\n' +
    'var fill=document.getElementById("budgetFill");var badge=document.getElementById("statusBadge");\n' +
    'var pct=Math.min(100,Math.round((est/50)*100));fill.style.width=pct+"%";\n' +
    'if(est<=45){fill.style.background="var(--ok)";badge.textContent="✅ Free Worker Safe";badge.style.color="var(--ok)";}\n' +
    'else if(est<=50){fill.style.background="var(--warn)";badge.textContent="⚠️ Tight on Free Tier";badge.style.color="var(--warn)";}\n' +
    'else{fill.style.background="var(--bad)";badge.textContent="🚫 Split Pack or Use Node/Paid ($5)";badge.style.color="var(--bad)";}}\n' +
    'function renderProviders(){var root=document.getElementById("providers");root.innerHTML="";PROVIDERS.forEach(function(p){\n' +
    'var lab=document.createElement("label");lab.className="prov";\n' +
    'lab.innerHTML="<input type=\\"checkbox\\" "+(selected.has(p.id)?"checked":"")+"><div><b>"+p.label+"</b><small>"+p.desc+"</small></div><span class=\\"pill\\">~"+p.estFetches+" req</span>";\n' +
    'lab.querySelector("input").onchange=function(e){if(e.target.checked)selected.add(p.id);else selected.delete(p.id);updateBuilder();};\n' +
    'root.appendChild(lab);});updateBuilder();}\n' +
    'document.getElementById("copyBtn").onclick=function(){copyTxt(document.getElementById("customUrl").value);};\n' +
    'renderPacks();renderProviders();\n</script>\n</body>\n</html>';
}

module.exports = {
  renderConfigureHtml: renderConfigureHtml
};
