#!/bin/sh
# Exit 0 only when the file is a zip that unzip can read and it is large enough to be
# Cricsheet's all_json.zip. On 27 and 28 Nov 2026 the download was HTTP 200 and about
# 12 KB of non-zip, which then failed the build with BadZipFile.
# CRICSHEET_MIN_BYTES overrides the 10 MiB floor (the tests use a tiny archive).
set -eu
file=${1:?usage: validate_cricsheet_zip.sh <zip>}
min=${CRICSHEET_MIN_BYTES:-10485760}
size=$(wc -c < "$file" | tr -d ' ')
if [ "$size" -lt "$min" ]; then
  echo "Cricsheet zip is ${size} bytes; need at least ${min}. A small HTTP 200 is not the archive." >&2
  exit 1
fi
unzip -tq "$file" >/dev/null
