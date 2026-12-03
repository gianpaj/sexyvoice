# Changesets

This directory holds pending release notes managed with
[Changesets](https://changesets.dev/). Add one Markdown file for each
user-facing PR with `pnpm changeset`, targeting `@sexyvoice/web`.

After the frontmatter, keep the summary in the product changelog format:
`### Added` / `### Changed` / `### Fixed`, then a `####` feature area, then
bullets. Per-package `CHANGELOG.md` generation is disabled because the root
product changelog is canonical. `pnpm release:prepare` consumes these files at
release time, assembles root `Changelog.md`, bumps `apps/web/package.json`, and
regenerates `apps/web/data/changelog.ts`.

See `docs/changelog-format.md` for the full format and release workflow.
