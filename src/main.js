import './style.css'

const CLIENT_ID = import.meta.env.VITE_SPOTIFY_CLIENT_ID
const REDIRECT_URI = window.location.origin + import.meta.env.BASE_URL
const SCOPES = [
  'user-read-email',
  'user-read-private',
  'user-read-recently-played',
  'user-read-currently-playing',
  'user-top-read',
  'playlist-read-private',
  'playlist-read-collaborative',
  'user-library-read',
  'user-follow-read',
].join(' ')

const app = document.querySelector('#app')
const RANGES = [
  { id: 'short_term', label: '4 weeks' },
  { id: 'medium_term', label: '6 months' },
  { id: 'long_term', label: 'All time' },
]
let range = 'medium_term'
const topCache = {}
let wrappedData = null

/* ---------- helpers ---------- */
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const img = (images) => (images && images.length ? images[images.length > 1 ? 1 : 0].url : '')
const artistsOf = (track) => (track.artists || []).map((a) => a.name).join(', ')
const fmtMs = (ms) => {
  const s = Math.round((ms || 0) / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
const emptyMsg = (text) => `<p class="empty">${esc(text)}</p>`

/* ---------- auth (PKCE, no secret) ---------- */
function randomString(len) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~'
  const bytes = crypto.getRandomValues(new Uint8Array(len))
  return [...bytes].map((b) => chars[b % chars.length]).join('')
}
async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
async function login() {
  const verifier = randomString(64)
  sessionStorage.setItem('statify_verifier', verifier)
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    scope: SCOPES,
    code_challenge_method: 'S256',
    code_challenge: await sha256(verifier),
  })
  window.location.href = `https://accounts.spotify.com/authorize?${params}`
}
function saveToken(data) {
  localStorage.setItem('statify_token', JSON.stringify({
    access: data.access_token,
    refresh: data.refresh_token || JSON.parse(localStorage.getItem('statify_token') || '{}').refresh || null,
    expires: Date.now() + (data.expires_in || 3600) * 1000,
  }))
}
function storedToken() {
  try { return JSON.parse(localStorage.getItem('statify_token')) } catch { return null }
}
async function tokenRequest(body) {
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...body }),
  })
  if (!res.ok) throw new Error(`Spotify login failed (${res.status})`)
  const data = await res.json()
  saveToken(data)
  return data.access_token
}
async function getToken() {
  const t = storedToken()
  if (!t) return null
  if (Date.now() < t.expires - 30000) return t.access
  if (t.refresh) {
    try {
      return await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh })
    } catch { /* fall through to re-login */ }
  }
  localStorage.removeItem('statify_token')
  return null
}
function logout() {
  localStorage.removeItem('statify_token')
  Object.keys(topCache).forEach((k) => delete topCache[k])
  renderLanding('You are logged out.')
}

