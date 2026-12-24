# Statify

Your Spotify stats and a Wrapped-style summary, any time of year.
Live at [statify.lightsout.in](https://statify.lightsout.in/).

## Features

- Log in with Spotify (PKCE — no client secret in the browser)
- Home: profile, now playing, #1 track, top tracks/artists carousels,
  top genres, recently played and your playlists
- Top page: ranked Top 50 tracks or artists for 4 weeks, 6 months or all time
- Recently page: your last 50 plays with played-at times
- Wrapped: listening personality, #1 track/artist, top 5s, genres,
  decades, averages, and a downloadable / shareable Wrapped card (PNG)
- Search tracks, artists and playlists
- Track, artist and playlist detail pages, with preview player when
  Spotify provides one and "Open in Spotify" links
- Saved tracks, followed artists and followers counts

Spotify no longer shares audio-feature or related-artist data with newer
apps, so those sections show a clear note instead of blank space. Every
section handles empty or unavailable data gracefully.

## Run locally

```bash
npm install
cp .env.example .env   # add your Spotify Client ID
npm run dev
```

Add your redirect URI (for local dev, `http://localhost:5173/`) in the
Spotify developer dashboard for your app. The redirect URI is derived
from the current origin, so the same build works on any domain that is
registered in the dashboard.

## Build

```bash
npm run build
```

## Licence

MIT — see [LICENSE](LICENSE).
