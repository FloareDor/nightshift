#!/usr/bin/env bash
# Builds a standalone git repo of the shop with a realistic history, for real agent runs:
#
#   1. shop: cart, checkout, coupons            (fixed + percent coupon code paths)
#   2. marketing: add SAVE10 for the winter sale  <- culprit: "type": "percentage" (code expects "percent")
#   3. checkout: friendlier heading             <- live HEAD, unrelated
#
# Env NIGHTSHIFT_DEP=github:FloareDor/nightshift#release makes a repo you can push and run in Actions.
# Then:  cd <dir> && ANTHROPIC_API_KEY=... npx nightshift-oncall run --event <this dir>/demo-event.json --dry-run
set -euo pipefail

here="$(cd "$(dirname "$0")/.." && pwd)"
pkg="$(cd "$here/../../packages/nightshift" && pwd)"
target="${1:?usage: make-demo-repo.sh <target-dir>}"
[ -e "$target" ] && { echo "$target already exists" >&2; exit 1; }

[ -f "$pkg/dist/cli.js" ] || (cd "$pkg" && npx tsc -p .)

mkdir -p "$target"
(cd "$here" && tar --exclude=node_modules --exclude=.next --exclude=scripts --exclude=next-env.d.ts -cf - .) | (cd "$target" && tar xf -)
cd "$target"

# outside the monorepo "workspace:*" means nothing: point at the local package, or at
# NIGHTSHIFT_DEP (e.g. github:FloareDor/nightshift#release) for a repo you will push to GitHub
# (a packed tarball, not file:$pkg: npm would symlink that, and Turbopack won't build through a symlink)
if [ -z "${NIGHTSHIFT_DEP:-}" ]; then
  tgz="$(cd "$pkg" && npm pack --silent --pack-destination "$target" 2>/dev/null | tail -1)"
  mv "$target/$tgz" "$target/.nightshift.tgz"
  NIGHTSHIFT_DEP="file:./.nightshift.tgz"
fi
DEP="$NIGHTSHIFT_DEP" node -e '
  const fs = require("fs");
  const p = JSON.parse(fs.readFileSync("package.json", "utf8"));
  p.dependencies.nightshift = process.env.DEP;
  fs.writeFileSync("package.json", JSON.stringify(p, null, 2) + "\n");
'

commit() { git -c user.name="$1" -c user.email="$2" commit -q -m "$3" --date "$4"; }

mkdir -p .github/workflows && cp "$pkg/templates/nightshift.yml" .github/workflows/nightshift.yml

git init -q -b main
cp data/coupons.json /tmp/nightshift-coupons.$$
node -e '
  const fs = require("fs");
  const c = JSON.parse(fs.readFileSync("data/coupons.json", "utf8")).filter((x) => x.code !== "SAVE10");
  fs.writeFileSync("data/coupons.json", JSON.stringify(c, null, 2) + "\n");
'
npm install --silent --no-audit --no-fund
git add -A
commit "Dana" "dana@example.com" "shop: cart, checkout, coupons" "2026-12-08T10:00:00Z"

mv /tmp/nightshift-coupons.$$ data/coupons.json
git add -A
commit "Sam" "sam@example.com" "marketing: add SAVE10 for the winter sale" "2026-12-11T09:40:00Z"

sed -i.bak 's#<h1>Checkout</h1>#<h1>Your order</h1>#' app/checkout/page.tsx && rm app/checkout/page.tsx.bak
git add -A
commit "Dana" "dana@example.com" "checkout: friendlier heading" "2026-12-11T10:55:00Z"

git log --oneline
echo
echo "demo repo ready: $target"
echo "event:           $here/scripts/demo-event.json"
