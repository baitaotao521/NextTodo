#!/bin/zsh
# The paper theme's serif (docs/ui/themes.md#纸张): Noto Serif SC, regular and bold, cut to the characters
# of GB 2312's first level and its symbols, ASCII, Latin-1 and the common punctuation, as woff2 in
# src/fonts, with their license. Needs curl and uv (for fonttools). Characters cut off fall back to the system's serif.
set -euo pipefail
cd "${0:A:h}/.."

# Google Fonts' static instances, as packaged on npm.
PACKAGE=https://registry.npmjs.org/@expo-google-fonts/noto-serif-sc/-/noto-serif-sc-0.4.4.tgz
tmp=$(mktemp -d)
trap '/bin/rm -rf "$tmp"' EXIT

curl -fsSL "$PACKAGE" | tar -xz -C "$tmp"
# GB 2312: rows 0xA1–0xA9 its symbols, 0xB0–0xD7 the first level of hanzi.
python3 -I -c '
import sys
rows = [*range(0xA1, 0xAA), *range(0xB0, 0xD8)]
chars = (bytes([r, c]).decode("gb2312", "ignore") for r in rows for c in range(0xA1, 0xFF))
sys.stdout.write("".join(chars))
' > "$tmp/chars.txt"
mkdir -p src/fonts
for weight in 400Regular 700Bold; do
  uvx --from 'fonttools[woff]==4.69.1' pyftsubset "$tmp/package/$weight/NotoSerifSC_$weight.ttf" \
    --text-file="$tmp/chars.txt" --unicodes='U+0020-007E,U+00A0-00FF,U+2000-206F,U+3000-303F,U+FF00-FFEF' \
    --layout-features='*' --no-hinting --flavor=woff2 --output-file="src/fonts/noto-serif-sc-${weight:0:3}.woff2"
done
# The license goes with the fonts: the template's text, under the fonts' copyright.
{
  echo "Copyright (c) 2017-2024 Adobe (http://www.adobe.com/)."
  curl -fsSL https://openfontlicense.org/documents/OFL.txt | tail -n +6
} > src/fonts/OFL.txt
