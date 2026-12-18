import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  isSafeHttpUrl,
  type Locale,
  type OnPageReport,
  type ProjectConfig,
  type RobotsEvaluationReport,
} from '@fw-url-lookup/core';
import { makePick } from '../shared/i18n.js';

type OverviewSubTab = 'kompakt' | 'headings' | 'links' | 'images' | 'tech';
type LinkFilter = 'all' | 'internal' | 'external' | 'nofollow' | 'contact' | 'issues';
type ImageFilter = 'all' | 'missing_alt' | 'oversized' | 'missing_dims';

interface OverviewViewProps {
  locale: Locale;
  onPage: OnPageReport;
  tabId?: number;
  project?: ProjectConfig;
  isStaging?: boolean;
  onReloadMeasure: (tabId: number) => void;
  onScrollToElement: (tabId: number, kind: 'heading' | 'link' | 'image', domIndex: number) => void;
  onCheckRobotsTxt: (url: string, forceRefresh?: boolean) => Promise<RobotsEvaluationReport>;
}

function titleTone(len: number): 'ok' | 'warn' | 'bad' {
  if (len === 0) return 'bad';
  if (len < 30 || len > 62) return 'warn';
  return 'ok';
}

function descTone(len: number): 'ok' | 'warn' | 'bad' {
  if (len === 0) return 'bad';
  if (len < 70 || len > 160) return 'warn';
  return 'ok';
}

function metricTone(ms: number | undefined, okMax: number, warnMax: number): 'ok' | 'warn' | 'bad' | 'plain' {
  if (ms === undefined) return 'plain';
  if (ms <= okMax) return 'ok';
  if (ms <= warnMax) return 'warn';
  return 'bad';
}

function formatKb(bytes: number | undefined): string {
  if (bytes === undefined) return '—';
  if (bytes < 1024) return '< 1 KB';
  return `${Math.round(bytes / 1024)} KB`;
}

function shortFilename(url: string, fallback: string): string {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    return parts[parts.length - 1] ?? u.hostname;
  } catch {
    return url.slice(0, 40) || fallback;
  }
}

