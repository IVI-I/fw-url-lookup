import {
  DEMO_PROJECT,
  evaluateRobotsTxt,
  getDemoContext,
  isSafeHttpUrl,
  resolveUrlToProject,
  type Locale,
  type OnPageReport,
  type ProjectConfig,
  type RedirectHop,
  type RobotsEvaluationReport,
  type UrlContextResponse,
} from '@fw-url-lookup/core';
import type {
  ActiveTabSnapshot,
  TabNavigationRecord,
  WorkerMessage,
  WorkerResponse,
} from '../shared/messages.js';
import { resolveLocale } from '../shared/i18n.js';
import { loadProjects, loadSettings, sanitizeProjects, saveProjects } from '../shared/storage.js';

async function getCurrentLocale(): Promise<Locale> {
  const settings = await loadSettings();
  return resolveLocale(settings.language);
}

const NAV_STORAGE_PREFIX = 'nav_tab_';
const CONTEXT_CACHE_PREFIX = 'ctx_cache_';
const GTM_CACHE_PREFIX = 'gtm_cache_';
const PANEL_ACTIVE_KEY = 'fw_panel_active';
const CONTEXT_TTL_MS = 5 * 60 * 1000;
const MAX_CACHED_CONTEXTS = 20;

/** Active Side Panel ports. Mirrored in chrome.storage.session across SW restarts. */
const activePanelPorts = new Set<chrome.runtime.Port>();

async function isPanelActive(): Promise<boolean> {
  if (activePanelPorts.size > 0) return true;
  const res = await chrome.storage.session.get(PANEL_ACTIVE_KEY);
  return Boolean(res[PANEL_ACTIVE_KEY]);
}

function navKey(tabId: number): string {
  return `${NAV_STORAGE_PREFIX}${tabId}`;
}

async function getNavRecord(tabId: number): Promise<TabNavigationRecord | undefined> {
  const res = await chrome.storage.session.get(navKey(tabId));
  return res[navKey(tabId)] as TabNavigationRecord | undefined;
}

async function setNavRecord(tabId: number, record: TabNavigationRecord): Promise<void> {
  await chrome.storage.session.set({ [navKey(tabId)]: record });
}

async function clearNavRecord(tabId: number): Promise<void> {
  await chrome.storage.session.remove(navKey(tabId));
}

function notifyPanelsTabUpdated(tabId: number): void {
  for (const port of activePanelPorts) {
    try {
      port.postMessage({ type: 'TAB_UPDATED', tabId });
    } catch {
      activePanelPorts.delete(port);
    }
  }
}

// --- Synchronously registered MV3 top-level listeners ---

chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'fw-url-lookup-sidepanel') return;
  activePanelPorts.add(port);
  void chrome.storage.session.set({ [PANEL_ACTIVE_KEY]: true });
  port.onDisconnect.addListener(() => {
    activePanelPorts.delete(port);
    if (activePanelPorts.size === 0) {
      void chrome.storage.session.set({ [PANEL_ACTIVE_KEY]: false });
    }
  });
});

chrome.webRequest.onBeforeRedirect.addListener(
  (details) => {
    if (details.tabId < 0 || details.type !== 'main_frame') return;
    void (async () => {
      if (!(await isPanelActive())) return;
      const existing = await getNavRecord(details.tabId);
      const chain: RedirectHop[] = existing?.observationState === 'observed'
        ? [...existing.redirectChain]
        : [];
      chain.push({ url: details.url, statusCode: details.statusCode });
      await setNavRecord(details.tabId, {
        url: details.redirectUrl,
        observationState: 'observed',
        statusCode: details.statusCode,
        redirectChain: chain,
        updatedAt: new Date().toISOString(),
      });
    })();
  },
  { urls: ['http://*/*', 'https://*/*'], types: ['main_frame'] },
);

