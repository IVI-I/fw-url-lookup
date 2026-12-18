import { evaluateGtmContainer, parseGtmContainer } from './gtm.js';
import type { DependencyProviderResult, Locale, ProjectConfig, UrlContextResponse } from './schema.js';
import { normalizeUrl } from './url.js';

export const DEMO_PROJECT: ProjectConfig = {
  id: 'demo-website-example',
  name: 'website.example (Demo)',
  liveHosts: ['website.example', 'www.website.example'],
  stagingMappings: [
    {
      stagingPrefix: 'https://staging.website.example/preview/',
      livePrefix: 'https://website.example/',
    },
  ],
  stripQueryParams: ['utm_source', 'utm_medium', 'utm_campaign', 'gclid', 'fbclid'],
  expectedGtmContainerIds: ['GTM-DEMO123'],
  quickLinks: [
    {
      id: 'gsc',
      label: 'Search Console (URL)',
      urlTemplate:
        'https://search.google.com/search-console/performance/search-analytics?resource_id=https%3A%2F%2Fwebsite.example%2F&page=*{path}',
    },
    {
      id: 'ads',
      label: 'Google Ads',
      urlTemplate: 'https://ads.google.com/aw/overview',
    },
    {
      id: 'gtm',
      label: 'Tag Manager',
      urlTemplate: 'https://tagmanager.google.com/',
    },
  ],
};

export const DEMO_GTM_JSON = {
  exportFormatVersion: 2,
  containerVersion: {
    containerVersionId: '42',
    container: {
      publicId: 'GTM-DEMO123',
      name: 'website.example Live',
    },
    variable: [
      {
        variableId: 'v1',
        name: 'Service Category Lookup',
        type: 'smm',
        parameter: [
          { key: 'input', value: '{{Page Path}}' },
          {
            key: 'map',
            list: [
              {
                map: [
                  { key: 'key', value: '/service/' },
                  { key: 'value', value: 'maintenance' },
                ],
              },
            ],
          },
        ],
      },
    ],
    trigger: [
      {
        triggerId: 't_all',
        name: 'All Pages',
        type: 'PAGEVIEW',
      },
      {
        triggerId: 't_service',
        name: 'Pageview /service/',
        type: 'PAGEVIEW',
        filter: [
          {
            type: 'EQUALS',
            parameter: [
              { key: 'arg0', value: '{{Page Path}}' },
              { key: 'arg1', value: '/service/' },
            ],
          },
        ],
      },
      {
        triggerId: 't_werkstatt_block',
        name: 'Legacy Werkstatt Beta Path',
        type: 'PAGEVIEW',
        filter: [
          {
            type: 'STARTS_WITH',
            parameter: [
              { key: 'arg0', value: '{{Page Path}}' },
              { key: 'arg1', value: '/werkstatt/' },
            ],
          },
        ],
      },
    ],
    tag: [
      {
        tagId: 'tag_ga4_cfg',
        name: 'GA4 Configuration',
        type: 'gaawc',
        firingTriggerId: ['t_all'],
      },
      {
        tagId: 'tag_service_lead',
        name: 'GA4 Event · service_page_view',
        type: 'gaawe',
        firingTriggerId: ['t_service'],
      },
      {
        tagId: 'tag_werkstatt_promo',
        name: 'Promo Banner · Werkstatt Beta',
        type: 'html',
        firingTriggerId: ['t_werkstatt_block'],
        parameter: [{ key: 'html', value: '<script>/* /service/ */</script>' }],
      },
    ],
  },
};

const UPDATED_AT = '2026-12-17T04:15:00Z';

const DEMO_GSC_BY_PATH: Record<string, { clicks: number; impressions: number; position: number; queries: string[] }> = {
  '/service/': {
    clicks: 342,
    impressions: 6810,
    position: 4.3,
    queries: ['wartung ohne vertrag', 'inspektion kosten', 'werkstatt service termin'],
  },
  '/werkstatt/': {
    clicks: 19,
    impressions: 420,
    position: 11.8,
    queries: ['werkstatt preise'],
  },
  '/preise/': {
    clicks: 215,
    impressions: 3940,
    position: 5.1,
    queries: ['service preisliste', 'inspektion preis'],
  },
};

const DEMO_ADS_BY_PATH: Record<
  string,
  Array<{
    id: string;
    title: string;
    titleEn: string;
    subtitle: string;
    subtitleEn: string;
    state?: 'active' | 'paused';
  }>
> = {
  '/service/': [
    {
      id: 'ads-sitelink-1',
      title: 'Sitelink „Inspektion & Service“',
      titleEn: 'Sitelink "Inspection & Service"',
      subtitle: 'Kampagne „Search · Service“ · Finale URL /service/',
      subtitleEn: 'Campaign "Search · Service" · Final URL /service/',
      state: 'active',
    },
    {
      id: 'ads-pmax-1',
      title: 'PMax Asset-Gruppe „Wartung“ (ausgelieferte Zielseite)',
      titleEn: 'PMax Asset Group "Maintenance" (delivered landing page)',
      subtitle: 'expanded_landing_page_view (90 Tage): 148 Klicks · 312 € Kosten',
      subtitleEn: 'expanded_landing_page_view (90 days): 148 clicks · €312 spend',
      state: 'active',
    },
  ],
};

