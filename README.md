# 🎬 All-in-One Nuvio Provider Repository

Official Community Scraper & Provider Repository for **[Nuvio Mobile](https://github.com/NuvioMedia/NuvioMobile)** (Android / iOS / TV).

Provides high-speed **Castle VIP** (AES-128 Decrypted), **NetMirror Net77** (Multi-OTT Adaptive HLS), **Bingr** (Multi-Source Streaming), **MovieBox** (MP4 playback/download & DASH), **AniFam** (Sub & Dub Anime HLS), **RiveStream** (Multi-Server HLS & MP4 playback/download), **Streamrip** (Direct R2 & Drive MKV/MP4 playback/download), **Vidbox** (`vidbox.ac` Multi-Audio HLS & direct MKV/MP4 download), and **HiStream** (`histream.lol` Direct R2 MKV/MP4 playback/download featuring Hindi, Dual-Audio & Indian shows) with full **Multi-Audio (Hindi, English, Tamil, Telugu, Japanese, etc.)** in up to 4K, 1080p, 720p, and 480p.

---

## 🚀 How to Add this Repository in Nuvio

1. Open the **Nuvio** app on your phone, TV, or desktop.
2. Go to **Settings ⚙️** ➡️ **Local Scrapers** (or **Content & Discovery** ➡️ **Plugins**).
3. Select **Add Repository** (or **Add Plugin**).
4. Paste your GitHub Raw URL:
   ```text
   https://raw.githubusercontent.com/PSriGanesh/All-in-One-Nuvio/main/manifest.json
   ```
5. Click **Add / Sync** and enable the providers!

---

## 📦 Included Providers (v2.1.0)

| Provider | ID | Description | Audio / Quality |
| :--- | :--- | :--- | :--- |
| **🏰 Castle VIP Streams** | `castle` | Direct Castle VIP streams with local AES-128 decryption | Hindi, English, Tamil, Telugu (1080p, 720p) |
| **🌐 NetMirror (Net77)** | `net77` | Multi-OTT master HLS streams from Netflix, Prime & Hotstar | Multi-Audio (Hindi, English, Tamil, Telugu, etc.) |
| **⚡ Bingr Multi-Source** | `bingr` | Aggregated streams from Vidbolt, Punkflix, Flikhub, Filmu | Multi-Audio & Subtitles (1080p, 720p) |
| **🎬 MovieBox Streams** | `moviebox` | MP4 playback/download and DASH streams for movies, series & anime | Multi-Audio & Subtitles (4K, 1080p, 720p, 480p) |
| **⛩️ AniFam Anime** | `anifam` | Direct AniFam adaptive HLS streams for anime series & movies | Japanese Sub & English Dub (1080p, 720p) |
| **🌊 RiveStream Multi** | `rivestream` | Multi-server HLS playback and MP4 playback/download with RezeSubs/provider VTTs | Multi-Audio & Subtitles (4K, 1080p, 720p) |
| **📦 Streamrip Direct** | `streamrip` | Direct Cloudflare R2 & Drive MKV/MP4 playback and downloads for movies, series & anime | Multi-Audio (4K, 1080p, 720p, 480p) |
| **🎥 Vidbox Multi-Source** | `vidbox` | Direct `vidbox.ac` multi-audio HLS streams and downloadable MKV/MP4 files for movies, TV shows & anime | Hindi, English, Tamil, Telugu, Multi-Audio & Subtitles |
| **🍿 HiStream Direct & Hindi** | `histream` | Direct Cloudflare R2 MKV/MP4 playback and downloads for movies, series, anime & Indian shows (Bigg Boss) | Hindi, Dual Audio, English, Tamil, Telugu & Subtitles |

---

## 🛠️ Testing Providers Locally

Run the test script with Node.js:
```bash
node test-plugin.js
```

---

## 🌐 Stremio Addon (Cloudflare Workers Free Tier)

Want to use all **9 providers + HiStream Indian/Bigg Boss Catalog** as Stremio Addon HTTP URLs hosted free on Cloudflare Workers (or locally via Node)? See **[stremio-addon/README.md](stremio-addon/README.md)** for the 6 Free-tier-safe addon packs and one-step deployment guide.
