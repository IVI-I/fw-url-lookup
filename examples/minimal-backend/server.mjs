import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
const TOKEN = process.env.BACKEND_TOKEN || 'local-dev-token';
const DATA_PATH = process.env.DATA_FILE || path.join(__dirname, 'data.json');

const STRIP_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'gclid',
  'wbraid',
  'gbraid',
  'fbclid',
  'msclkid',
  '_gl',
]);

function sendJson(res, statusCode, body) {
  const payload = JSON.stringify(body, null, 2);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(payload);
}

function isAuthorized(req) {
  const header = req.headers.authorization || '';
  const prefix = 'Bearer ';
  if (!header.startsWith(prefix)) return false;
  const given = Buffer.from(header.slice(prefix.length).trim());
  const expected = Buffer.from(TOKEN);
  if (given.length !== expected.length) return false;
  return crypto.timingSafeEqual(given, expected);
}

function normalizeUrl(rawUrl) {
  const u = new URL(rawUrl);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('Only http(s) URLs are supported');
  }
  u.hash = '';
  u.hostname = u.hostname.toLowerCase();
  if ((u.protocol === 'https:' && u.port === '443') || (u.protocol === 'http:' && u.port === '80')) {
    u.port = '';
  }
  for (const key of [...u.searchParams.keys()]) {
    if (STRIP_PARAMS.has(key.toLowerCase())) u.searchParams.delete(key);
  }
  u.searchParams.sort();
  return u.toString();
}

function buildLookupCandidates(normalizedUrl) {
  const u = new URL(normalizedUrl);
  const paths = new Set([u.pathname]);
  if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
    paths.add(u.pathname.slice(0, -1));
  } else if (!u.pathname.endsWith('/')) {
    paths.add(`${u.pathname}/`);
  }

  const hosts = new Set([u.hostname]);
  if (u.hostname.startsWith('www.')) hosts.add(u.hostname.slice(4));
  else if (u.hostname.includes('.') && !/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)) {
    hosts.add(`www.${u.hostname}`);
  }

  const out = [];
  for (const host of hosts) {
    for (const p of paths) {
      const candidate = new URL(u.toString());
      candidate.hostname = host;
      candidate.pathname = p;
      out.push(candidate.toString());
    }
  }
  return out;
}

function loadData() {
  const raw = fs.readFileSync(DATA_PATH, 'utf8');
  return JSON.parse(raw);
}

function findProjectForUrl(projects, normalizedUrl) {
  const u = new URL(normalizedUrl);
  const host = u.hostname.toLowerCase();

  for (const project of projects) {
    for (const mapping of project.stagingMappings || []) {
      if (normalizedUrl.startsWith(mapping.stagingPrefix)) {
        const mapped = mapping.livePrefix + normalizedUrl.slice(mapping.stagingPrefix.length);
        return { project, liveUrl: normalizeUrl(mapped) };
      }
    }
  }

  for (const project of projects) {
    const hosts = (project.liveHosts || []).map((h) => h.toLowerCase());
    if (hosts.includes(host)) {
      return { project, liveUrl: normalizedUrl };
    }
  }

  return null;
}

function loadOptionalGtm(projectEntry) {
  if (!projectEntry?.gtmFile) return null;
  const fullPath = path.resolve(path.dirname(DATA_PATH), projectEntry.gtmFile);
  if (!fs.existsSync(fullPath)) return null;
  return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
}

