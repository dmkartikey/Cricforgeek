#!/bin/sh
# Exit 0 only when the file is a zip that unzip can read and it is large enough to be
# Cricsheet's all_json.zip (about 151 MB). The default floor is 100 MB. The workflow
# lowers it to half the cached archive when that is smaller. CRICSHEET_MIN_BYTES overrides
# the floor (the tests use a tiny archive).
set -eu
file=${1:?usage: validate_cricsheet_zip.sh <zip>}
min=${CRICSHEET_MIN_BYTES:-100000000}
size=$(wc -c < "$file" | tr -d ' ')
if [ "$size" -lt "$min" ]; then
  echo "Cricsheet zip is ${size} bytes; need at least ${min}. A small HTTP 200 is not the archive." >&2
  exit 1
fi
unzip -tq "$file" >/dev/null
