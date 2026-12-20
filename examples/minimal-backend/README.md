# Minimal Read-Only Backend Example

A zero-dependency Node.js reference server (~230 lines, Node 20+ built-ins only) implementing the [`url-lookup/v1`](../../docs/BACKEND-API.md) contract so you can test the full **Context** and **Move** (live target collision) workflow locally—or use it as a starting point for your own SQLite, Postgres, FastAPI, Express, or Cloudflare Worker adapter.

## Run Locally (30 Seconds)

```bash
BACKEND_TOKEN=my-local-token node examples/minimal-backend/server.mjs
```

The server binds strictly to `127.0.0.1:8787` and reloads `data.json` automatically whenever you edit it.

## Connect FW URL Lookup

1. Open **FW URL Lookup → Setup → Optional Backend (HTTP API)**.
2. Enter:
   - **Backend base URL:** `http://127.0.0.1:8787`
   - **Read-only bearer token:** `my-local-token`
3. Click **Save & test** (grant host permission for `http://127.0.0.1:8787` when prompted).
4. Visit `https://example.com/`—or serve the included `demo-site/` locally on `http://127.0.0.1:4173` (already mapped as a staging prefix in `data.json`):
   ```bash
   npx serve demo-site -l 4173
   ```
   Open `http://127.0.0.1:4173/service/` and inspect **Context** (GSC, Ads, Sitemap) and **Move** (`/service/` → `/werkstatt/` live collision check).

## Adapting It to Your Own Sites

- Edit [`data.json`](data.json) to replace `example.com` with your own `liveHosts` and `quickLinks`.
- Optional server-side GTM container: drop an exported GTM JSON next to `data.json` and set `"gtmFile": "./gtm.json"` inside `contextByProject.<project-id>`. The extension will evaluate all triggers and lookup tables client-side.
- For production use across multiple client sites, replace the JSON file lookup in `server.mjs` with a nightly collector writing into a read-only SQLite file (e.g. from the Search Console API, Google Ads API, and sitemap XMLs) and put the service behind HTTPS (Caddy, nginx, Tailscale, or Cloudflare Tunnel) with a strong random `BACKEND_TOKEN`.
