# Changelog Format

Use [`Changelog.md`](../Changelog.md) as the release log for completed
releases only. It is generated from [Changesets](https://changesets.dev/)
files; do not edit release entries in it by hand.

## Contributor workflow: add a Changeset with each user-facing PR

When a PR changes behavior that users should see in release notes, add a
changeset before requesting review:

```bash
pnpm changeset
```

Target `@sexyvoice/web` and choose the semver bump for the user-facing impact:

- `patch` for a fix or small correction
- `minor` for a backwards-compatible feature or meaningful enhancement
- `major` for a breaking change

Changesets are Markdown files in `.changeset/`. After the frontmatter, write
the entry in the product changelog structure: change type first, then feature
area, then one or more bullets. Link the PR inline when available.

```md
---
"@sexyvoice/web": minor
---

### Added

#### Voice generation

- Added a user-facing capability with specific impact.
  [#123](https://github.com/gianpaj/sexyvoice/pull/123)
```

Use these change-type headings exactly:

```md
### Added

### Changed

### Fixed
```

Use feature-area subheadings such as:

```md
#### External API

#### Voice generation

#### Cloning

#### Internal
```

A changeset can contain multiple sections, areas, or bullets when one PR has
multiple user-facing effects. PRs with no user-facing impact do not need a
changeset. CI validates the format of any changesets that are present with
`pnpm changesets:validate`.

## Release workflow: assemble `Changelog.md`

Releases are prepared from the pending changesets on `main`:

```bash
pnpm release:prepare -- --date YYYY-MM-DD
```

`--date` defaults to the current UTC date. The script:

1. Reads and validates pending `.changeset/*.md` files with Changesets.
2. Runs `changeset version`, which applies the highest requested semver bump to
   `apps/web/package.json` and consumes the changeset files.
3. Merges the changeset entries by change type and feature area, prepends a new
   `## [<package-version>] - <YYYY-MM-DD>` section to root `Changelog.md`, and
   preserves Markdown formatting and PR links.
4. Regenerates `apps/web/data/changelog.ts` from `Changelog.md` for the
   dashboard changelog panel.

Review and commit those generated changes with the release. To inspect the
release section without writing files, run:

```bash
pnpm release:prepare -- --dry-run --date YYYY-MM-DD
```

After the release commit is merged or pushed, create the tag and GitHub release
with:

```bash
bash scripts/create-release.sh
```

`create-release.sh` reads the newest `Changelog.md` release header, verifies
that its version matches `apps/web/package.json`, tags the release date, and
uses that changelog section as the GitHub release notes.

## Generated dashboard data

`apps/web/data/changelog.ts` is generated. Do not edit its entries by hand.
After changing `Changelog.md` generation logic, regenerate it with:

```bash
pnpm changelog:generate
```

`apps/web/tests/changelog.test.ts` parses root `Changelog.md` and verifies
that the generated data covers the same releases, dates, entries, types, areas,
and PR links in the same order. The panel copy is English only; changelog text
is not translated into `apps/web/messages/`.

## Required format

- Keep releases in reverse chronological order.
- Do not add an `Unreleased` section.
- Use ISO 8601 dates: `YYYY-MM-DD`.
- Use this header format for each release:

```md
## [<package-version>] - <YYYY-MM-DD>
```

- The version in the release header must match `apps/web/package.json`.
- Organize each release by change type first, then by feature area.
- Omit empty change-type sections and empty feature groups.

## Writing rules

- Write entries from the user's perspective, not as copied git log lines.
- Keep bullets specific; avoid vague summaries like "bug fixes" or
  "performance improvements" without details.
- Only include items supported by repo history.
- Link PRs inline when available.
- Keep each bullet under the most relevant feature area within its
  `Added`/`Changed`/`Fixed` section.
- Use `External API` only for the public API under `app/api/v1/*`.
- Do not put internal app routes under `External API`; changes to
  non-`/api/v1/*` routes belong under the front-end feature they support
  or under `Internal` when they are cross-cutting.
- If a change came from direct commits instead of a PR, describe the
  user-facing outcome without inventing extra scope.
- Do not add speculative items, placeholders, or future work.

## Release template

```md
# Changelog

## [2026.10.0] - 2026-12-01

### Added

#### Cloning

- Added a cloning capability with a supporting PR link. [#123](https://github.com/gianpaj/sexyvoice/pull/123)

### Changed

#### External API

- Updated a public `/api/v1/*` capability with clear user-facing wording.

### Fixed

#### Internal

- Corrected a shipped internal regression with specific impact.
```

## Checklist for releases

- Confirm every user-facing PR since the previous release has a changeset.
- Run `pnpm release:prepare` and review the generated diff.
- Confirm the release version in `apps/web/package.json`.
- Confirm `apps/web/data/changelog.ts` was regenerated, not edited manually.
- If the public API changed, also update the API version in
  `lib/api/openapi.ts`.
- Confirm every item is supported by merged PRs or direct commits.
- Reserve `External API` for public `app/api/v1/*` changes only.
- Keep the newest release at the top.
