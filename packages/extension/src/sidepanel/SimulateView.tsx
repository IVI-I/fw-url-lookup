import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DEMO_PROJECT,
  evaluateGtmContainer,
  generateRedirectRule,
  getDemoContext,
  isSafeHttpUrl,
  parseGtmContainer,
  simulateUrlChange,
  suggestRedirectFormat,
  type DependencyProviderResult,
  type Locale,
  type OnPageReport,
  type ProjectConfig,
  type RedirectFormat,
  type SimulationFindingStatus,
  type SimulationScenario,
  type UrlContextResponse,
} from '@fw-url-lookup/core';
import { makePick } from '../shared/i18n.js';

interface SimulateViewProps {
  locale: Locale;
  oldUrl?: string;
  project?: ProjectConfig;
  onPage?: OnPageReport;
  activeProviders: DependencyProviderResult[];
  gtmJson?: unknown;
  gtmSourceMode: 'api' | 'import';
  onLookupTargetUrl: (url: string) => Promise<UrlContextResponse | null>;
}

const FINDING_LABELS: Record<Locale, Record<SimulationFindingStatus, string>> = {
  de: {
    breaks: 'Bricht',
    collides: 'Kollidiert',
    detour: 'Umweg 301',
    review: 'Prüfen',
    at_risk: 'Kontext',
    unchanged: 'Unverändert',
  },
  en: {
    breaks: 'Breaks',
    collides: 'Collides',
    detour: '301 Detour',
    review: 'Review',
    at_risk: 'Context',
    unchanged: 'Covered',
  },
};

const FORMAT_LABELS: Array<{ id: RedirectFormat; label: string }> = [
  { id: 'htaccess', label: '.htaccess' },
  { id: 'nginx', label: 'nginx' },
  { id: 'redirects', label: '_redirects' },
  { id: 'csv', label: 'CSV' },
];

function statusPillTone(status: SimulationFindingStatus): 'ok' | 'warn' | 'bad' | 'plain' {
  if (status === 'breaks' || status === 'collides') return 'bad';
  if (status === 'detour' || status === 'review') return 'warn';
  if (status === 'unchanged') return 'ok';
  return 'plain';
}

function pathOfUrl(rawUrl?: string): string {
  if (!rawUrl || !isSafeHttpUrl(rawUrl)) return '/';
  try {
    const u = new URL(rawUrl);
    return `${u.pathname || '/'}${u.search}`;
  } catch {
    return '/';
  }
}

