import type {
  DependencyItem,
  DependencyProviderResult,
  Locale,
  RuleOperator,
  RuleVariable,
  UrlRule,
} from './schema.js';
import { buildTrailingSlashVariants } from './url.js';

interface GtmParameter {
  key?: string;
  value?: string;
  type?: string;
  list?: GtmParameter[];
  map?: GtmParameter[];
}

interface GtmCondition {
  type?: string;
  parameter?: GtmParameter[];
}

interface GtmTrigger {
  triggerId?: string;
  name?: string;
  type?: string;
  filter?: GtmCondition[];
  autoEventFilter?: GtmCondition[];
  customEventFilter?: GtmCondition[];
}

interface GtmVariable {
  variableId?: string;
  name?: string;
  type?: string;
  parameter?: GtmParameter[];
}

interface GtmTag {
  tagId?: string;
  name?: string;
  type?: string;
  paused?: boolean;
  firingTriggerId?: string[];
  blockingTriggerId?: string[];
  consentSettings?: { consentStatus?: string };
  parameter?: GtmParameter[];
}

export interface ParsedGtmContainer {
  containerId: string;
  versionName: string;
  triggers: GtmTrigger[];
  variables: GtmVariable[];
  tags: GtmTag[];
  urlVariables: Map<string, RuleVariable>;
  globalTagCount: number;
}

const BUILTIN_URL_VARIABLES: Record<string, RuleVariable> = {
  'Page Path': 'path',
  'Page URL': 'url',
  'Page Hostname': 'hostname',
};

/** Built-in GTM "All Pages" / Initialization trigger IDs omitted from container export trigger[]. */
const BUILTIN_GLOBAL_TRIGGER_IDS = ['2147479553', '2147479572', '2147479573'];

const GTM_OPERATOR_MAP: Record<string, RuleOperator> = {
  EQUALS: 'equals',
  CONTAINS: 'contains',
  STARTS_WITH: 'startsWith',
  ENDS_WITH: 'endsWith',
  MATCH_REGEX: 'regex',
};

function paramValue(params: GtmParameter[] | undefined, key: string): string | undefined {
  return params?.find((p) => p.key === key)?.value;
}

function unwrapContainerVersion(raw: unknown): {
  containerId: string;
  versionName: string;
  trigger: GtmTrigger[];
  variable: GtmVariable[];
  tag: GtmTag[];
} {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Ungültiges GTM-Container-JSON.');
  }
  const obj = raw as Record<string, unknown>;
  const cv = (obj.containerVersion as Record<string, unknown> | undefined) ?? obj;
  const container = (cv.container as Record<string, unknown> | undefined) ?? {};
  return {
    containerId:
      String(container.publicId ?? cv.containerId ?? obj.containerId ?? 'GTM-IMPORT'),
    versionName: String(cv.containerVersionId ?? cv.name ?? 'export'),
    trigger: Array.isArray(cv.trigger) ? (cv.trigger as GtmTrigger[]) : [],
    variable: Array.isArray(cv.variable) ? (cv.variable as GtmVariable[]) : [],
    tag: Array.isArray(cv.tag) ? (cv.tag as GtmTag[]) : [],
  };
}

function resolveVariableRef(
  rawArg: string,
  urlVars: Map<string, RuleVariable>,
): { isUrlVar: boolean; variable: RuleVariable; name: string } {
  const match = /^\{\{(.+)\}\}$/.exec(rawArg.trim());
  const name = match ? match[1] : rawArg.trim();
  const mapped = BUILTIN_URL_VARIABLES[name] ?? urlVars.get(name);
  return { isUrlVar: Boolean(mapped), variable: mapped ?? 'custom', name };
}

/** Evaluates a single UrlRule against a full URL. GTM MATCH_REGEX is unanchored by default. */
export function evaluateUrlRule(rule: UrlRule, rawUrl: string): boolean {
  let targetValue = rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if (rule.variable === 'path') targetValue = parsed.pathname;
    else if (rule.variable === 'hostname') targetValue = parsed.hostname;
    else if (rule.variable === 'url') targetValue = parsed.toString();
    else return false;
  } catch {
    return false;
  }

  const hay = rule.ignoreCase ? targetValue.toLowerCase() : targetValue;
  const needle = rule.ignoreCase ? rule.value.toLowerCase() : rule.value;

  let matched = false;
  if (rule.operator === 'equals') matched = hay === needle;
  else if (rule.operator === 'contains') matched = hay.includes(needle);
  else if (rule.operator === 'startsWith') matched = hay.startsWith(needle);
  else if (rule.operator === 'endsWith') matched = hay.endsWith(needle);
  else if (rule.operator === 'regex') {
    try {
      const re = new RegExp(rule.value, rule.ignoreCase ? 'i' : '');
      matched = re.test(targetValue);
    } catch {
      matched = false;
    }
  }

  return rule.negate ? !matched : matched;
}