export function OverviewView({
  locale,
  onPage,
  tabId,
  project,
  isStaging,
  onReloadMeasure,
  onScrollToElement,
  onCheckRobotsTxt,
}: OverviewViewProps) {
  const L = useMemo(() => makePick(locale), [locale]);
  const [subTab, setSubTab] = useState<OverviewSubTab>('kompakt');
  const [linkFilter, setLinkFilter] = useState<LinkFilter>('all');
  const [linkSearch, setLinkSearch] = useState<string>('');
  const [groupLinksByUrl, setGroupLinksByUrl] = useState<boolean>(false);
  const [imageFilter, setImageFilter] = useState<ImageFilter>('all');
  const [imageSearch, setImageSearch] = useState<string>('');
  const [copiedImgIdx, setCopiedImgIdx] = useState<number | null>(null);
  const [copiedMsg, setCopiedMsg] = useState<string>('');
  const [openJsonLd, setOpenJsonLd] = useState<Record<number, boolean>>({});
  const [robotsReport, setRobotsReport] = useState<RobotsEvaluationReport | null>(null);
  const [robotsLoading, setRobotsLoading] = useState<boolean>(false);
  const [robotsError, setRobotsError] = useState<string>('');

  const runRobotsCheck = useCallback(
    async (forceRefresh = false) => {
      if (!isSafeHttpUrl(onPage.url)) return;
      setRobotsLoading(true);
      setRobotsError('');
      try {
        const res = await onCheckRobotsTxt(onPage.url, forceRefresh);
        setRobotsReport(res);
      } catch (err) {
        setRobotsError(
          err instanceof Error
            ? err.message
            : L('robots.txt konnte nicht geprüft werden.', 'Could not check robots.txt.'),
        );
      } finally {
        setRobotsLoading(false);
      }
    },
    [onPage.url, onCheckRobotsTxt, L],
  );

  // On-demand robots.txt check only when the user opens "Schema & Co." / "Schema & Tech"
  useEffect(() => {
    if (subTab === 'tech' && isSafeHttpUrl(onPage.url)) {
      void runRobotsCheck(false);
    }
  }, [subTab, onPage.url, runRobotsCheck]);

  const originUrl = useMemo(() => {
    try {
      return new URL(onPage.url).origin;
    } catch {
      return undefined;
    }
  }, [onPage.url]);

  const breadcrumbUrl = useMemo(() => {
    try {
      const u = new URL(onPage.url);
      const segs = u.pathname.split('/').filter(Boolean).slice(0, 3);
      return segs.length > 0 ? `${u.hostname} › ${segs.join(' › ')}` : u.hostname;
    } catch {
      return onPage.url;
    }
  }, [onPage.url]);

  const firstH1 = onPage.headings.find((h) => h.level === 1)?.text;
  const readingMinutes = Math.max(1, Math.round(onPage.wordCount / 220));

  const filteredLinks = useMemo(() => {
    const q = linkSearch.trim().toLowerCase();
    return onPage.linkItems.filter((item) => {
      if (linkFilter === 'internal' && item.kind !== 'internal') return false;
      if (linkFilter === 'external' && item.kind !== 'external') return false;
      if (linkFilter === 'nofollow' && !item.nofollow) return false;
      if (linkFilter === 'contact' && item.kind !== 'tel' && item.kind !== 'mail') return false;
      if (linkFilter === 'issues' && !item.emptyAnchor && !item.missingNoopener) return false;
      if (q && !item.href.toLowerCase().includes(q) && !item.text.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [onPage.linkItems, linkFilter, linkSearch]);

  const filteredImages = useMemo(() => {
    const q = imageSearch.trim().toLowerCase();
    return onPage.images.filter((img) => {
      if (imageFilter === 'missing_alt') return !img.hasAltAttribute || img.alt.trim() === '';
      if (imageFilter === 'oversized') return img.oversized;
      if (imageFilter === 'missing_dims') return img.missingDimensions;
      if (q && !img.src.toLowerCase().includes(q) && !img.alt.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [onPage.images, imageFilter, imageSearch]);

  const copyText = async (label: string, content: string) => {
    await navigator.clipboard.writeText(content);
    setCopiedMsg(label);
    window.setTimeout(() => setCopiedMsg(''), 1800);
  };

  const copyHeadingsMarkdown = () => {
    const md = onPage.headings.map((h) => `${'#'.repeat(h.level)} ${h.text}`).join('\n');
    void copyText(L('Gliederung kopiert', 'Outline copied'), md);
  };

  const groupedLinks = useMemo(() => {
    const map = new Map<
      string,
      {
        href: string;
        kind: string;
        count: number;
        regions: Record<string, number>;
        anchors: Set<string>;
        firstDomIndex?: number;
      }
    >();
    for (const l of filteredLinks) {
      const existing = map.get(l.href);
      if (existing) {
        existing.count++;
        existing.regions[l.region] = (existing.regions[l.region] ?? 0) + 1;
        if (l.text) existing.anchors.add(l.text);
      } else {
        map.set(l.href, {
          href: l.href,
          kind: l.kind,
          count: 1,
          regions: { [l.region]: 1 },
          anchors: new Set(l.text ? [l.text] : []),
          firstDomIndex: l.domIndex,
        });
      }
    }
    return [...map.values()];
  }, [filteredLinks]);

  const copyLinksCsv = () => {
    const header = 'kind,region,nofollow,text,href';
    const rows = filteredLinks.map(
      (l) =>
        `"${l.kind}","${l.region}",${l.nofollow},"${l.text.replaceAll('"', '""')}","${l.href.replaceAll('"', '""')}"`,
    );
    void copyText(L('Links kopiert', 'Links copied'), [header, ...rows].join('\n'));
  };

  return (
    <>
      <div className="subnav" role="tablist" aria-label={L('Overview Bereiche', 'Overview sections')}>
        <button
          className="subnav-btn"
          aria-selected={subTab === 'kompakt'}
          onClick={() => setSubTab('kompakt')}
        >
          {L('Kompakt', 'Summary')}
        </button>
        <button
          className="subnav-btn"
          aria-selected={subTab === 'headings'}
          onClick={() => setSubTab('headings')}
        >
          Headings ({onPage.headings.length})
        </button>
        <button
          className="subnav-btn"
          aria-selected={subTab === 'links'}
          onClick={() => setSubTab('links')}
        >
          Links ({onPage.links.total})
        </button>
        <button
          className="subnav-btn"
          aria-selected={subTab === 'images'}
          onClick={() => setSubTab('images')}
        >
          {L('Bilder', 'Images')} ({onPage.imageSummary.total})
        </button>
        <button
          className="subnav-btn"
          aria-selected={subTab === 'tech'}
          onClick={() => setSubTab('tech')}
        >
          {L('Schema & Co.', 'Schema & Tech')}
        </button>
      </div>

      {subTab === 'kompakt' && (
        <>
          <section className="card">
            <div className="card-head">
              <span className="label">{L('Triage auf einen Blick', 'Quick Triage')}</span>
              <span
                className={`pill ${
                  onPage.indexability.indexable
                    ? 'ok'
                    : onPage.indexability.expectedOnStaging
                      ? 'plain'
                      : 'bad'
                }`}
              >
                {onPage.indexability.expectedOnStaging
                  ? 'noindex (Staging OK)'
                  : onPage.indexability.indexable
                    ? L('Indexierbar', 'Indexable')
                    : L('Blockiert', 'Blocked')}
              </span>
            </div>

            <div className="stat-grid">
              <button className="stat-box" onClick={() => setSubTab('headings')}>
                <span className="stat-num">{onPage.wordCount}</span>
                <span className="stat-lbl">
                  {L('Wörter', 'Words')} (~{readingMinutes} {L('Min', 'min')})
                </span>
              </button>
              <button className="stat-box" onClick={() => setSubTab('headings')}>
                <span className={`stat-num ${onPage.h1Count !== 1 ? 'warn-text' : ''}`}>
                  {onPage.h1Count}
                </span>
                <span className="stat-lbl">
                  H1 ({onPage.headings.length} {L('gesamt', 'total')})
                </span>
              </button>
              <button className="stat-box" onClick={() => setSubTab('links')}>
                <span className="stat-num">
                  {onPage.links.internal}/{onPage.links.external}
                </span>
                <span className="stat-lbl">Int / Ext Links</span>
              </button>
              <button className="stat-box" onClick={() => setSubTab('images')}>
                <span
                  className={`stat-num ${onPage.imageSummary.missingAlt > 0 ? 'warn-text' : ''}`}
                >
                  {onPage.imageSummary.total}
                </span>
                <span className="stat-lbl">
                  {L('Bilder', 'Images')} ({onPage.imageSummary.missingAlt}{' '}
                  {L('ohne Alt', 'no alt')})
                </span>
              </button>
            </div>

            <div className="kv-list" style={{ marginTop: 10 }}>
              <div className="kv-row">
                <span className="kv-key">{L('HTTP-Status', 'HTTP Status')}</span>
                <span className="kv-val mono">
                  {onPage.statusCode
                    ? `${onPage.statusCode}`
                    : L('Aus Cache / vor Öffnung', 'Cached / before opening')}
                </span>
              </div>
              {onPage.redirectChain.length > 0 && (
                <div>
                  <div className="kv-key">
                    {L('Redirect-Kette', 'Redirect chain')} ({onPage.redirectChain.length}{' '}
                    {onPage.redirectChain.length === 1 ? 'Hop' : 'Hops'})
                  </div>
                  <div className="muted mono" style={{ marginTop: 2 }}>
                    {onPage.redirectChain.map((h) => `${h.statusCode} ${h.url}`).join(' → ')} →{' '}
                    {onPage.statusCode ?? '?'}
                  </div>
                </div>
              )}
              <div className="kv-row">
                <span className="kv-key">Canonical</span>
                <span className="kv-val">
                  <span
                    className={`pill ${
                      onPage.canonicalStatus === 'self'
                        ? 'ok'
                        : onPage.canonicalStatus === 'other'
                          ? 'warn'
                          : 'bad'
                    }`}
                  >
                    {onPage.canonicalStatus}
                  </span>
                  {onPage.canonicalOutsideHead ? L(' (außerhalb head!)', ' (outside head!)') : ''}
                </span>
              </div>
              {onPage.canonical && (
                <div className="muted mono" style={{ wordBreak: 'break-all' }}>
                  {onPage.canonical}
                </div>
              )}
              {onPage.metaRobots && (
                <div className="kv-row">
                  <span className="kv-key">Meta Robots</span>
                  <span className="kv-val mono">{onPage.metaRobots}</span>
                </div>
              )}
              {onPage.xRobotsTag && (
                <div className="kv-row">
                  <span className="kv-key">X-Robots-Tag</span>
                  <span className="kv-val mono">{onPage.xRobotsTag}</span>
                </div>
              )}
              {onPage.metaRefresh && (
                <div className="kv-row">
                  <span className="kv-key">Meta-Refresh</span>
                  <span className="kv-val">
                    <span className="pill warn">{onPage.metaRefresh.delaySeconds}s</span>{' '}
                    <span className="mono">{onPage.metaRefresh.targetUrl ?? onPage.metaRefresh.raw}</span>
                  </span>
                </div>
              )}
              <div className="kv-row">
                <span className="kv-key">{L('Sprache / Mobil', 'Language / Mobile')}</span>
                <span className="kv-val">
                  <span className="mono">{onPage.lang ?? L('fehlt', 'missing')}</span> ·{' '}
                  {onPage.hasViewport ? 'Viewport OK' : L('Viewport fehlt', 'No viewport')}
                </span>
              </div>
            </div>

            <div className="row-gap" style={{ marginTop: 8 }}>
              {onPage.observationState !== 'observed' && tabId && (
                <button className="btn-secondary" onClick={() => onReloadMeasure(tabId)}>
                  {L('Neu laden zum Messen', 'Reload to measure')}
                </button>
              )}
              {originUrl && isSafeHttpUrl(originUrl) && (
                <>
                  <a
                    className="btn-secondary"
                    style={{ textDecoration: 'none' }}
                    href={`${originUrl}/robots.txt`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    robots.txt
                  </a>
                  <a
                    className="btn-secondary"
                    style={{ textDecoration: 'none' }}
                    href={`${originUrl}/sitemap.xml`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    sitemap.xml
                  </a>
                </>
              )}
            </div>
          </section>

          <section className="card">
            <div className="card-head">
              <span className="label">{L('SERP-Snippet & Meta', 'SERP Snippet & Meta')}</span>
              <div className="row-gap">
                <span className={`pill ${titleTone(onPage.titleLength)}`}>
                  Title {onPage.titleLength}
                </span>
                <span className={`pill ${descTone(onPage.descriptionLength)}`}>
                  Desc {onPage.descriptionLength}
                </span>
              </div>
            </div>
            <div className="serp-box">
              <div className="serp-url">{breadcrumbUrl}</div>
              <div className="serp-title">
                {onPage.title || L('— Seitentitel fehlt —', '— Page title missing —')}
              </div>
              <div className="serp-desc">
                {onPage.description ||
                  L('— Keine Meta Description hinterlegt —', '— No meta description set —')}
              </div>
            </div>
            <div className="kv-list" style={{ marginTop: 8 }}>
              <div>
                <div className="kv-key">{L('H1 auf der Seite', 'H1 on page')}</div>
                <div style={{ fontWeight: 600 }}>
                  {firstH1 || L('— Keine H1 gefunden —', '— No H1 found —')}
                </div>
              </div>
              {onPage.headingSkips.length > 0 && (
                <div className="muted" style={{ color: 'var(--warn-text)' }}>
                  {L('Übersprungene Heading-Ebenen:', 'Skipped heading levels:')}{' '}
                  {onPage.headingSkips.join(', ')}
                </div>
              )}
            </div>
          </section>

          <section className="card">
            <div className="card-head">
              <span className="label">Social / OpenGraph</span>
              <span className="pill plain">{onPage.openGraph.twitterCard ?? 'summary'}</span>
            </div>
            <div className="og-card">
              {isSafeHttpUrl(onPage.openGraph.image) ? (
                <img
                  className="og-img"
                  src={onPage.openGraph.image}
                  alt={L('OpenGraph Vorschau', 'OpenGraph preview')}
                />
              ) : (
                <div className="muted" style={{ padding: '8px 10px', borderBottom: '1px solid var(--stroke)' }}>
                  {L('Kein og:image hinterlegt', 'No og:image set')}
                </div>
              )}
              <div className="og-body">
                <div className="og-title">
                  {onPage.openGraph.title ?? (onPage.title || L('Kein og:title', 'No og:title'))}
                </div>
                <div className="og-desc">
                  {onPage.openGraph.description ??
                    (onPage.description || L('Keine og:description', 'No og:description'))}
                </div>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="card-head">
              <span className="label">Tech, Timing & Tracking</span>
              {onPage.jsonLdTypes.length > 0 && (
                <span className="pill ok">{onPage.jsonLdTypes.length} Schema</span>
              )}
            </div>
            <div className="kv-list">
              <div className="kv-row">
                <span className="kv-key">Tech-Stack</span>
                <span className="kv-val">
                  {onPage.techStack.length > 0
                    ? onPage.techStack.join(', ')
                    : L('Nicht erkannt', 'Not detected')}
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-key">Tracking (live)</span>
                <span className="kv-val mono">
                  {[
                    ...onPage.containers.gtmIds,
                    ...onPage.containers.ga4Ids,
                    ...onPage.containers.adsIds,
                    ...onPage.containers.metaPixelIds.map((p) => `Meta:${p}`),
                    ...onPage.containers.sgtmHosts.map((h) => `sGTM:${h}`),
                    ...onPage.containers.matomoHints,
                    ...onPage.containers.otherTracking,
                  ].join(', ') || '—'}
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-key">CMP / hreflang</span>
                <span className="kv-val">
                  {[...onPage.containers.cmpHints, ...onPage.containers.consentSignals].join(' · ') ||
                    L('keine CMP', 'no CMP')}{' '}
                  · {onPage.hreflangs.length} hreflang
                </span>
              </div>
              {onPage.performance && (
                <>
                  <div>
                    <div className="kv-key" style={{ marginBottom: 4 }}>
                      {L('Ladezeiten', 'Timings')}
                    </div>
                    <div className="row-gap">
                      <span className={`pill ${metricTone(onPage.performance.ttfbMs, 200, 600)}`}>
                        TTFB {onPage.performance.ttfbMs ?? '?'}ms
                      </span>
                      <span
                        className={`pill ${metricTone(onPage.performance.domContentLoadedMs, 800, 1800)}`}
                      >
                        DCL {onPage.performance.domContentLoadedMs ?? '?'}ms
                      </span>
                      {onPage.performance.loadMs !== undefined && (
                        <span className={`pill ${metricTone(onPage.performance.loadMs, 2000, 4000)}`}>
                          Load {onPage.performance.loadMs}ms
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="kv-row">
                    <span className="kv-key">{L('Gewicht & Assets', 'Weight & Assets')}</span>
                    <span className="kv-val mono">
                      HTML {formatKb(onPage.performance.htmlBytes)}
                      {onPage.performance.cachedHtml ? ' (Cache)' : ''}
                      {onPage.performance.scriptCount !== undefined
                        ? ` · ${onPage.performance.scriptCount} JS / ${onPage.performance.cssCount ?? 0} CSS`
                        : ''}
                      {onPage.performance.totalResourceBytes
                        ? ` · ${formatKb(onPage.performance.totalResourceBytes)} ${L('gesamt', 'total')}`
                        : ''}
                    </span>
                  </div>
                </>
              )}
            </div>
            {isSafeHttpUrl(onPage.url) && (
              <div className="row-gap" style={{ marginTop: 8 }}>
                <a
                  className="btn-secondary btn-xs"
                  style={{ textDecoration: 'none' }}
                  href={`https://pagespeed.web.dev/analysis?url=${encodeURIComponent(onPage.url)}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  PageSpeed Insights
                </a>
                <a
                  className="btn-secondary btn-xs"
                  style={{ textDecoration: 'none' }}
                  href={`https://search.google.com/test/rich-results?url=${encodeURIComponent(onPage.url)}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Rich Results
                </a>
                <a
                  className="btn-secondary btn-xs"
                  style={{ textDecoration: 'none' }}
                  href={`https://validator.schema.org/#url=${encodeURIComponent(onPage.url)}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Schema.org
                </a>
              </div>
            )}
            {isStaging &&
              project?.expectedGtmContainerIds?.length &&
              !project.expectedGtmContainerIds.some((id) =>
                onPage.containers.gtmIds.includes(id),
              ) && (
                <div className="staging-note" style={{ marginTop: 8, marginBottom: 0 }}>
                  {L(
                    `GTM auf Staging weicht vom Projekt-Container (${project.expectedGtmContainerIds.join(', ')}) ab.`,
                    `Staging GTM differs from project container (${project.expectedGtmContainerIds.join(', ')}).`,
                  )}
                </div>
              )}
          </section>
        </>
      )}

      {subTab === 'headings' && (
        <section className="card">
          <div className="card-head">
            <span className="label">
              {L('Überschriften-Struktur', 'Heading Outline')} ({onPage.headings.length})
            </span>
            <button className="btn-secondary" onClick={copyHeadingsMarkdown}>
              {copiedMsg || L('Als Markdown kopieren', 'Copy as Markdown')}
            </button>
          </div>
          {onPage.headingSkips.length > 0 && (
            <div className="staging-note">
              {L('Struktursprünge erkannt:', 'Heading level skips detected:')}{' '}
              {onPage.headingSkips.join(' · ')}
            </div>
          )}
          {onPage.headings.length === 0 ? (
            <p className="muted">
              {L('Keine Überschriften H1–H6 gefunden.', 'No H1–H6 headings found.')}
            </p>
          ) : (
            <ul className="heading-list-full">
              {onPage.headings.map((h, i) => (
                <li key={i} style={{ paddingLeft: (h.level - 1) * 10 }}>
                  <button
                    type="button"
                    className="heading-jump"
                    disabled={tabId === undefined || h.domIndex === undefined}
                    onClick={() => {
                      if (tabId !== undefined && h.domIndex !== undefined) {
                        onScrollToElement(tabId, 'heading', h.domIndex);
                      }
                    }}
                    title={L('Im Tab zu dieser Überschrift springen', 'Scroll to this heading in tab')}
                  >
                    <span className={`heading-badge h${h.level}`}>H{h.level}</span>
                    <span>{h.text}</span>
                    <span className="muted">({h.text.length})</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {subTab === 'links' && (
        <section className="card">
          <div className="card-head">
            <span className="label">{L('Links im Detail', 'Links Detail')}</span>
            <div className="row-gap">
              <button
                className={`filter-pill ${groupLinksByUrl ? 'active' : ''}`}
                onClick={() => setGroupLinksByUrl((v) => !v)}
              >
                {groupLinksByUrl
                  ? L('Einzeln zeigen', 'Show individually')
                  : L('Nach URL gruppieren', 'Group by URL')}
              </button>
              <button className="btn-secondary" onClick={copyLinksCsv}>
                {copiedMsg || L('CSV kopieren', 'Copy CSV')}
              </button>
            </div>
          </div>

          <div className="row-gap" style={{ marginBottom: 8 }}>
            <span className="pill plain">
              {onPage.links.uniqueInternal} {L('eindeutige intern', 'unique internal')}
            </span>
            <span className="pill plain">
              {onPage.links.uniqueExternal} {L('eindeutige extern', 'unique external')}
            </span>
            {onPage.links.nofollow > 0 && (
              <span className="pill warn">{onPage.links.nofollow} nofollow</span>
            )}
            {onPage.links.emptyAnchor > 0 && (
              <span className="pill warn">
                {onPage.links.emptyAnchor} {L('ohne Ankertext', 'empty anchor')}
              </span>
            )}
          </div>

          <div className="filter-pills">
            {(
              [
                ['all', `${L('Alle', 'All')} (${onPage.linkItems.length})`],
                ['internal', `${L('Intern', 'Internal')} (${onPage.links.internal})`],
                ['external', `${L('Extern', 'External')} (${onPage.links.external})`],
                ['nofollow', `Nofollow (${onPage.links.nofollow})`],
                ['contact', `Tel/Mail (${onPage.links.tel + onPage.links.mail})`],
                ['issues', L('Auffällig', 'Issues')],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                className={`filter-pill ${linkFilter === key ? 'active' : ''}`}
                onClick={() => setLinkFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="field" style={{ marginTop: 8 }}>
            <input
              value={linkSearch}
              onChange={(e) => setLinkSearch(e.target.value)}
              placeholder={L('Nach Ankertext oder URL filtern…', 'Filter by anchor text or URL…')}
            />
          </div>

          <div className="detail-scroll">
            {filteredLinks.length === 0 ? (
              <p className="muted">
                {L('Keine Links für diesen Filter.', 'No links match this filter.')}
              </p>
            ) : groupLinksByUrl ? (
              groupedLinks.map((g, idx) => (
                <div key={idx} className="item-box">
                  <div className="card-head" style={{ marginBottom: 2 }}>
                    <span className="item-title mono">{g.href}</span>
                    <div className="row-gap">
                      <span className="pill ok">×{g.count}</span>
                      <span className="pill plain">{g.kind}</span>
                    </div>
                  </div>
                  <div className="item-sub">
                    {L('Bereiche:', 'Regions:')}{' '}
                    {Object.entries(g.regions)
                      .map(([reg, cnt]) => `${reg} (${cnt})`)
                      .join(', ')}
                  </div>
                  {g.anchors.size > 0 && (
                    <div className="item-sub">
                      {L('Anker:', 'Anchors:')} {[...g.anchors].slice(0, 4).join(' · ')}
                    </div>
                  )}
                </div>
              ))
            ) : (
              filteredLinks.map((l, idx) => (
                <button
                  key={idx}
                  type="button"
                  className="item-box item-box-btn"
                  disabled={tabId === undefined || l.domIndex === undefined}
                  onClick={() => {
                    if (tabId !== undefined && l.domIndex !== undefined) {
                      onScrollToElement(tabId, 'link', l.domIndex);
                    }
                  }}
                  title={L('Im Tab zu diesem Link springen', 'Scroll to this link in tab')}
                >
                  <div className="card-head" style={{ marginBottom: 2 }}>
                    <span className="item-title">
                      {l.text || (
                        <em className="muted">{L('(kein Ankertext)', '(no anchor text)')}</em>
                      )}
                    </span>
                    <div className="row-gap">
                      <span className="pill plain">{l.region}</span>
                      <span className="pill plain">{l.kind}</span>
                      {l.hidden && <span className="pill plain">{L('versteckt', 'hidden')}</span>}
                      {l.nofollow && <span className="pill warn">nofollow</span>}
                      {l.missingNoopener && (
                        <span className="pill warn">{L('kein noopener', 'no noopener')}</span>
                      )}
                    </div>
                  </div>
                  <div className="item-sub mono">{l.href}</div>
                </button>
              ))
            )}
          </div>
        </section>
      )}

      {subTab === 'images' && (
        <section className="card">
          <div className="card-head">
            <span className="label">
              {L('Bilder', 'Images')} ({onPage.imageSummary.total})
            </span>
          </div>
          <div className="filter-pills">
            {(
              [
                ['all', `${L('Alle', 'All')} (${onPage.images.length})`],
                [
                  'missing_alt',
                  `${L('Alt fehlt/leer', 'Missing/empty alt')} (${onPage.imageSummary.missingAlt + onPage.imageSummary.emptyAlt})`,
                ],
                ['oversized', `${L('Zu groß', 'Oversized')} (${onPage.imageSummary.oversized})`],
                [
                  'missing_dims',
                  `${L('Ohne Maße', 'Missing dims')} (${onPage.imageSummary.missingDimensions})`,
                ],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                className={`filter-pill ${imageFilter === key ? 'active' : ''}`}
                onClick={() => setImageFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="field" style={{ marginTop: 8 }}>
            <input
              value={imageSearch}
              onChange={(e) => setImageSearch(e.target.value)}
              placeholder={L(
                'Nach Dateiname, URL oder Alt-Text filtern…',
                'Filter by filename, URL, or alt text…',
              )}
            />
          </div>

          <div className="detail-scroll" style={{ marginTop: 8 }}>
            {filteredImages.length === 0 ? (
              <p className="muted">
                {L('Keine Bilder für diesen Filter.', 'No images match this filter.')}
              </p>
            ) : (
              filteredImages.map((img, idx) => {
                const altStatus = !img.hasAltAttribute
                  ? { label: L('Alt fehlt', 'No alt'), tone: 'bad' as const }
                  : img.alt.trim() === ''
                    ? { label: L('Alt leer', 'Empty alt'), tone: 'warn' as const }
                    : { label: 'Alt OK', tone: 'ok' as const };
                return (
                  <div key={idx} className="item-box item-box-hover">
                    <div className="card-head card-head-nowrap" style={{ marginBottom: 2 }}>
                      <button
                        type="button"
                        className="image-jump-title mono truncate-title"
                        disabled={tabId === undefined || img.domIndex === undefined}
                        title={L('Im Tab zu diesem Bild springen', 'Scroll to this image in tab')}
                        onClick={() => {
                          if (tabId !== undefined && img.domIndex !== undefined) {
                            onScrollToElement(tabId, 'image', img.domIndex);
                          }
                        }}
                      >
                        {shortFilename(img.src, L('(ohne src)', '(no src)'))}
                      </button>
                      <div className="row-gap row-nowrap">
                        <span className={`pill ${altStatus.tone}`}>{altStatus.label}</span>
                        {img.oversized && <span className="pill warn">Oversized</span>}
                        {img.src && (
                          <button
                            type="button"
                            className={`icon-btn ${copiedImgIdx === idx ? 'copied' : ''}`}
                            aria-label={L('Bild-URL kopieren', 'Copy image URL')}
                            title={
                              copiedImgIdx === idx
                                ? L('Kopiert!', 'Copied!')
                                : L('Bild-URL kopieren', 'Copy image URL')
                            }
                            onClick={() => {
                              void navigator.clipboard.writeText(img.src);
                              setCopiedImgIdx(idx);
                              window.setTimeout(
                                () => setCopiedImgIdx((cur) => (cur === idx ? null : cur)),
                                1500,
                              );
                            }}
                          >
                            {copiedImgIdx === idx ? (
                              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                                <path d="M3.5 8.5L6.5 11.5L12.5 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                              </svg>
                            ) : (
                              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                                <rect x="5.5" y="5.5" width="7.5" height="8.5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
                                <path d="M10.5 5.5V3.5C10.5 2.95 10.05 2.5 9.5 2.5H3.5C2.95 2.5 2.5 2.95 2.5 3.5V10.5C2.5 11.05 2.95 11.5 3.5 11.5H5.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                              </svg>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="image-jump-meta"
                      disabled={tabId === undefined || img.domIndex === undefined}
                      title={L('Im Tab zu diesem Bild springen', 'Scroll to this image in tab')}
                      onClick={() => {
                        if (tabId !== undefined && img.domIndex !== undefined) {
                          onScrollToElement(tabId, 'image', img.domIndex);
                        }
                      }}
                    >
                      <div className="item-sub">
                        Alt:{' '}
                        {img.alt ? (locale === 'de' ? `„${img.alt}“` : `"${img.alt}"`) : '—'}
                      </div>
                      <div className="item-sub mono">
                        {L('Datei', 'File')}: {img.naturalWidth || '?'}×{img.naturalHeight || '?'} px ·{' '}
                        {L('Anzeige', 'Rendered')}: {img.renderedWidth || '?'}×
                        {img.renderedHeight || '?'} px
                        {img.loading ? ` · loading=${img.loading}` : ''}
                      </div>
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </section>
      )}

      {subTab === 'tech' && (
        <>
          <section className="card">
            <div className="card-head">
              <span className="label">Crawler &amp; robots.txt</span>
              <div className="row-gap">
                {robotsReport?.statusCode && (
                  <span className={`pill ${robotsReport.statusCode < 400 ? 'ok' : robotsReport.statusCode < 500 ? 'plain' : 'bad'}`}>
                    HTTP {robotsReport.statusCode}
                  </span>
                )}
                <button
                  type="button"
                  className="btn-secondary btn-xs"
                  disabled={robotsLoading}
                  onClick={() => void runRobotsCheck(true)}
                >
                  {robotsLoading ? L('Prüfe…', 'Checking…') : L('Neu prüfen', 'Re-check')}
                </button>
                {robotsReport && isSafeHttpUrl(robotsReport.robotsUrl) && (
                  <a
                    className="btn-secondary btn-xs"
                    style={{ textDecoration: 'none' }}
                    href={robotsReport.robotsUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {L('Datei ↗', 'File ↗')}
                  </a>
                )}
              </div>
            </div>

            {robotsError && <p className="muted" style={{ color: 'var(--bad-text)' }}>{robotsError}</p>}
            {robotsReport?.fetchError && (
              <p className="muted" style={{ color: 'var(--bad-text)' }}>{robotsReport.fetchError}</p>
            )}
            {robotsLoading && !robotsReport && (
              <p className="muted">
                {L(
                  'Lade robots.txt und prüfe Regeln für aktuellen Pfad…',
                  'Fetching robots.txt and evaluating rules for current path…',
                )}
              </p>
            )}

            {robotsReport && robotsReport.bots.length > 0 && (
              <div className="crawler-groups">
                {(['search', 'ai'] as const).map((grp) => {
                  const list = robotsReport.bots.filter((b) => b.group === grp);
                  return (
                    <div key={grp} style={{ marginTop: grp === 'ai' ? 8 : 2 }}>
                      <div className="kv-key" style={{ marginBottom: 4 }}>
                        {grp === 'search'
                          ? L('Suchmaschinen', 'Search Engines')
                          : L('AI-Crawler (GEO / LLM)', 'AI Crawlers (GEO / LLM)')}
                      </div>
                      <div className="crawler-list">
                        {list.map((b) => (
                          <div key={b.bot} className="crawler-row">
                            <div>
                              <span className="mono" style={{ fontWeight: 600 }}>{b.bot}</span>
                              {b.matchedRule && (
                                <div className="item-sub mono">{b.matchedRule}</div>
                              )}
                            </div>
                            <span className={`pill ${b.allowed ? 'ok' : 'bad'}`}>
                              {b.allowed ? L('Erlaubt', 'Allowed') : L('Blockiert', 'Blocked')}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}

                {robotsReport.sitemaps.length > 0 && (
                  <div style={{ marginTop: 8 }}>
                    <div className="kv-key" style={{ marginBottom: 3 }}>
                      Sitemaps in robots.txt ({robotsReport.sitemaps.length})
                    </div>
                    {robotsReport.sitemaps.map((sm) => (
                      <div key={sm} className="item-sub mono">
                        {isSafeHttpUrl(sm) ? (
                          <a className="item-ext-link" href={sm} target="_blank" rel="noreferrer">
                            {sm} ↗
                          </a>
                        ) : (
                          sm
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <span className="label">
                {L('HTTP-Header & Redirect-Kette', 'HTTP Headers & Redirect Chain')}
              </span>
              {onPage.statusCode ? (
                <span className={`pill ${onPage.statusCode < 300 ? 'ok' : onPage.statusCode < 400 ? 'warn' : 'bad'}`}>
                  HTTP {onPage.statusCode}
                </span>
              ) : (
                tabId !== undefined && (
                  <button
                    type="button"
                    className="btn-secondary btn-xs"
                    onClick={() => onReloadMeasure(tabId)}
                  >
                    {L('Neu laden zum Messen', 'Reload to measure')}
                  </button>
                )
              )}
            </div>

            {onPage.redirectChain.length > 0 && (
              <div style={{ marginBottom: 8 }}>
                <div className="kv-key" style={{ marginBottom: 4 }}>
                  Redirect-Hops ({onPage.redirectChain.length})
                </div>
                {onPage.redirectChain.map((hop, i) => (
                  <div key={i} className="item-box">
                    <div className="card-head" style={{ marginBottom: 2 }}>
                      <span className="pill warn">{hop.statusCode}</span>
                      <span className="item-sub mono" style={{ wordBreak: 'break-all' }}>{hop.url}</span>
                    </div>
                  </div>
                ))}
                <div className="item-box">
                  <div className="card-head" style={{ marginBottom: 0 }}>
                    <span className={`pill ${(onPage.statusCode ?? 200) < 300 ? 'ok' : 'bad'}`}>
                      {onPage.statusCode ?? L('Ziel', 'Final')}
                    </span>
                    <span className="item-sub mono" style={{ wordBreak: 'break-all' }}>{onPage.url}</span>
                  </div>
                </div>
              </div>
            )}

            {onPage.metaRefresh && (
              <div className="item-box" style={{ marginBottom: 8 }}>
                <div className="card-head" style={{ marginBottom: 2 }}>
                  <span className="item-title">Client-Redirect (&lt;meta refresh&gt;)</span>
                  <span className="pill warn">{onPage.metaRefresh.delaySeconds}s</span>
                </div>
                <div className="item-sub mono">
                  {onPage.metaRefresh.targetUrl ?? onPage.metaRefresh.raw}
                </div>
              </div>
            )}

            {!onPage.responseHeaders || onPage.responseHeaders.length === 0 ? (
              <p className="muted">
                {L(
                  'Keine Response-Header für diesen Tab erfasst (Seite wurde vor dem Öffnen des Sidepanels geladen — „Neu laden zum Messen“ erfasst Header & Redirects).',
                  'No response headers captured for this tab (page loaded before Side Panel opened — click "Reload to measure" to capture headers & redirects).',
                )}
              </p>
            ) : (
              <div className="kv-list">
                {onPage.responseHeaders.map((h, i) => (
                  <div key={`${h.name}-${i}`} className="kv-row">
                    <span className="kv-key mono">{h.name}</span>
                    <span className="kv-val mono">{h.value}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <span className="label">
                {L('Strukturierte Daten / JSON-LD', 'Structured Data / JSON-LD')} (
                {onPage.jsonLdBlocks.length})
              </span>
              {isSafeHttpUrl(onPage.url) && (
                <a
                  className="btn-secondary btn-xs"
                  style={{ textDecoration: 'none' }}
                  href={`https://search.google.com/test/rich-results?url=${encodeURIComponent(onPage.url)}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Rich Results
                </a>
              )}
            </div>
            {onPage.jsonLdBlocks.length === 0 ? (
              <p className="muted">
                {L('Kein JSON-LD auf dieser Seite gefunden.', 'No JSON-LD found on this page.')}
              </p>
            ) : (
              onPage.jsonLdBlocks.map((block, idx) => (
                <div key={idx} className="item-box">
                  <div className="card-head" style={{ marginBottom: 2 }}>
                    <span className="item-title">
                      {block.valid
                        ? block.types.join(', ') || L('Unbekannter Typ', 'Unknown type')
                        : L('Fehlerhaftes JSON-LD', 'Invalid JSON-LD')}
                    </span>
                    <button
                      className="btn-secondary"
                      onClick={() =>
                        setOpenJsonLd((prev) => ({ ...prev, [idx]: !prev[idx] }))
                      }
                    >
                      {openJsonLd[idx]
                        ? L('Zuklappen', 'Collapse')
                        : L('JSON ansehen', 'View JSON')}
                    </button>
                  </div>
                  {!block.valid && <div className="item-sub">{block.error}</div>}
                  {openJsonLd[idx] && block.raw !== undefined && (
                    <pre className="checklist-pre" style={{ maxHeight: 180 }}>
                      {JSON.stringify(block.raw, null, 2)}
                    </pre>
                  )}
                </div>
              ))
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <span className="label">
                hreflang ({onPage.hreflangs.length}) &amp; {L('Head-Links', 'Head Links')}
              </span>
            </div>
            {onPage.hreflangs.length === 0 ? (
              <p className="muted">
                {L('Keine hreflang-Tags vorhanden.', 'No hreflang tags found.')}
              </p>
            ) : (
              onPage.hreflangs.map((h, i) => (
                <div key={i} className="item-box">
                  <div className="item-title mono">{h.lang}</div>
                  <div className="item-sub mono">{h.href}</div>
                </div>
              ))
            )}
            {onPage.headLinks.length > 0 && (
              <div style={{ marginTop: 8 }}>
                <div className="kv-key">{L('Weitere <head>-Links', 'Other <head> links')}</div>
                {onPage.headLinks.map((hl, i) => (
                  <div key={i} className="item-sub mono">
                    [{hl.rel}] {hl.href}
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}