export function SimulateView({
  locale,
  oldUrl,
  project,
  onPage,
  activeProviders,
  gtmJson,
  gtmSourceMode,
  onLookupTargetUrl,
}: SimulateViewProps) {
  const L = useMemo(() => makePick(locale), [locale]);
  const currentPath = useMemo(() => pathOfUrl(oldUrl), [oldUrl]);
  const [scenario, setScenario] = useState<SimulationScenario>('move');
  const [targetPath, setTargetPath] = useState<string>(currentPath);
  const [redirectFormat, setRedirectFormat] = useState<RedirectFormat>(() =>
    suggestRedirectFormat(onPage?.techStack),
  );
  const [targetContext, setTargetContext] = useState<UrlContextResponse | null>(null);
  const [targetCheckedUrl, setTargetCheckedUrl] = useState<string>('');
  const [targetChecking, setTargetChecking] = useState<boolean>(false);
  const [targetCheckError, setTargetCheckError] = useState<string>('');
  const [ruleCopied, setRuleCopied] = useState<boolean>(false);
  const [checklistCopied, setChecklistCopied] = useState<boolean>(false);

  // Sync default path to current page when switching tabs/URLs
  useEffect(() => {
    setTargetPath(currentPath);
    setTargetContext(null);
    setTargetCheckedUrl('');
    setTargetCheckError('');
  }, [currentPath, oldUrl]);

  // Auto-select redirect format matching detected tech stack
  useEffect(() => {
    if (onPage?.techStack && onPage.techStack.length > 0) {
      setRedirectFormat(suggestRedirectFormat(onPage.techStack));
    }
  }, [onPage?.techStack]);

  const newUrl = useMemo(() => {
    if (scenario !== 'move' || !oldUrl || !isSafeHttpUrl(oldUrl)) return undefined;
    const trimmed = targetPath.trim();
    if (!trimmed) return undefined;
    try {
      const base = new URL(oldUrl);
      const cleanPath = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
      return new URL(cleanPath, base.origin).toString();
    } catch {
      return undefined;
    }
  }, [scenario, oldUrl, targetPath]);

  const isSamePath = Boolean(
    scenario === 'move' && newUrl && oldUrl && pathOfUrl(newUrl) === pathOfUrl(oldUrl),
  );
  const canLookupBackendTarget = Boolean(project && project.id !== DEMO_PROJECT.id);

  const runTargetCheck = useCallback(
    async (urlToCheck: string) => {
      if (!canLookupBackendTarget || !isSafeHttpUrl(urlToCheck)) return;
      setTargetChecking(true);
      setTargetCheckError('');
      try {
        const res = await onLookupTargetUrl(urlToCheck);
        setTargetContext(res);
        setTargetCheckedUrl(urlToCheck);
      } catch (err) {
        setTargetCheckError(
          err instanceof Error
            ? err.message
            : L('Ziel-URL konnte nicht geprüft werden.', 'Target URL could not be checked.'),
        );
      } finally {
        setTargetChecking(false);
      }
    },
    [canLookupBackendTarget, onLookupTargetUrl, L],
  );

  // Debounced live collision check against backend when editing target path on a customer project
  useEffect(() => {
    if (!canLookupBackendTarget || scenario !== 'move' || !newUrl || isSamePath) {
      return;
    }
    const timer = window.setTimeout(() => {
      void runTargetCheck(newUrl);
    }, 550);
    return () => window.clearTimeout(timer);
  }, [canLookupBackendTarget, scenario, newUrl, isSamePath, runTargetCheck]);

  const simulation = useMemo(() => {
    if (!oldUrl || !isSafeHttpUrl(oldUrl)) return undefined;
    if (scenario === 'move' && !newUrl) return undefined;

    let newResults: DependencyProviderResult[] = [];
    if (scenario === 'move' && newUrl && !isSamePath) {
      if (project?.id === DEMO_PROJECT.id) {
        newResults = getDemoContext(newUrl, locale).providers;
      } else {
        if (targetContext && targetCheckedUrl === newUrl) {
          newResults = [...targetContext.providers];
        }
        if (gtmJson) {
          try {
            const parsed = parseGtmContainer(gtmJson);
            const gtmEval = evaluateGtmContainer(
              parsed,
              newUrl,
              gtmSourceMode,
              new Date().toISOString(),
              locale,
            );
            newResults = [...newResults.filter((p) => p.providerId !== 'gtm'), gtmEval];
          } catch {
            // ignore malformed GTM
          }
        }
      }
    }

    return simulateUrlChange({
      scenario,
      oldUrl,
      newUrl,
      oldResults: activeProviders,
      newResults,
      onPage,
      locale,
    });
  }, [
    oldUrl,
    scenario,
    newUrl,
    isSamePath,
    project?.id,
    targetContext,
    targetCheckedUrl,
    gtmJson,
    gtmSourceMode,
    activeProviders,
    onPage,
    locale,
  ]);

  const counts = useMemo(() => {
    const c = { breaks: 0, collides: 0, detour: 0, review: 0, at_risk: 0, unchanged: 0 };
    if (!simulation) return c;
    for (const f of simulation.findings) c[f.status]++;
    return c;
  }, [simulation]);

  const riskTone: 'ok' | 'warn' | 'bad' | 'plain' =
    simulation?.risk.level === 'high'
      ? 'bad'
      : simulation?.risk.level === 'medium'
        ? 'warn'
        : simulation?.risk.level === 'unknown'
          ? 'plain'
          : 'ok';

  const redirectRule = useMemo(() => {
    if (!oldUrl || !isSafeHttpUrl(oldUrl)) return '';
    if (scenario === 'move' && (!newUrl || isSamePath)) return '';
    return generateRedirectRule(redirectFormat, scenario, oldUrl, newUrl);
  }, [redirectFormat, scenario, oldUrl, newUrl, isSamePath]);

  const handleCopyRule = async () => {
    if (!redirectRule) return;
    await navigator.clipboard.writeText(redirectRule);
    setRuleCopied(true);
    window.setTimeout(() => setRuleCopied(false), 1800);
  };

  const handleCopyChecklist = async () => {
    if (!simulation) return;
    await navigator.clipboard.writeText(simulation.checklistMarkdown);
    setChecklistCopied(true);
    window.setTimeout(() => setChecklistCopied(false), 1800);
  };

  if (!oldUrl || !isSafeHttpUrl(oldUrl)) {
    return (
      <section className="card">
        <div className="label">{L('URL-Änderung simulieren', 'Simulate URL change')}</div>
        <p className="muted" style={{ marginTop: 6 }}>
          {L(
            'Öffne eine HTTP(S)-Seite, um einen Umzug oder eine Löschung zu simulieren.',
            'Open an HTTP(S) page to simulate a URL move or deletion.',
          )}
        </p>
      </section>
    );
  }

  return (
    <>
      <section className="card">
        <div className="card-head">
          <span className="label">{L('URL-Änderung simulieren', 'Simulate URL change')}</span>
          {simulation && !isSamePath && (
            <span className={`pill ${riskTone}`} title={simulation.risk.reasons.join(' · ')}>
              {simulation.risk.label}
            </span>
          )}
        </div>
        {simulation && !isSamePath && simulation.risk.reasons.length > 0 && (
          <div className="muted" style={{ marginBottom: 8 }}>
            {L('Begründung', 'Reason')}: {simulation.risk.reasons.join(' · ')}
          </div>
        )}

        <div className="field">
          <label htmlFor="sim-scenario">{L('Szenario', 'Scenario')}</label>
          <select
            id="sim-scenario"
            value={scenario}
            onChange={(e) => setScenario(e.target.value as SimulationScenario)}
          >
            <option value="move">{L('Umzug auf neue URL (301)', 'Move to new URL (301)')}</option>
            <option value="delete">{L('Löschen (404 / 410)', 'Delete (404 / 410)')}</option>
          </select>
        </div>

        {scenario === 'move' && (
          <div className="field">
            <label htmlFor="sim-target">{L('Geplanter neuer Pfad', 'Planned new path')}</label>
            <div className="sim-input-row">
              <input
                id="sim-target"
                value={targetPath}
                onChange={(e) => setTargetPath(e.target.value)}
                placeholder={currentPath}
              />
              {canLookupBackendTarget && newUrl && !isSamePath && (
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={targetChecking}
                  onClick={() => void runTargetCheck(newUrl)}
                >
                  {targetChecking ? L('Prüfe…', 'Checking…') : L('Ziel prüfen', 'Check target')}
                </button>
              )}
            </div>
            {isSamePath && (
              <div className="muted" style={{ marginTop: 4 }}>
                {L(
                  'Pfad anpassen, um Kollisionen und 301-Regel für die neue Ziel-URL zu prüfen.',
                  'Edit the path to check collisions and generate the 301 redirect rule.',
                )}
              </div>
            )}
            {!isSamePath && canLookupBackendTarget && targetCheckedUrl === newUrl && !targetChecking && (
              <div className="muted" style={{ marginTop: 4 }}>
                {counts.collides > 0
                  ? L(
                      `Kollision erkannt: ${counts.collides} bestehender Eintrag auf der Ziel-URL.`,
                      `Collision detected: ${counts.collides} existing record(s) on target URL.`,
                    )
                  : L(
                      'Ziel-URL im Backend-Index frei (keine Sitemap-, GSC- oder Ads-Treffer).',
                      'Target URL is free in backend index (no Sitemap, GSC, or Ads hits).',
                    )}
              </div>
            )}
            {targetCheckError && (
              <div className="muted" style={{ marginTop: 4, color: 'var(--bad-text)' }}>
                {targetCheckError}
              </div>
            )}
          </div>
        )}

        {simulation && (
          <div className="row-gap" style={{ marginTop: 6 }}>
            {counts.breaks > 0 && (
              <span className="pill bad">
                {counts.breaks} {FINDING_LABELS[locale].breaks}
              </span>
            )}
            {counts.collides > 0 && (
              <span className="pill bad">
                {counts.collides} {FINDING_LABELS[locale].collides}
              </span>
            )}
            {counts.detour > 0 && (
              <span className="pill warn">
                {counts.detour} {FINDING_LABELS[locale].detour}
              </span>
            )}
            {counts.review > 0 && (
              <span className="pill warn">
                {counts.review} {FINDING_LABELS[locale].review}
              </span>
            )}
            {counts.at_risk > 0 && (
              <span className="pill plain">
                {counts.at_risk} {FINDING_LABELS[locale].at_risk}
              </span>
            )}
            {counts.unchanged > 0 && (
              <span className="pill ok">
                {counts.unchanged} {FINDING_LABELS[locale].unchanged}
              </span>
            )}
          </div>
        )}
      </section>

      {redirectRule && (
        <section className="card">
          <div className="card-head">
            <span className="label">
              {scenario === 'move'
                ? L('301-Weiterleitungsregel', '301 Redirect Rule')
                : L('410-Gone-Regel', '410 Gone Rule')}
            </span>
            <button type="button" className="btn-secondary" onClick={() => void handleCopyRule()}>
              {ruleCopied ? L('Kopiert ✓', 'Copied ✓') : L('Regel kopieren', 'Copy rule')}
            </button>
          </div>
          <div className="filter-pills" style={{ marginBottom: 8 }}>
            {FORMAT_LABELS.map((fmt) => (
              <button
                key={fmt.id}
                type="button"
                className={`filter-pill ${redirectFormat === fmt.id ? 'active' : ''}`}
                onClick={() => setRedirectFormat(fmt.id)}
              >
                {fmt.label}
              </button>
            ))}
          </div>
          <pre className="redirect-rule-box">{redirectRule}</pre>
        </section>
      )}

      {simulation && (
        <section className="card">
          <div className="card-head">
            <span className="label">
              {L('Befunde & Risiken', 'Findings & Risks')} ({simulation.findings.length})
            </span>
          </div>

          {simulation.findings.length === 0 ? (
            <p className="muted">
              {L(
                'Keine kritischen Abhängigkeiten auf dieser URL gefunden.',
                'No critical dependencies detected on this URL.',
              )}
            </p>
          ) : (
            simulation.findings.map((f) => (
              <div key={f.id} className="item-box">
                <div className="card-head" style={{ marginBottom: 2 }}>
                  <span className="item-title">{f.title}</span>
                  <span className={`pill ${statusPillTone(f.status)}`}>
                    {FINDING_LABELS[locale][f.status]}
                  </span>
                </div>
                <div className="item-sub">{f.summary}</div>
                {f.detail && <div className="item-sub mono">{f.detail}</div>}
                {isSafeHttpUrl(f.deepLinkUrl) && (
                  <a
                    className="item-ext-link"
                    href={f.deepLinkUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={{ display: 'inline-block', marginTop: 4 }}
                  >
                    {L('Öffnen ↗', 'Open ↗')}
                  </a>
                )}
              </div>
            ))
          )}

          <div className="row-gap" style={{ marginTop: 10 }}>
            <button type="button" className="btn" onClick={() => void handleCopyChecklist()}>
              {checklistCopied
                ? L('Checkliste kopiert ✓', 'Checklist copied ✓')
                : L('Checkliste als Markdown kopieren', 'Copy checklist as Markdown')}
            </button>
          </div>

          <details className="coverage-details" style={{ marginTop: 8 }}>
            <summary>{L('Markdown-Vorschau anzeigen', 'Show Markdown preview')}</summary>
            <pre className="checklist-box" style={{ marginTop: 6 }}>
              {simulation.checklistMarkdown}
            </pre>
          </details>
        </section>
      )}
    </>
  );
}
