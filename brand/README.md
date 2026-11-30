# Badminton Records brand kit

Hand-made (never overwritten): `logo.png` (= `png/logo.png`), `png/logo-mono-crimson.png`, `png/avatar.png`,
`png/banner.png`. `python3 brand/build.py` traces the two logos to vector and writes everything else
(needs `magick`, `potrace`, `fontTools`).

| Use | File |
|---|---|
| YouTube profile picture (800×800, shown as a circle) | `png/avatar.png` |
| YouTube banner (2560×1440) | `png/banner.png` |
| Symbol, full colour / one colour | `svg/logo.svg`, `svg/logo-mono-{white,crimson,ink}.svg` |
| Symbol + name, side by side | `svg/lockup-horizontal-{dark,light}[-mono].svg` |
| Symbol + name, stacked | `svg/lockup-stacked-{dark,light}[-mono].svg` |
| Name only | `svg/wordmark-{dark,light}.svg` |
| Favicons / app icons | `png/icon-{16,32,48,180,512}.png` |

`dark` = for dark backgrounds (white + crimson text), `light` = for light ones (ink + crimson).

Palette: ink `#08070a` · logo crimson `#cb2543` (app crimson `#ba0925`) · dark crimson `#6a182a` · white. Type: Barlow Condensed
Black/ExtraBold Italic (`fonts/`, SIL OFL), the app's display face. Text in the SVGs is outlined, no font needed.

## Match-type kits (`families/<id>/`: `tournois`, `interclub`, `jeux_libres`)

Per type, drawn by hand: `background.png` (2560×1440), `logo.png` (the mark in the type's colour), `template.png`
(the 16:9 YouTube thumbnail; the app draws the bands on it), `example.png` (reference only). `bash brand/families/build.sh`
writes what the video templates load: `video/assets/<id>/{background.jpg, portrait-bg.jpg, logo.png}`. The intro,
outro, Shorts frame and stings pick the kit from the type's colour (`family` variable, set by the server).
