# Agent Note: Shared operator script tooling

Status: implemented — S1 of [#779](https://github.com/gianpaj/sexyvoice/issues/779)

## Decisions

- `scripts/lib/cli.mts` owns env precedence, input paths, flags and the entry
  guard. Paths passed as arguments resolve from `INIT_CWD`, but default
  reports remain in the package directory so `scripts/.gitignore` covers
  sensitive output. Explicit env files must exist; a typo must not fall
  through to another environment.
- `createScriptAdminClient` prints the target and access mode before the first
  request. A read-only client allows only GET and HEAD.
- The scripts package owns command definitions; root aliases delegate.
  Upload commands and voice catalog SQL share R2 keys and URLs. Checksums,
  JSON outputs, CSV and ffmpeg each have a shared helper.

## Follow-up

The disposable-email checker, call-analysis commands, credit write paths and
provider imports are unchanged by S1. S2 will consolidate credit adjustments
and S3 will share provider IDs and storage folders with the web app.