const DEMO_SITEMAP_PATHS = new Set(['/', '/service/', '/werkstatt/', '/preise/', '/team/']);

/**
 * Returns synthetic, deterministic context for website.example so users can
 * inspect the full Reverse Lookup + Move/Delete Simulation without setup.
 */
export function getDemoContext(rawUrl: string, locale: Locale = 'de'): UrlContextResponse {
  const en = locale === 'en';
  const normalized = normalizeUrl(rawUrl);
  const parsed = new URL(normalized);
  const path = parsed.pathname.endsWith('/') || parsed.pathname === '/' ? parsed.pathname : `${parsed.pathname}/`;

  const parsedGtm = parseGtmContainer(DEMO_GTM_JSON);
  const gtmResult = evaluateGtmContainer(parsedGtm, normalized, 'demo', UPDATED_AT, locale);

  const gscEntry = DEMO_GSC_BY_PATH[path];
  const gscResult: DependencyProviderResult = {
    schemaVersion: 1,
    providerId: 'gsc',
    label: 'Search Console (Demo)',
    status: 'ok',
    sourceMode: 'demo',
    updatedAt: UPDATED_AT,
    coverage: {
      scope: en
        ? 'Demo property website.example (28 days to -3d lag)'
        : 'Demo-Property website.example (28 Tage bis -3 Tage)',
      gaps: [en ? 'Synthetic sample data' : 'Synthetische Beispieldaten'],
    },
    variantsChecked: [normalized],
    metrics: gscEntry
      ? [
          { key: 'clicks', label: en ? 'Clicks (28d)' : 'Klicks (28d)', value: gscEntry.clicks },
          { key: 'impressions', label: en ? 'Impressions' : 'Impressionen', value: gscEntry.impressions },
          { key: 'position', label: en ? 'Avg. Position' : 'Ø Position', value: gscEntry.position },
        ]
      : [{ key: 'clicks', label: en ? 'Clicks (28d)' : 'Klicks (28d)', value: 0 }],
    items: gscEntry
      ? gscEntry.queries.map((q, idx) => ({
          id: `gsc-q-${idx}`,
          category: 'gsc',
          kind: 'metric',
          title: en ? `Top Query: "${q}"` : `Top-Query: „${q}“`,
          matchConfidence: 'exact',
          matchedOn: normalized,
        }))
      : [],
  };

  const adsEntries = DEMO_ADS_BY_PATH[path] ?? [];
  const adsResult: DependencyProviderResult = {
    schemaVersion: 1,
    providerId: 'google-ads',
    label: 'Google Ads (Demo)',
    status: 'ok',
    sourceMode: 'demo',
    updatedAt: UPDATED_AT,
    coverage: {
      scope: en
        ? 'Demo account (configured targets + 90d delivered landing pages)'
        : 'Demo-Konto (konfigurierte Ziele + 90d ausgelieferte Landingpages)',
      gaps: [en ? 'Synthetic sample data' : 'Synthetische Beispieldaten'],
    },
    variantsChecked: [normalized],
    items: adsEntries.map((entry) => ({
      id: entry.id,
      category: 'ads',
      kind: 'reference',
      title: en ? entry.titleEn : entry.title,
      subtitle: en ? entry.subtitleEn : entry.subtitle,
      matchConfidence: 'exact',
      matchedOn: normalized,
      state: entry.state,
    })),
  };

  const inSitemap = DEMO_SITEMAP_PATHS.has(path);
  const sitemapResult: DependencyProviderResult = {
    schemaVersion: 1,
    providerId: 'sitemap',
    label: en ? 'Sitemap Inventory (Demo)' : 'Sitemap-Inventar (Demo)',
    status: 'ok',
    sourceMode: 'demo',
    updatedAt: UPDATED_AT,
    coverage: {
      scope: 'https://website.example/sitemap.xml',
      gaps: [en ? 'HTML inlinks not crawled in demo' : 'HTML-Inlinks in Demo nicht gecrawlt'],
    },
    variantsChecked: [normalized],
    items: inSitemap
      ? [
          {
            id: `sitemap-${path}`,
            category: 'sitemap',
            kind: 'reference',
            title: en ? `Listed in sitemap.xml (${path})` : `In sitemap.xml gelistet (${path})`,
            subtitle: en ? 'Known URL in project inventory' : 'Bekannte URL im Projektinventar',
            matchConfidence: 'exact',
            matchedOn: normalized,
          },
        ]
      : [],
  };

  return {
    schemaVersion: 1,
    resolvedUrl: normalized,
    projectId: DEMO_PROJECT.id,
    providers: [gscResult, adsResult, gtmResult, sitemapResult],
    gtmContainerJson: DEMO_GTM_JSON,
  };
}
