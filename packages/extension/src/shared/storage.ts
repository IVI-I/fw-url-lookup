import { DEMO_PROJECT, isSafeHttpUrl, type ProjectConfig } from '@fw-url-lookup/core';
import type { ExtensionSettings, StoredGtmContainer } from './messages.js';

const KEYS = {
  SETTINGS: 'fw_url_lookup_settings_v1',
  PROJECTS: 'fw_url_lookup_projects_v1',
  GTM_CONTAINERS: 'fw_url_lookup_gtm_v1',
} as const;

const DEFAULT_SETTINGS: ExtensionSettings = {
  backendUrl: '',
  backendToken: '',
  language: 'auto',
};

export function sanitizeProject(raw: unknown): ProjectConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim() : '';
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!id || !name) return null;

  const liveHosts = Array.isArray(obj.liveHosts)
    ? obj.liveHosts
        .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
        .map((h) => h.trim().toLowerCase())
    : [];

  const stagingMappings = Array.isArray(obj.stagingMappings)
    ? obj.stagingMappings
        .filter(
          (m): m is { stagingPrefix: string; livePrefix: string } =>
            Boolean(m) &&
            typeof m === 'object' &&
            typeof (m as Record<string, unknown>).stagingPrefix === 'string' &&
            typeof (m as Record<string, unknown>).livePrefix === 'string',
        )
        .map((m) => ({
          stagingPrefix: m.stagingPrefix.trim(),
          livePrefix: m.livePrefix.trim(),
        }))
    : [];

  const stripQueryParams = Array.isArray(obj.stripQueryParams)
    ? obj.stripQueryParams.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    : [];

  const expectedGtmContainerIds = Array.isArray(obj.expectedGtmContainerIds)
    ? obj.expectedGtmContainerIds.filter(
        (g): g is string => typeof g === 'string' && g.trim().length > 0,
      )
    : undefined;

  const quickLinks = Array.isArray(obj.quickLinks)
    ? obj.quickLinks
        .filter(
          (q): q is { id: string; label: string; urlTemplate: string } =>
            Boolean(q) &&
            typeof q === 'object' &&
            typeof (q as Record<string, unknown>).id === 'string' &&
            typeof (q as Record<string, unknown>).label === 'string' &&
            typeof (q as Record<string, unknown>).urlTemplate === 'string',
        )
        .map((q) => ({
          id: q.id,
          label: q.label,
          urlTemplate: q.urlTemplate,
        }))
    : [];

  return {
    id,
    name,
    liveHosts,
    stagingMappings,
    stripQueryParams,
    keepHash: Boolean(obj.keepHash),
    expectedGtmContainerIds,
    quickLinks,
  };
}

export function sanitizeProjects(rawList: unknown): ProjectConfig[] {
  if (!Array.isArray(rawList)) return [];
  return rawList.map(sanitizeProject).filter((p): p is ProjectConfig => p !== null);
}

export async function loadSettings(): Promise<ExtensionSettings> {
  const res = await chrome.storage.local.get(KEYS.SETTINGS);
  const raw = res[KEYS.SETTINGS] as Partial<ExtensionSettings> | undefined;
  const lang =
    raw?.language === 'de' || raw?.language === 'en' || raw?.language === 'auto'
      ? raw.language
      : DEFAULT_SETTINGS.language;
  return {
    backendUrl: typeof raw?.backendUrl === 'string' ? raw.backendUrl : DEFAULT_SETTINGS.backendUrl,
    backendToken:
      typeof raw?.backendToken === 'string' ? raw.backendToken : DEFAULT_SETTINGS.backendToken,
    language: lang,
  };
}

export async function saveSettings(next: ExtensionSettings): Promise<void> {
  const cleanUrl = next.backendUrl.trim().replace(/\/+$/, '');
  if (cleanUrl && !isSafeHttpUrl(cleanUrl)) {
    throw new Error('Backend URL must start with http:// or https://.');
  }
  const lang =
    next.language === 'de' || next.language === 'en' || next.language === 'auto'
      ? next.language
      : 'auto';
  await chrome.storage.local.set({
    [KEYS.SETTINGS]: {
      backendUrl: cleanUrl,
      backendToken: next.backendToken.trim(),
      language: lang,
    },
  });
}

export async function loadProjects(): Promise<ProjectConfig[]> {
  const res = await chrome.storage.local.get(KEYS.PROJECTS);
  const clean = sanitizeProjects(res[KEYS.PROJECTS]);
  if (clean.length === 0) {
    return [DEMO_PROJECT];
  }
  return clean;
}

export async function saveProjects(projects: ProjectConfig[]): Promise<void> {
  const clean = sanitizeProjects(projects);
  await chrome.storage.local.set({
    [KEYS.PROJECTS]: clean.length > 0 ? clean : [DEMO_PROJECT],
  });
}

export async function loadStoredGtmContainers(): Promise<Record<string, StoredGtmContainer>> {
  const res = await chrome.storage.local.get(KEYS.GTM_CONTAINERS);
  const raw = res[KEYS.GTM_CONTAINERS] as Record<string, StoredGtmContainer> | undefined;
  return raw && typeof raw === 'object' ? raw : {};
}

export async function saveStoredGtmContainer(
  key: string,
  container: StoredGtmContainer,
): Promise<void> {
  const current = await loadStoredGtmContainers();
  current[key] = container;
  await chrome.storage.local.set({ [KEYS.GTM_CONTAINERS]: current });
}

export async function deleteStoredGtmContainer(key: string): Promise<void> {
  const current = await loadStoredGtmContainers();
  delete current[key];
  await chrome.storage.local.set({ [KEYS.GTM_CONTAINERS]: current });
}
