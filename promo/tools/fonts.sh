#!/bin/sh
# Makes the fixed cuts of the fonts that the film uses from Google Fonts' variable ones. From promo/.
set -e
from=https://raw.githubusercontent.com/google/fonts/main/ofl
curl -sfL -o fonts/noto-serif/OFL.txt "$from/notoserif/OFL.txt"
curl -sfL -o fonts/chivo-mono/OFL.txt "$from/chivomono/OFL.txt"
curl -sfL -o 'fonts/chivo-mono/ChivoMono[wght].ttf' "$from/chivomono/ChivoMono%5Bwght%5D.ttf"
all=$(mktemp -d)/NotoSerif.ttf
curl -sfL -o "$all" "$from/notoserif/NotoSerif%5Bwdth,wght%5D.ttf"
cut() {
	uvx --from 'fonttools[overlaps]' --with skia-pathops fonttools varLib.instancer "$all" \
		"wdth=$1" wght=600 --remove-overlaps -o "fonts/noto-serif/$2.ttf"
}
cut 62.5 NotoSerif-ExtraCondensedSemiBold
cut 80 NotoSerif-SubtitleSemiBold
