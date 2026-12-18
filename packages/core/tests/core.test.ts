import { describe, expect, it } from 'vitest';
import {
  DEMO_GTM_JSON,
  DEMO_PROJECT,
  buildTrailingSlashVariants,
  evaluateGtmContainer,
  evaluateRobotsTxt,
  evaluateUrlRule,
  expandQuickAccessTemplate,
  generateRedirectRule,
  getDemoContext,
  isSafeHttpUrl,
  normalizeUrl,
  parseGtmContainer,
  resolveUrlToProject,
  simulateUrlChange,
  suggestRedirectFormat,
} from '../src/index.js';

describe('URL normalization and project resolution', () => {
  it('strips tracking parameters, sorts functional query params, and preserves path case', () => {
    const out = normalizeUrl(
      'HTTPS://Website.Example:443/Leistungen/Waerme?b=2&utm_source=google&gclid=123&a=1#section',
    );
    expect(out).toBe('https://website.example/Leistungen/Waerme?a=1&b=2');
  });

  it('rejects non-http(s) URLs for quick links and rendering', () => {
    expect(isSafeHttpUrl('https://website.example/service/')).toBe(true);
    expect(isSafeHttpUrl('http://localhost:8080')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,boom')).toBe(false);
  });

  it('resolves staging prefix with longest-prefix priority without cross-project leaks', () => {
    const projects = [
      {
        ...DEMO_PROJECT,
        id: 'other',
        name: 'Other Project',
        liveHosts: ['other.example'],
        stagingMappings: [
          {
            stagingPrefix: 'https://staging.website.example/',
            livePrefix: 'https://other.example/',
          },
        ],
      },
      DEMO_PROJECT,
    ];

    const res = resolveUrlToProject(
      'https://staging.website.example/preview/service/?utm_medium=cpc',
      projects,
    );
    expect(res.project?.id).toBe(DEMO_PROJECT.id);
    expect(res.isStaging).toBe(true);
    expect(res.matchedLiveUrl).toBe('https://website.example/service/');

    // Unrelated host should not match any project
    const foreign = resolveUrlToProject('https://news.example.org/article', projects);
    expect(foreign.project).toBeUndefined();
    expect(foreign.isStaging).toBe(false);
  });

  it('builds trailing-slash variants cleanly', () => {
    expect(buildTrailingSlashVariants('https://website.example/service/')).toEqual([
      'https://website.example/service/',
      'https://website.example/service',
    ]);
    expect(buildTrailingSlashVariants('https://website.example/')).toEqual([
      'https://website.example/',
    ]);
  });

  it('expands quick access templates safely', () => {
    const url = expandQuickAccessTemplate(
      DEMO_PROJECT.quickLinks[0].urlTemplate,
      'https://website.example/service/',
    );
    expect(url).toContain('https://search.google.com/search-console');
    expect(url).toContain('%2Fservice%2F');
  });
});

describe('GTM parser and rule evaluator', () => {
  it('parses demo GTM JSON, counts global tags, evaluates URL rules, lookup tables, and inferred HTML hits', () => {
    const parsed = parseGtmContainer(DEMO_GTM_JSON);
    expect(parsed.containerId).toBe('GTM-DEMO123');
    expect(parsed.globalTagCount).toBe(1);

    const serviceRes = evaluateGtmContainer(parsed, 'https://website.example/service/');
    const titles = serviceRes.items.map((i) => i.title);
    expect(titles.some((t) => t.includes('service_page_view'))).toBe(true);
    expect(titles.some((t) => t.includes('Service Category Lookup'))).toBe(true);
    expect(titles.some((t) => t.includes('Promo Banner'))).toBe(true);

    const htmlItem = serviceRes.items.find((i) => i.matchConfidence === 'inferred');
    expect(htmlItem).toBeDefined();
    expect(htmlItem?.unevaluated?.length).toBeGreaterThan(0);
  });

  it('treats GTM MATCH_REGEX as unanchored by default and handles invalid regex safely', () => {
    expect(
      evaluateUrlRule(
        { variable: 'path', operator: 'regex', value: 'service' },
        'https://website.example/leistungen/service/neu',
      ),
    ).toBe(true);

    expect(
      evaluateUrlRule(
        { variable: 'path', operator: 'regex', value: '[broken(' },
        'https://website.example/service/',
      ),
    ).toBe(false);
  });

  it('surfaces blocking triggers and non-pageview events in unevaluated', () => {
    const custom = {
      containerVersion: {
        container: { publicId: 'GTM-TEST99' },
        trigger: [
          {
            triggerId: 'c1',
            name: 'CTA Click on Service',
            type: 'LINK_CLICK',
            filter: [
              {
                type: 'STARTS_WITH',
                parameter: [
                  { key: 'arg0', value: '{{Page Path}}' },
                  { key: 'arg1', value: '/service' },
                ],
              },
            ],
          },
        ],
        tag: [
          {
            tagId: 't1',
            name: 'Ads Conversion',
            type: 'awct',
            firingTriggerId: ['c1'],
            blockingTriggerId: ['b1'],
            consentSettings: { consentStatus: 'NEEDED' },
          },
        ],
      },
    };
    const res = evaluateGtmContainer(parseGtmContainer(custom), 'https://website.example/service/');
    expect(res.items[0].unevaluated).toEqual([
      'Ereignistyp: LINK_CLICK',
      '1 Ausnahme-Trigger (Blocking) hinterlegt',
      'Consent-Prüfung erforderlich',
    ]);
  });
});

describe('Simulation (move and delete)', () => {
  it('detects breaks, collides, detour, review, and at_risk on /service/ -> /werkstatt/', () => {
    const oldCtx = getDemoContext('https://website.example/service/');
    const newCtx = getDemoContext('https://website.example/werkstatt/');

    const sim = simulateUrlChange({
      scenario: 'move',
      oldUrl: oldCtx.resolvedUrl,
      newUrl: newCtx.resolvedUrl,
      oldResults: oldCtx.providers,
      newResults: newCtx.providers,
    });

    const statuses = sim.findings.map((f) => `${f.status}:${f.title}`);
    expect(statuses.some((s) => s.startsWith('breaks:') && s.includes('service_page_view'))).toBe(
      true,
    );
    expect(
      statuses.some((s) => s.startsWith('detour:') && s.includes('Sitelink')),
    ).toBe(true);
    expect(
      statuses.some((s) => s.startsWith('collides:') && s.includes('sitemap.xml')),
    ).toBe(true);
    expect(
      statuses.some((s) => s.startsWith('collides:') && s.includes('Werkstatt Beta')),
    ).toBe(true);
    expect(statuses.some((s) => s.startsWith('at_risk:'))).toBe(true);

    expect(sim.checklistMarkdown).toContain('# Checkliste URL-Umzug (301)');
    expect(sim.checklistMarkdown).toContain('## Datenabdeckung');
  });

  it('marks all references and rules as breaks on delete scenario', () => {
    const oldCtx = getDemoContext('https://website.example/service/');
    const sim = simulateUrlChange({
      scenario: 'delete',
      oldUrl: oldCtx.resolvedUrl,
      oldResults: oldCtx.providers,
    });

    expect(sim.findings.some((f) => f.status === 'breaks')).toBe(true);
    expect(sim.checklistMarkdown).toContain('# Checkliste URL-Löschung (404/410)');
  });

  it('generates tech-stack-appropriate redirect rules and surfaces on-page move signals', () => {
    expect(suggestRedirectFormat(['Astro'])).toBe('redirects');
    expect(suggestRedirectFormat(['Pimcore', 'nginx'])).toBe('nginx');
    expect(suggestRedirectFormat(['WordPress 6.7'])).toBe('htaccess');

    expect(
      generateRedirectRule('htaccess', 'move', 'https://website.example/alt/', 'https://website.example/neu/'),
    ).toBe('RewriteRule ^alt/?$ /neu/ [R=301,L,QSA]');
    expect(
      generateRedirectRule('nginx', 'move', 'https://website.example/alt', 'https://website.example/neu'),
    ).toBe('location = /alt { return 301 /neu$is_args$args; }');
    expect(
      generateRedirectRule('redirects', 'delete', 'https://website.example/alt'),
    ).toBe('/alt /404 410');

    const sim = simulateUrlChange({
      scenario: 'move',
      oldUrl: 'https://website.example/de/produkt',
      newUrl: 'https://website.example/de/neu',
      oldResults: [
        {
          providerId: 'gsc',
          label: 'Search Console',
          sourceMode: 'api',
          status: 'ok',
          updatedAt: '2026-12-18T12:00:00Z',
          coverage: { scope: 'website.example' },
          metrics: [{ key: 'clicks', label: 'Klicks (28d)', value: 42 }],
          items: [
            {
              id: 'q1',
              category: 'gsc',
              kind: 'metric',
              title: '„produkt“',
              matchConfidence: 'exact',
              matchedOn: 'https://website.example/de/produkt',
            },
          ],
        },
      ],
      onPage: {
        url: 'https://website.example/de/produkt',
        extractedAt: '2026-12-18T12:00:00Z',
        observationState: 'observed',
        redirectChain: [],
        canonical: 'https://website.example/de/anderes',
        canonicalStatus: 'other',
        canonicalOutsideHead: false,
        indexability: { indexable: true, reason: 'Indexierbar', expectedOnStaging: false },
        hasViewport: true,
        title: 'Produkt',
        titleLength: 7,
        description: 'Desc',
        descriptionLength: 4,
        wordCount: 100,
        h1Count: 1,
        headings: [],
        headingSkips: [],
        jsonLdTypes: [],
        jsonLdBlocks: [],
        links: {
          total: 0,
          internal: 0,
          external: 0,
          uniqueInternal: 0,
          uniqueExternal: 0,
          nofollow: 0,
          tel: 0,
          mail: 0,
          emptyAnchor: 0,
        },
        linkItems: [],
        images: [],
        imageSummary: { total: 0, missingAlt: 0, emptyAlt: 0, missingDimensions: 0, oversized: 0 },
        hreflangs: [
          { lang: 'de', href: 'https://website.example/de/produkt' },
          { lang: 'en', href: 'https://website.example/en/product' },
        ],
        headLinks: [],
        openGraph: {},
        techStack: ['Pimcore'],
        containers: {
          gtmIds: ['GTM-TEST123'],
          ga4Ids: [],
          adsIds: ['AW-123456789'],
          matomoHints: [],
          metaPixelIds: [],
          sgtmHosts: [],
          consentSignals: [],
          otherTracking: [],
          cmpHints: [],
        },
      },
    });

    // GSC metric item must NOT be turned into a 301 detour
    expect(sim.findings.some((f) => f.status === 'detour')).toBe(false);
    // On-Page review warnings must appear
    expect(sim.findings.some((f) => f.id === 'sim-onpage-canonical')).toBe(true);
    expect(sim.findings.some((f) => f.id === 'sim-onpage-hreflang')).toBe(true);
    expect(sim.findings.some((f) => f.id === 'sim-onpage-tracking')).toBe(true);
    expect(sim.findings.some((f) => f.status === 'at_risk' && f.detail?.includes('„produkt“'))).toBe(true);
    expect(sim.risk.level).toBe('medium');

    // Strong Money-Page (>= 250 clicks) triggers High risk even without collision
    const moneyMove = simulateUrlChange({
      scenario: 'move',
      oldUrl: 'https://website.example/money',
      newUrl: 'https://website.example/money-neu',
      oldResults: [
        {
          providerId: 'gsc',
          label: 'Search Console',
          sourceMode: 'api',
          status: 'ok',
          updatedAt: '2026-12-18T12:00:00Z',
          coverage: { scope: 'website.example' },
          metrics: [{ key: 'clicks', label: 'Klicks (28d)', value: 420 }],
          items: [],
        },
      ],
    });
    expect(moneyMove.risk.level).toBe('high');
    expect(moneyMove.risk.reasons[0]).toContain('Money-Page');

    // Page with 0 traffic + sitemap entry + only generic tracking hint stays Low risk
    const lowRisk = simulateUrlChange({
      scenario: 'move',
      oldUrl: 'https://website.example/alt',
      newUrl: 'https://website.example/neu',
      oldResults: [
        {
          providerId: 'sitemap',
          label: 'Sitemap-Inventar',
          sourceMode: 'api',
          status: 'ok',
          updatedAt: '2026-12-18T12:00:00Z',
          coverage: { scope: 'website.example' },
          items: [
            {
              id: 'sm-old',
              category: 'sitemap',
              kind: 'reference',
              title: 'In Sitemap gelistet',
              matchConfidence: 'exact',
              matchedOn: 'https://website.example/alt',
            },
          ],
        },
      ],
      onPage: {
        url: 'https://website.example/alt',
        extractedAt: '2026-12-18T12:00:00Z',
        observationState: 'observed',
        redirectChain: [],
        canonicalStatus: 'self',
        canonicalOutsideHead: false,
        indexability: { indexable: true, reason: 'Indexierbar', expectedOnStaging: false },
        hasViewport: true,
        title: 'Alt',
        titleLength: 3,
        description: '',
        descriptionLength: 0,
        wordCount: 50,
        h1Count: 1,
        headings: [],
        headingSkips: [],
        jsonLdTypes: [],
        jsonLdBlocks: [],
        links: { total: 0, internal: 0, external: 0, uniqueInternal: 0, uniqueExternal: 0, nofollow: 0, tel: 0, mail: 0, emptyAnchor: 0 },
        linkItems: [],
        images: [],
        imageSummary: { total: 0, missingAlt: 0, emptyAlt: 0, missingDimensions: 0, oversized: 0 },
        hreflangs: [],
        headLinks: [],
        openGraph: {},
        techStack: [],
        containers: { gtmIds: ['GTM-ONLY1'], ga4Ids: [], adsIds: [], matomoHints: [], metaPixelIds: [], sgtmHosts: [], consentSignals: [], otherTracking: [], cmpHints: [] },
      },
    });
    expect(lowRisk.risk.level).toBe('low');

    // Without any connected data sources, risk must be 'unknown' (not 'low')
    const unknownRisk = simulateUrlChange({
      scenario: 'move',
      oldUrl: 'https://website.example/alt',
      newUrl: 'https://website.example/neu',
      oldResults: [],
    });
    expect(unknownRisk.risk.level).toBe('unknown');

    // Target URL with 0 clicks must NOT trigger a collision
    const zeroClickTarget = simulateUrlChange({
      scenario: 'move',
      oldUrl: 'https://website.example/alt',
      newUrl: 'https://website.example/neu',
      oldResults: [
        {
          providerId: 'gsc',
          label: 'Search Console',
          sourceMode: 'api',
          status: 'ok',
          updatedAt: '2026-12-18T12:00:00Z',
          coverage: { scope: 'website.example' },
          metrics: [{ key: 'clicks', label: 'Klicks (28d)', value: 0 }],
          items: [],
        },
      ],
      newResults: [
        {
          providerId: 'gsc',
          label: 'Search Console',
          sourceMode: 'api',
          status: 'ok',
          updatedAt: '2026-12-18T12:00:00Z',
          coverage: { scope: 'website.example' },
          metrics: [{ key: 'clicks', label: 'Klicks (28d)', value: 0 }],
          items: [],
        },
      ],
    });
    expect(zeroClickTarget.findings.some((f) => f.status === 'collides')).toBe(false);
    expect(zeroClickTarget.risk.level).toBe('low');
  });

  it('handles GTM built-in All Pages ID, Referrer unevaluated, RegEx table fullMatch, decoded umlauts, trailing-slash loop & nginx query', () => {
    // 1. Built-in All Pages trigger (2147479553) omitted from trigger[], Referrer condition, RegEx table fullMatch
    const gtmJson = {
      containerVersion: {
        container: { publicId: 'GTM-EDGE1' },
        variable: [
          {
            variableId: 'v1',
            name: 'Strict Regex Table',
            type: 'remm',
            parameter: [
              { key: 'input', value: '{{Page Path}}' },
              {
                key: 'map',
                list: [{ map: [{ key: 'key', value: '/service/' }, { key: 'value', value: 'srv' }] }],
              },
            ],
          },
        ],
        trigger: [
          {
            triggerId: 't_ref',
            name: 'Service from Google',
            type: 'PAGEVIEW',
            filter: [
              {
                type: 'CONTAINS',
                parameter: [
                  { key: 'arg0', value: '{{Page Path}}' },
                  { key: 'arg1', value: '/service' },
                ],
              },
              {
                type: 'CONTAINS',
                parameter: [
                  { key: 'arg0', value: '{{Referrer}}' },
                  { key: 'arg1', value: 'google' },
                ],
              },
            ],
          },
        ],
        tag: [
          { tagId: 'tag_all', name: 'GA4 All Pages', type: 'gaawc', firingTriggerId: ['2147479553'] },
          { tagId: 'tag_ref', name: 'Lead Event', type: 'gaawe', firingTriggerId: ['t_ref'] },
        ],
      },
    };
    const parsed = parseGtmContainer(gtmJson);
    expect(parsed.globalTagCount).toBe(1);

    // Referrer trigger must match and carry Referrer in unevaluated
    const evalExact = evaluateGtmContainer(parsed, 'https://website.example/service/');
    const leadItem = evalExact.items.find((i) => i.title.includes('Lead Event'));
    expect(leadItem).toBeDefined();
    expect(leadItem?.unevaluated?.some((u) => u.includes('Referrer'))).toBe(true);
    // Strict RegEx table matches /service/
    expect(evalExact.items.some((i) => i.title.includes('Strict Regex Table'))).toBe(true);
    // Strict RegEx table must NOT match /service/alt/foo
    const evalSub = evaluateGtmContainer(parsed, 'https://website.example/service/alt/foo');
    expect(evalSub.items.some((i) => i.title.includes('Strict Regex Table'))).toBe(false);

    // 2. Umlauts decoded, trailing-slash loop avoided, nginx query without double ?
    expect(
      generateRedirectRule('htaccess', 'move', 'https://website.example/w%C3%A4rme/', 'https://website.example/heizung/'),
    ).toBe('RewriteRule ^wärme/?$ /heizung/ [R=301,L,QSA]');
    expect(
      generateRedirectRule('htaccess', 'move', 'https://website.example/service', 'https://website.example/service/'),
    ).toBe('RewriteRule ^service$ /service/ [R=301,L,QSA]');
    expect(
      generateRedirectRule('nginx', 'move', 'https://website.example/alt', 'https://website.example/neu?tab=1'),
    ).toBe('location = /alt { return 301 /neu?tab=1; }');
  });
});

describe('robots.txt RFC 9309 crawler evaluation', () => {
  it('evaluates specific AI/Search bot groups, longest-match Allow/Disallow, wildcards, and sitemaps', () => {
    const robots = [
      'User-agent: *',
      'Disallow: /admin/',
      'Disallow: /produkte/*',
      'Allow: /produkte/highlights$',
      '',
      'User-agent: GPTBot',
      'User-agent: ClaudeBot',
      'Disallow: /',
      '',
      'User-agent: OAI-SearchBot',
      'Allow: /',
      '',
      'Sitemap: https://website.example/sitemap.xml',
    ].join('\n');

    const res = evaluateRobotsTxt(robots, 'https://website.example/produkte/highlights', 200);
    expect(res.sitemaps).toEqual(['https://website.example/sitemap.xml']);

    const byBot = Object.fromEntries(res.bots.map((b) => [b.bot, b]));
    // Longest match Allow: /produkte/highlights$ overrides Disallow: /produkte/*
    expect(byBot.Googlebot.allowed).toBe(true);
    expect(byBot.Googlebot.matchedRule).toBe('Allow: /produkte/highlights$');
    // Specific AI block groups override wildcard
    expect(byBot.GPTBot.allowed).toBe(false);
    expect(byBot.ClaudeBot.allowed).toBe(false);
    // Specific allow group
    expect(byBot['OAI-SearchBot'].allowed).toBe(true);

    // Another path under /produkte/ is blocked for Googlebot
    const sub = evaluateRobotsTxt(robots, 'https://website.example/produkte/test', 200);
    const subGoogle = sub.bots.find((b) => b.bot === 'Googlebot');
    expect(subGoogle?.allowed).toBe(false);
    expect(subGoogle?.matchedRule).toBe('Disallow: /produkte/*');

    // HTTP 404 on robots.txt -> all allowed; HTTP 500 -> blocked
    expect(evaluateRobotsTxt('', 'https://website.example/x', 404).bots.every((b) => b.allowed)).toBe(true);
    expect(evaluateRobotsTxt('', 'https://website.example/x', 503).bots.every((b) => !b.allowed)).toBe(true);
  });

  it('produces clean English output across demo, GTM, robots.txt, and simulation when locale="en"', () => {
    const robotsEn = evaluateRobotsTxt('', 'https://website.example/x', 404, 'en');
    expect(robotsEn.bots[0].matchedRule).toContain('No robots.txt (HTTP 404)');
    expect(robotsEn.bots[0].matchedRule).not.toContain('Keine');

    const demoEn = getDemoContext('https://website.example/service/', 'en');
    expect(demoEn.providers.some((p) => p.label === 'Sitemap Inventory (Demo)')).toBe(true);
    expect(demoEn.providers[0].metrics?.[0].label).toBe('Clicks (28d)');
    expect(demoEn.providers[1].items[0].title).toContain('Inspection & Service');

    const gtmParsed = parseGtmContainer(demoEn.gtmContainerJson);
    const oldGtmEn = evaluateGtmContainer(
      gtmParsed,
      'https://website.example/service/',
      'demo',
      '2026-12-18T12:00:00Z',
      'en',
    );
    const newGtmEn = evaluateGtmContainer(
      gtmParsed,
      'https://website.example/werkstatt/',
      'demo',
      '2026-12-18T12:00:00Z',
      'en',
    );
    expect(oldGtmEn.items.some((i) => i.title.includes('via Trigger'))).toBe(true);
    expect(oldGtmEn.items.some((i) => i.title.includes('über Trigger'))).toBe(false);

    const simEn = simulateUrlChange({
      scenario: 'move',
      oldUrl: 'https://website.example/service/',
      newUrl: 'https://website.example/werkstatt/',
      oldResults: [...demoEn.providers, oldGtmEn],
      newResults: [...getDemoContext('https://website.example/werkstatt/', 'en').providers, newGtmEn],
      locale: 'en',
    });

    expect(simEn.risk.level).toBe('high');
    expect(simEn.risk.label).toBe('Risk: High');
    expect(simEn.checklistMarkdown).toContain('# URL Move Checklist (301)');
    expect(simEn.checklistMarkdown).not.toContain('Checkliste');
    expect(simEn.findings.some((f) => f.status === 'breaks')).toBe(true);
    expect(simEn.findings.some((f) => f.status === 'collides')).toBe(true);
    expect(simEn.findings.every((f) => !f.summary.includes('Läuft über'))).toBe(true);
    expect(simEn.findings.some((f) => f.summary.includes('301'))).toBe(true);
  });
});
