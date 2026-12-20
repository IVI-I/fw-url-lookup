# FW URL Lookup

[![Chrome Web Store Version](https://img.shields.io/chrome-web-store/v/pnfcehhfcjfbejapdebkekobgnfimglo?label=Chrome%20Web%20Store&color=0d4247)](https://chromewebstore.google.com/detail/fw-url-lookup/pnfcehhfcjfbejapdebkekobgnfimglo)
[![License: MIT](https://img.shields.io/badge/License-MIT-2d6a4f.svg)](LICENSE)

Before you rename, redirect, or delete a URL on a live site: inspect the page's SEO, AI crawlers, and HTTP headers, check which **Google Tag Manager (GTM)** triggers break, and generate the matching `301` / `410` redirect rule—inside Chrome's native Side Panel with zero background scripts.

<p>
  <a href="https://chromewebstore.google.com/detail/fw-url-lookup/pnfcehhfcjfbejapdebkekobgnfimglo">
    <img src="docs/chrome-web-store-badge.svg" alt="Available in the Chrome Web Store" width="234" height="58" />
  </a>
</p>

> **Honest scope (read first):** Everything under **Overview** (on-page SEO, `robots.txt` search & AI crawler check, HTTP headers, live tracking/tech detection) and **local GTM container JSON evaluation + 301/410 move simulation** works immediately in your browser with zero backend. **Search Console, Google Ads, and Sitemap data are not built-in SaaS integrations**—they require your own read-only HTTP backend implementing [`docs/BACKEND-API.md`](docs/BACKEND-API.md). A static reference server is included in [`examples/minimal-backend/`](examples/minimal-backend/), and a built-in synthetic demo is available in **Setup** so you can test the full move simulation without setting up anything.

![FW URL Lookup Demo — On-Page Summary, Link Search & Click-to-Scroll Highlight, AI Crawler Check, Reverse URL Context, and 301 Move Simulation](docs/demo.gif)

*UI automatically adapts to **English** or **German** (manual toggle in **Setup**).*

---

## What Works Locally (Zero Setup)

- **On-Page Triage & Previews (`Overview → Summary`):** Indexability (`<meta name="robots">` + `X-Robots-Tag`), canonical check (including canonicals misplaced outside `<head>`), HTTP status & redirect chain, `<meta refresh>`, Google SERP preview, 1.91:1 OpenGraph preview, navigation timings (`TTFB`, `DCL`, `Load`), live tech-stack & Resource Timing tag detection.
- **Headings, Links & Images:** Full H1–H6 outline with skipped-level warnings (Markdown export), link search/filters/URL grouping (CSV export), image `alt` & oversized checks with URL copy, and **click-to-scroll live highlighting** on the active page.
- **Search & AI Crawlers + Headers (`Schema & Tech`):** On-demand RFC 9309 `robots.txt` evaluation for the exact current path (`Googlebot`, `Bingbot`, `GPTBot`, `OAI-SearchBot`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`), response header & redirect hop inspector, JSON-LD validator, and `hreflang` overview.
- **Client-Side GTM Audit & Move Simulation (`Context` & `Move`):** Drop any exported GTM container JSON to evaluate URL triggers, unanchored `MATCH_REGEX`, lookup/RegEx tables (respecting `fullMatch`), built-in All Pages IDs, blocking triggers, and custom HTML references completely client-side—then simulate a `301` move or `410` delete and copy `.htaccess`, `nginx`, `_redirects`, or `CSV` rules plus a Markdown checklist.

---

## Optional Self-Hosted Backend (`url-lookup/v1`)

To also display **Search Console** metrics/queries, **Google Ads** landing-page/sitelink references, **Sitemap** collisions, or per-project Quick Access links, connect your own read-only HTTP service exposing two JSON endpoints:

- `GET /url-lookup/v1/projects`
- `GET /url-lookup/v1/context?url=<encoded-url>`

Why no built-in Google OAuth or Ads API inside the extension? Running a centrally verified Google OAuth app and Ads API developer token makes no sense for a free MIT open-source extension. Keeping the backend contract open lets agencies and developers wire it to their own collector without sharing credentials with a third party.

- Full contract & schema: [docs/BACKEND-API.md](docs/BACKEND-API.md)
- Zero-dependency local reference server (static `data.json`): [examples/minimal-backend/](examples/minimal-backend/)

---

## Quickstart

### Option 1: Install from Chrome Web Store
1. Install **[FW URL Lookup on the Chrome Web Store](https://chromewebstore.google.com/detail/fw-url-lookup/pnfcehhfcjfbejapdebkekobgnfimglo)**.
2. Pin the icon to your Chrome toolbar and click it to open the Side Panel.

### Option 2: Build & Load Locally (Node.js 20+)

```bash
npm install
npm run typecheck
npm test
npm run build
```

1. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select `packages/extension/dist`.
2. To test the Move simulation without a backend, open **Setup → Start demo (test URL move)** (`website.example/service/ → /werkstatt/`) or drop your own exported GTM JSON under **Context**.

---

## Privacy & Architecture Notes

- **No persistent content scripts:** The extension only reads the active tab while the Side Panel is open (`optional_host_permissions` instead of mandatory `<all_urls>`).
- **Strict allowlist for backend calls:** If you configure a backend, requests run strictly from the Background Service Worker (`credentials: "omit"`) and only for URLs matching configured project domains.
- **Classic-script constraint (`dist/content.js`):** `chrome.scripting.executeScript({ files: ['content.js'] })` runs as a classic script, not an ES module, so `packages/extension/src/onpage/extract.ts` uses type-only imports (`import type`) to emit a self-contained bundle with zero ES `import` statements.

---

## Project Structure

```text
packages/
  core/             # Pure TypeScript engine: URL normalization, GTM parser/evaluator,
                    # RFC 9309 robots.txt evaluator, move simulation & redirect generator
  extension/        # Chrome MV3 Side Panel extension (React + Vite + TypeScript)
examples/
  minimal-backend/  # Zero-dependency Node.js reference server (static data.json)
demo-site/          # Minimal static sample pages (/service/, /werkstatt/)
docs/               # Backend HTTP contract specification
```

---

## Author & Write-up

Built by [Matthias Huber](https://matthiashuber.com/) ([flipworks](https://flipworks.de/)).  
Background & architecture write-up: [matthiashuber.com/en/build/fw-url-lookup](https://matthiashuber.com/en/build/fw-url-lookup/) ([German version](https://matthiashuber.com/build/fw-url-lookup/)).

## Privacy & License

- [Privacy Policy](PRIVACY.md)
- [MIT License](LICENSE)