export function parseGtmContainer(rawJson: unknown): ParsedGtmContainer {
  const data = unwrapContainerVersion(rawJson);
  const urlVariables = new Map<string, RuleVariable>();

  for (const v of data.variable) {
    if (!v.name) continue;
    // Built-in or user URL variables (type 'u' = URL variable)
    if (v.type === 'u') {
      const component = paramValue(v.parameter, 'component');
      if (component === 'PATH') urlVariables.set(v.name, 'path');
      else if (component === 'HOST') urlVariables.set(v.name, 'hostname');
      else if (component === 'URL') urlVariables.set(v.name, 'url');
    }
  }

  const triggersById = new Map<string, GtmTrigger>();
  for (const tr of data.trigger) {
    if (tr.triggerId) triggersById.set(tr.triggerId, tr);
  }

  const globalTriggerIds = new Set<string>([
    ...BUILTIN_GLOBAL_TRIGGER_IDS,
    ...data.trigger
      .filter(
        (tr) =>
          (tr.type === 'PAGEVIEW' || tr.type === 'DOM_READY' || tr.type === 'WINDOW_LOADED') &&
          (!tr.filter || tr.filter.length === 0) &&
          (!tr.autoEventFilter || tr.autoEventFilter.length === 0),
      )
      .map((tr) => tr.triggerId)
      .filter((id): id is string => Boolean(id)),
  ]);

  const globalTagCount = data.tag.filter(
    (t) => !t.paused && t.firingTriggerId?.some((id) => globalTriggerIds.has(id)),
  ).length;

  return {
    containerId: data.containerId,
    versionName: data.versionName,
    triggers: data.trigger,
    variables: data.variable,
    tags: data.tag,
    urlVariables,
    globalTagCount,
  };
}

interface ExtractedTriggerRules {
  rules: UrlRule[];
  unevaluated: string[];
}

function extractConditionRules(
  conditions: GtmCondition[] | undefined,
  urlVars: Map<string, RuleVariable>,
): ExtractedTriggerRules {
  const rules: UrlRule[] = [];
  const unevaluated: string[] = [];

  for (const cond of conditions ?? []) {
    const arg0 = paramValue(cond.parameter, 'arg0') ?? '';
    const arg1 = paramValue(cond.parameter, 'arg1') ?? '';
    const negate = paramValue(cond.parameter, 'negate') === 'true';
    const ignoreCase = paramValue(cond.parameter, 'ignore_case') === 'true';
    const op = cond.type ? GTM_OPERATOR_MAP[cond.type] : undefined;
    const varRef = resolveVariableRef(arg0, urlVars);

    if (varRef.isUrlVar && op) {
      rules.push({
        variable: varRef.variable,
        operator: op,
        value: arg1,
        negate,
        ignoreCase,
      });
    } else {
      unevaluated.push(
        `${varRef.name || 'Bedingung'} ${cond.type ?? ''} ${arg1}`.trim(),
      );
    }
  }

  return { rules, unevaluated };
}

function extractLookupTableItems(
  parsed: ParsedGtmContainer,
  targetUrl: string,
  locale: Locale = 'de',
): DependencyItem[] {
  const items: DependencyItem[] = [];
  const en = locale === 'en';

  for (const v of parsed.variables) {
    if ((v.type !== 'smm' && v.type !== 'remm') || !v.name) continue;
    const input = paramValue(v.parameter, 'input') ?? '';
    const varRef = resolveVariableRef(input, parsed.urlVariables);
    if (!varRef.isUrlVar) continue;

    const mapParam = v.parameter?.find((p) => p.key === 'map');
    const operator: RuleOperator = v.type === 'remm' ? 'regex' : 'equals';
    const ignoreCase = paramValue(v.parameter, 'ignoreCase') === 'true';
    // In GTM RegEx tables (remm), "Full Matches Only" defaults to true unless explicitly set to "false".
    const fullMatch = v.type === 'remm' && paramValue(v.parameter, 'fullMatch') !== 'false';

    for (const row of mapParam?.list ?? []) {
      const key = row.map?.find((m) => m.key === 'key')?.value;
      const val = row.map?.find((m) => m.key === 'value')?.value;
      if (!key) continue;

      const ruleValue = fullMatch ? `^(?:${key})$` : key;
      const rule: UrlRule = {
        variable: varRef.variable,
        operator,
        value: ruleValue,
        ignoreCase,
      };
      if (evaluateUrlRule(rule, targetUrl)) {
        items.push({
          id: `gtm-table-${v.variableId ?? v.name}-${key}`,
          category: 'gtm',
          kind: 'rule',
          title: en
            ? `Variable "${v.name}" (${v.type === 'remm' ? 'RegEx' : 'Lookup'} Table)`
            : `Variable „${v.name}“ (${v.type === 'remm' ? 'RegEx' : 'Lookup'}-Tabelle)`,
          subtitle: en
            ? `Key "${key}" → Value "${val ?? ''}"`
            : `Schlüssel „${key}“ → Wert „${val ?? ''}“`,
          matchConfidence: 'rule',
          matchedOn: targetUrl,
          rules: [rule],
          unevaluated: [
            en
              ? 'Verify tags that read this variable'
              : 'Abhängige Tags prüfen, die diese Variable lesen',
          ],
          sourceRef: parsed.containerId,
        });
      }
    }
  }

  return items;
}

