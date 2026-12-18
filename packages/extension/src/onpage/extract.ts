import type {
  HeadLinkEntry,
  HeadingNode,
  HreflangEntry,
  ImageEntry,
  JsonLdBlock,
  LinkEntry,
  LinkRegion,
  NavigationObservationState,
  OnPageReport,
  RedirectHop,
} from '@fw-url-lookup/core';

export interface ExtractRuntimeContext {
  observationState?: NavigationObservationState;
  statusCode?: number;
  redirectChain?: RedirectHop[];
  xRobotsTag?: string;
  isStaging?: boolean;
}

const MAX_LINK_ITEMS = 400;
const MAX_IMAGE_ITEMS = 250;

function collectJsonLdTypes(node: unknown, out: Set<string>): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdTypes(item, out);
    return;
  }
  const obj = node as Record<string, unknown>;
  const rawType = obj['@type'];
  if (typeof rawType === 'string') out.add(rawType);
  else if (Array.isArray(rawType)) {
    for (const t of rawType) if (typeof t === 'string') out.add(t);
  }
  if (obj['@graph']) collectJsonLdTypes(obj['@graph'], out);
}

function metaContent(doc: Document, selector: string): string | undefined {
  const el = doc.querySelector(selector);
  const val = el?.getAttribute('content')?.trim();
  return val || undefined;
}

function normalizeComparableUrl(raw: string, baseUrl: string): string {
  try {
    const u = new URL(raw, baseUrl);
    u.hash = '';
    return u.toString();
  } catch {
    return raw;
  }
}

