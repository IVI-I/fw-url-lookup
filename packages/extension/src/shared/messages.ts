import type {
  Locale,
  NavigationObservationState,
  OnPageReport,
  ProjectConfig,
  RedirectHop,
  UrlContextResponse,
} from '@fw-url-lookup/core';
import type { LanguagePreference } from './i18n.js';

export interface ExtensionSettings {
  backendUrl: string;
  backendToken: string;
  language: LanguagePreference;
}

export interface StoredGtmContainer {
  projectId: string;
  containerId: string;
  versionName: string;
  uploadedAt: string;
  rawJson: unknown;
}

export interface TabNavigationRecord {
  url: string;
  observationState: NavigationObservationState;
  statusCode?: number;
  redirectChain: RedirectHop[];
  responseHeaders?: Array<{ name: string; value: string }>;
  xRobotsTag?: string;
  headerTechHints?: string[];
  updatedAt: string;
}

export interface ActiveTabSnapshot {
  tabId?: number;
  url?: string;
  permissionMissing?: boolean;
  isRestrictedPage?: boolean;
  navigation?: TabNavigationRecord;
  onPage?: OnPageReport;
  project?: ProjectConfig;
  isStaging?: boolean;
  matchedLiveUrl?: string;
  backendContext?: UrlContextResponse;
  backendError?: {
    kind: 'unreachable' | 'auth' | 'error';
    message: string;
  };
  error?: string;
}

export type WorkerMessage =
  | { type: 'GET_ACTIVE_SNAPSHOT'; tabId?: number; forceRefresh?: boolean }
  | { type: 'RELOAD_AND_MEASURE'; tabId: number }
  | { type: 'SCROLL_TO_ELEMENT'; tabId: number; kind: 'heading' | 'link' | 'image'; domIndex: number }
  | { type: 'LOOKUP_TARGET_URL'; url: string }
  | { type: 'CHECK_ROBOTS_TXT'; url: string; forceRefresh?: boolean; locale?: Locale }
  | { type: 'TEST_BACKEND'; backendUrl: string; backendToken: string }
  | { type: 'SYNC_PROJECTS_FROM_BACKEND' };

export type WorkerResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string };
