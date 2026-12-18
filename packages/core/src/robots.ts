import type { Locale } from './schema.js';

export interface RobotsBotEvaluation {
  bot: string;
  group: 'search' | 'ai';
  allowed: boolean;
  matchedAgent: string | null;
  matchedRule: string | null;
}

export interface RobotsEvaluationReport {
  origin: string;
  robotsUrl: string;
  targetPath: string;
  statusCode?: number;
  fetchError?: string;
  sitemaps: string[];
  bots: RobotsBotEvaluation[];
}

export const DEFAULT_CRAWLERS: ReadonlyArray<{ bot: string; group: 'search' | 'ai' }> = [
  { bot: 'Googlebot', group: 'search' },
  { bot: 'Bingbot', group: 'search' },
  { bot: 'GPTBot', group: 'ai' },
  { bot: 'OAI-SearchBot', group: 'ai' },
  { bot: 'ClaudeBot', group: 'ai' },
  { bot: 'PerplexityBot', group: 'ai' },
  { bot: 'Google-Extended', group: 'ai' },
];

interface RobotsRule {
  type: 'allow' | 'disallow';
  pattern: string;
}

interface RobotsGroup {
  agents: string[];
  rules: RobotsRule[];
}

interface ParsedRobotsTxt {
  groups: RobotsGroup[];
  sitemaps: string[];
}

/**
 * Parses a robots.txt file according to RFC 9309 grouping rules:
 * consecutive User-agent lines share one group; rules belong to the active group.
 */
export function parseRobotsTxt(rawText: string): ParsedRobotsTxt {
  const groups: RobotsGroup[] = [];
  const sitemaps = new Set<string>();

  let currentGroup: RobotsGroup | null = null;
  let seenRuleInGroup = false;

  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) {
      if (currentGroup && seenRuleInGroup) {
        currentGroup = null;
        seenRuleInGroup = false;
      }
      continue;
    }

    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;

    const field = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (field === 'sitemap') {
      if (value) sitemaps.add(value);
      continue;
    }

    if (field === 'user-agent') {
      if (!value) continue;
      if (!currentGroup || seenRuleInGroup) {
        currentGroup = { agents: [], rules: [] };
        groups.push(currentGroup);
        seenRuleInGroup = false;
      }
      currentGroup.agents.push(value.toLowerCase());
      continue;
    }

    if ((field === 'disallow' || field === 'allow') && currentGroup) {
      seenRuleInGroup = true;
      // RFC 9309: empty Disallow value means "allow all" (no restriction rule)
      if (field === 'disallow' && value === '') continue;
      if (!value) continue;
      currentGroup.rules.push({ type: field, pattern: value });
    }
  }

  return { groups, sitemaps: [...sitemaps] };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

function matchesRobotsPattern(pattern: string, targetPathAndQuery: string): boolean {
  const endAnchored = pattern.endsWith('$');
  const core = endAnchored ? pattern.slice(0, -1) : pattern;
  const regexStr =
    '^' +
    core
      .split('*')
      .map(escapeRegExp)
      .join('.*') +
    (endAnchored ? '$' : '');
  try {
    return new RegExp(regexStr).test(targetPathAndQuery);
  } catch {
    return false;
  }
}

function evaluateBotAgainstParsed(
  parsed: ParsedRobotsTxt,
  bot: string,
  group: 'search' | 'ai',
  targetPathAndQuery: string,
): RobotsBotEvaluation {
  const botLower = bot.toLowerCase();

  // RFC 9309: specific User-agent group(s) take precedence over wildcard '*'
  let matchedAgent: string | null = null;
  const specificGroups = parsed.groups.filter((g) =>
    g.agents.some((a) => a !== '*' && (botLower === a || botLower.startsWith(a))),
  );

  let activeGroups: RobotsGroup[];
  if (specificGroups.length > 0) {
    activeGroups = specificGroups;
    matchedAgent =
      specificGroups[0].agents.find(
        (a) => a !== '*' && (botLower === a || botLower.startsWith(a)),
      ) ?? botLower;
  } else {
    activeGroups = parsed.groups.filter((g) => g.agents.includes('*'));
    if (activeGroups.length > 0) matchedAgent = '*';
  }

  let bestRule: RobotsRule | null = null;
  let bestLen = -1;

  for (const g of activeGroups) {
    for (const rule of g.rules) {
      if (!matchesRobotsPattern(rule.pattern, targetPathAndQuery)) continue;
      const len = rule.pattern.length;
      if (len > bestLen || (len === bestLen && rule.type === 'allow')) {
        bestLen = len;
        bestRule = rule;
      }
    }
  }

  if (!bestRule) {
    return {
      bot,
      group,
      allowed: true,
      matchedAgent,
      matchedRule: null,
    };
  }

  return {
    bot,
    group,
    allowed: bestRule.type === 'allow',
    matchedAgent,
    matchedRule: `${bestRule.type === 'allow' ? 'Allow' : 'Disallow'}: ${bestRule.pattern}`,
  };
}

/**
 * Evaluates a robots.txt response (status + text) for a given full URL across Search & AI crawlers.
 */
export function evaluateRobotsTxt(
  rawText: string,
  targetUrl: string,
  statusCode = 200,
  locale: Locale = 'de',
): RobotsEvaluationReport {
  let origin = '';
  let targetPath = '/';
  try {
    const parsedUrl = new URL(targetUrl);
    origin = parsedUrl.origin;
    targetPath = `${parsedUrl.pathname || '/'}${parsedUrl.search}`;
  } catch {
    origin = targetUrl;
  }
  const robotsUrl = origin ? `${origin}/robots.txt` : '/robots.txt';

  // RFC 9309 §2.3.1: 4xx on robots.txt means "no restrictions"
  if (statusCode >= 400 && statusCode < 500) {
    return {
      origin,
      robotsUrl,
      targetPath,
      statusCode,
      sitemaps: [],
      bots: DEFAULT_CRAWLERS.map((c) => ({
        bot: c.bot,
        group: c.group,
        allowed: true,
        matchedAgent: null,
        matchedRule:
          locale === 'en'
            ? `No robots.txt (HTTP ${statusCode})`
            : `Keine robots.txt (HTTP ${statusCode})`,
      })),
    };
  }

  // RFC 9309 §2.3.1: 5xx means temporary server failure (crawlers treat as full disallow/backoff)
  if (statusCode >= 500) {
    return {
      origin,
      robotsUrl,
      targetPath,
      statusCode,
      fetchError:
        locale === 'en'
          ? `robots.txt returned HTTP ${statusCode} (crawlers may treat 5xx as a temporary block).`
          : `robots.txt liefert HTTP ${statusCode} (Crawler behandeln 5xx ggf. als Blockade).`,
      sitemaps: [],
      bots: DEFAULT_CRAWLERS.map((c) => ({
        bot: c.bot,
        group: c.group,
        allowed: false,
        matchedAgent: null,
        matchedRule:
          locale === 'en' ? `Server error HTTP ${statusCode}` : `Serverfehler HTTP ${statusCode}`,
      })),
    };
  }

  const parsed = parseRobotsTxt(rawText);
  return {
    origin,
    robotsUrl,
    targetPath,
    statusCode,
    sitemaps: parsed.sitemaps,
    bots: DEFAULT_CRAWLERS.map((c) =>
      evaluateBotAgainstParsed(parsed, c.bot, c.group, targetPath),
    ),
  };
}