function countVisibleWords(doc: Document): number {
  const root = doc.body;
  if (!root || typeof doc.createTreeWalker !== 'function') return 0;

  const NodeFilterRef = doc.defaultView?.NodeFilter ?? globalThis.NodeFilter;
  const showText = NodeFilterRef?.SHOW_TEXT ?? 4;
  const walker = doc.createTreeWalker(root, showText);
  const chunks: string[] = [];

  let current = walker.nextNode();
  while (current) {
    const parentTag = current.parentElement?.tagName;
    if (
      parentTag !== 'SCRIPT' &&
      parentTag !== 'STYLE' &&
      parentTag !== 'NOSCRIPT' &&
      parentTag !== 'TEMPLATE'
    ) {
      const txt = current.textContent?.trim();
      if (txt) chunks.push(txt);
    }
    current = walker.nextNode();
  }

  const joined = chunks.join(' ').trim();
  if (!joined) return 0;
  return joined.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

function collectTechnicalSignals(doc: Document, resourceUrls: string[]): {
  assetUrlsText: string;
  inlineScriptsText: string;
  headHtml: string;
} {
  const urls: string[] = [...resourceUrls];
  for (const el of doc.querySelectorAll('script[src], link[href], iframe[src], img[src]')) {
    const val = el.getAttribute('src') ?? el.getAttribute('href');
    if (val) urls.push(val);
  }
  const scripts: string[] = [];
  for (const s of doc.querySelectorAll('script')) {
    const type = (s.getAttribute('type') ?? '').trim().toLowerCase();
    if (type && !type.includes('javascript') && type !== 'module') continue;
    const text = s.textContent?.trim();
    if (text) scripts.push(text);
  }
  return {
    assetUrlsText: urls.join('\n'),
    inlineScriptsText: scripts.join('\n'),
    headHtml: doc.head?.innerHTML ?? '',
  };
}

function hasDataAstroAttr(doc: Document): boolean {
  const candidates = doc.querySelectorAll('body *, header, main, footer');
  const limit = Math.min(candidates.length, 40);
  for (let i = 0; i < limit; i++) {
    for (const attr of candidates[i].getAttributeNames()) {
      if (attr.startsWith('data-astro-')) return true;
    }
  }
  return false;
}

function detectTechStack(
  doc: Document,
  signals: { assetUrlsText: string; inlineScriptsText: string; headHtml: string },
): string[] {
  const found = new Set<string>();
  const addUnique = (name: string) => {
    const lower = name.toLowerCase();
    for (const existing of found) {
      if (existing.toLowerCase().startsWith(lower)) return;
    }
    found.add(name);
  };

  const generator = metaContent(doc, 'meta[name="generator" i]') ?? '';
  if (generator) {
    found.add(generator.slice(0, 48));
  }

  const { assetUrlsText, inlineScriptsText, headHtml } = signals;
  const codeAndAssets = `${assetUrlsText}\n${inlineScriptsText}`;

  if (/\/wp-content\/|\/wp-includes\//i.test(assetUrlsText) || /wordpress/i.test(generator)) {
    addUnique('WordPress');
  }
  if (/\/themes\/divi\b|\/et-cache\//i.test(assetUrlsText) || doc.querySelector('.et_pb_section, #et-boc')) {
    addUnique('Divi');
  }
  if (
    /\/plugins\/elementor\b/i.test(assetUrlsText) ||
    doc.querySelector('[data-elementor-type], .elementor-section, .elementor-element')
  ) {
    addUnique('Elementor');
  }
  if (
    /yoast-schema-graph|Yoast SEO plugin/i.test(headHtml) ||
    doc.querySelector('script.yoast-schema-graph')
  ) {
    addUnique('Yoast SEO');
  }
  if (
    /rank-math-schema|Rank Math SEO/i.test(headHtml) ||
    doc.querySelector('script.rank-math-schema')
  ) {
    addUnique('Rank Math');
  }
  if (
    /\/plugins\/woocommerce\b/i.test(assetUrlsText) ||
    /\bwc_add_to_cart_params\b|\bwoocommerce_params\b/.test(inlineScriptsText) ||
    doc.body?.classList.contains('woocommerce') ||
    doc.body?.classList.contains('woocommerce-page')
  ) {
    addUnique('WooCommerce');
  }
  if (/cdn\.shopify\.com/i.test(assetUrlsText) || /\bShopify\.theme\b/.test(inlineScriptsText)) {
    addUnique('Shopify');
  }
  if (
    /shopware/i.test(generator) ||
    /\/bundles\/storefront\/|\/theme\/[a-f0-9]{32}\//i.test(assetUrlsText) ||
    doc.querySelector('.sw-icon, [data-shopware-url], form[action*="/checkout/line-item/add"]')
  ) {
    addUnique('Shopware');
  }
  if (doc.getElementById('__NEXT_DATA__') || /\/_next\/static\//i.test(assetUrlsText)) {
    addUnique('Next.js');
  }
  if (doc.getElementById('__NUXT__') || /\/_nuxt\//i.test(assetUrlsText)) {
    addUnique('Nuxt');
  }
  if (
    /\/_app\/immutable\//i.test(assetUrlsText) ||
    /\b__sveltekit_/i.test(inlineScriptsText)
  ) {
    addUnique('SvelteKit');
  }
  if (doc.getElementById('___gatsby')) {
    addUnique('Gatsby');
  }
  if (/\b__remixContext\b/.test(inlineScriptsText)) {
    addUnique('Remix');
  }
  if (
    /astro/i.test(generator) ||
    /\/_astro\//i.test(assetUrlsText) ||
    doc.querySelector('astro-island') ||
    hasDataAstroAttr(doc)
  ) {
    addUnique('Astro');
  }
  if (doc.documentElement?.hasAttribute('data-wf-domain') || /website-files\.com/i.test(assetUrlsText)) {
    addUnique('Webflow');
  }
  if (
    /framerusercontent\.com/i.test(assetUrlsText) ||
    doc.querySelector('[data-framer-name], #__framer-badge-container')
  ) {
    addUnique('Framer');
  }
  if (/static1?\.squarespace\.com|assets\.squarespace\.com/i.test(assetUrlsText)) {
    addUnique('Squarespace');
  }
  if (/static\.wixstatic\.com|static\.parastorage\.com/i.test(assetUrlsText)) {
    addUnique('Wix');
  }
  if (/jimstatic\.com/i.test(assetUrlsText)) {
    addUnique('Jimdo');
  }
  if (/ghost/i.test(generator) || /\/ghost\/api\//i.test(assetUrlsText)) {
    addUnique('Ghost');
  }
  if (
    /typo3/i.test(generator) ||
    /\/typo3conf\/|\/typo3temp\/|\/fileadmin\//i.test(assetUrlsText) ||
    /This website is powered by TYPO3/i.test(headHtml)
  ) {
    addUnique('TYPO3');
  }
  if (
    /pimcore/i.test(generator) ||
    /\/var\/tmp\/image-thumbnails\/|\/image-thumb__\d+__|\/pimcore/i.test(assetUrlsText)
  ) {
    addUnique('Pimcore');
  }
  if (/contao/i.test(generator) || /\/assets\/contao\/|\/bundles\/contao/i.test(assetUrlsText)) {
    addUnique('Contao');
  }
  if (/craft cms/i.test(generator) || /\/cpresources\//i.test(assetUrlsText)) {
    addUnique('Craft CMS');
  }
  if (
    /drupal/i.test(generator) ||
    /\/sites\/default\/files\/|\/core\/misc\/drupal\.js/i.test(assetUrlsText) ||
    /\bdrupalSettings\b/.test(inlineScriptsText)
  ) {
    addUnique('Drupal');
  }
  if (/joomla/i.test(generator) || /\/media\/jui\/|\/media\/system\/js\//i.test(assetUrlsText)) {
    addUnique('Joomla');
  }
  if (/\/mage\/cookies|Magento_Ui/i.test(codeAndAssets)) {
    addUnique('Magento');
  }
  if (/\/cdn-cgi\/|static\.cloudflareinsights\.com/i.test(codeAndAssets)) {
    addUnique('Cloudflare');
  }

  return [...found];
}

function readNavigationTiming(doc: Document): OnPageReport['performance'] | undefined {
  try {
    const perf = doc.defaultView?.performance;
    const entries = perf?.getEntriesByType?.('navigation') as
      | PerformanceNavigationTiming[]
      | undefined;
    const nav = entries?.[0];
    if (!nav) return undefined;

    const htmlBytesRaw =
      nav.encodedBodySize > 0
        ? nav.encodedBodySize
        : nav.decodedBodySize > 0
          ? nav.decodedBodySize
          : nav.transferSize;

    const resources = (perf?.getEntriesByType?.('resource') as PerformanceResourceTiming[] | undefined) ?? [];
    let scriptCount = 0;
    let cssCount = 0;
    let totalResourceBytes = 0;
    for (const r of resources) {
      if (r.initiatorType === 'script') scriptCount++;
      else if (r.initiatorType === 'link' || r.name.includes('.css')) cssCount++;
      const size = r.transferSize > 0 ? r.transferSize : r.encodedBodySize || 0;
      totalResourceBytes += size;
    }

    return {
      ttfbMs: nav.responseStart > 0 ? Math.round(nav.responseStart) : undefined,
      domContentLoadedMs:
        nav.domContentLoadedEventEnd > 0 ? Math.round(nav.domContentLoadedEventEnd) : undefined,
      loadMs: nav.loadEventEnd > 0 ? Math.round(nav.loadEventEnd) : undefined,
      htmlBytes: htmlBytesRaw > 0 ? Math.round(htmlBytesRaw) : undefined,
      transferBytes: nav.transferSize > 0 ? Math.round(nav.transferSize) : undefined,
      cachedHtml: nav.transferSize === 0 && nav.decodedBodySize > 0,
      scriptCount: resources.length > 0 ? scriptCount : undefined,
      cssCount: resources.length > 0 ? cssCount : undefined,
      totalResourceBytes: totalResourceBytes > 0 ? Math.round(totalResourceBytes) : undefined,
    };
  } catch {
    return undefined;
  }
}

const BLOCK_BOUNDARY_TAGS = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'DD',
  'DIV',
  'DL',
  'DT',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HR',
  'LI',
  'MAIN',
  'NAV',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'TABLE',
  'TD',
  'TH',
  'TR',
  'UL',
]);

