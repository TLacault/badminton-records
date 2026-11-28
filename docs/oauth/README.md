# YouTube API audit: links and screencast script

The audit unlocks public uploads: until it passes, every `videos.insert` from
this project (497826270501) is locked to private. Form answers are already
filled in the Brave tab; only the screencast and Submit are left.

## Diagrams (uploaded to the form, section 6)

Source: `diagrams.html` (render with headless Chrome, 1400×900 per page).

![Architecture](architecture-diagram.png)

![Upload user flow](user-flow-diagram.png)

## Links

| What | Link |
|---|---|
| OAuth Playground (consent screen) | https://developers.google.com/oauthplayground |
| Scopes to paste there | `https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.upload` |
| OAuth client (client ID, redirect URIs) | https://console.cloud.google.com/apis/credentials?project=497826270501 |
| Public site | https://badminton-records.vercel.app |
| Privacy policy | https://badminton-records.vercel.app/privacy |
| Terms | https://badminton-records.vercel.app/terms |
| Admin (local, `pnpm dev:hosted` first) | http://localhost:3000/admin |
| YouTube Studio | https://studio.youtube.com |
| Revocation page (connected apps) | https://myaccount.google.com/connections |
| Google Drive (share as "Anyone with the link") | https://drive.google.com |
| Audit form | https://support.google.com/youtube/contact/yt_api_form |

## Before recording

- OAuth Playground: gear (top right) → "Use your own OAuth credentials" → client ID and secret from `.env`.
- The OAuth client must list `https://developers.google.com/oauthplayground` as an authorized redirect URI.
- Restart `pnpm dev:hosted` and hard-reload the pipeline: no red errors on screen.
- Upload from the **Shorts** dock: it finishes processing in a minute or two.
- Site in **EN**.
- Studio will show the upload as **private (locked)**: that is what the audit lifts. Say it.

## Script (~2 min, voice-over or captions)

**1. Consent (0:00–0:30)**
OAuth Playground → paste both scopes in "Input your own scopes" → **Authorize APIs** → pick the channel account → hold on the consent screen (app name and both permissions readable). Click through the "unverified app" warning if shown (Advanced → Continue). Grant; stop at the authorization code, the new token is not needed.
> "The channel owner authorizes Badminton Records once, with two scopes only: read our channel's videos, and upload videos. No other user ever signs in."

**2. Public site (0:30–0:45)**
https://badminton-records.vercel.app → scroll to the footer → Privacy → scroll it.
> "Visitors don't sign in. Videos play in the YouTube player. The privacy policy covers the YouTube data we keep, the 30-day refresh, deletion within 7 days, and how to revoke access."

**3. Admin upload (0:45–1:20)**
http://localhost:3000/admin → a match → pipeline → Shorts dock → **Upload to YouTube** → show title, description, visibility, made-for-kids → **Upload to YouTube** → let the progress run to done.
> "Each upload starts only when I click. I choose the title, description, visibility and made-for-kids answer. The app uploads with videos.insert, then sets the thumbnail."

**4. Live on YouTube (1:20–1:45)**
https://studio.youtube.com → Content → wait for processing to finish → open the video: title, thumbnail, visibility "Private".
> "The video is on our channel with the details I set. It's locked to private until this audit passes."

**5. Revocation (1:45–2:00)**
https://myaccount.google.com/connections → "Badminton Records" → show its access and the remove button (don't remove).
> "The owner can revoke access here at any time; the data we got from YouTube is then deleted within 30 days."

## After recording

1. Upload to Drive, share as "Anyone with the link".
2. Put the link in the form's Section 4 "Special Instructions" (replacing the old one), and rebuild the conditional-evidence image (upload form + Studio) from the new recording.
3. Submit.
