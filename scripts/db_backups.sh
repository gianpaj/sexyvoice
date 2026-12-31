#!/bin/bash

set -e

if [ -z "$SUPABASE_DB_URL" ]; then
  echo "Error: SUPABASE_DB_URL is not set." >&2
  exit 1
fi

# export SUPABASE_DB_URL=postgresql://postgres:xxx@db.yyyy.supabase.co:5432/postgres

# Generate timestamp for backup files
TIMESTAMP=$(date +"%Y-%m-%dT%H_%M_%S")

# Run the CLI's bundled pg_dump instead of a Docker container. Intel Macs and
# Windows have no bundled pg_dump and still need Docker.
export SUPABASE_EXPERIMENTAL_STACK_ENABLED=1

mkdir -p backups

# Add the files to backups/ only after every dump succeeds, so the restore
# script never picks an incomplete backup.
TMP_DIR=$(mktemp -d backups/.tmp.XXXXXX)
trap 'rm -rf "$TMP_DIR"' EXIT

supabase db dump --remote="$SUPABASE_DB_URL" -f "$TMP_DIR/${TIMESTAMP}_roles.sql" --role-only

supabase db dump --remote="$SUPABASE_DB_URL" -f "$TMP_DIR/${TIMESTAMP}_schema.sql"

supabase db dump --remote="$SUPABASE_DB_URL" -f "$TMP_DIR/${TIMESTAMP}_data.sql" --data-only --use-copy

mv "$TMP_DIR"/*.sql backups/

# https://github.com/sesto-dev/supabase-database-backup/blob/main/.github/workflows/backup.yaml
