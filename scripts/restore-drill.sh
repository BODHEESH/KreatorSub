#!/bin/sh
# Backs up the Compose database, restores it beside the original, and compares the two.
set -eu
db() { docker compose exec -T postgres "$@"; }
db pg_dump -U kreator -Fc kreatorsub > backup.dump
db dropdb -U kreator --if-exists --force restore_check
db createdb -U kreator restore_check
db pg_restore -U kreator --exit-on-error -d restore_check < backup.dump
sum='SELECT (SELECT count(*) FROM "User"), (SELECT count(*) FROM "Video"), (SELECT count(*) FROM "LedgerEntry"), (SELECT sum("debitPaise") - sum("creditPaise") FROM "LedgerEntry"), (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal)'
a=$(db psql -U kreator -d kreatorsub -Atc "$sum")
b=$(db psql -U kreator -d restore_check -Atc "$sum")
echo "original: $a"; echo "restored: $b"
[ "$a" = "$b" ] || { echo 'The restored copy is different.'; exit 1; }
db dropdb -U kreator restore_check
echo 'Restore drill passed.'