function buildContextResponse(data, match) {
  const { project, liveUrl } = match;
  const projectData = (data.contextByProject || {})[project.id] || {};
  const urlsMap = projectData.urls || {};
  const updatedAt = data.updatedAt || new Date().toISOString();

  let matchedKey = null;
  let record = null;
  for (const candidate of buildLookupCandidates(liveUrl)) {
    if (Object.prototype.hasOwnProperty.call(urlsMap, candidate)) {
      matchedKey = candidate;
      record = urlsMap[candidate];
      break;
    }
  }

  const gsc = record?.gsc;
  const ads = record?.ads;
  const sitemap = record?.sitemap;

  const providers = [
    {
      schemaVersion: 1,
      providerId: 'gsc',
      label: 'Search Console',
      sourceMode: 'api',
      status: 'ok',
      updatedAt,
      coverage: {
        scope: `${project.name} (example JSON dataset)`,
        gaps: ['Static sample data from examples/minimal-backend/data.json'],
      },
      metrics: gsc
        ? [
            { key: 'clicks', label: 'Clicks (28d)', value: gsc.clicks ?? 0 },
            { key: 'impressions', label: 'Impressions', value: gsc.impressions ?? 0 },
            ...(typeof gsc.position === 'number'
              ? [{ key: 'position', label: 'Avg. Position', value: gsc.position }]
              : []),
          ]
        : [{ key: 'clicks', label: 'Clicks (28d)', value: 0 }],
      items: (gsc?.queries || []).map((q, idx) => ({
        id: `gsc-q-${idx}`,
        category: 'gsc',
        kind: 'metric',
        title: `Query: "${q.query}"`,
        subtitle: `${q.clicks} clicks · ${q.impressions} impr. · pos. ${q.position}`,
        matchConfidence: matchedKey === liveUrl ? 'exact' : 'variant',
        matchedOn: matchedKey || liveUrl,
      })),
    },
    {
      schemaVersion: 1,
      providerId: 'google-ads',
      label: 'Google Ads',
      sourceMode: 'api',
      status: 'ok',
      updatedAt,
      coverage: {
        scope: `${project.name} (example JSON dataset)`,
        gaps: ['Replace with your own Ads export or API collector'],
      },
      metrics: ads?.metrics || [],
      items: (ads?.items || []).map((item, idx) => ({
        id: item.id || `ads-${idx}`,
        category: 'ads',
        kind: 'reference',
        title: item.title,
        subtitle: item.subtitle,
        deepLinkUrl: item.deepLinkUrl,
        state: item.state || 'active',
        matchConfidence: matchedKey === liveUrl ? 'exact' : 'variant',
        matchedOn: matchedKey || liveUrl,
      })),
    },
    {
      schemaVersion: 1,
      providerId: 'sitemap',
      label: 'Sitemap Inventory',
      sourceMode: 'api',
      status: 'ok',
      updatedAt,
      coverage: {
        scope: `${project.name} (sitemap URLs in data.json)`,
        gaps: ['HTML inlinks not crawled in minimal example'],
      },
      metrics: [],
      items: sitemap
        ? [
            {
              id: 'sitemap-match',
              category: 'sitemap',
              kind: 'reference',
              title: 'Listed in sitemap',
              subtitle: sitemap.source,
              deepLinkUrl: sitemap.source,
              matchConfidence: matchedKey === liveUrl ? 'exact' : 'variant',
              matchedOn: matchedKey || liveUrl,
            },
          ]
        : [],
    },
  ];

  return {
    schemaVersion: 1,
    resolvedUrl: liveUrl,
    projectId: project.id,
    providers,
    gtmContainerJson: loadOptionalGtm(projectData),
  };
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed (read-only API)' });
    return;
  }

  const reqUrl = new URL(req.url || '/', `http://${HOST}:${PORT}`);

  if (reqUrl.pathname === '/healthz') {
    sendJson(res, 200, { ok: true, service: 'fw-url-lookup-minimal-backend' });
    return;
  }

  if (!isAuthorized(req)) {
    sendJson(res, 401, { error: 'Unauthorized: invalid or missing Bearer token' });
    return;
  }

  try {
    const data = loadData();
    const projects = Array.isArray(data.projects) ? data.projects : [];

    if (reqUrl.pathname === '/url-lookup/v1/projects') {
      sendJson(res, 200, {
        updatedAt: data.updatedAt || new Date().toISOString(),
        projects,
      });
      return;
    }

    if (reqUrl.pathname === '/url-lookup/v1/context') {
      const rawTarget = reqUrl.searchParams.get('url');
      if (!rawTarget) {
        sendJson(res, 400, { error: 'Missing required query parameter: url' });
        return;
      }

      let normalized;
      try {
        normalized = normalizeUrl(rawTarget);
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid url parameter' });
        return;
      }

      const match = findProjectForUrl(projects, normalized);
      if (!match) {
        sendJson(res, 200, {
          schemaVersion: 1,
          resolvedUrl: normalized,
          projectId: null,
          providers: [],
          gtmContainerJson: null,
        });
        return;
      }

      sendJson(res, 200, buildContextResponse(data, match));
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : 'Internal server error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`FW URL Lookup minimal backend listening on http://${HOST}:${PORT}`);
  console.log(`Data file: ${DATA_PATH}`);
  if (TOKEN === 'local-dev-token') {
    console.log('Auth token: local-dev-token (set BACKEND_TOKEN env var before exposing beyond localhost)');
  }
});