function extractCustomScriptInferredItems(
  parsed: ParsedGtmContainer,
  targetPath: string,
  targetUrl: string,
  locale: Locale = 'de',
): DependencyItem[] {
  if (!targetPath || targetPath === '/') return [];
  const items: DependencyItem[] = [];
  const en = locale === 'en';
  const normalizedNeedle = targetPath.endsWith('/') ? targetPath.slice(0, -1) : targetPath;
  if (normalizedNeedle.length < 3) return [];

  for (const tag of parsed.tags) {
    if (tag.type !== 'html') continue;
    const html = paramValue(tag.parameter, 'html') ?? '';
    if (html.includes(normalizedNeedle)) {
      items.push({
        id: `gtm-html-${tag.tagId ?? tag.name}`,
        category: 'gtm',
        kind: 'reference',
        title: en
          ? `Custom HTML Tag "${tag.name ?? tag.tagId}"`
          : `Custom-HTML-Tag „${tag.name ?? tag.tagId}“`,
        subtitle: en
          ? `Path text "${normalizedNeedle}" found inside HTML snippet`
          : `Pfad-Text „${normalizedNeedle}“ im HTML-Snippet gefunden`,
        matchConfidence: 'inferred',
        matchedOn: targetUrl,
        unevaluated: [
          en
            ? 'Manually verify text occurrence in Custom HTML'
            : 'Textfundstelle im Custom HTML manuell verifizieren',
        ],
        state: tag.paused ? 'paused' : 'active',
        sourceRef: parsed.containerId,
      });
    }
  }

  for (const v of parsed.variables) {
    if (v.type !== 'jsm') continue;
    const js = paramValue(v.parameter, 'javascript') ?? '';
    if (js.includes(normalizedNeedle)) {
      items.push({
        id: `gtm-js-${v.variableId ?? v.name}`,
        category: 'gtm',
        kind: 'reference',
        title: en
          ? `Custom JS Variable "${v.name ?? v.variableId}"`
          : `Custom-JS-Variable „${v.name ?? v.variableId}“`,
        subtitle: en
          ? `Path text "${normalizedNeedle}" found inside script`
          : `Pfad-Text „${normalizedNeedle}“ im Script gefunden`,
        matchConfidence: 'inferred',
        matchedOn: targetUrl,
        unevaluated: [
          en
            ? 'Manually verify text occurrence in Custom JS'
            : 'Textfundstelle in Custom JS manuell verifizieren',
        ],
        sourceRef: parsed.containerId,
      });
    }
  }

  return items;
}

/**
 * Evaluates a parsed GTM container against a URL (and its trailing-slash variant)
 * and emits strictly factual DependencyProviderResult entries.
 */
