export type ChangelogChangeType = 'added' | 'changed' | 'fixed';

export interface ChangelogEntry {
  /** Feature area grouping, matching the `####` subheading in `Changelog.md`. */
  area: string;
  /** PR numbers that shipped the change, linked in the panel. */
  prs?: number[];
  /** English entry text from `Changelog.md`, without PR links or code ticks. */
  text: string;
  type: ChangelogChangeType;
}

export interface ChangelogRelease {
  /** ISO 8601 release date, e.g. "2026-09-27". */
  date: string;
  /** Entries in the order they appear under the release in `Changelog.md`. */
  entries: ChangelogEntry[];
  /** Release version matching `apps/web/package.json` at release time. */
  version: string;
}

export interface ChangelogEntryFragment {
  area: string;
  /** Entry Markdown with inline formatting and PR links preserved. */
  markdown: string;
  type: ChangelogChangeType;
}

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const RELEASE_HEADER_PATTERN = /^## \[(\d+\.\d+\.\d+)\] - (\d{4}-\d{2}-\d{2})$/;
const PR_LINK_PATTERN = /\s*\[#(\d+)\]\([^)]*\)/g;

const CHANGE_TYPE_BY_HEADING: Record<string, ChangelogChangeType> = {
  Added: 'added',
  Changed: 'changed',
  Fixed: 'fixed',
};

/**
 * Parses a `YYYY-MM-DD` release date as a UTC calendar day, so formatting it
 * in UTC shows the same day in every time zone. Returns `null` when the value
 * is not a real calendar date (e.g. "2026-02-31").
 */
export function parseChangelogDate(date: string): Date | null {
  const match = ISO_DATE_PATTERN.exec(date);
  if (!match) {
    return null;
  }
  const [, year, month, day] = match;
  const parsed = new Date(
    Date.UTC(Number(year), Number(month) - 1, Number(day)),
  );
  return parsed.getUTCFullYear() === Number(year) &&
    parsed.getUTCMonth() === Number(month) - 1 &&
    parsed.getUTCDate() === Number(day)
    ? parsed
    : null;
}

function changeTypeForHeading(heading: string): ChangelogChangeType {
  const type = CHANGE_TYPE_BY_HEADING[heading];
  if (!type) {
    throw new Error(
      `Unsupported changelog change type "${heading}". Use Added, Changed, or Fixed.`,
    );
  }
  return type;
}

/**
 * Parses changelog entry Markdown without a release header. `###` headings
 * select the change type, `####` headings select the feature area, and each
 * top-level `- ` bullet becomes one entry. Continuation lines belong to the
 * preceding bullet. This is shared by the generated dashboard data and the
 * release script that assembles pending Changesets.
 */
export function parseChangelogEntryFragments(
  markdown: string,
): ChangelogEntryFragment[] {
  const entries: ChangelogEntryFragment[] = [];
  let area = '';
  let type: ChangelogChangeType | undefined;
  let pending: ChangelogEntryFragment | undefined;

  const flushPending = () => {
    if (!pending) {
      return;
    }
    entries.push({
      area: pending.area,
      markdown: pending.markdown.replace(/\s+/g, ' ').trim(),
      type: pending.type,
    });
    pending = undefined;
  };

  for (const line of markdown.split('\n')) {
    const trimmed = line.trim();
    const changeType = /^### (.+)$/.exec(trimmed);
    if (changeType) {
      flushPending();
      type = changeTypeForHeading(changeType[1].trim());
      continue;
    }
    const subheading = /^#### (.+)$/.exec(trimmed);
    if (subheading) {
      flushPending();
      area = subheading[1].trim();
      continue;
    }
    if (trimmed.startsWith('- ')) {
      flushPending();
      if (!(type && area)) {
        throw new Error(
          'Changelog entries must appear under both a change type (###) and a feature area (####).',
        );
      }
      pending = { area, markdown: trimmed.slice(2), type };
      continue;
    }
    if (trimmed.startsWith('#')) {
      flushPending();
      continue;
    }
    if (pending && trimmed) {
      pending.markdown += ` ${trimmed}`;
    }
  }
  flushPending();
  return entries;
}

/** Parses changelog entry Markdown into the plain-text shape rendered by the panel. */
export function parseChangelogEntriesMarkdown(
  markdown: string,
): ChangelogEntry[] {
  return parseChangelogEntryFragments(markdown).map((entry) => {
    const prs = [...entry.markdown.matchAll(/\[#(\d+)\]\([^)]*\)/g)].map(
      (match) => Number(match[1]),
    );
    return {
      area: entry.area,
      ...(prs.length > 0 ? { prs } : {}),
      text: entry.markdown
        .replace(PR_LINK_PATTERN, '')
        .replace(/`/g, '')
        .trim(),
      type: entry.type,
    };
  });
}

/** Parses the root `Changelog.md` release log into dashboard panel data. */
export function parseChangelogMarkdown(markdown: string): ChangelogRelease[] {
  const releases: ChangelogRelease[] = [];
  let current:
    | { bodyLines: string[]; date: string; version: string }
    | undefined;

  const flushRelease = () => {
    if (!current) {
      return;
    }
    releases.push({
      date: current.date,
      entries: parseChangelogEntriesMarkdown(current.bodyLines.join('\n')),
      version: current.version,
    });
  };

  for (const line of markdown.split('\n')) {
    const header = RELEASE_HEADER_PATTERN.exec(line.trim());
    if (header) {
      flushRelease();
      current = { bodyLines: [], date: header[2], version: header[1] };
      continue;
    }
    if (current) {
      current.bodyLines.push(line);
    }
  }
  flushRelease();
  return releases;
}
