/**
 * Core data contracts shared between the browser extension, demo fixtures,
 * and optional self-hosted HTTP adapters.
 */

export type Locale = 'de' | 'en';

export type RuleVariable = 'path' | 'url' | 'hostname' | 'referrer' | 'custom';
export type RuleOperator = 'equals' | 'contains' | 'startsWith' | 'endsWith' | 'regex';

export interface UrlRule {
  variable: RuleVariable;
  operator: RuleOperator;
  value: string;
  negate?: boolean;
  ignoreCase?: boolean;
}

export interface DependencyItem {
  id: string;
  category: 'gtm' | 'ads' | 'gsc' | 'sitemap' | 'inlinks' | 'redirect' | 'analytics' | string;
  kind: 'rule' | 'reference' | 'metric';
  title: string;
  subtitle?: string;
  matchConfidence: 'exact' | 'rule' | 'inferred';
  matchedOn: string;
  rules?: UrlRule[];
  unevaluated?: string[];
  state?: 'active' | 'paused' | 'removed';
  sourceRef?: string;
  deepLinkUrl?: string;
}

export interface Metric {
  key: string;
  label: string;
  value: number;
  unit?: string;
  period?: { from: string; to: string };
}

export type ProviderStatus = 'ok' | 'partial' | 'not_configured' | 'stale' | 'unreachable' | 'error';

export interface DependencyProviderResult {
  schemaVersion: 1;
  providerId: string;
  label: string;
  status: ProviderStatus;
  statusDetail?: string;
  sourceMode: 'api' | 'import' | 'demo';
  updatedAt: string;
  coverage: {
    scope: string;
    from?: string;
    to?: string;
    gaps?: string[];
  };
  variantsChecked: string[];
  globalCount?: number;
  metrics?: Metric[];
  items: DependencyItem[];
}

export interface StagingPrefixMapping {
  /** Prefix including host and optional base path, e.g. "https://staging.example.org/project-a/" */
  stagingPrefix: string;
  /** Target live origin + optional base path, e.g. "https://website.example/" */
  livePrefix: string;
}

export interface QuickAccessLink {
  id: string;
  label: string;
  /** Supports placeholders: {url}, {path}, {host}, {origin} */
  urlTemplate: string;
}

export interface ProjectConfig {
  id: string;
  name: string;
  liveHosts: string[];
  stagingMappings: StagingPrefixMapping[];
  stripQueryParams: string[];
  keepHash?: boolean;
  quickLinks: QuickAccessLink[];
  expectedGtmContainerIds?: string[];
}

export interface UrlContextResponse {
  schemaVersion: 1;
  resolvedUrl: string;
  projectId?: string;
  providers: DependencyProviderResult[];
  /** Optional raw or containerVersion GTM JSON supplied by the backend for client-side simulation. */
  gtmContainerJson?: unknown;
}

export interface RedirectHop {
  url: string;
  statusCode: number;
}

export type NavigationObservationState = 'observed' | 'partial' | 'unknown';

export interface HeadingNode {
  level: 1 | 2 | 3 | 4 | 5 | 6;
  text: string;
  domIndex?: number;
}

export type LinkRegion = 'header' | 'nav' | 'main' | 'footer' | 'body';

export interface LinkEntry {
  href: string;
  text: string;
  kind: 'internal' | 'external' | 'tel' | 'mail';
  region: LinkRegion;
  domIndex?: number;
  nofollow: boolean;
  emptyAnchor: boolean;
  missingNoopener?: boolean;
  hidden?: boolean;
}

export interface ImageEntry {
  src: string;
  alt: string;
  hasAltAttribute: boolean;
  domIndex?: number;
  naturalWidth: number;
  naturalHeight: number;
  renderedWidth: number;
  renderedHeight: number;
  loading?: string;
  missingDimensions: boolean;
  oversized: boolean;
}

export interface JsonLdBlock {
  types: string[];
  valid: boolean;
  error?: string;
  raw?: unknown;
}

export interface HreflangEntry {
  lang: string;
  href: string;
}

export interface HeadLinkEntry {
  rel: string;
  href: string;
  type?: string;
  title?: string;
}

export interface OnPageReport {
  url: string;
  extractedAt: string;
  observationState: NavigationObservationState;
  statusCode?: number;
  redirectChain: RedirectHop[];
  responseHeaders?: Array<{ name: string; value: string }>;
  xRobotsTag?: string;
  metaRefresh?: {
    delaySeconds: number;
    targetUrl?: string;
    raw: string;
  };
  canonical?: string;
  canonicalStatus: 'self' | 'other' | 'missing' | 'multiple';
  canonicalOutsideHead?: boolean;
  metaRobots?: string;
  indexability: {
    indexable: boolean;
    reason: string;
    expectedOnStaging?: boolean;
  };
  lang?: string;
  hasViewport: boolean;
  title: string;
  titleLength: number;
  description: string;
  descriptionLength: number;
  wordCount: number;
  h1Count: number;
  headings: HeadingNode[];
  headingSkips: string[];
  jsonLdTypes: string[];
  jsonLdBlocks: JsonLdBlock[];
  links: {
    total: number;
    internal: number;
    external: number;
    uniqueInternal: number;
    uniqueExternal: number;
    nofollow: number;
    tel: number;
    mail: number;
    emptyAnchor: number;
  };
  linkItems: LinkEntry[];
  images: ImageEntry[];
  imageSummary: {
    total: number;
    missingAlt: number;
    emptyAlt: number;
    missingDimensions: number;
    oversized: number;
  };
  hreflangs: HreflangEntry[];
  headLinks: HeadLinkEntry[];
  openGraph: {
    title?: string;
    description?: string;
    image?: string;
    url?: string;
    type?: string;
    twitterCard?: string;
  };
  techStack: string[];
  performance?: {
    ttfbMs?: number;
    domContentLoadedMs?: number;
    loadMs?: number;
    htmlBytes?: number;
    transferBytes?: number;
    cachedHtml?: boolean;
    scriptCount?: number;
    cssCount?: number;
    totalResourceBytes?: number;
  };
  containers: {
    gtmIds: string[];
    ga4Ids: string[];
    adsIds: string[];
    matomoHints: string[];
    metaPixelIds: string[];
    sgtmHosts: string[];
    consentSignals: string[];
    otherTracking: string[];
    cmpHints: string[];
  };
}

export type SimulationScenario = 'move' | 'delete';

export type SimulationFindingStatus =
  | 'breaks'
  | 'collides'
  | 'detour'
  | 'at_risk'
  | 'review'
  | 'unchanged';

export interface SimulationFinding {
  id: string;
  providerId: string;
  category: string;
  status: SimulationFindingStatus;
  title: string;
  summary: string;
  detail?: string;
  deepLinkUrl?: string;
}

export type SimulationRiskLevel = 'unknown' | 'low' | 'medium' | 'high';

export interface SimulationRisk {
  level: SimulationRiskLevel;
  label: string;
  reasons: string[];
}

export interface SimulationResult {
  scenario: SimulationScenario;
  oldUrl: string;
  newUrl?: string;
  risk: SimulationRisk;
  findings: SimulationFinding[];
  checklistMarkdown: string;
  coverageSummary: Array<{
    providerId: string;
    label: string;
    status: ProviderStatus;
    updatedAt: string;
    gaps: string[];
  }>;
}
