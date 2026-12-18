import type { ProjectConfig } from './schema.js';

export const DEFAULT_STRIP_QUERY_PARAMS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'gclid',
  'wbraid',
  'gbraid',
  'gad_source',
  'fbclid',
  'msclkid',
  '_gl',
];

/** Restrict external navigation/rendering links to safe HTTP(S) protocols. */
export function isSafeHttpUrl(rawUrl: string | undefined | null): rawUrl is string {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export interface NormalizeOptions {
  stripQueryParams?: string[];
  keepHash?: boolean;
}

/**
 * Normalizes a URL for deterministic lookups: lowercases scheme/host,
 * removes default ports, strips known tracking parameters, sorts remaining
 * query parameters, and preserves path case.
 */
export function normalizeUrl(rawUrl: string, options: NormalizeOptions = {}): string {
  const parsed = new URL(rawUrl);
  const stripSet = new Set(
    (options.stripQueryParams ?? DEFAULT_STRIP_QUERY_PARAMS).map((k) => k.toLowerCase()),
  );

  parsed.protocol = parsed.protocol.toLowerCase();
  parsed.hostname = parsed.hostname.toLowerCase();
  if (
    (parsed.protocol === 'http:' && parsed.port === '80') ||
    (parsed.protocol === 'https:' && parsed.port === '443')
  ) {
    parsed.port = '';
  }

  for (const key of [...parsed.searchParams.keys()]) {
    if (stripSet.has(key.toLowerCase())) {
      parsed.searchParams.delete(key);
    }
  }
  parsed.searchParams.sort();

  if (!options.keepHash) {
    parsed.hash = '';
  }

  return parsed.toString();
}

export interface ProjectResolution {
  project?: ProjectConfig;
  isStaging: boolean;
  canonicalUrl: string;
  matchedLiveUrl: string;
}

function normalizePrefix(prefix: string): string {
  const u = new URL(prefix);
  u.protocol = u.protocol.toLowerCase();
  u.hostname = u.hostname.toLowerCase();
  u.search = '';
  u.hash = '';
  return u.toString().endsWith('/') ? u.toString() : `${u.toString()}/`;
}

function hostMatches(hostname: string, liveHosts: string[]): boolean {
  const cleanHost = hostname.toLowerCase().replace(/^www\./, '');
  return liveHosts.some((entry) => entry.toLowerCase().replace(/^www\./, '') === cleanHost);
}

/**
 * Matches an active browser URL against configured projects.
 * Staging mappings check full origin + path prefix (longest prefix wins) so
 * unrelated sub-projects sharing the same preview host are never conflated.
 */
export function resolveUrlToProject(
  rawUrl: string,
  projects: ProjectConfig[],
): ProjectResolution {
  const fallback = normalizeUrl(rawUrl);
  const parsedFallback = new URL(fallback);

  let bestStaging:
    | { project: ProjectConfig; stagingPrefix: string; livePrefix: string }
    | undefined;

  for (const project of projects) {
    for (const mapping of project.stagingMappings) {
      try {
        const stPrefix = normalizePrefix(mapping.stagingPrefix);
        const lvPrefix = normalizePrefix(mapping.livePrefix);
        const candidateUrl = normalizeUrl(rawUrl, {
          stripQueryParams: project.stripQueryParams,
          keepHash: project.keepHash,
        });
        const candidateWithSlash = candidateUrl.endsWith('/') ? candidateUrl : `${candidateUrl}/`;
        if (
          candidateWithSlash.startsWith(stPrefix) &&
          (!bestStaging || stPrefix.length > bestStaging.stagingPrefix.length)
        ) {
          bestStaging = { project, stagingPrefix: stPrefix, livePrefix: lvPrefix };
        }
      } catch {
        // Ignore malformed mapping entries
      }
    }
  }

  if (bestStaging) {
    const normalized = normalizeUrl(rawUrl, {
      stripQueryParams: bestStaging.project.stripQueryParams,
      keepHash: bestStaging.project.keepHash,
    });
    const stNoTrail = bestStaging.stagingPrefix.slice(0, -1);
    const remainder = normalized.startsWith(bestStaging.stagingPrefix)
      ? normalized.slice(bestStaging.stagingPrefix.length)
      : normalized === stNoTrail
        ? ''
        : normalized.slice(stNoTrail.length).replace(/^\//, '');
    const mapped = `${bestStaging.livePrefix}${remainder}`;
    return {
      project: bestStaging.project,
      isStaging: true,
      canonicalUrl: normalized,
      matchedLiveUrl: mapped,
    };
  }

  for (const project of projects) {
    if (hostMatches(parsedFallback.hostname, project.liveHosts)) {
      const normalized = normalizeUrl(rawUrl, {
        stripQueryParams: project.stripQueryParams,
        keepHash: project.keepHash,
      });
      return {
        project,
        isStaging: false,
        canonicalUrl: normalized,
        matchedLiveUrl: normalized,
      };
    }
  }

  return {
    isStaging: false,
    canonicalUrl: fallback,
    matchedLiveUrl: fallback,
  };
}

/**
 * Generates trailing-slash variants of the resolved URL without blindly
 * multiplying protocol/www permutations.
 */
export function buildTrailingSlashVariants(rawUrl: string): string[] {
  const parsed = new URL(rawUrl);
  const path = parsed.pathname || '/';
  const variants = new Set<string>([parsed.toString()]);

  if (path !== '/') {
    const alt = new URL(parsed.toString());
    alt.pathname = path.endsWith('/') ? path.slice(0, -1) : `${path}/`;
    variants.add(alt.toString());
  }

  return [...variants];
}

/** Replaces {url}, {path}, {host}, {origin} in quick-access templates. */
export function expandQuickAccessTemplate(template: string, targetUrl: string): string | undefined {
  if (!isSafeHttpUrl(targetUrl)) return undefined;
  const parsed = new URL(targetUrl);
  const pathWithQuery = `${parsed.pathname}${parsed.search}`;
  const expanded = template
    .replaceAll('{url}', encodeURIComponent(targetUrl))
    .replaceAll('{rawUrl}', targetUrl)
    .replaceAll('{path}', encodeURIComponent(pathWithQuery))
    .replaceAll('{rawPath}', pathWithQuery)
    .replaceAll('{host}', encodeURIComponent(parsed.hostname))
    .replaceAll('{origin}', encodeURIComponent(parsed.origin));

  return isSafeHttpUrl(expanded) ? expanded : undefined;
}
