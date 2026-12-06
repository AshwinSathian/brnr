#!/bin/bash
# Design "tells" that must stay out of brnr-web/src (L7, Appendix A). Exits 1 on any hit.
set -u
# Emoji and arrows are multi-byte: match them as UTF-8, whatever the caller's locale.
export LC_ALL=en_US.UTF-8
cd "$(dirname "$0")/../brnr-web/src" || exit 1
fail=0
check() { # name, filter options..., pattern (always last)
  local name=$1; shift
  local hits
  # Tests name the tells they guard against; a <title> is a document title, not UI text.
  local raw rc
  # Filters go before the pattern, and a check's own --include comes first: GNU grep (CI) reads a
  # file that matches no filter as included when the first filter is an --exclude, so the
  # test-file excludes must come after it. BSD grep (macOS) and GNU then agree.
  local n=$#
  raw=$(grep -rnE "${@:1:n-1}" --exclude='*.test.ts' --exclude='*.test.tsx' -e "${!n}" .)
  rc=$?
  # 1 is "no match"; anything above is a broken pattern, which must not read as clean.
  if [ $rc -gt 1 ]; then echo "web-tells: grep failed ($rc) on: $name"; fail=1; return; fi
  hits=$(printf '%s\n' "$raw" | grep -v '<title>' | grep -v '^$')
  if [ -n "$hits" ]; then echo "web-tells: $name"; echo "$hits"; fail=1; fi
}
check "gradient text, stripes, glows, blur glass, uppercase, transition: all" \
  'gradient-text|repeating-linear-gradient|emberGlow|backdrop-filter|backdropFilter|textTransform|text-transform:\s*uppercase|transition: "all|transition:\s*all'
check "arrows typed into JSX text" --include='*.tsx' '>[^<{]*(→|↓)[^<]*<'
check "UI emoji outside the reaction set" --include='*.tsx' --exclude=MessageList.tsx '🔥|🚫|✅|💬|🔑|ⓘ|👤|🔒'
check "a middle dot as a separator in JSX text" --include='*.tsx' '>[^<{]* · [^<]*<'
check "deleted components" 'AmbientBackground|OnboardingPage|useFocusTrap'
check "colours in TSX (tokens only)" --include='*.tsx' '#[0-9A-Fa-f]{3,8}\b|rgba?\(|hsla?\(|oklch\('
check "the retired --fg token" 'var\(--fg\)'
# The brand site (brnr-site/src): the same visual tells, and no emoji in its pages.
cd ../../brnr-site/src || exit 1
check "site: gradient text, stripes, glows, blur glass, uppercase, transition: all" \
  'gradient-text|repeating-linear-gradient|backdrop-filter|text-transform:\s*uppercase|transition:\s*all'
check "site: UI emoji" --include='*.html' '🔥|🚫|✅|💬|🔑|ⓘ|👤|🔒'
[ $fail -eq 0 ] && echo "web-tells: clean"
exit $fail