/* ---------- Spotify API ---------- */
async function api(path) {
  const token = await getToken()
  if (!token) throw new Error('SESSION_EXPIRED')
  const res = await fetch(`https://api.spotify.com/v1/${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (res.status === 204) return null
  if (res.status === 401) {
    localStorage.removeItem('statify_token')
    throw new Error('SESSION_EXPIRED')
  }
  if (!res.ok) throw new Error(`Spotify returned ${res.status} for this section.`)
  return res.json()
}
async function topItems(kind, timeRange) {
  const key = `${kind}:${timeRange}`
  if (!topCache[key]) {
    const data = await api(`me/top/${kind}?time_range=${timeRange}&limit=50`)
    topCache[key] = data?.items || []
  }
  return topCache[key]
}
function genreCounts(artists) {
  const counts = new Map()
  artists.forEach((a) => (a.genres || []).forEach((g) => counts.set(g, (counts.get(g) || 0) + 1)))
  return [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count)
}

/* ---------- layout ---------- */
function shell(inner, loggedIn) {
  app.innerHTML = `
    <header class="topbar">
      <a class="brand" href="/"><span class="bars"><i></i><i></i><i></i><i></i></span>Statify</a>
      ${loggedIn ? '<button class="btn ghost" id="logoutBtn" type="button">Log out</button>' : ''}
    </header>
    <main class="wrap">${inner}</main>
    <footer class="footer">
      <p>Statify by Lights.out.#0 · Your data comes straight from Spotify and is not stored here.</p>
    </footer>`
  document.querySelector('#logoutBtn')?.addEventListener('click', logout)
}
function renderLanding(note = '') {
  shell(`
    <section class="hero">
      <p class="eyebrow">Your Spotify, in numbers</p>
      <h1>See your stats.<br />Get your Wrapped.</h1>
      <p class="lede">Top tracks, top artists, top genres — plus a Wrapped-style summary for 4 weeks, 6 months or all time. Any day of the year.</p>
      ${note ? `<p class="notice">${esc(note)}</p>` : ''}
      <button class="btn big" id="loginBtn" type="button">Log in with Spotify</button>
      <ul class="hero-points">
        <li>Top 50 tracks and artists, three time ranges</li>
        <li>Listening personality, decades and genre breakdown</li>
        <li>Shareable Wrapped card — download or share as an image</li>
      </ul>
    </section>`, false)
  document.querySelector('#loginBtn').addEventListener('click', login)
}

/* ---------- dashboard sections ---------- */
function section(id, title, body = '<p class="empty">Loading…</p>') {
  return `<section class="card" id="${id}"><h2>${esc(title)}</h2><div class="card-body">${body}</div></section>`
}
function setBody(id, html) {
  const el = document.querySelector(`#${id} .card-body`)
  if (el) el.innerHTML = html
}
function trackRow(track, rank) {
  const cover = img(track.album?.images)
  return `<li class="row">
    ${rank ? `<span class="rank">${rank}</span>` : ''}
    ${cover ? `<img class="thumb" src="${esc(cover)}" alt="" loading="lazy" />` : '<span class="thumb blank"></span>'}
    <span class="row-main"><strong>${esc(track.name)}</strong><small>${esc(artistsOf(track))}</small></span>
    <span class="row-side">${fmtMs(track.duration_ms)}</span>
  </li>`
}
function artistRow(artist, rank) {
  const pic = img(artist.images)
  return `<li class="row">
    ${rank ? `<span class="rank">${rank}</span>` : ''}
    ${pic ? `<img class="thumb round" src="${esc(pic)}" alt="" loading="lazy" />` : '<span class="thumb round blank"></span>'}
    <span class="row-main"><strong>${esc(artist.name)}</strong><small>${esc((artist.genres || []).slice(0, 2).join(' · ') || 'Artist')}</small></span>
    <span class="row-side">${artist.popularity ?? '—'}</span>
  </li>`
}

async function loadProfile() {
  try {
    const me = await api('me')
    const pic = img(me.images)
    setBody('profile', `
      <div class="profile">
        ${pic ? `<img class="avatar" src="${esc(pic)}" alt="" />` : '<span class="avatar blank"></span>'}
        <div>
          <p class="profile-name">${esc(me.display_name || me.id)}</p>
          <p class="muted">${esc(me.email || '')}</p>
          <p class="muted">${me.followers?.total ?? 0} followers · ${esc(me.product || 'free')} plan${me.country ? ` · ${esc(me.country)}` : ''}</p>
        </div>
      </div>
      <div class="stat-grid" id="libraryStats"><p class="empty">Loading library counts…</p></div>`)
    const [saved, following] = await Promise.allSettled([
      api('me/tracks?limit=1'),
      api('me/following?type=artist&limit=1'),
    ])
    const box = document.querySelector('#libraryStats')
    if (box) {
      const savedTotal = saved.status === 'fulfilled' ? saved.value?.total : null
      const followTotal = following.status === 'fulfilled' ? following.value?.artists?.total : null
      box.innerHTML = `
        <div class="stat"><strong>${savedTotal ?? '—'}</strong><span>Saved tracks</span></div>
        <div class="stat"><strong>${followTotal ?? '—'}</strong><span>Followed artists</span></div>
        <div class="stat"><strong>${me.followers?.total ?? '—'}</strong><span>Followers</span></div>`
    }
  } catch (e) { handleSectionError('profile', e) }
}
async function loadCurrentlyPlaying() {
  try {
    const data = await api('me/player/currently-playing')
    if (!data?.item) return setBody('nowPlaying', emptyMsg('Nothing playing right now. Press play on Spotify and refresh.'))
    const t = data.item
    const cover = img(t.album?.images)
    setBody('nowPlaying', `
      <div class="now">
        ${cover ? `<img class="now-cover" src="${esc(cover)}" alt="" />` : ''}
        <div>
          <p class="now-state">${data.is_playing ? '▶ Playing now' : '❚❚ Paused'}</p>
          <p class="now-title">${esc(t.name)}</p>
          <p class="muted">${esc(artistsOf(t))}</p>
          <p class="muted">${fmtMs(data.progress_ms)} / ${fmtMs(t.duration_ms)}</p>
        </div>
      </div>`)
  } catch (e) { handleSectionError('nowPlaying', e) }
}
async function loadRecentlyPlayed() {
  try {
    const data = await api('me/player/recently-played?limit=10')
    const items = data?.items || []
    if (!items.length) return setBody('recent', emptyMsg('No recently played tracks yet. Spotify needs some listening history first.'))
    setBody('recent', `<ul class="rows">${items.map((i) => trackRow(i.track)).join('')}</ul>`)
  } catch (e) { handleSectionError('recent', e) }
}
async function loadTopLists() {
  try {
    const [tracks, artists] = await Promise.all([topItems('tracks', range), topItems('artists', range)])
    setBody('topTracks', tracks.length
      ? `<ul class="rows">${tracks.slice(0, 10).map((t, i) => trackRow(t, i + 1)).join('')}</ul>`
      : emptyMsg('No top tracks for this range yet. Listen a bit more, then check back.'))
    setBody('topArtists', artists.length
      ? `<ul class="rows">${artists.slice(0, 10).map((a, i) => artistRow(a, i + 1)).join('')}</ul>`
      : emptyMsg('No top artists for this range yet. Listen a bit more, then check back.'))
    const genres = genreCounts(artists).slice(0, 8)
    const max = genres[0]?.count || 1
    setBody('topGenres', genres.length
      ? genres.map((g) => `
          <div class="genre"><span class="genre-name">${esc(g.name)}</span>
          <span class="genre-bar"><i style="width:${Math.round((g.count / max) * 100)}%"></i></span>
          <span class="genre-count">${g.count}</span></div>`).join('')
      : emptyMsg('Spotify has no genre tags for your top artists in this range.'))
  } catch (e) {
    handleSectionError('topTracks', e)
    handleSectionError('topArtists', e)
    handleSectionError('topGenres', e)
  }
}
async function loadPlaylists() {
  try {
    const data = await api('me/playlists?limit=20')
    const items = (data?.items || []).filter(Boolean)
    if (!items.length) return setBody('playlists', emptyMsg('No playlists found on this account.'))
    setBody('playlists', `<ul class="rows">${items.map((p) => {
      const cover = img(p.images)
      return `<li class="row">
        ${cover ? `<img class="thumb" src="${esc(cover)}" alt="" loading="lazy" />` : '<span class="thumb blank"></span>'}
        <span class="row-main"><strong>${esc(p.name)}</strong><small>${esc(p.owner?.display_name || '')}</small></span>
        <span class="row-side">${p.tracks?.total ?? 0} tracks</span></li>`
    }).join('')}</ul>`)
  } catch (e) { handleSectionError('playlists', e) }
}
function handleSectionError(id, e) {
  if (e.message === 'SESSION_EXPIRED') {
    renderLanding('Your Spotify session expired. Log in again to see your stats.')
    return
  }
  setBody(id, emptyMsg(`Could not load this section. ${e.message} Try refreshing.`))
}

/* ---------- Wrapped ---------- */
function personality(tracks, artists, genres) {
  const names = genres.map((g) => g.name).join(' ')
  const avgPop = tracks.length ? tracks.reduce((s, t) => s + (t.popularity || 0), 0) / tracks.length : 0
  const explicitRatio = tracks.length ? tracks.filter((t) => t.explicit).length / tracks.length : 0
  if (/lo-fi|chill|ambient|jazz|acoustic|folk/.test(names)) return ['The Slow Burner', 'Calm, warm and in no rush. Your queue is a deep breath.']
  if (/metal|punk|hardcore|rock/.test(names)) return ['The Amplifier', 'Loud guitars, bigger feelings. Volume is a personality trait.']
  if (/hip hop|rap|trap|drill/.test(names)) return ['The Storyteller', 'Bars first. You listen for the words as much as the beat.']
  if (/edm|house|techno|dance|electronic/.test(names)) return ['The Night Driver', 'Synths, drops and city lights. Your playlist never sleeps.']
  if (/classical|soundtrack|score/.test(names)) return ['The Main Character', 'Every walk feels like a film scene. Soundtrack: yours.']
  if (avgPop >= 70) return ['The Hit Chaser', 'You know every chorus before it charts. Mainstream? You are the stream.']
  if (avgPop > 0 && avgPop < 45) return ['The Deep Diver', 'Hidden gems only. Your taste is ahead of the algorithm.']
  if (explicitRatio > 0.4) return ['The Unfiltered', 'No clean versions, no skips. You take your music as it comes.']
  if (artists.length && new Set(artists.flatMap((a) => a.genres || [])).size > 25)
    return ['The Genre Tourist', 'A little of everything, all of it on repeat.']
  return ['The All-Rounder', 'Balanced, curious and impossible to put in one box.']
}
function computeWrapped(tracks, artists) {
  const genres = genreCounts(artists)
  const decades = {}
  tracks.forEach((t) => {
    const year = parseInt((t.album?.release_date || '').slice(0, 4), 10)
    if (year) {
      const d = `${Math.floor(year / 10) * 10}s`
      decades[d] = (decades[d] || 0) + 1
    }
  })
  const avg = (fn) => (tracks.length ? tracks.reduce((s, t) => s + fn(t), 0) / tracks.length : 0)
  const [title, blurb] = personality(tracks, artists, genres)
  return {
    tracks, artists, genres: genres.slice(0, 5),
    decades: Object.entries(decades).sort((a, b) => b[1] - a[1]),
    avgPopularity: Math.round(avg((t) => t.popularity || 0)),
    explicitPct: tracks.length ? Math.round((tracks.filter((t) => t.explicit).length / tracks.length) * 100) : 0,
    avgLength: fmtMs(avg((t) => t.duration_ms || 0)),
    personalityTitle: title, personalityBlurb: blurb,
    rangeLabel: RANGES.find((r) => r.id === range).label,
  }
}
async function loadWrapped() {
  try {
    const [tracks, artists] = await Promise.all([topItems('tracks', range), topItems('artists', range)])
    if (!tracks.length && !artists.length) {
      wrappedData = null
      return setBody('wrapped', emptyMsg('Not enough listening history for a Wrapped yet. Play some music, then come back.'))
    }
    const w = computeWrapped(tracks, artists)
    wrappedData = w
    const topTrack = tracks[0]
    const topArtist = artists[0]
    const decadeMax = w.decades[0]?.[1] || 1
    setBody('wrapped', `
      <div class="wrapped-grid">
        <div class="wrapped-hero">
          <p class="eyebrow">Your Wrapped · ${esc(w.rangeLabel)}</p>
          <p class="personality">${esc(w.personalityTitle)}</p>
          <p class="muted">${esc(w.personalityBlurb)}</p>
          <div class="stat-grid">
            <div class="stat"><strong>${w.avgPopularity}</strong><span>Avg. popularity</span></div>
            <div class="stat"><strong>${w.explicitPct}%</strong><span>Explicit tracks</span></div>
            <div class="stat"><strong>${esc(w.avgLength)}</strong><span>Avg. track length</span></div>
          </div>
          <div class="wrapped-actions">
            <button class="btn" id="downloadCard" type="button">Download Wrapped card</button>
            <button class="btn ghost" id="shareCard" type="button">Share</button>
          </div>
          <p class="muted small" id="shareNote"></p>
        </div>
        <div>
          ${topTrack ? `<p class="wrapped-label">#1 track</p><ul class="rows">${trackRow(topTrack, 1)}</ul>` : ''}
          ${topArtist ? `<p class="wrapped-label">#1 artist</p><ul class="rows">${artistRow(topArtist, 1)}</ul>` : ''}
          <p class="wrapped-label">Top genres</p>
          ${w.genres.length ? w.genres.map((g) => `<span class="chip">${esc(g.name)}</span>`).join(' ') : emptyMsg('No genre tags available.')}
          <p class="wrapped-label">Decades in your top tracks</p>
          ${w.decades.length ? w.decades.map(([d, c]) => `
            <div class="genre"><span class="genre-name">${esc(d)}</span>
            <span class="genre-bar"><i style="width:${Math.round((c / decadeMax) * 100)}%"></i></span>
            <span class="genre-count">${c}</span></div>`).join('') : emptyMsg('No release dates available.')}
        </div>
      </div>`)
    document.querySelector('#downloadCard')?.addEventListener('click', () => downloadCard())
    document.querySelector('#shareCard')?.addEventListener('click', () => shareCard())
  } catch (e) { handleSectionError('wrapped', e) }
}

/* ---------- Wrapped card image ---------- */
function wrapText(ctx, text, x, y, maxWidth, lineHeight, maxLines = 2) {
  const words = String(text).split(' ')
  let line = ''
  let lines = 0
  for (const word of words) {
    const test = line ? `${line} ${word}` : word
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, y)
      y += lineHeight
      lines++
      if (lines >= maxLines) return y
      line = word
    } else line = test
  }
  if (line && lines < maxLines) { ctx.fillText(line, x, y); y += lineHeight }
  return y
}
async function makeCardBlob() {
  const w = wrappedData
  if (!w) return null
  const canvas = document.createElement('canvas')
  canvas.width = 1080
  canvas.height = 1350
  const ctx = canvas.getContext('2d')
  const grad = ctx.createLinearGradient(0, 0, 1080, 1350)
  grad.addColorStop(0, '#062b16')
  grad.addColorStop(0.55, '#0a0a0a')
  grad.addColorStop(1, '#123d22')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 1080, 1350)
  ctx.fillStyle = '#1ed760'
  ;[46, 78, 110, 142].forEach((x, i) => {
    const h = [60, 100, 140, 84][i]
    ctx.beginPath()
    ctx.roundRect(x, 150 - h, 22, h, 10)
    ctx.fill()
  })
  ctx.fillStyle = '#ffffff'
  ctx.font = '700 54px system-ui, sans-serif'
  ctx.fillText('Statify Wrapped', 200, 140)
  ctx.fillStyle = '#1ed760'
  ctx.font = '600 34px system-ui, sans-serif'
  ctx.fillText(w.rangeLabel.toUpperCase(), 84, 230)
  ctx.fillStyle = '#ffffff'
  ctx.font = '800 76px system-ui, sans-serif'
  let y = wrapText(ctx, w.personalityTitle, 84, 330, 912, 88)
  ctx.fillStyle = '#c9c9c9'
  ctx.font = '400 34px system-ui, sans-serif'
  y = wrapText(ctx, w.personalityBlurb, 84, y + 16, 912, 46, 3)

  const list = (title, items, startY) => {
    ctx.fillStyle = '#1ed760'
    ctx.font = '700 32px system-ui, sans-serif'
    ctx.fillText(title, 84, startY)
    ctx.fillStyle = '#ffffff'
    ctx.font = '600 40px system-ui, sans-serif'
    let ly = startY + 58
    items.slice(0, 5).forEach((item, i) => {
      ly = wrapText(ctx, `${i + 1}. ${item}`, 84, ly, 912, 50, 1)
    })
    return ly
  }
  y = list('TOP TRACKS', w.tracks.map((t) => `${t.name} — ${artistsOf(t)}`), y + 60)
  y = list('TOP ARTISTS', w.artists.map((a) => a.name), y + 50)
  ctx.fillStyle = '#1ed760'
  ctx.font = '700 32px system-ui, sans-serif'
  ctx.fillText('TOP GENRES', 84, y + 50)
  ctx.fillStyle = '#ffffff'
  ctx.font = '600 38px system-ui, sans-serif'
  wrapText(ctx, w.genres.map((g) => g.name).join(' · ') || '—', 84, y + 108, 912, 48, 2)
  ctx.fillStyle = '#8a8a8a'
  ctx.font = '400 30px system-ui, sans-serif'
  ctx.fillText('statify.lightsout.in', 84, 1280)
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
}
async function downloadCard() {
  const blob = await makeCardBlob()
  if (!blob) return
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'statify-wrapped.png'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 4000)
}
async function shareCard() {
  const note = document.querySelector('#shareNote')
  const blob = await makeCardBlob()
  if (!blob) return
  const file = new File([blob], 'statify-wrapped.png', { type: 'image/png' })
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'My Statify Wrapped', text: 'My Wrapped, from Statify' })
      return
    } catch { /* user cancelled or share failed — fall back to download */ }
  }
  if (note) note.textContent = 'Sharing is not available in this browser, so the card was downloaded instead.'
  downloadCard()
}

/* ---------- dashboard ---------- */
function renderDashboard() {
  shell(`
    <div class="range-bar" role="tablist" aria-label="Time range">
      ${RANGES.map((r) => `<button type="button" class="range-btn ${r.id === range ? 'active' : ''}" data-range="${r.id}">${r.label}</button>`).join('')}
    </div>
    ${section('wrapped', 'Wrapped')}
    <div class="grid">
      ${section('profile', 'Profile')}
      ${section('nowPlaying', 'Now playing')}
      ${section('topTracks', 'Top tracks')}
      ${section('topArtists', 'Top artists')}
      ${section('topGenres', 'Top genres')}
      ${section('recent', 'Recently played')}
      ${section('playlists', 'Your playlists')}
    </div>`, true)
  document.querySelectorAll('.range-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      range = btn.dataset.range
      document.querySelectorAll('.range-btn').forEach((b) => b.classList.toggle('active', b === btn))
      setBody('wrapped', '<p class="empty">Loading…</p>')
      setBody('topTracks', '<p class="empty">Loading…</p>')
      setBody('topArtists', '<p class="empty">Loading…</p>')
      setBody('topGenres', '<p class="empty">Loading…</p>')
      loadWrapped()
      loadTopLists()
    }))
  loadProfile()
  loadCurrentlyPlaying()
  loadRecentlyPlayed()
  loadTopLists()
  loadPlaylists()
  loadWrapped()
}

/* ---------- boot ---------- */
async function boot() {
  const params = new URLSearchParams(window.location.search)
  const code = params.get('code')
  const error = params.get('error')
  if (error) return renderLanding('Spotify login was cancelled. Try again when ready.')
  if (code) {
    shell('<p class="empty center">Logging you in…</p>', false)
    try {
      await tokenRequest({
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: sessionStorage.getItem('statify_verifier') || '',
      })
      sessionStorage.removeItem('statify_verifier')
      history.replaceState({}, '', window.location.pathname)
    } catch {
      history.replaceState({}, '', window.location.pathname)
      return renderLanding('Login did not complete. Please try again.')
    }
  }
  const token = await getToken()
  if (token) renderDashboard()
  else renderLanding()
}
boot()
