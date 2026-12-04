#!/bin/sh
set -eu

export LC_ALL=C
repo=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
cd "$repo/supabase"

if [ "$(psql -XAtq -v ON_ERROR_STOP=1 -c "select to_regclass('public.profiles') is not null")" != "f" ]; then
  echo "Bootstrap requires a database without the LESICHI schema." >&2
  exit 1
fi

set -- -X -v ON_ERROR_STOP=1
for file in schema.sql rebook.sql admin.sql speakers.sql hardening.sql schedule.sql migrations/*.sql; do
  set -- "$@" -f "$file"
done
exec psql "$@"
