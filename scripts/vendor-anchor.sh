#!/usr/bin/env bash
# Refresh src/vendor/annoquest-anchor.ts from an annoquest checkout.
#   scripts/vendor-anchor.sh [path to an annoquest checkout]   (default: ../../i/annoquest)
#
# The anchoring core is annoquest's (https://github.com/i2mint/annoquest, MIT). It is
# exported there as `annoquest/anchor` from 0.3.1 on. Until that version is on npm this
# package carries a pinned copy; the copy is never edited here: a fix goes upstream,
# then this script is run again. The copy goes when annoquest/anchor is on npm: then depend
# on it (docs/research/annotation-capture-home.md records the choice).
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
src="${1:-$here/../../i/annoquest}"
out="$here/src/vendor/annoquest-anchor.ts"
commit="$(git -C "$src" rev-parse HEAD)"
git -C "$src" diff --quiet HEAD -- src/anchor.ts || { echo "src/anchor.ts has uncommitted changes in $src" >&2; exit 1; }
{
  echo "// SPDX-License-Identifier: MIT"
  echo "// $(sed -n 's/^Copyright/Copyright/p' "$src/LICENSE" | head -1)"
  echo "// VENDORED, DO NOT EDIT: annoquest's src/anchor.ts (https://github.com/i2mint/annoquest, MIT),"
  echo "// commit $commit. Refresh with scripts/vendor-anchor.sh; fixes go upstream."
  echo "// The only change: the Quote type is declared here instead of imported from annoquest's spec."
  echo "/* eslint-disable */"
  sed -e "s#^import type { Quote } from './spec';#/** W3C TextQuoteSelector, plus which occurrence it was (annoquest's Quote). */\nexport interface Quote { exact: string; prefix?: string; suffix?: string; occurrence?: number }#" "$src/src/anchor.ts"
} > "$out"
grep -q "export interface Quote" "$out" || { echo "the Quote import line changed upstream: update this script" >&2; exit 1; }
echo "wrote $out from $commit"
