import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEMO_PROJECT,
  evaluateGtmContainer,
  expandQuickAccessTemplate,
  getDemoContext,
  isSafeHttpUrl,
  parseGtmContainer,
  type DependencyProviderResult,
  type Locale,
  type ProjectConfig,
  type RobotsEvaluationReport,
  type UrlContextResponse,
} from '@fw-url-lookup/core';
import {
  formatLocaleMetric,
  makePick,
  resolveLocale,
  type LanguagePreference,
} from '../shared/i18n.js';
import type {
  ActiveTabSnapshot,
  ExtensionSettings,
  StoredGtmContainer,
  WorkerMessage,
  WorkerResponse,
} from '../shared/messages.js';
import {
  deleteStoredGtmContainer,
  loadProjects,
  loadSettings,
  loadStoredGtmContainers,
  sanitizeProjects,
  saveProjects,
  saveSettings,
  saveStoredGtmContainer,
} from '../shared/storage.js';
import { OverviewView } from './OverviewView.js';
import { SimulateView } from './SimulateView.js';

type PanelTab = 'overview' | 'dependencies' | 'simulate' | 'setup';

function sendWorker<T>(msg: WorkerMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, (resp: WorkerResponse<T> | undefined) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!resp) {
        reject(new Error('Keine Antwort vom Background-Worker.'));
        return;
      }
      if (!resp.ok) {
        reject(new Error(resp.error));
        return;
      }
      resolve(resp.data);
    });
  });
}

function providerStatusBadge(
  prov: DependencyProviderResult,
  locale: Locale,
): { label: string; tone: 'ok' | 'warn' | 'bad' | 'plain' } {
  const en = locale === 'en';
  if (prov.status === 'error') return { label: en ? 'Error' : 'Fehler', tone: 'bad' };
  if (prov.status === 'stale') return { label: en ? 'Stale' : 'Veraltet', tone: 'warn' };
  if (prov.status === 'not_configured') {
    return { label: en ? 'Not connected' : 'Nicht verbunden', tone: 'plain' };
  }
  if (prov.status === 'partial') return { label: en ? 'Partial' : 'Teilweise', tone: 'warn' };
  if (prov.providerId === 'gsc') return { label: en ? '28 days' : '28 Tage', tone: 'ok' };
  if (prov.providerId === 'google-ads') {
    return {
      label:
        prov.items.length > 0
          ? en
            ? `${prov.items.length} active`
            : `${prov.items.length} aktiv`
          : en
            ? 'No Ads'
            : 'Keine Ads',
      tone: prov.items.length > 0 ? 'ok' : 'plain',
    };
  }
  if (prov.providerId === 'sitemap') {
    return {
      label:
        prov.items.length > 0
          ? en
            ? 'Listed'
            : 'Gelistet'
          : en
            ? 'Not listed'
            : 'Nicht gelistet',
      tone: prov.items.length > 0 ? 'ok' : 'warn',
    };
  }
  if (prov.providerId === 'gtm') {
    return {
      label:
        prov.sourceMode === 'import'
          ? en
            ? 'Local Import'
            : 'Lokaler Import'
          : en
            ? 'Active'
            : 'Aktiv',
      tone: 'ok',
    };
  }
  return { label: en ? 'Active' : 'Aktiv', tone: 'ok' };
}

