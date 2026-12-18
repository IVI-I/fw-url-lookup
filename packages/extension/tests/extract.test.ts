// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { extractOnPageFromDocument } from '../src/onpage/extract.js';

describe('extractOnPageFromDocument', () => {
  it('extracts canonical, meta robots, headings, link counts, images, hreflang, tech stack, and container IDs', () => {
    document.documentElement.lang = 'de';
    document.documentElement.innerHTML = `
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="generator" content="WordPress 6.7" />
        <title>Service &amp; Wartung | website.example</title>
        <meta name="description" content="Alle Wartungsleistungen im Überblick." />
        <meta name="robots" content="index, follow" />
        <link rel="canonical" href="https://website.example/service/" />
        <link rel="alternate" hreflang="de" href="https://website.example/service/" />
        <link rel="alternate" hreflang="en" href="https://website.example/en/service/" />
        <meta property="og:title" content="Service OG" />
        <meta property="og:description" content="OG Beschreibung" />
        <meta property="og:image" content="/assets/hero.jpg" />
        <meta name="twitter:card" content="summary_large_image" />
        <script type="application/ld+json">{"@context":"https://schema.org","@type":"Service","name":"Wartung"}</script>
      </head>
      <body>
        <h1>Wartung &amp; Service</h1>
        <h3>Direkt nach H1 übersprungen</h3>
        <p>Dies ist ein kleiner Testabsatz mit mehreren sichtbaren Wörtern.</p>
        <img src="/wp-content/uploads/hero.webp" alt="Service-Team" width="800" height="600" />
        <img src="/wp-content/uploads/deko.svg" />
        <nav><a href="/preise/">Preise</a></nav>
        <div aria-hidden="true"><a href="/geheim/">Versteckter Link</a></div>
        <main><a href="/preise/">Preise doppelt</a></main>
        <a href="https://www.website.example/team/">Team</a>
        <a href="https://partner.example/" rel="nofollow" target="_blank">Partner</a>
        <a href="mailto:info@website.example">Mail</a>
        <a href="tel:+4930000000">Anrufen</a>
        <link rel="stylesheet" href="/_astro/SiteLayout.css" />
        <script>(function(w,d,s,l,i){})(window,document,'script','dataLayer','GTM-DEMO123');</script>
        <script>gtag('config', 'G-ABC1234567'); gtag('config', 'AW-987654321');</script>
      </body>
    `;

    const report = extractOnPageFromDocument(document, 'https://website.example/service/', {
      observationState: 'observed',
      statusCode: 200,
    });

    expect(report.statusCode).toBe(200);
    expect(report.lang).toBe('de');
    expect(report.hasViewport).toBe(true);
    expect(report.canonicalStatus).toBe('self');
    expect(report.canonicalOutsideHead).toBe(false);
    expect(report.indexability.indexable).toBe(true);
    expect(report.h1Count).toBe(1);
    expect(report.headingSkips).toEqual(['H1 → H3']);
    expect(report.wordCount).toBeGreaterThanOrEqual(15);
    expect(report.links).toEqual({
      total: 7,
      internal: 4,
      external: 1,
      uniqueInternal: 3,
      uniqueExternal: 1,
      nofollow: 1,
      tel: 1,
      mail: 1,
      emptyAnchor: 0,
    });
    expect(report.linkItems[0].region).toBe('nav');
    expect(report.linkItems[1].hidden).toBe(true);
    expect(report.linkItems[2].region).toBe('main');
    expect(report.linkItems.find((l) => l.kind === 'external')?.missingNoopener).toBe(true);
    expect(report.imageSummary.total).toBe(2);
    expect(report.imageSummary.missingAlt).toBe(1);
    expect(report.hreflangs).toHaveLength(2);
    expect(report.jsonLdTypes).toEqual(['Service']);
    expect(report.jsonLdBlocks[0].valid).toBe(true);
    expect(report.techStack).toContain('WordPress 6.7');
    expect(report.techStack).toContain('Astro');
    expect(report.openGraph.image).toBe('https://website.example/assets/hero.jpg');
    expect(report.containers.gtmIds).toEqual(['GTM-DEMO123']);
    expect(report.containers.ga4Ids).toEqual(['G-ABC1234567']);
    expect(report.containers.adsIds).toEqual(['AW-987654321']);
  });

  it('extracts dynamically loaded GA4, Meta Pixel, sGTM, Consent Mode, and LinkedIn from Resource Timing', () => {
    document.documentElement.innerHTML = `<head></head><body><h1>Shop</h1></body>`;
    const spy = vi.spyOn(window.performance, 'getEntriesByType').mockImplementation((type: string) => {
      if (type === 'resource') {
        return [
          { name: 'https://metrics.example.de/gtm.js?id=GTM-SGTM1' },
          { name: 'https://metrics.example.de/g/collect?v=2&tid=G-DYN999999&gcs=G111' },
          { name: 'https://connect.facebook.net/signals/config/123456789012?v=2.9' },
          { name: 'https://px.ads.linkedin.com/collect/?pid=555' },
        ] as unknown as PerformanceEntryList;
      }
      return [];
    });

    try {
      const report = extractOnPageFromDocument(document, 'https://example.de/');
      expect(report.containers.gtmIds).toEqual(['GTM-SGTM1']);
      expect(report.containers.ga4Ids).toEqual(['G-DYN999999']);
      expect(report.containers.metaPixelIds).toEqual(['123456789012']);
      expect(report.containers.sgtmHosts).toEqual(['metrics.example.de']);
      expect(report.containers.consentSignals).toEqual(['Consent Mode (G111)']);
      expect(report.containers.otherTracking).toEqual(['LinkedIn']);
    } finally {
      spy.mockRestore();
    }
  });

  it('detects canonical misplaced outside head, invalid json-ld, and expects noindex on staging', () => {
    document.documentElement.innerHTML = `
      <head>
        <meta name="robots" content="noindex, nofollow" />
        <script type="application/ld+json">{broken json</script>
      </head>
      <body>
        <link rel="canonical" href="https://website.example/service/" />
        <h1>Staging Service</h1>
      </body>
    `;

    const report = extractOnPageFromDocument(
      document,
      'https://staging.website.example/preview/service/',
      { isStaging: true },
    );

    expect(report.canonicalOutsideHead).toBe(true);
    expect(report.canonicalStatus).toBe('other');
    expect(report.indexability.indexable).toBe(false);
    expect(report.indexability.expectedOnStaging).toBe(true);
    expect(report.jsonLdBlocks[0].valid).toBe(false);
  });

  it('ignores tech stack, CMP, and tracking terms mentioned only in visible body prose', () => {
    document.documentElement.innerHTML = `
      <head>
        <link rel="stylesheet" href="/_astro/index.abc123.css" />
      </head>
      <body>
        <h1>Meta Ads Betreuung</h1>
        <p>Wir betreuen Shops auf WooCommerce, Shopware, Shopify, Elementor und Yoast SEO.</p>
        <p>Auch Tracking mit PostHog, Umami, Borlabs Cookie, Cookiebot, Usercentrics, OneTrust und GTM-FAKE123.</p>
      </body>
    `;

    const report = extractOnPageFromDocument(document, 'https://website.example/meta-ads/');

    expect(report.techStack).toEqual(['Astro']);
    expect(report.containers.gtmIds).toEqual([]);
    expect(report.containers.otherTracking).toEqual([]);
    expect(report.containers.cmpHints).toEqual([]);
  });

  it('marks HTTP 404/500 responses as non-indexable even without noindex meta', () => {
    document.documentElement.innerHTML = `
      <head><title>Nicht gefunden</title></head>
      <body><h1>404</h1></body>
    `;
    const report = extractOnPageFromDocument(document, 'https://website.example/missing', {
      observationState: 'observed',
      statusCode: 404,
    });
    expect(report.indexability.indexable).toBe(false);
    expect(report.indexability.reason).toContain('404');
  });

  it('extracts client-side meta http-equiv refresh target and delay', () => {
    document.documentElement.innerHTML = `
      <head>
        <meta http-equiv="refresh" content="3; url=/neu/" />
      </head>
      <body><h1>Weiterleitung</h1></body>
    `;
    const report = extractOnPageFromDocument(document, 'https://website.example/alt/');
    expect(report.metaRefresh).toEqual({
      delaySeconds: 3,
      targetUrl: 'https://website.example/neu/',
      raw: '3; url=/neu/',
    });
  });

  it('separates block boundaries inside anchors/headings while preserving inline semantics and hidden menu text', () => {
    document.documentElement.innerHTML = `
      <head><title>Anchor Semantics</title></head>
      <body>
        <h1>Line One<br>Line Two</h1>
        <a href="/see/"><strong>See</strong><span>Fotos &amp; Abenteuer</span></a>
        <a href="/relaunch/"><strong>Re</strong>launch</a>
        <a href="/build/"><h3>FW URL Lookup</h3><p>Chrome MV3 Side Panel</p><ul><li>GTM-Check</li><li>Ads-Check</li></ul></a>
        <div style="display: none"><a href="/mobile-menu/">Verstecktes Menü</a></div>
      </body>
    `;

    const report = extractOnPageFromDocument(document, 'https://website.example/');
    expect(report.headings[0].text).toBe('Line One Line Two');

    const byHref = Object.fromEntries(report.linkItems.map((l) => [l.href, l]));
    // Inline tags without space stay glued so real inline-spacing bugs stay detectable
    expect(byHref['https://website.example/see/'].text).toBe('SeeFotos & Abenteuer');
    // Inline word splits are never torn apart
    expect(byHref['https://website.example/relaunch/'].text).toBe('Relaunch');
    // Minified block children inside a card link get clean word boundaries
    expect(byHref['https://website.example/build/'].text).toBe(
      'FW URL Lookup Chrome MV3 Side Panel GTM-Check Ads-Check',
    );
    // Hidden mobile-menu link still keeps its anchor text (unlike innerText)
    expect(byHref['https://website.example/mobile-menu/'].text).toBe('Verstecktes Menü');
    expect(byHref['https://website.example/mobile-menu/'].hidden).toBe(true);
  });
});
