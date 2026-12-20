# Self-Hosted Backend API Contract (`url-lookup/v1`)

FW URL Lookup works standalone for On-Page checks and local GTM container imports. To add live **Search Console**, **Google Ads**, **Sitemap**, or server-stored **GTM** context, you can connect any self-hosted read-only HTTP backend implementing the two endpoints below.

All GTM rule evaluation and URL move/delete simulation runs **client-side** in `packages/core`. The backend only serves read-only project definitions and pre-indexed URL facts.

> **Runnable Reference Server:** See [`examples/minimal-backend/`](../examples/minimal-backend/) for a complete zero-dependency Node.js implementation (`server.mjs` + editable `data.json`) you can run locally in 30 seconds.

---

## Authentication & Security Requirements

- **Transport:** HTTPS strongly recommended (local internal CAs trusted by the OS work in Chrome).
- **Auth header:** `Authorization: Bearer <read-only-token>`
- **Credentials:** The extension always calls `fetch(..., { credentials: "omit" })` from its Background Service Worker. Do **not** rely on browser cookies or sessions.
- **CORS:** Because requests originate from the MV3 Background Service Worker with host permission for your backend origin, you do **not** need wildcard CORS headers (`Access-Control-Allow-Origin: *`).
- **Scope:** Use a dedicated **read-only** token with zero write permissions on your underlying marketing or analytics accounts.
- **Privacy guarantee:** The extension only calls `/context` for URLs whose host matches a project's `liveHosts` or whose full prefix matches `stagingMappings[].stagingPrefix`.

---

## 1. `GET /url-lookup/v1/projects`

Returns the list of projects accessible to the Bearer token. Called during **Save & Test** and **Sync Projects** in the **Setup** tab.

### Response (`200 OK`, `application/json`)

```json
{
  "updatedAt": "2026-12-18T04:30:00Z",
  "projects": [
    {
      "id": "project-1",
      "name": "Example Corp",
      "liveHosts": ["example.com", "www.example.com"],
      "stagingMappings": [
        {
          "stagingPrefix": "https://staging.example.com/preview/",
          "livePrefix": "https://example.com/"
        }
      ],
      "stripQueryParams": [
        "utm_source",
        "utm_medium",
        "utm_campaign",
        "utm_term",
        "utm_content",
        "gclid",
        "wbraid",
        "gbraid",
        "fbclid"
      ],
      "expectedGtmContainerIds": ["GTM-XXXXXXX"],
      "quickLinks": [
        {
          "id": "gsc",
          "label": "Search Console (URL)",
          "urlTemplate": "https://search.google.com/search-console/performance/search-analytics?resource_id=sc-domain%3Aexample.com&page=*{rawUrl}"
        },
        {
          "id": "ads",
          "label": "Google Ads",
          "urlTemplate": "https://ads.google.com/aw/overview"
        }
      ]
    }
  ]
}
```

### Quick-Link Template Placeholders
- `{rawUrl}`: URL-encoded full live URL
- `{path}`: URL-encoded pathname
- `{host}`: URL-encoded hostname

Only `http://` and `https://` URLs are rendered by the extension (`javascript:` and other schemes are rejected).

---

## 2. `GET /url-lookup/v1/context?url=<encoded-url>`

Returns all known reverse dependencies and metrics for the requested URL. Also called by the **Umzug** tab to check whether a planned target URL already exists (`collides`).

### URL Normalization & Matching Tips
Your backend should:
1. Lowercase scheme and host; strip default ports (`:80`, `:443`) and fragments (`#...`).
2. Strip tracking parameters (`utm_*`, `gclid`, `wbraid`, `gbraid`, `fbclid`, `msclkid`, `_gl`) and sort remaining query parameters.
3. Fall back to the trailing-slash variant (`/path` ↔ `/path/`) and, if applicable, `www.` / apex host variants when looking up indexed records.

### Response (`200 OK`, `application/json`)