const SKIP_TEXT_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG']);

/**
 * Extracts text from a DOM subtree like a browser/screenreader does for HTML
 * block boundaries without hiding `display: none` nodes (unlike `innerText`).
 * Inserts a space strictly at HTML block boundaries and `<br>`, leaving inline
 * tags (`<span>`, `<strong>`, `<em>`) untouched so real inline-spacing bugs
 * (e.g. `<strong>See</strong><span>Fotos</span>`) remain visible and word splits
 * (e.g. `<strong>Re</strong>launch`) stay intact.
 */
function extractReadableText(root: Element): string {
  const parts: string[] = [];
  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      if (node.nodeValue) parts.push(node.nodeValue);
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (SKIP_TEXT_TAGS.has(tag)) return;
    if (tag === 'BR') {
      parts.push(' ');
      return;
    }
    const isBlock = BLOCK_BOUNDARY_TAGS.has(tag);
    if (isBlock) parts.push(' ');
    for (let child = el.firstChild; child; child = child.nextSibling) {
      walk(child);
    }
    if (isBlock) parts.push(' ');
  };
  for (let child = root.firstChild; child; child = child.nextSibling) {
    walk(child);
  }
  return parts.join('').replace(/\s+/g, ' ').trim();
}

/**
 * Pure DOM extraction function usable both in browser tabs (via executeScript)
 * and in unit tests with jsdom. Keep free of runtime imports from @fw-url-lookup/core.
 */
