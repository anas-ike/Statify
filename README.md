# Statify

Your Spotify stats and a Wrapped-style summary, any time of year.
Live at [statify.lightsout.in](https://statify.lightsout.in/).

## Features

- Log in with Spotify (PKCE — no client secret in the browser)
- Profile, followers, saved tracks and followed artists counts
- Now playing and recently played
- Top tracks, top artists and top genres
- Your playlists
- Wrapped for 4 weeks, 6 months or all time:
  - #1 track and #1 artist
  - Listening personality
  - Average popularity, explicit ratio and track length
  - Genre and decade breakdowns
  - Downloadable / shareable Wrapped card (PNG)

Every section handles empty or unavailable Spotify data with a clear
message instead of a blank page.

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
