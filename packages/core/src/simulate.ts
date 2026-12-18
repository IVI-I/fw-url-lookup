import type {
  DependencyItem,
  DependencyProviderResult,
  Locale,
  OnPageReport,
  SimulationFinding,
  SimulationResult,
  SimulationRisk,
  SimulationScenario,
} from './schema.js';
import { evaluateUrlRule } from './gtm.js';
import { isSafeHttpUrl } from './url.js';

export interface SimulateInput {
  scenario: SimulationScenario;
  oldUrl: string;
  newUrl?: string;
  oldResults: DependencyProviderResult[];
  newResults?: DependencyProviderResult[];
  onPage?: OnPageReport;
  locale?: Locale;
}

export type RedirectFormat = 'htaccess' | 'nginx' | 'redirects' | 'csv';

function escapeRegexLiteral(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function suggestRedirectFormat(techStack: string[] = []): RedirectFormat {
  const joined = techStack.join(' ').toLowerCase();
  if (/astro|sveltekit|cloudflare|netlify|vercel/.test(joined)) return 'redirects';
  if (/pimcore|typo3|nginx/.test(joined)) return 'nginx';
  if (/wordpress|shopware|woocommerce|apache|drupal|joomla/.test(joined)) return 'htaccess';
  return 'htaccess';
}

function safeDecodePath(rawPath: string): string {
  try {
    return decodeURIComponent(rawPath);
  } catch {
    return rawPath;
  }
}

export function generateRedirectRule(
  format: RedirectFormat,
  scenario: SimulationScenario,
  oldUrl: string,
  newUrl?: string,
): string {
  let oldPath = '/';
  let newPath = '/';
  let newSearch = '';
  try {
    oldPath = safeDecodePath(new URL(oldUrl).pathname || '/');
  } catch {
    oldPath = safeDecodePath(oldUrl.startsWith('/') ? oldUrl : `/${oldUrl}`);
  }
  if (newUrl) {
    try {
      const parsedNew = new URL(newUrl);
      newPath = safeDecodePath(parsedNew.pathname || '/');
      newSearch = parsedNew.search;
    } catch {
      const [p, q] = (newUrl.startsWith('/') ? newUrl : `/${newUrl}`).split('?');
      newPath = safeDecodePath(p || '/');
      newSearch = q ? `?${q}` : '';
    }
  }

  const fullNewTarget = `${newPath}${newSearch}`;
  const trimmedOld = oldPath.replace(/^\/+|\/+$/g, '');
  const trimmedNew = newPath.replace(/^\/+|\/+$/g, '');

  // Avoid infinite loops when only changing trailing slash (e.g. /service -> /service/)
  let htPattern: string;
  if (!trimmedOld) {
    htPattern = '^$';
  } else if (scenario === 'move' && trimmedOld === trimmedNew && !newSearch) {
    htPattern = oldPath.endsWith('/')
      ? `^${escapeRegexLiteral(trimmedOld)}/$`
      : `^${escapeRegexLiteral(trimmedOld)}$`;
  } else {
    htPattern = `^${escapeRegexLiteral(trimmedOld)}/?$`;
  }

  if (scenario === 'delete') {
    switch (format) {
      case 'htaccess':
        return `RewriteRule ${htPattern} - [G,L]`;
      case 'nginx':
        return `location = ${oldPath} { return 410; }`;
      case 'redirects':
        return `${oldPath} /404 410`;
      case 'csv':
        return `${oldPath};;410`;
    }
  }

  switch (format) {
    case 'htaccess':
      return `RewriteRule ${htPattern} ${fullNewTarget} [R=301,L,QSA]`;
    case 'nginx':
      return newSearch
        ? `location = ${oldPath} { return 301 ${fullNewTarget}; }`
        : `location = ${oldPath} { return 301 ${newPath}$is_args$args; }`;
    case 'redirects':
      return `${oldPath} ${fullNewTarget} 301`;
    case 'csv':
      return `${oldPath};${fullNewTarget};301`;
  }
}

function formatMetricValue(value: number | string, unit?: string, locale: Locale = 'de'): string {
  if (typeof value !== 'number') return unit ? `${value} ${unit}` : value;
  const loc = locale === 'en' ? 'en-US' : 'de-DE';
  const formatted =
    unit === '€'
      ? value.toLocaleString(loc, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : Number.isInteger(value)
        ? value.toLocaleString(loc)
        : value.toLocaleString(loc, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return unit ? `${formatted} ${unit}` : formatted;
}

function ruleMatchesUrl(item: DependencyItem, url: string): boolean {
  if (!item.rules || item.rules.length === 0) return false;
  return item.rules.every((r) => evaluateUrlRule(r, url));
}

function collectItems(results: DependencyProviderResult[]): Array<{
  provider: DependencyProviderResult;
  item: DependencyItem;
}> {
  const out: Array<{ provider: DependencyProviderResult; item: DependencyItem }> = [];
  for (const provider of results) {
    for (const item of provider.items) {
      out.push({ provider, item });
    }
  }
  return out;
}

function extractTrafficSignals(results: DependencyProviderResult[]): {
  gscClicks: number;
  adsClicks: number;
  adsCost: number;
  hasActiveAdsRef: boolean;
} {
  let gscClicks = 0;
  let adsClicks = 0;
  let adsCost = 0;
  let hasActiveAdsRef = false;

  for (const prov of results) {
    if (prov.providerId === 'gsc') {
      for (const m of prov.metrics ?? []) {
        if (m.key === 'clicks' && typeof m.value === 'number') gscClicks += m.value;
      }
    }
    if (prov.providerId === 'google-ads' || prov.providerId === 'ads') {
      if (prov.items.some((i) => i.kind !== 'metric')) hasActiveAdsRef = true;
      for (const m of prov.metrics ?? []) {
        if ((m.key === 'ads_clicks' || m.key === 'clicks') && typeof m.value === 'number') {
          adsClicks += m.value;
        }
        if ((m.key === 'ads_cost' || m.key === 'cost') && typeof m.value === 'number') {
          adsCost += m.value;
        }
      }
    }
  }
  return { gscClicks, adsClicks, adsCost, hasActiveAdsRef };
}

export function assessMigrationRisk(
  scenario: SimulationScenario,
  findings: SimulationFinding[],
  oldResults: DependencyProviderResult[],
  locale: Locale = 'de',
): SimulationRisk {
  const en = locale === 'en';
  const numLoc = en ? 'en-US' : 'de-DE';
  const highReasons: string[] = [];
  const mediumReasons: string[] = [];

  const breaksCount = findings.filter((f) => f.status === 'breaks').length;
  const collidesCount = findings.filter((f) => f.status === 'collides').length;
  const detourCount = findings.filter((f) => f.status === 'detour').length;
  const structuralReviews = findings.filter(
    (f) => f.status === 'review' && f.id !== 'sim-onpage-tracking',
  );
  const { gscClicks, adsClicks, adsCost, hasActiveAdsRef } = extractTrafficSignals(oldResults);

  if (breaksCount > 0) {
    highReasons.push(
      en ? `${breaksCount}× rule/reference breaks` : `${breaksCount}× Regel/Verweis bricht`,
    );
  }
  if (collidesCount > 0) {
    highReasons.push(
      en ? `${collidesCount}× collision on target URL` : `${collidesCount}× Kollision auf Ziel-URL`,
    );
  }

  if (scenario === 'delete') {
    if (gscClicks >= 20) {
      highReasons.push(
        en
          ? `Deleting page with ${gscClicks.toLocaleString(numLoc)} GSC clicks (28d)`
          : `Löschung trotz ${gscClicks.toLocaleString(numLoc)} GSC-Klicks (28d)`,
      );
    } else if (gscClicks > 0) {
      mediumReasons.push(
        en
          ? `Deleting page with ${gscClicks.toLocaleString(numLoc)} GSC clicks (28d)`
          : `Löschung mit ${gscClicks.toLocaleString(numLoc)} GSC-Klicks (28d)`,
      );
    }
    if (adsCost > 0 || adsClicks > 0) {
      highReasons.push(
        en
          ? `Deleting page with active Ads delivery (${formatMetricValue(adsCost, '€', locale)})`
          : `Löschung trotz Ads-Auslieferung (${formatMetricValue(adsCost, '€', locale)})`,
      );
    }
  } else {
    if (gscClicks >= 250) {
      highReasons.push(
        en
          ? `High-traffic Money Page (${gscClicks.toLocaleString(numLoc)} GSC clicks/28d)`
          : `Starke Money-Page (${gscClicks.toLocaleString(numLoc)} GSC-Klicks/28d)`,
      );
    } else if (gscClicks >= 20) {
      mediumReasons.push(
        en
          ? `${gscClicks.toLocaleString(numLoc)} GSC clicks (28d)`
          : `${gscClicks.toLocaleString(numLoc)} GSC-Klicks (28d)`,
      );
    }
    if (adsCost >= 200) {
      highReasons.push(
        en
          ? `High Ads spend (${formatMetricValue(adsCost, '€', locale)} / 90d)`
          : `Hoher Ads-Spend (${formatMetricValue(adsCost, '€', locale)} / 90d)`,
      );
    } else if (adsCost > 0 || adsClicks > 0) {
      mediumReasons.push(
        en
          ? `Active Ads delivery (${formatMetricValue(adsCost, '€', locale)})`
          : `Laufende Ads-Auslieferung (${formatMetricValue(adsCost, '€', locale)})`,
      );
    } else if (hasActiveAdsRef && gscClicks >= 100) {
      highReasons.push(
        en
          ? `Active Ads + ${gscClicks.toLocaleString(numLoc)} GSC clicks`
          : `Aktive Ads + ${gscClicks.toLocaleString(numLoc)} GSC-Klicks`,
      );
    }
  }

  if (detourCount > 0) {
    mediumReasons.push(
      en ? `${detourCount}× 301 detour to update` : `${detourCount}× 301-Umweg umstellen`,
    );
  }
  if (structuralReviews.length > 0) {
    mediumReasons.push(
      structuralReviews.some((f) => f.id === 'sim-onpage-hreflang')
        ? en
          ? 'Check hreflang/structure'
          : 'hreflang/Struktur prüfen'
        : en
          ? `${structuralReviews.length}× manual check`
          : `${structuralReviews.length}× Struktur-Prüfung`,
    );
  }

  if (highReasons.length > 0) {
    return {
      level: 'high',
      label: en ? 'Risk: High' : 'Risiko: Hoch',
      reasons: highReasons.slice(0, 3),
    };
  }
  if (mediumReasons.length > 0) {
    return {
      level: 'medium',
      label: en ? 'Risk: Medium' : 'Risiko: Mittel',
      reasons: mediumReasons.slice(0, 3),
    };
  }
  const hasConnectedData = oldResults.some((r) => r.status === 'ok' || r.status === 'partial');
  if (!hasConnectedData) {
    return {
      level: 'unknown',
      label: en ? 'Risk: Unknown' : 'Risiko: Unbekannt',
      reasons: [
        en
          ? 'No data sources (GSC, Ads, GTM, Sitemap) connected — on-page signals only'
          : 'Keine Datenquellen (GSC, Ads, GTM, Sitemap) verbunden – nur On-Page-Signale geprüft',
      ],
    };
  }
  return {
    level: 'low',
    label: en ? 'Risk: Low' : 'Risiko: Niedrig',
    reasons: [
      en
        ? 'No significant traffic, Ads, or target collisions detected'
        : 'Kein relevanter Traffic, keine Ads und keine Kollision erkannt',
    ],
  };
}

/**
 * Compares dependency findings for oldUrl (and optionally newUrl in move mode)
 * and produces the six simulation classifications plus an actionable checklist.
 */
export function simulateUrlChange(input: SimulateInput): SimulationResult {
  const { scenario, oldUrl, newUrl, oldResults, newResults = [], onPage, locale = 'de' } = input;
  const en = locale === 'en';
  const findings: SimulationFinding[] = [];

  if (scenario === 'move' && !newUrl) {
    throw new Error(
      en
        ? 'A target URL is required for the move simulation.'
        : 'Für die Umzugssimulation wird eine Ziel-URL benötigt.',
    );
  }

  const oldMap = new Map<string, { provider: DependencyProviderResult; item: DependencyItem }>();
  for (const entry of collectItems(oldResults)) {
    if (entry.item.kind === 'metric') continue;
    oldMap.set(`${entry.provider.providerId}:${entry.item.id}`, entry);
  }

  const newMap = new Map<string, { provider: DependencyProviderResult; item: DependencyItem }>();
  for (const entry of collectItems(newResults)) {
    if (entry.item.kind === 'metric') continue;
    newMap.set(`${entry.provider.providerId}:${entry.item.id}`, entry);
  }

  // 1. Evaluate items present on oldUrl
  for (const [key, { provider, item }] of oldMap.entries()) {
    const newEntry = newMap.get(key);

    if (item.matchConfidence === 'inferred') {
      findings.push({
        id: `sim-${key}`,
        providerId: provider.providerId,
        category: item.category,
        status: 'review',
        title: item.title,
        summary: en
          ? 'Inferred path match (text occurrence inside script)'
          : 'Unsicherer Pfad-Treffer (Textfundstelle)',
        detail: item.subtitle,
        deepLinkUrl: item.deepLinkUrl,
      });
      continue;
    }

    if (scenario === 'delete') {
      findings.push({
        id: `sim-${key}`,
        providerId: provider.providerId,
        category: item.category,
        status: 'breaks',
        title: item.title,
        summary:
          item.kind === 'rule'
            ? en
              ? 'Rule targets a page that will return 404/410'
              : 'Regel verweist auf eine Seite, die künftig 404/410 liefert'
            : en
              ? 'Reference / campaign points to a deleted page (404/410)'
              : 'Verweis/Kampagne zielt nach Löschung ins Leere (404/410)',
        detail: item.subtitle,
        deepLinkUrl: item.deepLinkUrl,
      });
      continue;
    }

    // Move scenario with 301
    const targetUrl = newUrl!;
    if (item.kind === 'rule') {
      const stillMatches = newEntry ? true : ruleMatchesUrl(item, targetUrl);
      if (!stillMatches) {
        findings.push({
          id: `sim-${key}`,
          providerId: provider.providerId,
          category: item.category,
          status: 'breaks',
          title: item.title,
          summary: en
            ? 'Breaks after 301 redirect: browser loads new URL and rule no longer matches'
            : 'Bricht nach 301-Umzug: Browser lädt neue URL, Bedingung trifft nicht mehr zu',
          detail: item.subtitle,
          deepLinkUrl: item.deepLinkUrl,
        });
      } else if (item.unevaluated && item.unevaluated.length > 0) {
        findings.push({
          id: `sim-${key}`,
          providerId: provider.providerId,
          category: item.category,
          status: 'review',
          title: item.title,
          summary: en
            ? `URL rule still matches, but verify additional conditions (${item.unevaluated.join('; ')})`
            : `URL-Regel bleibt erfüllt, aber Zusatzbedingungen prüfen (${item.unevaluated.join('; ')})`,
          detail: item.subtitle,
          deepLinkUrl: item.deepLinkUrl,
        });
      } else {
        findings.push({
          id: `sim-${key}`,
          providerId: provider.providerId,
          category: item.category,
          status: 'unchanged',
          title: item.title,
          summary: en
            ? 'URL rule also covers the new target URL'
            : 'URL-Regel deckt auch die neue URL ab',
          detail: item.subtitle,
          deepLinkUrl: item.deepLinkUrl,
        });
      }
    } else if (item.category === 'sitemap' || provider.providerId === 'sitemap') {
      // Every live page sits in sitemap.xml; on a move it's normal housekeeping, not a medium-risk detour
      findings.push({
        id: `sim-${key}`,
        providerId: provider.providerId,
        category: item.category,
        status: 'at_risk',
        title: item.title,
        summary: en
          ? 'Verify that the sitemap replaces the old URL with the new URL after moving'
          : 'Nach Umzug prüfen, dass die neue URL statt der alten in der Sitemap steht',
        detail: item.subtitle,
        deepLinkUrl: item.deepLinkUrl,
      });
    } else {
      // Reference (Ads, Sitelinks, Inlinks)
      findings.push({
        id: `sim-${key}`,
        providerId: provider.providerId,
        category: item.category,
        status: 'detour',
        title: item.title,
        summary: en
          ? 'Runs through a 301 detour: update target URL directly in the source platform'
          : 'Läuft über 301-Umweg: Zieladresse im System direkt umstellen',
        detail: item.subtitle,
        deepLinkUrl: item.deepLinkUrl,
      });
    }
  }

  // 2. Evaluate items newly triggered or already present on newUrl (collisions!)
  if (scenario === 'move' && newUrl) {
    for (const [key, { provider, item }] of newMap.entries()) {
      if (oldMap.has(key)) continue;
      if (item.matchConfidence === 'inferred') {
        findings.push({
          id: `sim-new-${key}`,
          providerId: provider.providerId,
          category: item.category,
          status: 'review',
          title: item.title,
          summary: en
            ? 'Verify text occurrence matched on target URL'
            : 'Auf Ziel-URL gefundene Textstelle prüfen',
          detail: item.subtitle,
          deepLinkUrl: item.deepLinkUrl,
        });
        continue;
      }

      findings.push({
        id: `sim-new-${key}`,
        providerId: provider.providerId,
        category: item.category,
        status: 'collides',
        title: item.title,
        summary:
          item.kind === 'rule'
            ? en
              ? 'Collides: existing rule will suddenly fire on the moved page'
              : 'Kollidiert: Bestehende Regel greift plötzlich für umgezogene Seite'
            : en
              ? 'Collides: target URL is already in use / indexed'
              : 'Kollidiert: Ziel-URL wird bereits anderweitig genutzt / indexiert',
        detail: item.subtitle,
        deepLinkUrl: item.deepLinkUrl,
      });
    }
  }

  // 2b. Check if target URL already carries real organic/paid traffic (> 0)
  if (scenario === 'move' && newUrl) {
    for (const provider of newResults) {
      if (!provider.metrics || provider.metrics.length === 0) continue;
      const hasPositiveTraffic = provider.metrics.some(
        (m) => typeof m.value === 'number' && m.value > 0,
      );
      if (!hasPositiveTraffic) continue;
      const summaryMetrics = provider.metrics
        .map((m) => `${m.label}: ${formatMetricValue(m.value, m.unit, locale)}`)
        .join(' · ');
      findings.push({
        id: `sim-new-metric-${provider.providerId}`,
        providerId: provider.providerId,
        category: provider.providerId,
        status: 'collides',
        title: en
          ? `${provider.label} · Target URL already has traffic`
          : `${provider.label} · Ziel-URL hat bereits Traffic`,
        summary: summaryMetrics,
      });
    }
  }

  // 3. Add metrics at risk from oldResults (with top query hint if present)
  for (const provider of oldResults) {
    if (!provider.metrics || provider.metrics.length === 0) continue;
    const summaryMetrics = provider.metrics
      .map((m) => `${m.label}: ${formatMetricValue(m.value, m.unit, locale)}`)
      .join(' · ');
    const topQueries = provider.items
      .filter((i) => i.kind === 'metric')
      .slice(0, 3)
      .map((i) => i.title)
      .join(', ');
    findings.push({
      id: `sim-metric-${provider.providerId}`,
      providerId: provider.providerId,
      category: provider.providerId,
      status: 'at_risk',
      title: en
        ? `${provider.label} · Metrics at stake`
        : `${provider.label} · Kennzahlen auf dem Spiel`,
      summary: summaryMetrics,
      detail: topQueries ? `${en ? 'Top queries' : 'Top-Queries'}: ${topQueries}` : undefined,
    });
  }

  // 4. On-Page signals (works even without backend project!)
  if (onPage) {
    if (onPage.canonicalStatus === 'other' && onPage.canonical) {
      findings.push({
        id: 'sim-onpage-canonical',
        providerId: 'onpage',
        category: 'onpage',
        status: 'review',
        title: en
          ? 'Canonical already points to another URL'
          : 'Canonical zeigt bereits auf andere URL',
        summary: en
          ? 'Verify whether this URL is the canonical original (avoid redirect chains).'
          : 'Prüfen, ob diese Seite überhaupt das kanonische Original ist (Redirect-Kette vermeiden).',
        detail: onPage.canonical,
      });
    }
    if (onPage.hreflangs.length > 0) {
      findings.push({
        id: 'sim-onpage-hreflang',
        providerId: 'onpage',
        category: 'onpage',
        status: 'review',
        title: en
          ? `${onPage.hreflangs.length} hreflang references on this page`
          : `${onPage.hreflangs.length} hreflang-Verweise auf dieser Seite`,
        summary: en
          ? 'Update reciprocal hreflang annotations across all language versions.'
          : 'Bei URL-Änderung müssen alle Sprachversionen gegenseitig aktualisiert werden.',
        detail: onPage.hreflangs.map((h) => h.lang).slice(0, 8).join(', '),
      });
    }
    if (!onPage.indexability.indexable) {
      findings.push({
        id: 'sim-onpage-noindex',
        providerId: 'onpage',
        category: 'onpage',
        status: 'at_risk',
        title: en ? 'Page is currently non-indexable' : 'Seite steht auf noindex',
        summary: en
          ? 'Lower organic SEO risk, but still check direct links and paid campaigns.'
          : 'Geringeres organisches SEO-Risiko, aber direkte Links und Kampagnen trotzdem prüfen.',
        detail: onPage.indexability.reason,
      });
    }
    const hasGtmProvider = oldResults.some((p) => p.providerId === 'gtm' && p.status === 'ok');
    const liveIds = [
      ...onPage.containers.gtmIds,
      ...onPage.containers.adsIds,
      ...onPage.containers.metaPixelIds.map((id) => `Meta:${id}`),
    ];
    if (!hasGtmProvider && liveIds.length > 0) {
      findings.push({
        id: 'sim-onpage-tracking',
        providerId: 'onpage',
        category: 'tracking',
        status: 'review',
        title: en
          ? `Active tracking detected (${liveIds.slice(0, 4).join(', ')})`
          : `Aktives Tracking erkannt (${liveIds.slice(0, 4).join(', ')})`,
        summary: en
          ? 'Without a GTM container import, manually check URL triggers, conversions, and audiences.'
          : 'Ohne GTM-Container-Import bitte URL-Trigger, Conversions und Zielgruppen manuell prüfen.',
      });
    }
  }

  // Sort findings by severity order
  const rank: Record<SimulationFinding['status'], number> = {
    breaks: 0,
    collides: 1,
    detour: 2,
    review: 3,
    at_risk: 4,
    unchanged: 5,
  };
  findings.sort((a, b) => rank[a.status] - rank[b.status]);

  const coverageSummary = oldResults.map((r) => ({
    providerId: r.providerId,
    label: `${r.label} (${r.sourceMode})`,
    status: r.status,
    updatedAt: r.updatedAt,
    gaps: r.coverage.gaps ?? [],
  }));

  const risk = assessMigrationRisk(scenario, findings, oldResults, locale);

  const result: SimulationResult = {
    scenario,
    oldUrl,
    newUrl,
    risk,
    findings,
    checklistMarkdown: '',
    coverageSummary,
  };
  result.checklistMarkdown = renderChecklistMarkdown(result, locale);
  return result;
}

const STATUS_HEADINGS: Record<Locale, Record<SimulationFinding['status'], string>> = {
  de: {
    breaks: 'Bricht (sofort beheben)',
    collides: 'Kollidiert (auf Ziel-URL prüfen)',
    detour: 'Umweg über 301 (direkt umstellen)',
    review: 'Manuell prüfen',
    at_risk: 'Steht auf dem Spiel (Kontext)',
    unchanged: 'Unverändert abgedeckt',
  },
  en: {
    breaks: 'Breaks (fix immediately)',
    collides: 'Collides (check target URL)',
    detour: '301 Detour (update directly)',
    review: 'Review manually',
    at_risk: 'At stake (context)',
    unchanged: 'Still covered',
  },
};

export function renderChecklistMarkdown(sim: SimulationResult, locale: Locale = 'de'): string {
  const en = locale === 'en';
  const lines: string[] = [];
  if (sim.scenario === 'move') {
    lines.push(
      en
        ? `# URL Move Checklist (301): ${sim.oldUrl} → ${sim.newUrl}`
        : `# Checkliste URL-Umzug (301): ${sim.oldUrl} → ${sim.newUrl}`,
    );
  } else {
    lines.push(
      en
        ? `# URL Deletion Checklist (404/410): ${sim.oldUrl}`
        : `# Checkliste URL-Löschung (404/410): ${sim.oldUrl}`,
    );
  }
  lines.push(`**${sim.risk.label}** (${sim.risk.reasons.join(' · ')})`);
  lines.push('');

  const order: SimulationFinding['status'][] = [
    'breaks',
    'collides',
    'detour',
    'review',
    'at_risk',
    'unchanged',
  ];

  for (const status of order) {
    const group = sim.findings.filter((f) => f.status === status);
    if (group.length === 0) continue;
    lines.push(`## ${STATUS_HEADINGS[locale][status]}`);
    for (const item of group) {
      const prefix = status === 'at_risk' || status === 'unchanged' ? '-' : '- [ ]';
      const linkSuffix = isSafeHttpUrl(item.deepLinkUrl)
        ? ` ([${en ? 'open' : 'öffnen'}](${item.deepLinkUrl}))`
        : '';
      lines.push(`${prefix} **${item.title}**: ${item.summary}${linkSuffix}`);
      if (item.detail) lines.push(`  - Detail: ${item.detail}`);
    }
    lines.push('');
  }

  lines.push(
    en
      ? '## Mandatory Checks (outside automated data)'
      : '## Feste Pflichtprüfungen (ohne automatische Daten)',
  );
  if (sim.scenario === 'move') {
    lines.push(
      en
        ? '- [ ] Configure 301 redirect and verify query parameter preservation (`gclid`, `utm_*`)'
        : '- [ ] 301-Weiterleitung einrichten und Query-Parameter-Erhalt (`gclid`, `utm_*`) testen',
    );
    lines.push(
      en
        ? '- [ ] Update older redirects pointing to the old URL directly to the new target URL'
        : '- [ ] Bestehende ältere Redirects auf die alte URL direkt auf die neue Ziel-URL umhängen',
    );
  } else {
    lines.push(
      en
        ? '- [ ] Verify HTTP 410/404 status and ensure no accidental soft-404'
        : '- [ ] HTTP-Status 410/404 verifizieren und sicherstellen, dass kein falscher Soft-404 entsteht',
    );
  }
  lines.push(
    en
      ? '- [ ] Review external backlinks and URL-based conversions/audiences in unconnected tools'
      : '- [ ] Externe Backlinks sowie URL-Conversions/Zielgruppen in nicht verbundenen Tools prüfen',
  );
  if (sim.scenario === 'move') {
    lines.push(
      en
        ? '- [ ] Wait for ad re-review approval after changing final URLs in Google Ads'
        : '- [ ] Erneute Anzeigenprüfung nach URL-Änderung in Google Ads abwarten',
    );
  }
  lines.push('');

  lines.push(en ? '## Data Coverage' : '## Datenabdeckung');
  for (const cov of sim.coverageSummary) {
    const gapText =
      cov.gaps.length > 0 ? ` · ${en ? 'Gaps' : 'Lücken'}: ${cov.gaps.join('; ')}` : '';
    lines.push(
      `- ${cov.label}: Status \`${cov.status}\` (${en ? 'Updated' : 'Stand'}: ${cov.updatedAt})${gapText}`,
    );
  }

  return lines.join('\n');
}
