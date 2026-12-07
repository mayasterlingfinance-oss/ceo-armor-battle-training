#!/usr/bin/env bash
# Draft sweep: runs the official local test (arena-sim.mjs + local-test.mjs from api.battle.training/sdk)
# for several 12-point drafts and prints the win rate of each. Usage: ./sweep-drafts.sh [seeds]
set -euo pipefail
SEEDS=${1:-12}
for f in arena-sim.mjs local-test.mjs; do [ -f "$f" ] || curl -fsS -o "$f" "https://api.battle.training/sdk/$f"; done
for d in "mbt,mbt,mbt" "mbt,mbt,apc" "mbt,mbt,scout,scout" "apc,mbt,engineer,scout"; do
  sed "s/const DRAFT = .*/const DRAFT = \"$d\".split(\",\");/" ceo-armor.js > /tmp/ceo-armor-sweep.js
  printf '%-26s ' "$d"; node local-test.mjs /tmp/ceo-armor-sweep.js --rules s3 --seeds "$SEEDS" --quiet | grep -o 'win rate [0-9.]*%'
done
