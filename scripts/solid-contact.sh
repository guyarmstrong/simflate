#!/bin/sh
# Solids touching themselves under vacuum (session 63): crossings on every frame.
# Usage: scripts/solid-contact.sh <specs dir> spec:thickness ...   (run from the repo root)
SPECS="$1"; shift
CLI=target/release/blown-cli
for c in "$@"; do
  spec=${c%%:*}; t=${c##*:}
  for q in draft medium; do
    qf=""; [ $q = medium ] && qf="--medium"
    for s in v3 static v2; do
      case $s in v3) sf="--rev 2";; static) sf="--steel --rev 2";; v2) sf="--rev 1";; esac
      [ $s = v2 ] && [ $q = medium ] && continue
      n="c-$spec-t$t-$q-$s"
      $CLI run --solid "$SPECS/$spec.json" --name "$n" --pressure 100 --thickness "$t" $sf $qf --max-frames 400 2>&1 | grep -E "RESULT|rror" | sed 's/ -> runs.*//'
      $CLI check "runs/$n" all 2>&1 | awk '/crossing pairs/ {n++; if ($3+0>0) {bad++; if ($3+0>mx) mx=$3+0}} END {printf "  frames %d, frames with crossings %d, worst %d pairs\n", n, bad, mx}'
    done
  done
done
