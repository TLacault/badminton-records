# Audio sources

Every file here and where it came from. Nothing third-party is used without a licence line.

| File | Origin | Licence |
|---|---|---|
| `whoosh.wav` | Synthesised with ffmpeg (pink noise, band-limited, exponential fade) | Own work |
| `impact.wav` | Synthesised with ffmpeg (55 Hz sine + low-passed brown-noise hit) | Own work |
| `sting.wav` | `whoosh.wav` + `impact.wav` at 0.33 s (the intro's logo slam) | Own work |

Regenerate:

```bash
ffmpeg -y -f lavfi -i "anoisesrc=c=pink:d=0.7:a=0.9" -af "highpass=f=300,lowpass=f=6000,afade=t=in:d=0.45:curve=exp,afade=t=out:st=0.5:d=0.2,volume=0.8" -ar 48000 -ac 2 whoosh.wav
ffmpeg -y -f lavfi -i "sine=f=55:d=1.2" -f lavfi -i "anoisesrc=c=brown:d=0.25:a=1" -filter_complex "[0]volume=1.6,afade=t=out:st=0:d=1.2:curve=exp[a];[1]lowpass=f=900,afade=t=out:st=0:d=0.25[b];[a][b]amix=inputs=2:normalize=0,alimiter=limit=0.9" -ar 48000 -ac 2 impact.wav
ffmpeg -y -i whoosh.wav -i impact.wav -filter_complex "[1]adelay=330|330[i];[0][i]amix=inputs=2:normalize=0,apad=pad_dur=1,atrim=0:2,alimiter=limit=0.9" -ar 48000 -ac 2 sting.wav
```

## Kit v2 (`kit/`, recorded, in review)

Cut from Freesound downloads by `design/found.py` (trim, tail fade, high-pass, −1 dBFS peak). All **CC0**
(public domain: no attribution required, cleared for monetised YouTube); listed anyway so each can be traced.
Found with Freesound's `license:"Creative Commons 0"` filter.

| File | Source | Licence |
|---|---|---|
| `kit/whoosh-a.wav` | [Whoosh Fast Pass-By](https://freesound.org/people/Qvantor/sounds/877978/) by Qvantor | CC0 |
| `kit/whoosh-b.wav` | [Swoosh](https://freesound.org/people/florianreichelt/sounds/459999/) by florianreichelt | CC0 |
| `kit/whoosh-c.wav` | [Swoosh.wav](https://freesound.org/people/AudioPapkin/sounds/432292/) by AudioPapkin | CC0 |
| `kit/whoosh-soft.wav` | [Swipe Whoosh](https://freesound.org/people/qubodup/sounds/60007/) by qubodup | CC0 |
| `kit/whoosh-low.wav` | [Woosh](https://freesound.org/people/florianreichelt/sounds/683096/) by florianreichelt | CC0 |
| `kit/hit-a.wav` | [Impact sfx 027.wav](https://freesound.org/people/AudioPapkin/sounds/645898/) by AudioPapkin | CC0 |
| `kit/hit-b.wav` | [Sound Design Elements Impact SFX PS 020](https://freesound.org/people/AudioPapkin/sounds/755057/) by AudioPapkin | CC0 |
| `kit/hit-c.wav` | [Sound Design Elements Impact SFX PS 012](https://freesound.org/people/AudioPapkin/sounds/751843/) by AudioPapkin | CC0 |
| `kit/smash-a.wav` | [Badminton hit.WAV](https://freesound.org/people/14FPanskaBubik_Lukas/sounds/418533/) by 14FPanskaBubik_Lukas | CC0 |
| `kit/smash-b.wav` | [01_Badminton-6.wav](https://freesound.org/people/16HPanskaResatko_Matej/sounds/497962/) by 16HPanskaResatko_Matej | CC0 |
| `kit/kick-subby.wav` | [Subby Kick Drum](https://freesound.org/people/Mattc90/sounds/400707/) by Mattc90 | CC0 |
| `kit/kick-hard.wav` | [Kick_Drum_Hard_#3.wav](https://freesound.org/people/Renovatio871/sounds/190551/) by Renovatio871 | CC0 |
| `kit/kick-deep.wav` | [Hard_Subby_Kick.mp3](https://freesound.org/people/NoirPantalon/sounds/102130/) by NoirPantalon | CC0 |
| `kit/thud-low.wav` | [Low Thud](https://freesound.org/people/Qvantor/sounds/879272/) by Qvantor | CC0 |
| `kit/thud.wav` | [Thud.wav](https://freesound.org/people/Bird_man/sounds/275160/) by Bird_man | CC0 |
| `kit/smash-tennis.wav` | [Tennis smash](https://freesound.org/people/gprosser/sounds/412863/) by gprosser | CC0 |
| `kit/punch.wav` | [PUNCH-BOXING-03.wav](https://freesound.org/people/newagesoup/sounds/348242/) by newagesoup | CC0 |
| `kit/snare.wav` | [Punchy Snare](https://freesound.org/people/WillOlis/sounds/240434/) by WillOlis | CC0 |

## Music (optional, picked by Tim)

Drop these in and the render uses them; without them the intro and outro carry only the sound design.

- `intro-music.mp3`: under the intro (6 s, faded out).
- `outro-music.mp3`: under the outro (15 s, faded out).

Take them from the **YouTube Audio Library** (YouTube Studio → Audio library, filter "No attribution
required"): cleared for monetised YouTube videos and never claimed by Content ID. Add a row above with the
track name and its licence line.

## Fire kit (`kit/fire/`, live) and the lab's other styles

Alternative styles for the 3D bookends, same roles as `kit/`, cut by `brand/lab/kits.py` from Freesound previews.
All **CC0**, each licence checked on its page. **Fire** was chosen (2026-12-15): its eight sounds are copied
to `kit/fire/` and `design/cues.py` builds every cue from them; the recorded kit stays in `kit/` itself.

| File | Source | Licence |
|---|---|---|
| `lab/kits/fire/whoosh-a.wav` | [Short-Fireball-Woosh](https://freesound.org/people/wjl/sounds/267887/) by wjl | CC0 |
| `lab/kits/fire/whoosh-b.wav` | [Basic Fire Whoosh 2](https://freesound.org/people/LookIMadeAThing/sounds/260555/) by LookIMadeAThing | CC0 |
| `lab/kits/fire/whoosh-c.wav` | [Basic Fire whoosh](https://freesound.org/people/LookIMadeAThing/sounds/260554/) by LookIMadeAThing | CC0 |
| `lab/kits/fire/whoosh-soft.wav` | [fire-whoosh.wav](https://freesound.org/people/hnhnh/sounds/244926/) by hnhnh | CC0 |
| `lab/kits/fire/whoosh-low.wav` | [Fireball, Woosh, Pass, fast](https://freesound.org/people/julianmateo_/sounds/522705/) by julianmateo_ | CC0 |
| `lab/kits/fire/hit-a.wav` | [Fireball Explosion](https://freesound.org/people/Blankened/sounds/431174/) by Blankened | CC0 |
| `lab/kits/fire/hit-b.wav` | [Flame Burst](https://freesound.org/people/magnuswaker/sounds/592572/) by magnuswaker | CC0 |
| `lab/kits/fire/smash-a.wav` | [Fire Burst Flash](https://freesound.org/people/Za-Games/sounds/539972/) by Za-Games | CC0 |
| `lab/kits/cyber/whoosh-a.wav` | [Cyber Swoosh_09](https://freesound.org/people/s-cheremisinov/sounds/402229/) by s-cheremisinov | CC0 |
| `lab/kits/cyber/whoosh-b.wav` | [Cyberpunk Glitch Hologram Transition Whoosh](https://freesound.org/people/brktkrgll/sounds/856168/) by brktkrgll | CC0 |
| `lab/kits/cyber/whoosh-c.wav` | [Glitch Transition](https://freesound.org/people/Qvantor/sounds/881742/) by Qvantor | CC0 |
| `lab/kits/cyber/whoosh-soft.wav` | [digital_wooshes_eleven](https://freesound.org/people/emptysound/sounds/205991/) by emptysound | CC0 |
| `lab/kits/cyber/whoosh-low.wav` | [Digital Data Whoosh](https://freesound.org/people/qubodup/sounds/222493/) by qubodup | CC0 |
| `lab/kits/cyber/hit-a.wav` | [Impact 2](https://freesound.org/people/CAT-FOX_ALEX/sounds/864049/) by CAT-FOX_ALEX | CC0 |
| `lab/kits/cyber/hit-b.wav` | [Cinematic Impact Climax Intro SFX](https://freesound.org/people/BurghRecords/sounds/415278/) by BurghRecords | CC0 |
| `lab/kits/cyber/smash-a.wav` | [Hologram Panel Close - Optical Phase](https://freesound.org/people/oddwaveaudio/sounds/886118/) by oddwaveaudio | CC0 |