export function extractOnPageFromDocument(
  doc: Document,
  pageUrl: string,
  runtime: ExtractRuntimeContext = {},
): OnPageReport {
  const canonicalEls = [...doc.querySelectorAll('link[rel~="canonical"]')];
  const headCanonicals = [...(doc.head?.querySelectorAll('link[rel~="canonical"]') ?? [])];
  const firstCanonicalHref = canonicalEls[0]?.getAttribute('href')?.trim();
  const canonical = firstCanonicalHref
    ? normalizeComparableUrl(firstCanonicalHref, pageUrl)
    : undefined;

  let canonicalStatus: OnPageReport['canonicalStatus'] = 'missing';
  if (canonicalEls.length > 1) {
    canonicalStatus = 'multiple';
  } else if (canonical) {
    canonicalStatus = canonical === normalizeComparableUrl(pageUrl, pageUrl) ? 'self' : 'other';
  }
  const canonicalOutsideHead = canonicalEls.length > 0 && headCanonicals.length === 0;

  const metaRobots =
    metaContent(doc, 'meta[name="robots" i]') ??
    metaContent(doc, 'meta[name="googlebot" i]');

  const rawMetaRefresh = metaContent(doc, 'meta[http-equiv="refresh" i]');
  let metaRefresh: OnPageReport['metaRefresh'];
  if (rawMetaRefresh) {
    const m = /^\s*(\d+(?:\.\d+)?)\s*(?:;\s*url\s*=\s*['"]?([^'"]+?)['"]?\s*)?$/i.exec(rawMetaRefresh);
    const delaySeconds = m ? Number(m[1]) : 0;
    const targetUrl = m?.[2] ? normalizeComparableUrl(m[2].trim(), pageUrl) : undefined;
    metaRefresh = { delaySeconds, targetUrl, raw: rawMetaRefresh };
  }

  const combinedRobots = `${metaRobots ?? ''} ${runtime.xRobotsTag ?? ''}`.toLowerCase();
  const hasNoindex = /\bnoindex\b|\bnone\b/.test(combinedRobots);
  const hasBlockingStatus = typeof runtime.statusCode === 'number' && runtime.statusCode >= 300;
  const indexable = !hasNoindex && !hasBlockingStatus;
  let indexReason = 'Indexierbar';
  if (hasBlockingStatus) {
    indexReason = `HTTP ${runtime.statusCode} (nicht indexierbar)`;
  } else if (hasNoindex) {
    indexReason = `Blockiert durch ${metaRobots && /noindex|none/i.test(metaRobots) ? 'Meta Robots' : 'X-Robots-Tag'}`;
  } else if (canonical && canonicalStatus === 'other') {
    indexReason = 'Indexierbar, aber Canonical verweist auf andere URL';
  }

  const lang = doc.documentElement?.getAttribute('lang')?.trim() || undefined;
  const hasViewport = Boolean(doc.querySelector('meta[name="viewport" i]'));

  const title = doc.title?.trim() ?? '';
  const description = metaContent(doc, 'meta[name="description" i]') ?? '';
  const wordCount = countVisibleWords(doc);

  const headings: HeadingNode[] = [];
  const headingEls = doc.querySelectorAll('h1, h2, h3, h4, h5, h6');
  for (let i = 0; i < headingEls.length; i++) {
    const el = headingEls[i];
    const level = Number(el.tagName.slice(1)) as HeadingNode['level'];
    const text = extractReadableText(el);
    if (text) headings.push({ level, text, domIndex: i });
  }
  const h1Count = headings.filter((h) => h.level === 1).length;
  const headingSkips: string[] = [];
  for (let i = 1; i < headings.length; i++) {
    const prev = headings[i - 1];
    const curr = headings[i];
    if (curr.level > prev.level + 1) {
      headingSkips.push(`H${prev.level} → H${curr.level}`);
    }
  }

  const jsonLdSet = new Set<string>();
  const jsonLdBlocks: JsonLdBlock[] = [];
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    const rawText = script.textContent?.trim() ?? '';
    if (!rawText) continue;
    try {
      const parsed = JSON.parse(rawText);
      const blockTypes = new Set<string>();
      collectJsonLdTypes(parsed, blockTypes);
      for (const t of blockTypes) jsonLdSet.add(t);
      jsonLdBlocks.push({
        types: [...blockTypes],
        valid: true,
        raw: parsed,
      });
    } catch (err) {
      jsonLdBlocks.push({
        types: [],
        valid: false,
        error: err instanceof Error ? err.message : 'Ungültiges JSON-LD',
      });
    }
  }

  const currentHost = (() => {
    try {
      return new URL(pageUrl).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      return '';
    }
  })();

  let internal = 0;
  let external = 0;
  let nofollow = 0;
  let tel = 0;
  let mail = 0;
  let emptyAnchor = 0;
  const uniqueInternalSet = new Set<string>();
  const uniqueExternalSet = new Set<string>();
  const linkItems: LinkEntry[] = [];

  const detectLinkRegion = (el: Element): LinkRegion => {
    const landmark = el.closest('nav, header, footer, main, article');
    if (!landmark) return 'body';
    const tag = landmark.tagName.toLowerCase();
    if (tag === 'nav') return 'nav';
    if (tag === 'header') return 'header';
    if (tag === 'footer') return 'footer';
    return 'main';
  };

  const win = doc.defaultView;
  const isElementHidden = (el: Element): boolean => {
    let cur: Element | null = el;
    while (cur && cur !== doc.documentElement) {
      if (
        cur.getAttribute('aria-hidden') === 'true' ||
        cur.hasAttribute('hidden') ||
        cur.hasAttribute('inert')
      ) {
        return true;
      }
      if (win?.getComputedStyle) {
        const cs = win.getComputedStyle(cur);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') {
          return true;
        }
      }
      cur = cur.parentElement;
    }
    return false;
  };

  const anchorEls = doc.querySelectorAll('a[href]');
  for (let i = 0; i < anchorEls.length; i++) {
    const a = anchorEls[i];
    const rawHref = a.getAttribute('href')?.trim() ?? '';
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) {
      continue;
    }
    const region = detectLinkRegion(a);
    const hidden = isElementHidden(a);
    const rel = (a.getAttribute('rel') ?? '').toLowerCase();
    const isNofollow = /\bnofollow\b/.test(rel);
    const anchorText =
      extractReadableText(a) ||
      a.getAttribute('aria-label')?.trim() ||
      a.querySelector('img[alt]')?.getAttribute('alt')?.trim() ||
      '';
    const isEmptyAnchor = anchorText.length === 0;

    if (rawHref.startsWith('tel:')) {
      tel++;
      if (isEmptyAnchor) emptyAnchor++;
      if (linkItems.length < MAX_LINK_ITEMS) {
        linkItems.push({
          href: rawHref,
          text: anchorText,
          kind: 'tel',
          region,
          domIndex: i,
          nofollow: isNofollow,
          emptyAnchor: isEmptyAnchor,
          hidden: hidden || undefined,
        });
      }
      continue;
    }

    if (rawHref.startsWith('mailto:')) {
      mail++;
      if (isEmptyAnchor) emptyAnchor++;
      if (linkItems.length < MAX_LINK_ITEMS) {
        linkItems.push({
          href: rawHref,
          text: anchorText,
          kind: 'mail',
          region,
          domIndex: i,
          nofollow: isNofollow,
          emptyAnchor: isEmptyAnchor,
          hidden: hidden || undefined,
        });
      }
      continue;
    }

    try {
      const target = new URL(rawHref, pageUrl);
      if (target.protocol !== 'http:' && target.protocol !== 'https:') continue;
      if (isNofollow) nofollow++;
      if (isEmptyAnchor) emptyAnchor++;
      const targetHost = target.hostname.toLowerCase().replace(/^www\./, '');
      const kind = targetHost === currentHost ? 'internal' : 'external';
      const normalizedHref = target.toString();
      if (kind === 'internal') {
        internal++;
        uniqueInternalSet.add(normalizedHref);
      } else {
        external++;
        uniqueExternalSet.add(normalizedHref);
      }
      const targetBlank = a.getAttribute('target') === '_blank';
      const missingNoopener =
        kind === 'external' && targetBlank && !/\bnoopener\b|\bnoreferrer\b/.test(rel);

      if (linkItems.length < MAX_LINK_ITEMS) {
        linkItems.push({
          href: normalizedHref,
          text: anchorText,
          kind,
          region,
          domIndex: i,
          nofollow: isNofollow,
          emptyAnchor: isEmptyAnchor,
          missingNoopener: missingNoopener || undefined,
          hidden: hidden || undefined,
        });
      }
    } catch {
      // Ignore malformed hrefs
    }
  }

  const images: ImageEntry[] = [];
  let totalImages = 0;
  let missingAlt = 0;
  let emptyAlt = 0;
  let missingDimensions = 0;
  let oversized = 0;

  const imgEls = doc.querySelectorAll('img');
  for (let i = 0; i < imgEls.length; i++) {
    const img = imgEls[i];
    totalImages++;
    const rawSrc = img.currentSrc || img.getAttribute('src') || img.getAttribute('data-src') || '';
    const src = rawSrc ? normalizeComparableUrl(rawSrc, pageUrl) : '';
    const hasAltAttribute = img.hasAttribute('alt');
    const alt = img.getAttribute('alt') ?? '';
    if (!hasAltAttribute) missingAlt++;
    else if (alt.trim() === '') emptyAlt++;

    const naturalWidth = img.naturalWidth || 0;
    const naturalHeight = img.naturalHeight || 0;
    let renderedWidth = 0;
    let renderedHeight = 0;
    try {
      const rect = img.getBoundingClientRect();
      renderedWidth = Math.round(rect.width);
      renderedHeight = Math.round(rect.height);
    } catch {
      // Ignore in non-layout environments
    }

    const hasWidthAttr = img.hasAttribute('width');
    const hasHeightAttr = img.hasAttribute('height');
    const isMissingDims = !hasWidthAttr || !hasHeightAttr;
    if (isMissingDims) missingDimensions++;

    const isOversized =
      naturalWidth > 800 && renderedWidth > 0 && naturalWidth > renderedWidth * 2;
    if (isOversized) oversized++;

    if (images.length < MAX_IMAGE_ITEMS) {
      images.push({
        src,
        alt,
        hasAltAttribute,
        domIndex: i,
        naturalWidth,
        naturalHeight,
        renderedWidth,
        renderedHeight,
        loading: img.getAttribute('loading') ?? undefined,
        missingDimensions: isMissingDims,
        oversized: isOversized,
      });
    }
  }

  const hreflangs: HreflangEntry[] = [];
  const headLinks: HeadLinkEntry[] = [];
  for (const link of doc.querySelectorAll('head link[rel][href]')) {
    const rel = (link.getAttribute('rel') ?? '').trim();
    const hrefRaw = link.getAttribute('href')?.trim() ?? '';
    if (!hrefRaw) continue;
    const href = normalizeComparableUrl(hrefRaw, pageUrl);
    const hreflang = link.getAttribute('hreflang')?.trim();
    if (/\balternate\b/i.test(rel) && hreflang) {
      hreflangs.push({ lang: hreflang, href });
    } else if (!/\b(stylesheet|icon|shortcut|canonical|preload|prefetch|dns-prefetch)\b/i.test(rel)) {
      headLinks.push({
        rel,
        href,
        type: link.getAttribute('type') ?? undefined,
        title: link.getAttribute('title') ?? undefined,
      });
    }
  }

  const rawOgImage = metaContent(doc, 'meta[property="og:image"]');
  const ogImage = rawOgImage ? normalizeComparableUrl(rawOgImage, pageUrl) : undefined;

  let resourceUrls: string[] = [];
  try {
    const resEntries = doc.defaultView?.performance?.getEntriesByType?.('resource') as
      | PerformanceResourceTiming[]
      | undefined;
    if (Array.isArray(resEntries)) {
      resourceUrls = resEntries.map((r) => r.name).filter(Boolean);
    }
  } catch {
    // Ignore restricted performance access
  }
  const techSignals = collectTechnicalSignals(doc, resourceUrls);
  const { assetUrlsText, inlineScriptsText, headHtml } = techSignals;
  // Never scan visible article prose for tracking IDs, third-party pixels, or CMPs.
  const trackingSource = `${assetUrlsText}\n${inlineScriptsText}\n${headHtml}`;

  const gtmIds = new Set<string>();
  for (const m of trackingSource.matchAll(/\bGTM-[A-Z0-9]{4,10}\b/g)) gtmIds.add(m[0]);

  const ga4Ids = new Set<string>();
  for (const m of trackingSource.matchAll(/\bG-[A-Z0-9]{6,14}\b/g)) ga4Ids.add(m[0]);

  const adsIds = new Set<string>();
  for (const m of trackingSource.matchAll(/\bAW-\d{6,14}\b/g)) adsIds.add(m[0]);
  for (const rUrl of resourceUrls) {
    const conv = /googleadservices\.com\/pagead\/conversion\/(\d{6,14})|doubleclick\.net\/pagead\/viewthroughconversion\/(\d{6,14})/.exec(rUrl);
    const id = conv?.[1] ?? conv?.[2];
    if (id) adsIds.add(`AW-${id}`);
  }

  const metaPixelIds = new Set<string>();
  for (const m of inlineScriptsText.matchAll(/fbq\(\s*['"]init['"]\s*,\s*['"](\d{8,20})['"]/g)) {
    metaPixelIds.add(m[1]);
  }
  for (const rUrl of resourceUrls) {
    const fbCfg = /connect\.facebook\.net\/signals\/config\/(\d{8,20})/.exec(rUrl);
    if (fbCfg?.[1]) metaPixelIds.add(fbCfg[1]);
    const fbTr = /facebook\.com\/tr\/?\?[^#]*[?&]?id=(\d{8,20})/.exec(rUrl);
    if (fbTr?.[1]) metaPixelIds.add(fbTr[1]);
  }

  const sgtmHosts = new Set<string>();
  const consentSignals = new Set<string>();
  for (const rUrl of resourceUrls) {
    try {
      const parsedRes = new URL(rUrl);
      const resHost = parsedRes.hostname.toLowerCase();
      if (
        (parsedRes.pathname.endsWith('/gtm.js') || parsedRes.pathname.includes('/g/collect')) &&
        !resHost.endsWith('googletagmanager.com') &&
        !resHost.endsWith('google-analytics.com') &&
        !resHost.endsWith('doubleclick.net')
      ) {
        sgtmHosts.add(resHost);
      }
      const gcs = parsedRes.searchParams.get('gcs');
      if (gcs) consentSignals.add(`Consent Mode (${gcs})`);
    } catch {
      // Ignore invalid resource URL
    }
  }
  if (consentSignals.size === 0 && /gtag\(\s*['"]consent['"]\s*,\s*['"]default['"]/i.test(inlineScriptsText)) {
    consentSignals.add('Consent Mode Default');
  }

  const matomoHints: string[] = [];
  if (
    /\b_paq\.push\b/.test(inlineScriptsText) ||
    /matomo\.js|piwik\.js|matomo\.php/i.test(assetUrlsText)
  ) {
    matomoHints.push('Matomo');
  }

  const otherTracking: string[] = [];
  if (/plausible\.io\/js/i.test(assetUrlsText)) otherTracking.push('Plausible');
  if (
    /cloud\.umami\.is|\/umami\.js\b/i.test(assetUrlsText) ||
    Boolean(doc.querySelector('script[data-website-id][src*="umami" i]'))
  ) {
    otherTracking.push('Umami');
  }
  if (/clarity\.ms\/tag/i.test(trackingSource)) otherTracking.push('MS Clarity');
  if (/static\.hotjar\.com/i.test(trackingSource)) otherTracking.push('Hotjar');
  if (/js(?:-[a-z0-9]+)?\.hs-scripts\.com|hs-analytics\.net|hsforms\.net/i.test(assetUrlsText)) {
    otherTracking.push('HubSpot');
  }
  if (/snap\.licdn\.com\/li\.lms-analytics|px\.ads\.linkedin\.com/i.test(trackingSource)) {
    otherTracking.push('LinkedIn');
  }
  if (/bat\.bing\.com\/bat\.js|bat\.bing\.com\/action/i.test(trackingSource)) {
    otherTracking.push('Microsoft UET');
  }
  if (/analytics\.tiktok\.com/i.test(trackingSource)) otherTracking.push('TikTok');
  if (/ct\.pinterest\.com|s\.pinimg\.com\/ct/i.test(trackingSource)) otherTracking.push('Pinterest');
  if (/posthog\.com|posthog\.init\s*\(/i.test(trackingSource)) otherTracking.push('PostHog');

  const cmpHints: string[] = [];
  if (
    /consent\.cookiebot\.com|cookiebot\.com\/uc\.js/i.test(trackingSource) ||
    Boolean(doc.getElementById('CybotCookiebotDialog'))
  ) {
    cmpHints.push('Cookiebot');
  }
  if (
    /usercentrics\.eu/i.test(trackingSource) ||
    Boolean(doc.getElementById('usercentrics-root'))
  ) {
    cmpHints.push('Usercentrics');
  }
  if (
    /borlabs-cookie|borlabsCookie/i.test(trackingSource) ||
    Boolean(doc.querySelector('#BorlabsCookieBox, [data-borlabs-cookie]'))
  ) {
    cmpHints.push('Borlabs Cookie');
  }
  if (/real-cookie-banner/i.test(trackingSource)) cmpHints.push('Real Cookie Banner');
  if (
    /cdn\.cookielaw\.org|optanon/i.test(trackingSource) ||
    Boolean(doc.getElementById('onetrust-consent-sdk'))
  ) {
    cmpHints.push('OneTrust');
  }
  if (
    /complianz-gdpr|cmplz-cookiebanner/i.test(trackingSource) ||
    Boolean(doc.getElementById('cmplz-cookiebanner-container'))
  ) {
    cmpHints.push('Complianz');
  }

  return {
    url: pageUrl,
    extractedAt: new Date().toISOString(),
    observationState: runtime.observationState ?? 'unknown',
    statusCode: runtime.statusCode,
    redirectChain: runtime.redirectChain ?? [],
    xRobotsTag: runtime.xRobotsTag,
    metaRefresh,
    canonical,
    canonicalStatus,
    canonicalOutsideHead,
    metaRobots,
    indexability: {
      indexable,
      reason: indexReason,
      expectedOnStaging: Boolean(runtime.isStaging && hasNoindex),
    },
    lang,
    hasViewport,
    title,
    titleLength: title.length,
    description,
    descriptionLength: description.length,
    wordCount,
    h1Count,
    headings,
    headingSkips,
    jsonLdTypes: [...jsonLdSet],
    jsonLdBlocks,
    links: {
      total: internal + external + tel + mail,
      internal,
      external,
      uniqueInternal: uniqueInternalSet.size,
      uniqueExternal: uniqueExternalSet.size,
      nofollow,
      tel,
      mail,
      emptyAnchor,
    },
    linkItems,
    images,
    imageSummary: {
      total: totalImages,
      missingAlt,
      emptyAlt,
      missingDimensions,
      oversized,
    },
    hreflangs,
    headLinks,
    openGraph: {
      title: metaContent(doc, 'meta[property="og:title"]'),
      description: metaContent(doc, 'meta[property="og:description"]'),
      image: ogImage,
      url: metaContent(doc, 'meta[property="og:url"]'),
      type: metaContent(doc, 'meta[property="og:type"]'),
      twitterCard: metaContent(doc, 'meta[name="twitter:card"]'),
    },
    techStack: detectTechStack(doc, techSignals),
    performance: readNavigationTiming(doc),
    containers: {
      gtmIds: [...gtmIds],
      ga4Ids: [...ga4Ids],
      adsIds: [...adsIds],
      matomoHints,
      metaPixelIds: [...metaPixelIds],
      sgtmHosts: [...sgtmHosts],
      consentSignals: [...consentSignals],
      otherTracking,
      cmpHints,
    },
  };
}
