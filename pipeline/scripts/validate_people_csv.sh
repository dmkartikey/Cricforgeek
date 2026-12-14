#!/bin/sh
# Exit 0 only when the file is Cricsheet's player registry: a header that starts with
# identifier, and enough data rows to be the real file (about 19,000). The default floor
# is 10,000, used when there is no cached file. With a cache, the workflow sets the
# floor to about 90% of that file's row count.
# PEOPLE_MIN_ROWS overrides the floor (the tests use a few rows).
set -eu
file=${1:?usage: validate_people_csv.sh <csv>}
min=${PEOPLE_MIN_ROWS:-10000}
header=$(head -n 1 "$file" | tr -d '\r')
case "$header" in
  identifier,*) ;;
  *)
    echo "people.csv header does not start with identifier. A small HTTP 200 is not the registry." >&2
    exit 1
    ;;
esac
rows=$(awk 'NR>1 && $0 !~ /^[[:space:]]*$/ { n++ } END { print n+0 }' "$file")
if [ "$rows" -lt "$min" ]; then
  echo "people.csv has ${rows} data rows; need at least ${min}." >&2
  exit 1
fi