export function App() {
  const [activeTab, setActiveTab] = useState<PanelTab>('overview');
  const [snapshot, setSnapshot] = useState<ActiveTabSnapshot>({});
  const [loading, setLoading] = useState<boolean>(true);

  const [projects, setProjects] = useState<ProjectConfig[]>([DEMO_PROJECT]);
  const [settings, setSettings] = useState<ExtensionSettings>({
    backendUrl: '',
    backendToken: '',
    language: 'auto',
  });
  const [storedGtm, setStoredGtm] = useState<Record<string, StoredGtmContainer>>({});
  const [demoPreviewActive, setDemoPreviewActive] = useState<boolean>(false);

  const locale: Locale = useMemo(() => resolveLocale(settings.language), [settings.language]);
  const L = useMemo(() => makePick(locale), [locale]);

  // Setup state
  const [backendStatusMsg, setBackendStatusMsg] = useState<string>('');
  const [allHostsGranted, setAllHostsGranted] = useState<boolean>(false);
  const [dragOver, setDragOver] = useState<boolean>(false);
  const [gtmImportStatus, setGtmImportStatus] = useState<string>('');

  const debounceRef = useRef<number | undefined>(undefined);

  const refreshState = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    try {
      const [snap, loadedProjects, loadedSettings, loadedGtm, hasAll] = await Promise.all([
        sendWorker<ActiveTabSnapshot>({ type: 'GET_ACTIVE_SNAPSHOT', forceRefresh }),
        loadProjects(),
        loadSettings(),
        loadStoredGtmContainers(),
        chrome.permissions.contains({ origins: ['https://*/*', 'http://*/*'] }),
      ]);
      setSnapshot(snap);
      setProjects(loadedProjects);
      setSettings(loadedSettings);
      setStoredGtm(loadedGtm);
      setAllHostsGranted(hasAll);
    } catch (err) {
      setSnapshot({
        error: err instanceof Error ? err.message : 'Fehler beim Laden der Tab-Daten.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    let port: chrome.runtime.Port | undefined;

    const scheduleRefresh = (targetTabId?: number) => {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = window.setTimeout(() => {
        if (!disposed) void refreshState(false);
      }, targetTabId ? 150 : 200);
    };

    const connectPort = () => {
      if (disposed) return;
      port = chrome.runtime.connect({ name: 'fw-url-lookup-sidepanel' });
      port.onMessage.addListener((msg: { type?: string; tabId?: number }) => {
        if (msg.type === 'TAB_UPDATED') scheduleRefresh(msg.tabId);
      });
      port.onDisconnect.addListener(() => {
        if (!disposed) {
          window.setTimeout(connectPort, 300);
        }
      });
    };

    connectPort();
    void refreshState();

    // Direct listeners inside the open Side Panel survive Service Worker hibernation.
    const onTabUpdated = (tabId: number, changeInfo: chrome.tabs.TabChangeInfo) => {
      if (changeInfo.status === 'complete' || changeInfo.url) {
        scheduleRefresh(tabId);
      }
    };
    const onTabActivated = (activeInfo: chrome.tabs.TabActiveInfo) => {
      scheduleRefresh(activeInfo.tabId);
    };
    const onNavCommitted = (details: chrome.webNavigation.WebNavigationFramedCallbackDetails) => {
      if (details.frameId === 0) scheduleRefresh(details.tabId);
    };
    const onHistoryUpdated = (details: chrome.webNavigation.WebNavigationTransitionCallbackDetails) => {
      if (details.frameId === 0) scheduleRefresh(details.tabId);
    };

    chrome.tabs.onUpdated.addListener(onTabUpdated);
    chrome.tabs.onActivated.addListener(onTabActivated);
    chrome.webNavigation.onCompleted.addListener(onNavCommitted);
    chrome.webNavigation.onHistoryStateUpdated.addListener(onHistoryUpdated);

    return () => {
      disposed = true;
      window.clearTimeout(debounceRef.current);
      chrome.tabs.onUpdated.removeListener(onTabUpdated);
      chrome.tabs.onActivated.removeListener(onTabActivated);
      chrome.webNavigation.onCompleted.removeListener(onNavCommitted);
      chrome.webNavigation.onHistoryStateUpdated.removeListener(onHistoryUpdated);
      port?.disconnect();
    };
  }, [refreshState]);

  const demoSnapshot = useMemo<ActiveTabSnapshot | undefined>(() => {
    if (!demoPreviewActive) return undefined;
    const demoUrl = 'https://website.example/service/';
    return {
      url: demoUrl,
      matchedLiveUrl: demoUrl,
      project: DEMO_PROJECT,
      isStaging: false,
      backendContext: getDemoContext(demoUrl, locale),
    };
  }, [demoPreviewActive, locale]);

  const effectiveSnapshot = demoSnapshot ?? snapshot;

  const activeNormalizedHost = useMemo(() => {
    const raw = effectiveSnapshot.matchedLiveUrl ?? effectiveSnapshot.url;
    if (!raw || !isSafeHttpUrl(raw)) return undefined;
    try {
      return new URL(raw).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      return undefined;
    }
  }, [effectiveSnapshot.matchedLiveUrl, effectiveSnapshot.url]);

  const gtmScopeKey = effectiveSnapshot.project?.id
    ? effectiveSnapshot.project.id
    : activeNormalizedHost
      ? `host:${activeNormalizedHost}`
      : undefined;

  const activeLocalGtm = gtmScopeKey ? storedGtm[gtmScopeKey] : undefined;

  const activeProviders: DependencyProviderResult[] = useMemo(() => {
    const base = effectiveSnapshot.backendContext?.providers ?? [];
    const effectiveUrl = effectiveSnapshot.matchedLiveUrl ?? effectiveSnapshot.url;
    if (!effectiveUrl || !isSafeHttpUrl(effectiveUrl)) return base;

    const hasBackendGtm = base.some((p) => p.providerId === 'gtm' && p.status === 'ok');
    const backendGtmJson = effectiveSnapshot.backendContext?.gtmContainerJson;
    if (!hasBackendGtm && (backendGtmJson || activeLocalGtm)) {
      try {
        const rawGtm = backendGtmJson ?? activeLocalGtm!.rawJson;
        const parsed = parseGtmContainer(rawGtm);
        const evaluated = evaluateGtmContainer(
          parsed,
          effectiveUrl,
          backendGtmJson ? 'api' : 'import',
          backendGtmJson ? new Date().toISOString() : activeLocalGtm!.uploadedAt,
          locale,
        );
        return [...base.filter((p) => p.providerId !== 'gtm'), evaluated];
      } catch {
        return base;
      }
    }
    return base;
  }, [
    effectiveSnapshot.backendContext,
    effectiveSnapshot.matchedLiveUrl,
    effectiveSnapshot.url,
    activeLocalGtm,
    locale,
  ]);

  const handleLookupTargetUrl = useCallback(async (url: string) => {
    return sendWorker<UrlContextResponse | null>({ type: 'LOOKUP_TARGET_URL', url });
  }, []);

  const handleCheckRobotsTxt = useCallback(
    async (url: string, forceRefresh = false) => {
      return sendWorker<RobotsEvaluationReport>({
        type: 'CHECK_ROBOTS_TXT',
        url,
        forceRefresh,
        locale,
      });
    },
    [locale],
  );

  const handleLanguageChange = async (language: LanguagePreference) => {
    const next = { ...settings, language };
    setSettings(next);
    await saveSettings(next);
  };

  const handleRequestHostPermission = async () => {
    if (!snapshot.url || !isSafeHttpUrl(snapshot.url)) return;
    const origin = new URL(snapshot.url).origin;
    const granted = await chrome.permissions.request({ origins: [`${origin}/*`] });
    if (granted) void refreshState();
  };

  const handleToggleAllHosts = async () => {
    if (allHostsGranted) {
      await chrome.permissions.remove({ origins: ['https://*/*', 'http://*/*'] });
      setAllHostsGranted(false);
    } else {
      const granted = await chrome.permissions.request({ origins: ['https://*/*', 'http://*/*'] });
      setAllHostsGranted(granted);
      if (granted) void refreshState();
    }
  };

  const handleGtmFile = async (file: File) => {
    try {
      if (!gtmScopeKey) {
        setGtmImportStatus(
          L(
            'Öffne zuerst eine HTTP(S)-Seite, um einen GTM-Container zuzuordnen.',
            'Open an HTTP(S) page first to assign a GTM container.',
          ),
        );
        return;
      }
      const text = await file.text();
      const rawJson = JSON.parse(text) as unknown;
      const parsed = parseGtmContainer(rawJson);
      await saveStoredGtmContainer(gtmScopeKey, {
        projectId: gtmScopeKey,
        containerId: parsed.containerId,
        versionName: parsed.versionName,
        uploadedAt: new Date().toISOString(),
        rawJson,
      });
      setGtmImportStatus(
        L(
          `Importiert für ${effectiveSnapshot.project?.name ?? activeNormalizedHost}: ${parsed.containerId} (Version ${parsed.versionName})`,
          `Imported for ${effectiveSnapshot.project?.name ?? activeNormalizedHost}: ${parsed.containerId} (Version ${parsed.versionName})`,
        ),
      );
      void refreshState();
    } catch (err) {
      setGtmImportStatus(
        err instanceof Error
          ? err.message
          : L(
              'Datei konnte nicht als GTM-JSON gelesen werden.',
              'Could not parse file as GTM JSON.',
            ),
      );
    }
  };

  const handleSaveAndTestBackend = async () => {
    setBackendStatusMsg(L('Prüfe Verbindung…', 'Testing connection…'));
    try {
      if (settings.backendUrl) {
        const origin = new URL(settings.backendUrl).origin;
        const okPerm = await chrome.permissions.request({ origins: [`${origin}/*`] });
        if (!okPerm) {
          setBackendStatusMsg(
            L(
              'Host-Berechtigung für Backend-URL verweigert.',
              'Host permission for backend URL denied.',
            ),
          );
          return;
        }
      }
      await saveSettings(settings);
      if (!settings.backendUrl) {
        setBackendStatusMsg(
          L(
            'Backend-URL geleert (nur lokal/Demo aktiv).',
            'Backend URL cleared (local/demo only).',
          ),
        );
        return;
      }
      const res = await sendWorker<{ projectCount: number }>({
        type: 'TEST_BACKEND',
        backendUrl: settings.backendUrl,
        backendToken: settings.backendToken,
      });
      const synced = await sendWorker<ProjectConfig[]>({ type: 'SYNC_PROJECTS_FROM_BACKEND' });
      setProjects(synced);
      setBackendStatusMsg(
        L(
          `Verbunden: ${synced.length || res.projectCount} Projekt(e) geladen.`,
          `Connected: ${synced.length || res.projectCount} project(s) loaded.`,
        ),
      );
      void refreshState(true);
    } catch (err) {
      setBackendStatusMsg(
        err instanceof Error ? err.message : L('Verbindung fehlgeschlagen.', 'Connection failed.'),
      );
    }
  };

  const handleSyncProjects = async () => {
    setBackendStatusMsg(L('Synchronisiere Projekte…', 'Syncing projects…'));
    try {
      const synced = await sendWorker<ProjectConfig[]>({ type: 'SYNC_PROJECTS_FROM_BACKEND' });
      setProjects(synced);
      setBackendStatusMsg(
        L(
          `${synced.length} Projekt(e) lokal gespeichert.`,
          `${synced.length} project(s) saved locally.`,
        ),
      );
      void refreshState(true);
    } catch (err) {
      setBackendStatusMsg(
        err instanceof Error ? err.message : L('Sync fehlgeschlagen.', 'Sync failed.'),
      );
    }
  };

  const handleExportProjects = () => {
    const clean = projects.map((p) => ({ ...p }));
    const blob = new Blob([JSON.stringify(clean, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'fw-url-lookup-projects.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const displayUrl = effectiveSnapshot.url ?? '';
  let displayHost = '';
  let displayPath = '—';
  if (isSafeHttpUrl(displayUrl)) {
    const u = new URL(displayUrl);
    displayHost = u.hostname;
    displayPath = `${u.pathname}${u.search}`;
  }

  const onPage = snapshot.onPage;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand-row">
          <span className="brand">FW URL Lookup</span>
          <span className="domain-tag" title={displayHost}>
            {effectiveSnapshot.project
              ? effectiveSnapshot.project.name
              : displayHost || L('Kein Tab', 'No tab')}
          </span>
        </div>
        <div className="url-path">{displayPath}</div>

        {demoPreviewActive && (
          <div className="staging-note" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span>
              {L('Demo-Modus aktiv (website.example/service/)', 'Demo mode active (website.example/service/)')}
            </span>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: '2px 7px', fontSize: 11 }}
              onClick={() => setDemoPreviewActive(false)}
            >
              {L('Beenden', 'Exit')}
            </button>
          </div>
        )}

        {effectiveSnapshot.isStaging && effectiveSnapshot.matchedLiveUrl && (
          <div className="staging-note">
            {L('Staging-Mapping aktiv → Live-Ziel:', 'Staging mapping active → Live target:')}{' '}
            <span className="mono">{effectiveSnapshot.matchedLiveUrl}</span>
          </div>
        )}

        <nav className="tabs" role="tablist" aria-label={L('Bereiche', 'Sections')}>
          <button
            className="tab-btn"
            role="tab"
            aria-selected={activeTab === 'overview'}
            onClick={() => setActiveTab('overview')}
          >
            Overview
          </button>
          <button
            className="tab-btn"
            role="tab"
            aria-selected={activeTab === 'dependencies'}
            onClick={() => setActiveTab('dependencies')}
          >
            {L('Kontext', 'Context')} (
            {activeProviders.reduce(
              (acc, p) => acc + p.items.filter((item) => item.kind !== 'metric').length,
              0,
            )}
            )
          </button>
          <button
            className="tab-btn"
            role="tab"
            aria-selected={activeTab === 'simulate'}
            onClick={() => setActiveTab('simulate')}
          >
            {L('Umzug', 'Move')}
          </button>
          <button
            className="tab-btn"
            role="tab"
            aria-selected={activeTab === 'setup'}
            onClick={() => setActiveTab('setup')}
          >
            Setup
          </button>
        </nav>
      </header>

      <main className="content">
        {loading && <div className="card muted">{L('Lese Tab-Daten…', 'Reading tab data…')}</div>}

        {snapshot.isRestrictedPage && (
          <div className="card">
            <div className="label">{L('Systemseite', 'System page')}</div>
            <p className="muted">
              {L(
                'Interne Browser-Seiten werden nicht ausgelesen. Öffne eine HTTP(S)-Seite oder starte die Demo über Setup.',
                'Internal browser pages cannot be inspected. Open an HTTP(S) page or launch the Demo in Setup.',
              )}
            </p>
          </div>
        )}

        {snapshot.permissionMissing && (
          <div className="card">
            <div className="card-head">
              <span className="label">{L('On-Page-Freigabe', 'On-Page Permission')}</span>
              <span className="pill plain">On-Demand</span>
            </div>
            <p className="muted">
              {L(
                'FW URL Lookup liest fremde Domains standardmäßig nicht im Hintergrund mit. Für diese Seite einmalig freigeben oder in Setup für alle Domains aktivieren.',
                'FW URL Lookup does not read pages without permission. Grant access for this domain once or enable all sites in Setup.',
              )}
            </p>
            <div className="row-gap">
              <button className="btn" onClick={() => void handleRequestHostPermission()}>
                {L('Diese Domain freigeben', 'Allow this domain')}
              </button>
              <button className="btn-secondary" onClick={() => void refreshState()}>
                {L('Erneut prüfen', 'Retry')}
              </button>
            </div>
          </div>
        )}

        {snapshot.error && (
          <div className="card">
            <div className="card-head">
              <span className="label">{L('Hinweis', 'Notice')}</span>
              <span className="pill bad">{L('Fehler', 'Error')}</span>
            </div>
            <p className="muted">{snapshot.error}</p>
          </div>
        )}

        {activeTab === 'overview' && onPage && (
          <OverviewView
            locale={locale}
            onPage={onPage}
            tabId={snapshot.tabId}
            project={snapshot.project}
            isStaging={snapshot.isStaging}
            onReloadMeasure={(id) =>
              void sendWorker({ type: 'RELOAD_AND_MEASURE', tabId: id })
            }
            onScrollToElement={(id, kind, domIndex) =>
              void sendWorker({ type: 'SCROLL_TO_ELEMENT', tabId: id, kind, domIndex })
            }
            onCheckRobotsTxt={handleCheckRobotsTxt}
          />
        )}

        {activeTab === 'dependencies' && (
          <>
            {effectiveSnapshot.backendError && (
              <div className="card">
                <div className="card-head">
                  <span className="label">{L('Backend-Status', 'Backend Status')}</span>
                  <span className="pill bad">{effectiveSnapshot.backendError.kind}</span>
                </div>
                <p className="muted">{effectiveSnapshot.backendError.message}</p>
              </div>
            )}

            {effectiveSnapshot.project && effectiveSnapshot.project.quickLinks.length > 0 && displayUrl && isSafeHttpUrl(displayUrl) && (
              <div className="card quick-links-card">
                <div className="card-head" style={{ marginBottom: 6 }}>
                  <span className="label">{L('Direktzugriff', 'Quick Access')}</span>
                  <span className="muted">{effectiveSnapshot.project.name}</span>
                </div>
                <div className="row-gap">
                  {effectiveSnapshot.project.quickLinks.map((ql) => {
                    const targetUrl = expandQuickAccessTemplate(
                      ql.urlTemplate,
                      effectiveSnapshot.matchedLiveUrl ?? displayUrl,
                    );
                    if (!isSafeHttpUrl(targetUrl)) return null;
                    return (
                      <a
                        key={ql.id}
                        className="btn-secondary quick-link-btn"
                        href={targetUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {ql.label} ↗
                      </a>
                    );
                  })}
                </div>
              </div>
            )}

            {!effectiveSnapshot.project && !activeLocalGtm && (
              <div className="card">
                <div className="label">{L('Kein Projekt hinterlegt', 'No project configured')}</div>
                <p className="muted">
                  {L(
                    `Für ${displayHost || 'diese Domain'} liegt kein Projekt vor. Es wurden keine Daten an ein Backend gesendet. Du kannst unten lokal eine GTM-Container-JSON testen oder unter Setup ein Backend verbinden.`,
                    `No project matches ${displayHost || 'this domain'}. Zero requests were sent to any backend. You can drop a local GTM container JSON below or connect a backend in Setup.`,
                  )}
                </p>
              </div>
            )}

            {activeProviders.map((prov) => {
              const badge = providerStatusBadge(prov, locale);
              return (
                <section key={prov.providerId} className="card">
                  <div className="card-head">
                    <span className="label">{prov.label}</span>
                    <span className={`pill ${badge.tone}`}>{badge.label}</span>
                  </div>
                  {prov.metrics && prov.metrics.length > 0 && (
                    <div className="row-gap" style={{ marginBottom: 8 }}>
                      {prov.metrics.map((m) => (
                        <span key={m.key} className="pill plain">
                          {m.label}: {formatLocaleMetric(m.value, locale, m.unit)}
                        </span>
                      ))}
                    </div>
                  )}
                  {typeof prov.globalCount === 'number' && (
                    <div className="muted" style={{ marginBottom: 6 }}>
                      {L(
                        `+${prov.globalCount} globale „All Pages“-Tags im Container`,
                        `+${prov.globalCount} global "All Pages" tags in container`,
                      )}
                    </div>
                  )}
                  {prov.items.length === 0 ? (
                    <p className="muted">
                      {L(
                        'Keine spezifischen Verweise für diese URL gefunden.',
                        'No specific references found for this URL.',
                      )}
                    </p>
                  ) : (
                    prov.items.map((item) => (
                      <div key={item.id} className="item-box">
                        <div className="item-row-top">
                          <div className="item-title">{item.title}</div>
                          {isSafeHttpUrl(item.deepLinkUrl) && (
                            <a
                              className="item-ext-link"
                              href={item.deepLinkUrl}
                              target="_blank"
                              rel="noreferrer"
                              title={item.deepLinkUrl}
                            >
                              {L('Öffnen ↗', 'Open ↗')}
                            </a>
                          )}
                        </div>
                        {item.subtitle && <div className="item-sub">{item.subtitle}</div>}
                        {item.unevaluated && item.unevaluated.length > 0 && (
                          <div className="item-sub">
                            {L('Offen', 'Check')}: {item.unevaluated.join(' · ')}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                  {prov.coverage.gaps && prov.coverage.gaps.length > 0 && (
                    <details className="coverage-details">
                      <summary>{L('Datenabdeckung', 'Data coverage')}</summary>
                      <div className="muted" style={{ marginTop: 4 }}>
                        {prov.coverage.gaps.join(' · ')}
                      </div>
                    </details>
                  )}
                </section>
              );
            })}

            <details className="card gtm-import-details" open={Boolean(activeLocalGtm)}>
              <summary className="card-head" style={{ cursor: 'pointer', marginBottom: 0 }}>
                <span className="label">
                  {L('Lokaler GTM-Container-Import', 'Local GTM Container Import')}
                </span>
                {activeLocalGtm ? (
                  <span className="pill ok">{activeLocalGtm.containerId}</span>
                ) : (
                  <span className="pill plain">Optional</span>
                )}
              </summary>
              <div style={{ marginTop: 8 }}>
                <div
                  className={`dropzone ${dragOver ? 'active' : ''}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    const f = e.dataTransfer.files[0];
                    if (f) void handleGtmFile(f);
                  }}
                >
                  <div>
                    {L(
                      'GTM-Export-JSON hierher ziehen oder auswählen',
                      'Drag & drop exported GTM JSON here or select a file',
                    )}
                  </div>
                  <input
                    type="file"
                    accept="application/json,.json"
                    style={{ marginTop: 6 }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleGtmFile(f);
                    }}
                  />
                </div>
                {gtmImportStatus && <p className="muted" style={{ marginTop: 6 }}>{gtmImportStatus}</p>}
                {activeLocalGtm && (
                  <div className="row-gap" style={{ marginTop: 6 }}>
                    <button
                      className="btn-secondary"
                      onClick={() =>
                        void deleteStoredGtmContainer(activeLocalGtm.projectId).then(() =>
                          refreshState(),
                        )
                      }
                    >
                      {L('Lokalen GTM-Import entfernen', 'Remove local GTM import')}
                    </button>
                  </div>
                )}
              </div>
            </details>
          </>
        )}

        {activeTab === 'simulate' && (
          <SimulateView
            locale={locale}
            oldUrl={effectiveSnapshot.matchedLiveUrl ?? effectiveSnapshot.url}
            project={effectiveSnapshot.project}
            onPage={demoPreviewActive ? undefined : onPage}
            activeProviders={activeProviders}
            gtmJson={effectiveSnapshot.backendContext?.gtmContainerJson ?? activeLocalGtm?.rawJson}
            gtmSourceMode={effectiveSnapshot.backendContext?.gtmContainerJson ? 'api' : 'import'}
            onLookupTargetUrl={handleLookupTargetUrl}
          />
        )}

        {activeTab === 'setup' && (
          <>
            <section className="card">
              <div className="card-head">
                <span className="label">{L('Sprache / Language', 'Language / Sprache')}</span>
                <span className="pill plain">{locale.toUpperCase()}</span>
              </div>
              <div className="filter-pills">
                {(['auto', 'de', 'en'] as const).map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    className={`filter-pill ${settings.language === opt ? 'active' : ''}`}
                    onClick={() => void handleLanguageChange(opt)}
                  >
                    {opt === 'auto'
                      ? L('Auto (Browser)', 'Auto (Browser)')
                      : opt === 'de'
                        ? 'Deutsch'
                        : 'English'}
                  </button>
                ))}
              </div>
            </section>
            {snapshot.project && snapshot.project.quickLinks.length > 0 && (
              <section className="card">
                <div className="card-head">
                  <span className="label">Quick Access · {snapshot.project.name}</span>
                </div>
                <div className="row-gap">
                  {snapshot.project.quickLinks.map((ql) => {
                    const target = expandQuickAccessTemplate(
                      ql.urlTemplate,
                      snapshot.matchedLiveUrl ?? displayUrl,
                    );
                    if (!target) return null;
                    return (
                      <a
                        key={ql.id}
                        className="btn-secondary"
                        style={{ textDecoration: 'none' }}
                        href={target}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {ql.label}
                      </a>
                    );
                  })}
                </div>
              </section>
            )}

            <section className="card">
              <div className="card-head">
                <span className="label">{L('On-Page-Berechtigung', 'On-Page Permission')}</span>
                <span className={`pill ${allHostsGranted ? 'ok' : 'plain'}`}>
                  {allHostsGranted
                    ? L('Alle Seiten aktiv', 'All sites active')
                    : L('Nur freigegebene', 'Granted only')}
                </span>
              </div>
              <p className="muted">
                {L(
                  'Auch bei Freigabe für alle Domains arbeitet FW URL Lookup nur dann, wenn dieses Side Panel geöffnet ist.',
                  'Even with all-sites access enabled, FW URL Lookup only runs while this Side Panel is open.',
                )}
              </p>
              <button className="btn-secondary" onClick={() => void handleToggleAllHosts()}>
                {allHostsGranted
                  ? L('All-Sites-Freigabe widerrufen', 'Revoke all-sites access')
                  : L(
                      'Automatische On-Page-Inspektion für alle Sites aktivieren',
                      'Enable automatic on-page inspection for all sites',
                    )}
              </button>
            </section>

            <section className="card">
              <div className="card-head">
                <span className="label">
                  {L('Optionales Backend (HTTP-API)', 'Optional Backend (HTTP API)')}
                </span>
              </div>
              <div className="field">
                <label htmlFor="be-url">{L('Backend Base-URL', 'Backend base URL')}</label>
                <input
                  id="be-url"
                  value={settings.backendUrl}
                  onChange={(e) => setSettings({ ...settings, backendUrl: e.target.value })}
                  placeholder="https://api.example.com"
                />
              </div>
              <div className="field">
                <label htmlFor="be-token">
                  {L(
                    'Read-Only Bearer-Token (lokal im Browser)',
                    'Read-only bearer token (stored locally in browser)',
                  )}
                </label>
                <input
                  id="be-token"
                  type="password"
                  value={settings.backendToken}
                  onChange={(e) => setSettings({ ...settings, backendToken: e.target.value })}
                  placeholder={L('Bearer-Token einfügen', 'Paste bearer token')}
                />
              </div>
              <div className="row-gap">
                <button className="btn" onClick={() => void handleSaveAndTestBackend()}>
                  {L('Speichern & testen', 'Save & test')}
                </button>
                <button className="btn-secondary" onClick={() => void handleSyncProjects()}>
                  {L('Projekte laden', 'Load projects')}
                </button>
              </div>
              {backendStatusMsg && (
                <p className="muted" style={{ marginTop: 6 }}>
                  {backendStatusMsg}
                </p>
              )}
            </section>

            <section className="card">
              <div className="card-head">
                <span className="label">
                  {L('Demo ohne Backend testen', 'Try demo without backend')}
                </span>
                {demoPreviewActive && <span className="pill ok">{L('Aktiv', 'Active')}</span>}
              </div>
              <p className="muted">
                {L(
                  <>
                    Lädt synthetische Daten für <span className="mono">website.example/service/</span>{' '}
                    (GSC, Ads, GTM &amp; Sitemap), um Kontext und Umzugssimulation (
                    <span className="mono">/service/ → /werkstatt/</span>) direkt auszuprobieren.
                  </>,
                  <>
                    Loads synthetic data for <span className="mono">website.example/service/</span>{' '}
                    (GSC, Ads, GTM &amp; Sitemap) so you can try Context and URL move simulation (
                    <span className="mono">/service/ → /werkstatt/</span>) immediately.
                  </>,
                )}
              </p>
              <div className="row-gap">
                <button
                  className="btn"
                  onClick={() => {
                    setDemoPreviewActive(true);
                    setActiveTab('simulate');
                  }}
                >
                  {L('Demo starten (Umzug testen)', 'Start demo (test URL move)')}
                </button>
                {demoPreviewActive && (
                  <button
                    className="btn-secondary"
                    onClick={() => setDemoPreviewActive(false)}
                  >
                    {L('Demo beenden', 'Exit demo')}
                  </button>
                )}
              </div>
            </section>

            <section className="card">
              <div className="card-head">
                <span className="label">
                  {L(`Projekte (${projects.length})`, `Projects (${projects.length})`)}
                </span>
              </div>
              <div className="row-gap">
                <button className="btn-secondary" onClick={handleExportProjects}>
                  {L(
                    'Projekte als JSON exportieren (ohne Token)',
                    'Export projects as JSON (without token)',
                  )}
                </button>
                <label className="btn-secondary" style={{ display: 'inline-block' }}>
                  {L('JSON importieren', 'Import JSON')}
                  <input
                    type="file"
                    accept="application/json,.json"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      void f.text().then(async (txt) => {
                        const cleaned = sanitizeProjects(JSON.parse(txt));
                        if (cleaned.length > 0) {
                          await saveProjects(cleaned);
                          setProjects(cleaned);
                        }
                      });
                    }}
                  />
                </label>
              </div>
            </section>

            <footer className="muted" style={{ textAlign: 'center', padding: '4px 0 8px' }}>
              FW URL Lookup v0.1.1 ·{' '}
              <a
                className="item-ext-link"
                href="https://matthiashuber.com/"
                target="_blank"
                rel="noreferrer"
              >
                Matthias Huber
              </a>
              {' · '}
              <a
                className="item-ext-link"
                href="https://flipworks.de/"
                target="_blank"
                rel="noreferrer"
              >
                flipworks
              </a>
            </footer>
          </>
        )}
      </main>
    </div>
  );
}
