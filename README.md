<img src=".github/readme/banner.webp" alt="Badminton Records: every training match filmed, tagged and replayed point by point" width="100%">

<p align="center">
  <a href="https://badminton-records.vercel.app"><img src="https://img.shields.io/badge/live-badminton--records.vercel.app-c2394d?style=flat-square" alt="Live site"></a>
  <img src="https://img.shields.io/badge/Nuxt-4-ff9a8a?style=flat-square&logo=nuxt&logoColor=white" alt="Nuxt 4">
  <img src="https://img.shields.io/badge/Supabase-Postgres%20%2B%20Auth-ffd17b?style=flat-square&logo=supabase&logoColor=white" alt="Supabase">
  <img src="https://img.shields.io/badge/ffmpeg-renders-bba8ff?style=flat-square&logo=ffmpeg&logoColor=white" alt="ffmpeg">
</p>

At my club in Talence (U.S. Talence Badminton), we film three to six matches every training session. This site is where they end up. Each match gets tagged rally by rally (who won the point, which rallies were worth keeping), and from then on it can be **replayed point by point** instead of scrubbed through: a live scoreboard over the video, a timeline you can jump along, a score-flow graph per set.

The same tags drive everything after that: a **highlight film** of the starred rallies, **Shorts** framed for phones, and the upload to the [YouTube channel](https://www.youtube.com/@badrec-tim) with its end screen.

**Live:** [badminton-records.vercel.app](https://badminton-records.vercel.app) · in French and English, dark and light.

<table>
  <tr>
    <td width="50%"><img src=".github/readme/home.webp" alt="Landing page"><br><b>Every point on the record</b> · sessions filmed, matches online, hours of play.</td>
    <td width="50%"><img src=".github/readme/session.webp" alt="Latest session"><br><b>Sessions</b> · each training night with its matches, filmed end to end.</td>
  </tr>
  <tr>
    <td width="50%"><img src=".github/readme/videos.webp" alt="Video wall with filters"><br><b>The video wall</b> · search by player, club, venue; filter by result, format, type, tagging status.</td>
    <td width="50%"><img src=".github/readme/clip.webp" alt="Clip editor"><br><b>Clip editor</b> · a highlight film built from the starred rallies: trim, slow, grade, add a song, export with ffmpeg.</td>
  </tr>
</table>

## Tagging a match

<img src=".github/readme/mobile.webp" alt="Mobile menu" width="200" align="right">

The admin tagger plays the match and listens to the keyboard: one key for *point for us*, one for *point for them*, one to star a rally, one for a let, plus undo and redo. The scoring engine works out the score, the sets and the side changes from that log. The tagger saves 400 ms after the last keypress, so there's no save button.

Every binding can be changed in the cheat sheet under the video, and the defaults work on AZERTY as well as QWERTY.

<br clear="right">

<img src=".github/readme/tagger.webp" alt="The tagger: video, rally log, point strip" width="100%">

## From raw footage to YouTube

Each match is a lane in the **pipeline**: Raw → YouTube → Highlights → Shorts, with the step that needs you in crimson.

- **Raw**: the source is downloaded at the chosen quality; phone HDR is tone-mapped to SDR first.
- **YouTube**: the match is rendered with a branded intro and outro, the score at set ends and a picture correction ("Look" presets), then uploaded. End screens are set in YouTube Studio afterwards.
- **Highlights**: starred rallies, padded to the serve before and the beat after, laid end to end over a song whose beats are measured to place the cuts.
- **Shorts**: portrait (branded frame and scoreboard) or landscape, from the same picks.

Players come from the club roster, with licences and rankings read from MyFFBaD.

## Run it

```bash
pnpm install
pnpm db:start                 # Supabase in Docker
pnpm dev                      # http://localhost:3000
pnpm test                     # Vitest
```

There is no sign-up: `/login` only signs in. Create a local admin with `./scripts/create-admin.sh you@example.com 'password'`. Copy `.env.example` to `.env` for the YouTube and MyFFBaD keys.

## Docs

The [handbook](docs/HANDBOOK.md) has the details: design system and motion, the match page and its scoreboard, how the clip editor and its filter graph work, the admin, the tagging keyboard, tests, the local database, the YouTube import and the MyFFBaD lookup.

Built with Nuxt 4, Tailwind 4, Supabase (Postgres, Auth, row-level security), ffmpeg for every render and the YouTube Data API. Deployed on Vercel.
