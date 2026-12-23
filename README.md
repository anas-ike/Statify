# Statify

Explore your Spotify stats and uncover your music insights.

**Live:** https://statify-xi.vercel.app/

## Features

- Top artists, tracks, recently played and currently playing
- Stats for the last 4 weeks, last 6 months and all time
- Browse your playlists and export similar tracks as a new playlist
- Track details with audio features and related tracks
- Artist genres, popularity, top tracks and similar artists

## Setup

1. Create an app in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard).
2. Add this exact Redirect URI to the app:

   ```
   https://statify-xi.vercel.app/
   ```

   If you also deploy to GitHub Pages, add `https://anas-ike.github.io/Statify/` too.

   For local development also add `http://localhost:5173/`.
3. The Client ID is set in `.env.production`. It is public in a browser
   app — never add the Client Secret.
4. Push to `main`. Vercel builds the site and deploys it to production.

## Local development

```bash
yarn install
cp .env.example .env   # then fill in VITE_SPOTIFY_CLIENT_ID
yarn dev
```

## Credit and licence

Statify is a rebranded fork of [mewstify](https://github.com/lrmn7/mewstify)
by [lrmn7](https://github.com/lrmn7). The original licence is kept in
[LICENSE](LICENSE); the package metadata declares `AGPL-3.0-or-later`.

Statify is not affiliated with Spotify AB. Data is provided by Spotify AB.
