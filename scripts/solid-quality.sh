#!/bin/sh
# Solids at Draft / Medium / Final on Fast V3 and Static (session 63).
# Usage: scripts/solid-quality.sh <specs dir> [case ...]   (run from the repo root)
# Prints one RESULT line and the last frame's crossings per run.
SPECS="$1"; shift
CLI=target/release/blown-cli
for c in ${@:-box300:70.2 vac400:100 pyr300:72.2}; do
  spec=${c%%:*}; p=${c##*:}
  for q in draft medium final; do
    case $q in draft) qf="";; medium) qf="--medium";; final) qf="--final";; esac
    for s in fast static; do
      case $s in fast) sf="--rev 3";; static) sf="--steel --rev 2";; esac
      n="q-$spec-$q-$s"
      $CLI run --solid "$SPECS/$spec.json" --name "$n" --pressure "$p" --thickness 0.8 $sf $qf --max-frames 800 2>&1 | grep -E "RESULT|solid:"
      $CLI check "runs/$n" 2>&1 | tail -1
    done
  done
done