function extractTechHintsFromHeaders(
  headers?: chrome.webRequest.HttpHeader[],
): string[] {
  if (!headers || headers.length === 0) return [];
  const cmsOrFramework = new Set<string>();
  const infra = new Set<string>();

  for (const h of headers) {
    const name = h.name.toLowerCase();
    const val = (h.value ?? '').trim();
    if (!val) continue;

    if (name === 'x-powered-by') {
      if (/pimcore/i.test(val)) cmsOrFramework.add('Pimcore');
      else if (/craft/i.test(val)) cmsOrFramework.add('Craft CMS');
      else if (/next\.js/i.test(val)) cmsOrFramework.add('Next.js');
      else if (/nuxt/i.test(val)) cmsOrFramework.add('Nuxt');
      else if (/express/i.test(val)) cmsOrFramework.add('Express');
      else if (/asp\.net/i.test(val)) cmsOrFramework.add('ASP.NET');
      else if (/php/i.test(val)) infra.add(val.split(' ')[0].slice(0, 20));
      else if (/plesk/i.test(val)) infra.add('Plesk');
      else if (val.length <= 32) cmsOrFramework.add(val);
    } else if (name === 'x-generator') {
      cmsOrFramework.add(val.slice(0, 40));
    } else if (name === 'x-drupal-cache' || name === 'x-drupal-dynamic-cache') {
      cmsOrFramework.add('Drupal');
    } else if (name === 'x-pimcore-output-cache-tag' || name === 'x-pimcore-cache-tags') {
      cmsOrFramework.add('Pimcore');
    } else if (name === 'x-shopware-cache-id' || name === 'sw-context-token') {
      cmsOrFramework.add('Shopware');
    } else if (name === 'x-shopify-stage') {
      cmsOrFramework.add('Shopify');
    } else if (name === 'x-wix-request-id') {
      cmsOrFramework.add('Wix');
    } else if (name === 'x-squarespace-renderer') {
      cmsOrFramework.add('Squarespace');
    } else if (name === 'x-contao-cache') {
      cmsOrFramework.add('Contao');
    } else if (name === 'x-magento-cache-debug' || name === 'x-magento-tags') {
      cmsOrFramework.add('Magento');
    } else if (name === 'cf-ray') {
      infra.add('Cloudflare');
    } else if (name === 'x-vercel-id') {
      infra.add('Vercel');
    } else if (name === 'x-nf-request-id') {
      infra.add('Netlify');
    } else if (name === 'server') {
      if (/cloudflare/i.test(val)) infra.add('Cloudflare');
      else if (/litespeed/i.test(val)) infra.add('LiteSpeed');
      else if (/nginx/i.test(val)) infra.add('nginx');
      else if (/apache/i.test(val)) infra.add('Apache');
      else if (/caddy/i.test(val)) infra.add('Caddy');
      else if (/vercel/i.test(val)) infra.add('Vercel');
      else if (/netlify/i.test(val)) infra.add('Netlify');
      else if (/shopify/i.test(val)) cmsOrFramework.add('Shopify');
    }
  }

  return [...cmsOrFramework, ...infra];
}

function mergeTechStacks(domStack: string[], headerHints?: string[]): string[] {
  if (!headerHints || headerHints.length === 0) return domStack;
  const merged = [...domStack];
  for (const hint of headerHints) {
    const lower = hint.toLowerCase();
    const exists = merged.some(
      (item) => item.toLowerCase().startsWith(lower) || lower.startsWith(item.toLowerCase()),
    );
    if (!exists) merged.push(hint);
  }
  return merged;
}

const INSPECTABLE_HEADERS = new Set([
  'content-type',
  'content-encoding',
  'cache-control',
  'expires',
  'age',
  'etag',
  'vary',
  'location',
  'link',
  'server',
  'x-powered-by',
  'x-generator',
  'x-robots-tag',
  'strict-transport-security',
  'x-frame-options',
  'x-content-type-options',
  'referrer-policy',
  'x-cache',
  'cf-cache-status',
  'cf-ray',
  'via',
  'x-drupal-cache',
  'x-drupal-dynamic-cache',
  'x-contao-cache',
  'x-shopware-cache-id',
  'x-pimcore-output-cache-tag',
  'x-vercel-cache',
  'x-vercel-id',
  'x-nf-request-id',
]);

