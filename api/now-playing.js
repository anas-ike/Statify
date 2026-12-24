// Statify now-playing card for the GitHub profile README.
// Uses the owner's own Spotify app (public Client ID) plus a refresh token
// stored only in Vercel env vars (SPOTIFY_REFRESH_TOKEN). No third party.
const CLIENT_ID = process.env.SPOTIFY_CLIENT_ID || '73eeca740a24405ebc203b30209c2858';

const esc = (s = '') => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cut = (s = '', n = 34) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

async function accessToken() {
  const refresh = process.env.SPOTIFY_REFRESH_TOKEN;
  if (!refresh) return null;
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh, client_id: CLIENT_ID }),
  });
  if (!res.ok) return null;
  const data = await res.json();
  return data.access_token || null;
}

async function spotify(token, path) {
  const res = await fetch('https://api.spotify.com/v1' + path, { headers: { Authorization: 'Bearer ' + token } });
  if (res.status === 204 || !res.ok) return null;
  return res.json();
}

async function coverDataUri(url) {
  if (!url) return null;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return 'data:' + (res.headers.get('content-type') || 'image/jpeg') + ';base64,' + buf.toString('base64');
  } catch { return null; }
}

function card({ title, artist, cover, playing, configured }) {
  const bars = playing
    ? [0, 1, 2, 3].map(i => `<rect x="${452 + i * 14}" y="86" width="8" height="26" rx="3" fill="#00ff9d"><animate attributeName="height" values="26;10;22;14;26" dur="${0.9 + i * 0.17}s" repeatCount="indefinite"/><animate attributeName="y" values="86;102;90;98;86" dur="${0.9 + i * 0.17}s" repeatCount="indefinite"/></rect>`).join('')
    : '';
  const label = !configured ? 'NOW PLAYING · SETUP PENDING' : playing ? 'NOW PLAYING ON SPOTIFY' : 'LAST PLAYED ON SPOTIFY';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="540" height="140" viewBox="0 0 540 140" role="img" aria-label="${esc(title)} by ${esc(artist)}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#050510"/><stop offset="1" stop-color="#0a1428"/></linearGradient></defs>
  <rect width="540" height="140" rx="16" fill="url(#g)" stroke="#00e5ff" stroke-opacity="0.55"/>
  ${cover ? `<image href="${cover}" x="18" y="18" width="104" height="104" preserveAspectRatio="xMidYMid slice"/>` : `<rect x="18" y="18" width="104" height="104" rx="10" fill="#12233f"/><text x="70" y="82" font-family="monospace" font-size="34" fill="#00ff9d" text-anchor="middle">♪</text>`}
  <rect x="18" y="18" width="104" height="104" rx="10" fill="none" stroke="#ff2ea6" stroke-opacity="0.6"/>
  <text x="140" y="42" font-family="monospace" font-size="12" letter-spacing="2" fill="#00ff9d">${label}</text>
  <text x="140" y="74" font-family="Verdana, sans-serif" font-size="21" font-weight="bold" fill="#ffffff">${esc(cut(title))}</text>
  <text x="140" y="100" font-family="Verdana, sans-serif" font-size="15" fill="#9fd8ff">${esc(cut(artist, 40))}</text>
  <text x="140" y="124" font-family="monospace" font-size="11" fill="#ff2ea6">LIGHTSOUT · STATIFY</text>
  ${bars}
</svg>`;
}

export default async function handler(req, res) {
  const go = req.query && (req.query.go === '1' || req.query.redirect === 'true');
  let track = null, playing = false;
  const token = await accessToken();
  if (token) {
    const now = await spotify(token, '/me/player/currently-playing');
    if (now && now.item) { track = now.item; playing = !!now.is_playing; }
    if (!track) {
      const recent = await spotify(token, '/me/player/recently-played?limit=1');
      track = recent?.items?.[0]?.track || null;
    }
  }
  if (go) {
    res.writeHead(302, { Location: track?.external_urls?.spotify || 'https://statify.lightsout.in/' });
    return res.end();
  }
  const cover = await coverDataUri(track?.album?.images?.[1]?.url || track?.album?.images?.[0]?.url);
  const svg = card({
    title: track?.name || 'Nothing playing right now',
    artist: track?.artists?.map(a => a.name).join(', ') || 'Lights.out.#0',
    cover, playing, configured: !!process.env.SPOTIFY_REFRESH_TOKEN,
  });
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  return res.status(200).send(svg);
}