export function evaluateGtmContainer(
  parsed: ParsedGtmContainer,
  targetUrl: string,
  sourceMode: 'api' | 'import' | 'demo' = 'import',
  updatedAt: string = new Date().toISOString(),
  locale: Locale = 'de',
): DependencyProviderResult {
  const en = locale === 'en';
  const variants = buildTrailingSlashVariants(targetUrl);
  const items: DependencyItem[] = [];
  const seenIds = new Set<string>();

  const triggerMap = new Map<string, GtmTrigger>();
  for (const tr of parsed.triggers) {
    if (tr.triggerId) triggerMap.set(tr.triggerId, tr);
  }

  // Index tags referencing each trigger for richer context
  const tagsByTrigger = new Map<string, GtmTag[]>();
  for (const tag of parsed.tags) {
    for (const trigId of tag.firingTriggerId ?? []) {
      const list = tagsByTrigger.get(trigId) ?? [];
      list.push(tag);
      tagsByTrigger.set(trigId, list);
    }
  }

  for (const tr of parsed.triggers) {
    const trigId = tr.triggerId ?? tr.name ?? 'unknown';
    const { rules, unevaluated } = extractConditionRules(
      [...(tr.filter ?? []), ...(tr.autoEventFilter ?? []), ...(tr.customEventFilter ?? [])],
      parsed.urlVariables,
    );

    if (rules.length === 0) continue;

    // Non-pageview triggers (clicks, forms, custom events) carry implicit interaction condition
    if (
      tr.type &&
      tr.type !== 'PAGEVIEW' &&
      tr.type !== 'DOM_READY' &&
      tr.type !== 'WINDOW_LOADED'
    ) {
      unevaluated.push(en ? `Event type: ${tr.type}` : `Ereignistyp: ${tr.type}`);
    }

    const attachedTags = tagsByTrigger.get(trigId) ?? [];
    for (const variant of variants) {
      const allRulesMatch = rules.every((rule) => evaluateUrlRule(rule, variant));
      if (!allRulesMatch) continue;

      if (attachedTags.length === 0) {
        const id = `gtm-trigger-${trigId}`;
        if (seenIds.has(id)) continue;
        seenIds.add(id);
        items.push({
          id,
          category: 'gtm',
          kind: 'rule',
          title: en ? `Trigger "${tr.name ?? trigId}"` : `Trigger „${tr.name ?? trigId}“`,
          subtitle: en ? 'No active tag directly attached' : 'Kein aktiver Tag direkt verknüpft',
          matchConfidence: 'rule',
          matchedOn: variant,
          rules,
          unevaluated: unevaluated.length ? unevaluated : undefined,
          sourceRef: parsed.containerId,
        });
      } else {
        for (const tag of attachedTags) {
          const id = `gtm-tag-${tag.tagId ?? tag.name}-tr-${trigId}`;
          if (seenIds.has(id)) continue;
          seenIds.add(id);

          const tagUnevaluated = [...unevaluated];
          if (tag.blockingTriggerId && tag.blockingTriggerId.length > 0) {
            tagUnevaluated.push(
              en
                ? `${tag.blockingTriggerId.length} blocking exception trigger(s) attached`
                : `${tag.blockingTriggerId.length} Ausnahme-Trigger (Blocking) hinterlegt`,
            );
          }
          if (tag.consentSettings?.consentStatus === 'NEEDED') {
            tagUnevaluated.push(en ? 'Consent check required' : 'Consent-Prüfung erforderlich');
          }

          items.push({
            id,
            category: 'gtm',
            kind: 'rule',
            title: en
              ? `Tag "${tag.name ?? tag.tagId}" via Trigger "${tr.name ?? trigId}"`
              : `Tag „${tag.name ?? tag.tagId}“ über Trigger „${tr.name ?? trigId}“`,
            subtitle: rules
              .map((r) => `${r.variable} ${r.negate ? '!' : ''}${r.operator} ${r.value}`)
              .join(' ∧ '),
            matchConfidence: 'rule',
            matchedOn: variant,
            rules,
            unevaluated: tagUnevaluated.length ? tagUnevaluated : undefined,
            state: tag.paused ? 'paused' : 'active',
            sourceRef: parsed.containerId,
          });
        }
      }
      break;
    }
  }

  for (const tableItem of extractLookupTableItems(parsed, targetUrl, locale)) {
    if (!seenIds.has(tableItem.id)) {
      seenIds.add(tableItem.id);
      items.push(tableItem);
    }
  }

  const parsedTargetPath = new URL(targetUrl).pathname;
  for (const inferred of extractCustomScriptInferredItems(parsed, parsedTargetPath, targetUrl, locale)) {
    if (!seenIds.has(inferred.id)) {
      seenIds.add(inferred.id);
      items.push(inferred);
    }
  }

  const triggerGroupsCount = parsed.triggers.filter((t) => t.type === 'TRIGGER_GROUP').length;
  const gaps: string[] = [
    en
      ? 'Static rule evaluation: actual firing requires Preview / Consent testing'
      : 'Statische Regelauswertung: echte Auslösung erfordert Vorschau-/Consent-Test',
  ];
  if (triggerGroupsCount > 0) {
    gaps.push(
      en
        ? `${triggerGroupsCount} trigger group(s) in container not automatically evaluated`
        : `${triggerGroupsCount} Trigger-Gruppe(n) im Container nicht automatisch ausgewertet`,
    );
  }

  return {
    schemaVersion: 1,
    providerId: 'gtm',
    label: 'Google Tag Manager',
    status: 'ok',
    sourceMode,
    updatedAt,
    coverage: {
      scope: `${parsed.containerId} (Version ${parsed.versionName})`,
      gaps,
    },
    variantsChecked: variants,
    globalCount: parsed.globalTagCount,
    items,
  };
}