function extractInspectableHeaders(
  headers?: chrome.webRequest.HttpHeader[],
): Array<{ name: string; value: string }> {
  if (!headers || headers.length === 0) return [];
  const out: Array<{ name: string; value: string }> = [];
  for (const h of headers) {
    const lower = h.name.toLowerCase();
    const val = (h.value ?? '').trim();
    if (!val || !INSPECTABLE_HEADERS.has(lower)) continue;
    out.push({ name: h.name, value: val.slice(0, 240) });
  }
  return out;
}

const ROBOTS_CACHE = new Map<string, { ts: number; statusCode: number; text: string }>();
const ROBOTS_TTL_MS = 5 * 60 * 1000;
const MAX_ROBOTS_BYTES = 512 * 1024;

async function checkRobotsTxtForUrl(
  rawUrl: string,
  forceRefresh = false,
  locale: Locale = 'de',
): Promise<RobotsEvaluationReport> {
  if (!isSafeHttpUrl(rawUrl)) {
    throw new Error(locale === 'en' ? 'Invalid URL for robots.txt check.' : 'Ungültige URL für robots.txt-Prüfung.');
  }
  const parsed = new URL(rawUrl);
  const origin = parsed.origin;
  const robotsUrl = `${origin}/robots.txt`;

  if (!forceRefresh) {
    const cached = ROBOTS_CACHE.get(origin);
    if (cached && Date.now() - cached.ts < ROBOTS_TTL_MS) {
      return evaluateRobotsTxt(cached.text, rawUrl, cached.statusCode, locale);
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const resp = await fetch(robotsUrl, {
      method: 'GET',
      credentials: 'omit',
      signal: controller.signal,
    });
    const rawText = (await resp.text()).slice(0, MAX_ROBOTS_BYTES);
    if (ROBOTS_CACHE.size >= 30) {
      const oldestKey = ROBOTS_CACHE.keys().next().value;
      if (oldestKey) ROBOTS_CACHE.delete(oldestKey);
    }
    ROBOTS_CACHE.set(origin, { ts: Date.now(), statusCode: resp.status, text: rawText });
    return evaluateRobotsTxt(rawText, rawUrl, resp.status, locale);
  } catch (err) {
    return {
      origin,
      robotsUrl,
      targetPath: `${parsed.pathname || '/'}${parsed.search}`,
      fetchError:
        err instanceof Error
          ? locale === 'en'
            ? `Failed to fetch robots.txt (${err.message}).`
            : `robots.txt konnte nicht geladen werden (${err.message}).`
          : locale === 'en'
            ? 'Failed to fetch robots.txt.'
            : 'robots.txt konnte nicht geladen werden.',
      sitemaps: [],
      bots: [],
    };
  } finally {
    clearTimeout(timer);
  }
}

chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.tabId < 0 || details.type !== 'main_frame') return;
    void (async () => {
      if (!(await isPanelActive())) return;
      const existing = await getNavRecord(details.tabId);
      const xRobots = details.responseHeaders?.find(
        (h) => h.name.toLowerCase() === 'x-robots-tag',
      )?.value;
      const headerTechHints = extractTechHintsFromHeaders(details.responseHeaders);
      const responseHeaders = extractInspectableHeaders(details.responseHeaders);
      const chain =
        existing && existing.url === details.url ? existing.redirectChain : [];
      await setNavRecord(details.tabId, {
        url: details.url,
        observationState: 'observed',
        statusCode: details.statusCode,
        redirectChain: chain,
        responseHeaders,
        xRobotsTag: xRobots,
        headerTechHints,
        updatedAt: new Date().toISOString(),
      });
    })();
  },
  { urls: ['http://*/*', 'https://*/*'], types: ['main_frame'] },
  ['responseHeaders'],
);