```json
{
  "resolvedUrl": "https://example.com/services/",
  "projectId": "project-1",
  "providers": [
    {
      "providerId": "gsc",
      "label": "Search Console",
      "sourceMode": "api",
      "status": "ok",
      "updatedAt": "2026-12-18T04:30:00Z",
      "coverage": {
        "scope": "sc-domain:example.com (2026-11-18 to 2026-12-15)",
        "from": "2026-11-18",
        "to": "2026-12-15",
        "gaps": ["GSC data delayed by ~2–3 days"]
      },
      "metrics": [
        { "key": "clicks", "label": "Klicks (28d)", "value": 412 },
        { "key": "impressions", "label": "Impressionen", "value": 9840 },
        { "key": "position", "label": "Ø Position", "value": 6.4 }
      ],
      "items": [
        {
          "id": "gsc-q-0",
          "category": "gsc",
          "kind": "metric",
          "title": "„example service“",
          "subtitle": "148 Klicks · 2.310 Impr. · Pos. 4,2",
          "matchConfidence": "exact",
          "matchedOn": "https://example.com/services/"
        }
      ]
    },
    {
      "providerId": "google-ads",
      "label": "Google Ads",
      "sourceMode": "api",
      "status": "ok",
      "updatedAt": "2026-12-18T04:30:00Z",
      "coverage": {
        "scope": "Google Ads 1234567890 (configured + 90d delivered)",
        "gaps": ["Shopping product feeds not included"]
      },
      "metrics": [
        { "key": "ads_clicks", "label": "Ads Klicks (90d)", "value": 89 },
        { "key": "ads_cost", "label": "Ads Kosten (90d)", "value": 342.5, "unit": "€" }
      ],
      "items": [
        {
          "id": "ads-sl-1",
          "category": "ads",
          "kind": "reference",
          "title": "Sitelink „Services“",
          "subtitle": "Campaign „Search_DE“ · Configured sitelink target",
          "matchConfidence": "exact",
          "matchedOn": "https://example.com/services/",
          "state": "active"
        }
      ]
    },
    {
      "providerId": "sitemap",
      "label": "Sitemap-Inventar",
      "sourceMode": "api",
      "status": "ok",
      "updatedAt": "2026-12-18T04:30:00Z",
      "coverage": {
        "scope": "https://example.com (142 URLs from 2 sitemaps)",
        "gaps": ["HTML inlinks not crawled (sitemap inventory only)"]
      },
      "metrics": [],
      "items": [
        {
          "id": "sitemap-1",
          "category": "sitemap",
          "kind": "reference",
          "title": "In Sitemap gelistet",
          "subtitle": "https://example.com/sitemap.xml",
          "deepLinkUrl": "https://example.com/sitemap.xml",
          "matchConfidence": "exact",
          "matchedOn": "https://example.com/services/"
        }
      ]
    }
  ],
  "gtmContainerJson": null
}
```

### Key Field Conventions
- `item.kind`:
  - `"metric"`: Search queries / informational metric items (displayed in **Kontext**, summarized in **Umzug** without inflating `detour` warnings).
  - `"reference"`: Active external pointers (Google Ads, Sitelinks, Keywords, PMax, Sitemap, Inlinks). On a move simulation, Ads/Inlinks become `detour`, while a Sitemap match on the *target* URL triggers `collides`.
  - `"rule"`: Machine-readable URL matching rules (optional if evaluating server-side; usually produced client-side from `gtmContainerJson`).
- `gtmContainerJson` (optional): Raw GTM container export/API JSON object. When present, the extension automatically evaluates all triggers, lookup tables, and RegEx rules client-side via `packages/core`.
- `status`: `"ok" | "partial" | "stale" | "error" | "not_configured"`.

### Error Responses
- `401 Unauthorized` / `403 Forbidden`: Invalid or revoked Bearer token.
- `400 Bad Request`: Missing or invalid `url` query parameter.

Full TypeScript interfaces live in [`packages/core/src/schema.ts`](../packages/core/src/schema.ts).
