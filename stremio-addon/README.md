# All-in-One-Nuvio • Stremio Addon (Cloudflare Worker)

Turn all **9 providers** (`castle`, `net77`, `bingr`, `moviebox`, `anifam`, `rivestream`, `streamrip`, `vidbox`, `histream`) **plus the HiStream Indian/Bigg Boss Catalog** into a free HTTPS Stremio Addon URL hosted on **Cloudflare Workers**.

---

## ⚡ Why 6 Lightweight Packs on Cloudflare Free Plan?

Cloudflare Workers Free Plan gives **100,000 requests/day** for ₹0, with a **50 external `fetch()` subrequests per request** limit. Because high-resolution providers like Vidbox, RiveStream, and HiStream probe playlists/subtitles/CDN headers dynamically, calling all 9 together (~180+ subrequests) exceeds 50.

So when you deploy this Worker and open **`https://your-worker.workers.dev/`**, the web configurator gives you:
1. **6 One-Click Free-Safe Packs** (install all 6 -> **all 9 providers** active in Stremio at ₹0 cost):
   - `Pack 1`: `/p/histream/manifest.json` — **HiStream Direct R2 MKV + Indian/Bigg Boss Catalog & Search**
   - `Pack 2`: `/p/castle,net77,bingr,streamrip/manifest.json` — **Castle + Net77 OTT + Bingr + Streamrip R2**
   - `Pack 3`: `/p/moviebox/manifest.json` — **MovieBox 4K/Hindi MP4 & DASH Downloads**
   - `Pack 4`: `/p/anifam/manifest.json` — **AniFam Direct Sub/Dub Anime**
   - `Pack 5`: `/p/vidbox/manifest.json` — **Vidbox Multi-Source HLS & MKV**
   - `Pack 6`: `/p/rivestream/manifest.json` — **RiveStream Multi-Server HLS & MP4**
2. **Custom Toggle Builder** on `/` with live `XX / 50` subrequest meter.
3. **Full Single-URL Mode** (`/p/all/manifest.json`) if you self-host via Node (`node server.js` on Render/Koyeb/VPS) or use Cloudflare Workers Paid ($5/mo).

---

## 🚀 Deploy Free to Cloudflare Workers

### Option A: Cloudflare Dashboard (Supports Private GitHub Repo!)
1. Push `stremio-addon` to your **Private GitHub repo** (keeps your repo hidden; deploy still works 100% free on Cloudflare Workers) or connect your repo in **Cloudflare Dashboard ➡️ Workers & Pages ➡️ Create ➡️ Import a repository**.
2. Set **Root directory** to `stremio-addon` (if deploying from a monorepo) or `/`.
3. Set **Deploy command** to `npx wrangler deploy`.
4. Deploy! Keep your `https://<name>.workers.dev/` link private for personal use so nobody else burns your 100,000 requests/day quota.

### Option B: Wrangler CLI
```bash
cd stremio-addon
npx wrangler login
npx wrangler deploy
```

---

## 🖥️ Run Locally or Self-Host (All 9 Providers in 1 URL)

```bash
node stremio-addon/server.js
# Single combined Stremio manifest (all 9 providers):
# http://127.0.0.1:7000/p/all/manifest.json
```

---

## 🧪 Run Worker Tests

```bash
# Offline manifest, UI, and Wrangler shim test:
node stremio-addon/test-worker.js --offline

# Full live integration test (HiStream catalog, Bigg Boss meta/stream, and all 5 packs):
node stremio-addon/test-worker.js
```