chrome.webNavigation.onHistoryStateUpdated.addListener((details) => {
  if (details.frameId !== 0) return;
  void (async () => {
    if (!(await isPanelActive())) return;
    const existing = await getNavRecord(details.tabId);
    await setNavRecord(details.tabId, {
      url: details.url,
      observationState: existing ? 'partial' : 'unknown',
      statusCode: existing?.statusCode,
      redirectChain: [],
      xRobotsTag: existing?.xRobotsTag,
      updatedAt: new Date().toISOString(),
    });
    notifyPanelsTabUpdated(details.tabId);
  })();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status !== 'complete' && !changeInfo.url) return;
  void (async () => {
    if (!(await isPanelActive())) return;
    notifyPanelsTabUpdated(tabId);
  })();
});

chrome.tabs.onActivated.addListener((activeInfo) => {
  void (async () => {
    if (!(await isPanelActive())) return;
    notifyPanelsTabUpdated(activeInfo.tabId);
  })();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void clearNavRecord(tabId);
});

// --- Backend fetches (strictly from Background Service Worker, credentials: 'omit') ---

async function fetchBackendJson<T>(
  backendUrl: string,
  token: string,
  path: string,
  locale: Locale = 'de',
): Promise<T> {
  const isEn = locale === 'en';
  if (!isSafeHttpUrl(backendUrl)) {
    throw new Error(isEn ? 'Invalid backend URL.' : 'Ungültige Backend-URL.');
  }
  const url = `${backendUrl.replace(/\/+$/, '')}${path}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(url, {
      method: 'GET',
      credentials: 'omit',
      headers: {
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal: controller.signal,
    });
    if (resp.status === 401 || resp.status === 403) {
      const err = new Error(
        isEn ? 'Invalid or unauthorized token.' : 'Token ungültig oder nicht berechtigt.',
      );
      (err as Error & { kind?: string }).kind = 'auth';
      throw err;
    }
    if (!resp.ok) {
      throw new Error(isEn ? `Backend error: HTTP ${resp.status}` : `Backend-Fehler: HTTP ${resp.status}`);
    }
    return (await resp.json()) as T;
  } catch (err) {
    if ((err as Error & { kind?: string }).kind === 'auth') throw err;
    const wrapped = new Error(
      err instanceof Error
        ? isEn
          ? `Backend unreachable (${err.message}). Check VPN or TLS certificate.`
          : `Backend nicht erreichbar (${err.message}). VPN oder internes TLS-Zertifikat prüfen.`
        : isEn
          ? 'Backend unreachable.'
          : 'Backend nicht erreichbar.',
    );
    (wrapped as Error & { kind?: string }).kind = 'unreachable';
    throw wrapped;
  } finally {
    clearTimeout(timer);
  }
}

async function evictOldContextCache(now: number): Promise<void> {
  const all = await chrome.storage.session.get(null);
  const entries: Array<{ key: string; ts: number }> = [];
  const toRemove: string[] = [];

  for (const [k, v] of Object.entries(all)) {
    if (!k.startsWith(CONTEXT_CACHE_PREFIX)) continue;
    const ts = typeof (v as { ts?: unknown })?.ts === 'number' ? (v as { ts: number }).ts : 0;
    if (now - ts >= CONTEXT_TTL_MS) {
      toRemove.push(k);
    } else {
      entries.push({ key: k, ts });
    }
  }

  if (entries.length >= MAX_CACHED_CONTEXTS) {
    entries.sort((a, b) => a.ts - b.ts);
    const excess = entries.length - MAX_CACHED_CONTEXTS + 1;
    for (let i = 0; i < excess; i++) {
      toRemove.push(entries[i].key);
    }
  }

  if (toRemove.length > 0) {
    await chrome.storage.session.remove(toRemove);
  }
}

async function clearAllContextCache(): Promise<void> {
  const all = await chrome.storage.session.get(null);
  const keys = Object.keys(all).filter(
    (k) => k.startsWith(CONTEXT_CACHE_PREFIX) || k.startsWith(GTM_CACHE_PREFIX),
  );
  if (keys.length > 0) {
    await chrome.storage.session.remove(keys);
  }
}

async function getContextForProjectUrl(
  project: ProjectConfig,
  liveUrl: string,
  forceRefresh = false,
): Promise<{
  context?: UrlContextResponse;
  error?: ActiveTabSnapshot['backendError'];
}> {
  const settings = await loadSettings();
  const locale = resolveLocale(settings.language);
  if (project.id === DEMO_PROJECT.id) {
    return { context: getDemoContext(liveUrl, locale) };
  }

  if (!settings.backendUrl || !settings.backendToken) {
    return {};
  }

  const cacheKey = `${CONTEXT_CACHE_PREFIX}${project.id}:${liveUrl}`;
  const gtmCacheKey = `${GTM_CACHE_PREFIX}${project.id}`;
  if (!forceRefresh) {
    const stored = await chrome.storage.session.get([cacheKey, gtmCacheKey]);
    const cached = stored[cacheKey] as { ts: number; data: UrlContextResponse } | undefined;
    const cachedGtm = stored[gtmCacheKey] as { ts: number; gtm: unknown } | undefined;
    if (cached && Date.now() - cached.ts < CONTEXT_TTL_MS) {
      const merged: UrlContextResponse =
        cachedGtm && Date.now() - cachedGtm.ts < CONTEXT_TTL_MS && !cached.data.gtmContainerJson
          ? { ...cached.data, gtmContainerJson: cachedGtm.gtm }
          : cached.data;
      return { context: merged };
    }
  }

  try {
    const data = await fetchBackendJson<UrlContextResponse>(
      settings.backendUrl,
      settings.backendToken,
      `/url-lookup/v1/context?url=${encodeURIComponent(liveUrl)}`,
      locale,
    );

    // Store GTM container once per project and bound per-URL cache to avoid Chrome's 10 MB session quota.
    const now = Date.now();
    const { gtmContainerJson, ...leanData } = data;
    try {
      await evictOldContextCache(now);
      const payload: Record<string, unknown> = {
        [cacheKey]: { ts: now, data: leanData },
      };
      if (gtmContainerJson) {
        payload[gtmCacheKey] = { ts: now, gtm: gtmContainerJson };
      }
      await chrome.storage.session.set(payload);
    } catch {
      // On session storage quota error, clear cache and still return the live response
      await clearAllContextCache().catch(() => {});
    }
    return { context: data };
  } catch (err) {
    const kind = (err as Error & { kind?: 'auth' | 'unreachable' }).kind ?? 'error';
    return {
      error: {
        kind,
        message:
          err instanceof Error
            ? err.message
            : locale === 'en'
              ? 'Unknown backend error'
              : 'Unbekannter Backend-Fehler',
      },
    };
  }
}

async function findActiveBrowserTab(requestedTabId?: number): Promise<chrome.tabs.Tab | undefined> {
  if (requestedTabId) {
    return chrome.tabs.get(requestedTabId).catch(() => undefined);
  }
  const focused = await chrome.tabs.query({ active: true, lastFocusedWindow: true, windowType: 'normal' });
  if (focused[0]) return focused[0];
  const current = await chrome.tabs.query({ active: true, currentWindow: true });
  if (current[0]) return current[0];
  const anyNormal = await chrome.tabs.query({ active: true, windowType: 'normal' });
  return anyNormal[0];
}

async function inspectActiveTab(
  requestedTabId?: number,
  forceRefresh = false,
): Promise<ActiveTabSnapshot> {
  const tab = await findActiveBrowserTab(requestedTabId);
  const tabUrl = tab?.url || tab?.pendingUrl;

  if (!tab?.id) {
    const locale = await getCurrentLocale();
    return {
      error: locale === 'en' ? 'No active browser tab found.' : 'Kein aktiver Browser-Tab gefunden.',
    };
  }

  if (!tabUrl) {
    return {
      tabId: tab.id,
      permissionMissing: true,
    };
  }

  if (!isSafeHttpUrl(tabUrl)) {
    return {
      tabId: tab.id,
      url: tabUrl,
      isRestrictedPage: true,
    };
  }

  const projects = await loadProjects();
  const resolution = resolveUrlToProject(tabUrl, projects);
  const nav = await getNavRecord(tab.id);
  const matchesNavUrl = nav && nav.url === tabUrl;

  let onPage: OnPageReport | undefined;
  let permissionMissing = false;

  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js'],
    });
    const rawReport = results?.[0]?.result as OnPageReport | undefined;
    if (rawReport) {
      const observedStatus = matchesNavUrl ? nav.statusCode : undefined;
      const observedXRobots = matchesNavUrl ? nav.xRobotsTag : undefined;
      const hasNoindex = /\bnoindex\b|\bnone\b/i.test(
        `${rawReport.metaRobots ?? ''} ${observedXRobots ?? ''}`,
      );
      const hasBlockingStatus = typeof observedStatus === 'number' && observedStatus >= 300;
      const indexable = !hasNoindex && !hasBlockingStatus;
      let indexReason = rawReport.indexability.reason;
      if (hasBlockingStatus) {
        indexReason = `HTTP ${observedStatus} (nicht indexierbar)`;
      } else if (hasNoindex) {
        indexReason =
          rawReport.metaRobots && /noindex|none/i.test(rawReport.metaRobots)
            ? 'Blockiert durch Meta Robots'
            : 'Blockiert durch X-Robots-Tag';
      }
      onPage = {
        ...rawReport,
        observationState: matchesNavUrl ? nav.observationState : 'unknown',
        statusCode: observedStatus,
        redirectChain: matchesNavUrl ? nav.redirectChain : [],
        responseHeaders: matchesNavUrl ? nav.responseHeaders : undefined,
        xRobotsTag: observedXRobots,
        techStack: mergeTechStacks(
          rawReport.techStack,
          matchesNavUrl ? nav.headerTechHints : undefined,
        ),
        indexability: {
          ...rawReport.indexability,
          indexable,
          reason: indexReason,
          expectedOnStaging: Boolean(resolution.isStaging && hasNoindex),
        },
      };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/Cannot access|permission|host permission|extensions gallery/i.test(msg)) {
      if (/extensions gallery/i.test(msg)) {
        return {
          tabId: tab.id,
          url: tabUrl,
          isRestrictedPage: true,
        };
      }
      permissionMissing = true;
    } else {
      return {
        tabId: tab.id,
        url: tabUrl,
        project: resolution.project,
        isStaging: resolution.isStaging,
        matchedLiveUrl: resolution.matchedLiveUrl,
        error: msg,
      };
    }
  }

  let backendContext: UrlContextResponse | undefined;
  let backendError: ActiveTabSnapshot['backendError'];

  // Only contact backend when URL matches a configured project host or full staging prefix
  if (resolution.project) {
    const ctxRes = await getContextForProjectUrl(
      resolution.project,
      resolution.matchedLiveUrl,
      forceRefresh,
    );
    backendContext = ctxRes.context;
    backendError = ctxRes.error;
  }

  return {
    tabId: tab.id,
    url: tabUrl,
    permissionMissing,
    navigation: matchesNavUrl ? nav : undefined,
    onPage,
    project: resolution.project,
    isStaging: resolution.isStaging,
    matchedLiveUrl: resolution.matchedLiveUrl,
    backendContext,
    backendError,
  };
}

chrome.runtime.onMessage.addListener((message: WorkerMessage, _sender, sendResponse) => {
  void (async () => {
    try {
      if (message.type === 'GET_ACTIVE_SNAPSHOT') {
        const data = await inspectActiveTab(message.tabId, Boolean(message.forceRefresh));
        sendResponse({ ok: true, data } satisfies WorkerResponse<ActiveTabSnapshot>);
        return;
      }

      if (message.type === 'RELOAD_AND_MEASURE') {
        await clearNavRecord(message.tabId);
        await chrome.tabs.reload(message.tabId);
        sendResponse({ ok: true, data: true } satisfies WorkerResponse<boolean>);
        return;
      }

      if (message.type === 'SCROLL_TO_ELEMENT') {
        await chrome.scripting.executeScript({
          target: { tabId: message.tabId },
          args: [message.kind, message.domIndex],
          func: (kind: 'heading' | 'link' | 'image', domIndex: number) => {
            const selector =
              kind === 'heading'
                ? 'h1, h2, h3, h4, h5, h6'
                : kind === 'link'
                  ? 'a[href]'
                  : 'img';
            const list = document.querySelectorAll(selector);
            const el = list[domIndex] as HTMLElement | undefined;
            if (!el) return;
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            const prevOutline = el.style.outline;
            const prevOffset = el.style.outlineOffset;
            const prevShadow = el.style.boxShadow;
            if (kind === 'image') {
              // Inset outline + shadow stays clearly visible even inside overflow:hidden containers
              el.style.outline = '4px solid #ff5a1f';
              el.style.outlineOffset = '-4px';
              el.style.boxShadow = '0 0 0 3px #ffffff, inset 0 0 0 6px #ff5a1f';
            } else {
              el.style.outline = '3px solid #11654d';
              el.style.outlineOffset = '4px';
              el.style.boxShadow = '0 0 0 4px rgba(17, 101, 77, 0.2)';
            }
            window.setTimeout(() => {
              el.style.outline = prevOutline;
              el.style.outlineOffset = prevOffset;
              el.style.boxShadow = prevShadow;
            }, 2200);
          },
        });
        sendResponse({ ok: true, data: true } satisfies WorkerResponse<boolean>);
        return;
      }

      if (message.type === 'LOOKUP_TARGET_URL') {
        const locale = await getCurrentLocale();
        if (!isSafeHttpUrl(message.url)) {
          throw new Error(locale === 'en' ? 'Invalid target URL.' : 'Ungültige Ziel-URL.');
        }
        const projects = await loadProjects();
        const resolution = resolveUrlToProject(message.url, projects);
        if (!resolution.project) {
          sendResponse({ ok: true, data: null } satisfies WorkerResponse<UrlContextResponse | null>);
          return;
        }
        const ctxRes = await getContextForProjectUrl(
          resolution.project,
          resolution.matchedLiveUrl,
          false,
        );
        if (ctxRes.error) {
          throw new Error(ctxRes.error.message);
        }
        sendResponse({
          ok: true,
          data: ctxRes.context ?? null,
        } satisfies WorkerResponse<UrlContextResponse | null>);
        return;
      }

      if (message.type === 'CHECK_ROBOTS_TXT') {
        const locale = message.locale ?? (await getCurrentLocale());
        const report = await checkRobotsTxtForUrl(
          message.url,
          Boolean(message.forceRefresh),
          locale,
        );
        sendResponse({
          ok: true,
          data: report,
        } satisfies WorkerResponse<RobotsEvaluationReport>);
        return;
      }

      if (message.type === 'TEST_BACKEND') {
        const locale = await getCurrentLocale();
        const res = await fetchBackendJson<{ projects?: ProjectConfig[] }>(
          message.backendUrl,
          message.backendToken,
          '/url-lookup/v1/projects',
          locale,
        );
        sendResponse({
          ok: true,
          data: { projectCount: Array.isArray(res.projects) ? res.projects.length : 0 },
        });
        return;
      }

      if (message.type === 'SYNC_PROJECTS_FROM_BACKEND') {
        const settings = await loadSettings();
        const locale = resolveLocale(settings.language);
        if (!settings.backendUrl || !settings.backendToken) {
          throw new Error(
            locale === 'en'
              ? 'Backend URL or token is not configured.'
              : 'Backend-URL oder Token nicht konfiguriert.',
          );
        }
        const res = await fetchBackendJson<{ projects: ProjectConfig[] }>(
          settings.backendUrl,
          settings.backendToken,
          '/url-lookup/v1/projects',
          locale,
        );
        const existing = await loadProjects();
        const demo = existing.find((p) => p.id === DEMO_PROJECT.id) ?? DEMO_PROJECT;
        const incoming = sanitizeProjects(res.projects);
        const merged = [demo, ...incoming.filter((p) => p.id !== DEMO_PROJECT.id)];
        await saveProjects(merged);
        sendResponse({ ok: true, data: merged });
        return;
      }
    } catch (err) {
      const locale = await getCurrentLocale().catch(() => 'de' as Locale);
      sendResponse({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : locale === 'en'
              ? 'Unknown error'
              : 'Unbekannter Fehler',
      } satisfies WorkerResponse);
    }
  })();
  return true;
});
