# FW URL Lookup

[![Chrome Web Store Version](https://img.shields.io/chrome-web-store/v/pnfcehhfcjfbejapdebkekobgnfimglo?label=Chrome%20Web%20Store&color=0d4247)](https://chromewebstore.google.com/detail/fw-url-lookup/pnfcehhfcjfbejapdebkekobgnfimglo)
[![License: MIT](https://img.shields.io/badge/License-MIT-2d6a4f.svg)](LICENSE)

A Manifest V3 Chrome Side Panel extension for technical marketers, SEOs, and web developers. It combines daily **On-Page SEO & Tracking inspection**, **Reverse URL Lookup** (Search Console, Google Ads, GTM rules, Sitemaps), and **URL Move / Delete simulation** with ready-to-copy redirect rules—without injecting persistent content scripts into tabs.

<p>
  <a href="https://chromewebstore.google.com/detail/fw-url-lookup/pnfcehhfcjfbejapdebkekobgnfimglo">
    <img src="docs/chrome-web-store-badge.svg" alt="Available in the Chrome Web Store" width="234" height="58" />
  </a>
</p>

> **UI Language:** Automatically adapts to your browser language (**English** / **German**), with a manual language toggle (`Auto (Browser)` / `Deutsch` / `English`) in **Setup**.

![FW URL Lookup Demo — On-Page Summary, Link Search & Click-to-Scroll Highlight, AI Crawler Check, Reverse URL Context, and 301 Move Simulation](docs/demo.gif)

*Walkthrough: On-page Summary → live link search & click-to-scroll highlight → RFC 9309 `robots.txt` Search & AI crawler check → Reverse URL dependencies (`Context`) → 301 move simulation & redirect rule generator (`Move`).*

---

## Why This Exists

Standard SEO extensions show what is *on* a page (title, headings, canonical, schema). Before renaming, redirecting, or deleting a URL, however, you also need to know the **blast radius from the outside**:

- Are active **Google Ads**, **Sitelinks**, **Keywords**, or **Performance Max** landing pages pointing to this URL?
- Do **Google Tag Manager (GTM)** URL triggers, lookup/RegEx tables, or custom HTML tags match this path?
- Does the **planned target URL already exist** in the sitemap, Search Console, or Ads (`collides`)?
- How much organic traffic is at stake, and what is the exact **301 / 410 redirect rule** for the site's server stack (`.htaccess`, `nginx`, `_redirects`, CSV)?

---

## Features

### 1. Overview (works locally on any website, no backend required)
- **Summary (`Kompakt`):** Indexability (merging `<meta name="robots">` + `X-Robots-Tag`), canonical status (including canonicals misplaced outside `<head>`), HTTP status & redirect chain (on-demand), Google SERP snippet preview, word count, `lang` & viewport check, 1.91:1 OpenGraph preview, navigation timing (`TTFB`, `DCL`, `Load`), page weight (`HTML`, JS/CSS count), quick links to `robots.txt`, `sitemap.xml`, PageSpeed Insights, Rich Results Test, and Schema.org Validator.
- **Live Tech-Stack & Tracking:** Detects CMS/frameworks from technical asset URLs, DOM markers, and HTTP response headers (`WordPress`, `Divi`, `Elementor`, `WooCommerce`, `Shopify`, `Shopware`, `Pimcore`, `TYPO3`, `Contao`, `Craft CMS`, `Drupal`, `Magento`, `Astro`, `Next.js`, `Nuxt`, `SvelteKit`, `Webflow`, `Framer`, etc.)—never matching visible body prose. Reads `performance.getEntriesByType('resource')` to detect dynamically loaded tags (`GTM-*`, `G-*`, `AW-*`, `Meta Pixel`, `sGTM` endpoints, `Consent Mode gcs`, `Matomo`, `LinkedIn`, `Microsoft UET`, `Clarity`, `PostHog`, CMPs).
- **Headings:** Full H1–H6 outline with heading-skip warnings, click-to-scroll & highlight in the page, and Markdown export.
- **Links:** Filterable by Internal / External / Nofollow / Tel+Mail / Issues, grouped by URL or individual occurrence with DOM region (`header`, `nav`, `body`, `footer`), click-to-scroll & highlight, and CSV export.
- **Images (`Bilder`):** Missing/empty `alt`, oversized image check (`naturalWidth` vs. rendered size), search filter, one-click URL copy, and click-to-scroll highlight.
- **Schema & Tech (`Schema & Co.`):** On-demand RFC 9309 `robots.txt` crawler check for Search (`Googlebot`, `Bingbot`) and AI/GEO bots (`GPTBot`, `OAI-SearchBot`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`), HTTP response header & redirect hop inspector (plus `<meta http-equiv="refresh">` detection), expandable JSON-LD inspector (highlighting invalid JSON blocks), `hreflang` table, and `<head>` links.

### 2. Context (`Kontext` — Reverse URL Dependencies)
- **Local GTM Container Import (zero backend needed):** Drag & drop any exported GTM container JSON. Evaluates URL triggers, unanchored `MATCH_REGEX`, lookup/RegEx tables, blocking triggers, and custom HTML references completely client-side in `packages/core`.
- **Optional Self-Hosted Backend:** Connect any read-only HTTP API implementing the [Backend API Contract](docs/BACKEND-API.md) to show **Search Console** metrics & top queries, **Google Ads** references (RSAs, Sitelinks, Keywords, PMax, 90d delivered landing pages), **Sitemap inventory**, and per-project **Quick-Links** directly on matching project domains.

### 3. Move (`Umzug` — 301 Move / 404/410 Delete Simulation)
- Defaults to the currently open path and checks the planned target URL for **live collisions** against the connected backend (or demo/GTM rules).
- Classifies findings into six deterministic states: `breaks`, `collides`, `detour`, `review`, `at_risk`, `unchanged`.
- Computes a transparent **risk assessment** (`High / Medium / Low / Unknown`) factoring in broken rules, target collisions, Money-Page traffic/Ads spend thresholds, `hreflang` clusters, and canonical mismatches.
- Generates ready-to-copy **301 / 410 redirect rules** preserving query parameters (`gclid`, `utm_*`) for `.htaccess`, `nginx`, `_redirects`, and `CSV`—auto-selected based on the detected tech stack—plus a Markdown checklist export.

---

## Quickstart

### Option 1: Install from Chrome Web Store (Recommended)
1. Install **[FW URL Lookup on the Chrome Web Store](https://chromewebstore.google.com/detail/fw-url-lookup/pnfcehhfcjfbejapdebkekobgnfimglo)**.
2. Pin **FW URL Lookup** to your Chrome toolbar and click the icon to open the Side Panel.

### Option 2: Build & Load Locally (Node.js 20+)

```bash
npm install
npm test
npm run build
```

1. Open `chrome://extensions` in Chrome and enable **Developer mode**.
2. Click **Load unpacked** and select `packages/extension/dist`.
3. Pin **FW URL Lookup** to your Chrome toolbar and click the icon to open the Side Panel.

### Try the Built-in Demo (< 1 minute)
No backend or API keys are required to test the full Reverse Lookup & Move Simulation workflow:
1. Open the **Setup** tab in the Side Panel and click **Start demo (test URL move)** (`Demo starten`).
2. Inspect `website.example/service/` in **Context** and simulate moving `/service/` to `/werkstatt/` in **Move** to see `breaks`, `collides`, `detour`, `review`, and `at_risk` findings plus the generated redirect rule and Markdown checklist.
3. Click **Exit** (`Beenden`) in the demo banner to return to your live browser tab (or drag & drop your own exported GTM JSON under **Context**).

---

## Privacy, Permissions & Low Overhead

- **On-demand execution:** No persistent content scripts are injected into pages. The background service worker checks whether the Side Panel is open and exits listeners immediately when closed (if you opt into global host permissions in **Setup**, Chrome briefly wakes the service worker on main-frame navigations, which immediately no-ops while the panel is closed).
- **Strict domain allowlist for backend calls:** External backend requests (`GET /url-lookup/v1/context`) are executed **only** from the Background Service Worker (`credentials: "omit"`) and **only** when the active tab matches a configured project's `liveHosts` or full `stagingMappings[].stagingPrefix`. Visiting any other site sends **zero** requests off-device.
- **Local-only storage:** Optional Bearer tokens are stored exclusively in `chrome.storage.local` (never `chrome.storage.sync`) and are never included in project JSON exports.
- **Permissions explained:**
  - `sidePanel`, `storage`, `activeTab`, `tabs`: Side Panel UI, settings, and live updates when switching tabs while the panel is open.
  - `scripting`: On-demand DOM extraction (`dist/content.js`) and click-to-scroll element highlighting.
  - `webNavigation`, `webRequest`: On-demand redirect chain, HTTP status, `X-Robots-Tag`, and server/CMS response header capture (active only while the panel is open).
  - `optional_host_permissions` (`http://*/*`, `https://*/*`): Requested on demand per domain or optionally enabled globally in **Setup**.

---

## Self-Hosted Backend Integration

FW URL Lookup is completely backend-agnostic. You can connect any read-only HTTP service (Node, Python, Cloudflare Worker, internal agency dashboard) that exposes two JSON endpoints:

- `GET /url-lookup/v1/projects`
- `GET /url-lookup/v1/context?url=<encoded-url>`

See [docs/BACKEND-API.md](docs/BACKEND-API.md) for the complete JSON contract, authentication headers, and URL normalization rules.

### Minimal Working Reference Server (Zero Dependencies)
Want to try the full backend integration locally in 30 seconds or use it as a starting template? A single-file Node.js reference server lives in [`examples/minimal-backend/`](examples/minimal-backend/):

```bash
BACKEND_TOKEN=my-local-token node examples/minimal-backend/server.mjs
```

Then connect `http://127.0.0.1:8787` + `my-local-token` under **Setup → Optional Backend (HTTP API)** and edit [`examples/minimal-backend/data.json`](examples/minimal-backend/data.json) for your own domain.

---

## Project Structure & Development

```text
packages/
  core/        # Pure TypeScript engine: URL normalization, GTM parser/evaluator,
               # simulation & risk assessment, redirect rule generator, demo fixtures
  extension/   # Chrome MV3 extension (React + Vite + TypeScript)
examples/
  minimal-backend/  # Zero-dependency Node.js reference server for url-lookup/v1
demo-site/     # Minimal static sample pages (/service/, /werkstatt/)
docs/          # Backend HTTP contract specification
```

### Scripts

```bash
npm run build      # Build packages/core + packages/extension (dist/)
npm run typecheck  # TypeScript check across all workspaces
npm test           # Run Vitest suites (core + extension jsdom extraction tests)
```

> **Note on `dist/content.js`:** Chrome executes `chrome.scripting.executeScript({ files: ['content.js'] })` as a classic script, not an ES module. `packages/extension/src/onpage/extract.ts` must therefore use type-only imports (`import type`) from `@fw-url-lookup/core` so Vite bundles `dist/content.js` as a self-contained classic script without ES `import` statements.

---

## Author & Write-up

Built by [Matthias Huber](https://matthiashuber.com/) ([flipworks](https://flipworks.de/)).  
Background & architecture write-up: [matthiashuber.com/en/build/fw-url-lookup](https://matthiashuber.com/en/build/fw-url-lookup/) ([German version](https://matthiashuber.com/build/fw-url-lookup/)).

## Privacy & License

- [Privacy Policy](PRIVACY.md)
- [MIT License](LICENSE)
