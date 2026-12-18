# Privacy Policy — FW URL Lookup

**Effective date:** December 2026  
**Developer:** Matthias Huber ([matthiashuber.com](https://matthiashuber.com/) / [flipworks.de](https://flipworks.de/))

## Summary

FW URL Lookup is a local-first Chrome Side Panel extension. It does **not** collect telemetry, analytics, advertising identifiers, or browsing history, and it does **not** send any data to developer-operated servers.

## Data Processed Locally in Your Browser

When you actively open the FW URL Lookup Side Panel on an HTTP(S) page, the extension inspects the current tab locally on your device:

- **On-page DOM & metadata:** page URL, title, meta description, canonical, robots directives, headings, links, image metadata, OpenGraph tags, JSON-LD blocks, `hreflang` tags, and client-side resource timing entries (`performance.getEntriesByType('resource')`) to detect loaded tracking/CMS tools.
- **Navigation & technical HTTP headers (on demand):** while the Side Panel is open, the background service worker observes main-frame HTTP status codes, redirect hops, and selected non-sensitive technical response headers (such as `X-Robots-Tag`, `Server`, `X-Powered-By`, `Cache-Control`). Cookies (`Cookie`, `Set-Cookie`) and `Authorization` headers are never read or stored.
- **On-demand `robots.txt` evaluation:** when you open the **Schema & Tech** (`Schema & Co.`) sub-tab, the extension fetches `<origin>/robots.txt` directly from your browser with `credentials: 'omit'` to evaluate search and AI crawler rules for the current path.

None of this data leaves your browser unless you explicitly configure your own self-hosted backend.

## Local Browser Storage

FW URL Lookup stores the following data strictly locally in `chrome.storage.local` and `chrome.storage.session`:

- Your UI language preference (`Auto`, `Deutsch`, `English`).
- Optional locally imported Google Tag Manager (GTM) container JSON files, scoped to the active project or host.
- Optional project configurations and self-hosted backend settings (base URL and read-only bearer token) that you enter manually in **Setup**.
- Short-lived session caches (`chrome.storage.session`) for observed redirect chains and backend context responses, cleared automatically when the browser session ends.

You can remove imported GTM containers, clear backend settings, or uninstall the extension at any time to delete all stored local data.

## Optional Self-Hosted Backend

By default, no backend is configured and **zero** external API requests are made.

If you manually configure your own read-only HTTP backend URL and bearer token in **Setup**:

- Requests are sent **only** to the backend URL you explicitly configured and granted host permission for.
- Requests are triggered **only** when the Side Panel is open and the active tab matches a configured project domain. Non-project domains are never sent to your backend.
- All backend requests use `GET` with `credentials: 'omit'` and send only the normalized page URL (after stripping tracking query parameters) plus your configured bearer token.

## Data Sharing, Sale & Remote Code

- FW URL Lookup does **not** sell, rent, or share user data with any third party.
- FW URL Lookup does **not** load or execute remote JavaScript or WebAssembly code; all code is bundled inside the extension package.
- External links (such as PageSpeed Insights, Google Rich Results Test, Schema.org Validator, or user-configured Quick Links) open only when you explicitly click them.

## Contact

For privacy questions or security reports, please open an issue on [GitHub](https://github.com/IVI-I/fw-url-lookup/issues) or reach out via [matthiashuber.com](https://matthiashuber.com/).
