import './style.css'

const CLIENT_ID = import.meta.env.VITE_SPOTIFY_CLIENT_ID
const REDIRECT_URI = window.location.origin + import.meta.env.BASE_URL
const REQUIRED_SCOPES = [
  'user-read-email', 'user-read-private', 'user-read-recently-played',
  'user-read-currently-playing', 'user-top-read', 'playlist-read-private',
  'playlist-read-collaborative', 'user-library-read', 'user-follow-read',
]
const SCOPES = REQUIRED_SCOPES.join(' ')
const SCOPE_VERSION = 2
const app = document.querySelector('#app')
const RANGES = [
  { id: 'short_term', label: '4 weeks' },
  { id: 'medium_term', label: '6 months' },
  { id: 'long_term', label: 'All time' },
]
let range = 'medium_term'
let topTab = 'tracks'
const topCache = {}
let wrappedData = null

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const img = (images, big = false) => (images?.length ? images[big ? 0 : (images.length > 1 ? 1 : 0)].url : '')
const artistsOf = (t) => (t.artists || []).map((a) => a.name).join(', ')
const fmtMs = (ms) => { const s = Math.round((ms || 0) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
const fmtNum = (n) => (n ?? 0).toLocaleString('en-GB')
const emptyMsg = (t) => `<p class="empty">${esc(t)}</p>`
const route = () => (location.hash.replace(/^#/, '') || '/')
function fmtPlayedAt(iso) {
  const d = new Date(iso); const mins = Math.round((Date.now() - d) / 60000)
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins} min ago`
  if (mins < 1440) return `${Math.round(mins / 60)} hr ago`
  return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/* ---------- auth (PKCE, no secret) ---------- */
function randomString(len) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~'
  return [...crypto.getRandomValues(new Uint8Array(len))].map((b) => chars[b % chars.length]).join('')
}
async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
async function login(reconnect = false) {
  const verifier = randomString(64)
  sessionStorage.setItem('statify_verifier', verifier)
  const params = new URLSearchParams({
    client_id: CLIENT_ID, response_type: 'code', redirect_uri: REDIRECT_URI,
    scope: SCOPES, code_challenge_method: 'S256', code_challenge: await sha256(verifier),
  })
  // Reconnecting must re-ask Spotify for consent so newly added scopes are granted.
  if (reconnect) params.set('show_dialog', 'true')
  window.location.href = `https://accounts.spotify.com/authorize?${params}`
}
function reconnect() {
  localStorage.removeItem('statify_token')
  Object.keys(topCache).forEach((k) => delete topCache[k])
  wrappedData = null
  login(true)
}
function hasRequiredScopes(t) {
  if (!t?.scope) return false
  const granted = new Set(String(t.scope).split(' '))
  return REQUIRED_SCOPES.every((scope) => granted.has(scope))
}
function saveToken(data) {
  let old = {}
  try { old = JSON.parse(localStorage.getItem('statify_token') || '{}') } catch { /* ignore */ }
  localStorage.setItem('statify_token', JSON.stringify({
    access: data.access_token, refresh: data.refresh_token || old.refresh || null,
    expires: Date.now() + (data.expires_in || 3600) * 1000,
    scope: data.scope || old.scope || '', scopeVersion: SCOPE_VERSION,
  }))
}
function storedToken() { try { return JSON.parse(localStorage.getItem('statify_token')) } catch { return null } }
async function tokenRequest(body) {
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...body }),
  })
  if (!res.ok) throw new Error(`Spotify login failed (${res.status})`)
  const data = await res.json(); saveToken(data); return data.access_token
}
async function getToken() {
  const t = storedToken(); if (!t) return null
  if (!hasRequiredScopes(t)) {
    // Token from before the library/follow scopes were added: Spotify 403s
    // those sections until the user reconnects and grants the new scopes.
    localStorage.removeItem('statify_token')
    sessionStorage.setItem('statify_needs_reconnect', '1')
    return null
  }
  if (Date.now() < t.expires - 30000) return t.access
  if (t.refresh) { try { return await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh }) } catch { /* re-login */ } }
  localStorage.removeItem('statify_token'); return null
}
function logout() {
  localStorage.removeItem('statify_token')
  Object.keys(topCache).forEach((k) => delete topCache[k])
  location.hash = '#/'
  renderLanding('You are logged out.')
}

/* ---------- Spotify API ---------- */
async function api(path) {
  const token = await getToken()
  if (!token) throw new Error('SESSION_EXPIRED')
  const res = await fetch(`https://api.spotify.com/v1/${path}`, { headers: { Authorization: `Bearer ${token}` } })
  if (res.status === 204) return null
  if (res.status === 401) { localStorage.removeItem('statify_token'); throw new Error('SESSION_EXPIRED') }
  if (!res.ok) {
    const err = new Error(`Spotify returned ${res.status}.`)
    err.status = res.status; err.path = path
    throw err
  }
  return res.json()
}
async function topItems(kind, timeRange) {
  const key = `${kind}:${timeRange}`
  if (!topCache[key]) topCache[key] = (await api(`me/top/${kind}?time_range=${timeRange}&limit=50`))?.items || []
  return topCache[key]
}
function genreCounts(artists) {
  const counts = new Map()
  artists.forEach((a) => (a.genres || []).forEach((g) => counts.set(g, (counts.get(g) || 0) + 1)))
  return [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count)
}
const SECTION_LABELS = {
  profile: 'Profile', nowPlaying: 'Now playing', numberOne: 'Top track',
  topTracks: 'Top tracks', topArtists: 'Top artists', topGenres: 'Top genres',
  recent: 'Recently played', playlists: 'Your playlists', topList: 'Ranked list',
  recentList: 'Recently played', wrapped: 'Wrapped', artistTop: 'Artist top tracks',
}
function errorHtml(e, label) {
  const name = label || 'This section'
  if (e.status === 403) {
    return `<p class="empty">${esc(name)} could not load — Spotify returned 403. This usually means your login is missing a permission Statify now needs. Reconnect once to grant it.</p>
      <p class="error-actions"><button class="btn reconnect-btn" type="button">Reconnect Spotify</button></p>`
  }
  if (e.status === 401) {
    return `<p class="empty">${esc(name)} could not load — Spotify returned 401 (session no longer valid).</p>
      <p class="error-actions"><button class="btn reconnect-btn" type="button">Reconnect Spotify</button></p>`
  }
  return emptyMsg(`${name} could not load. ${e.message} Try refreshing.`)
}
function bindReconnect() {
  document.querySelectorAll('.reconnect-btn').forEach((btn) =>
    btn.addEventListener('click', reconnect))
}
function handleError(e, targetId, label) {
  if (e.message === 'SESSION_EXPIRED') return renderLanding('Your Spotify session expired. Log in again to see your stats.')
  const msg = errorHtml(e, label || SECTION_LABELS[targetId])
  if (targetId) setBody(targetId, msg)
  else setPage(msg)
  bindReconnect()
}

/* ---------- layout ---------- */
const NAV = [['/', 'Home'], ['/top', 'Top'], ['/recently', 'Recently'], ['/wrapped', 'Wrapped'], ['/search', 'Search']]
function shell(inner, loggedIn) {
  const r = route()
  app.innerHTML = `
    <header class="topbar">
      <a class="brand" href="#/"><span class="bars"><i></i><i></i><i></i><i></i></span>Statify</a>
      ${loggedIn ? `<nav class="nav">${NAV.map(([href, label]) =>
        `<a href="#${href}" class="${r === href || (href !== '/' && r.startsWith(href)) ? 'active' : ''}">${label}</a>`).join('')}
        <button class="btn ghost small-btn" id="logoutBtn" type="button">Log out</button></nav>` : ''}
    </header>
    <main class="wrap" id="page">${inner}</main>
    <footer class="footer"><p>Statify by Lights.out.#0 · Your data comes straight from Spotify and is not stored here.</p></footer>`
  document.querySelector('#logoutBtn')?.addEventListener('click', logout)
  window.scrollTo(0, 0)
}
function setPage(html) { const el = document.querySelector('#page'); if (el) el.innerHTML = html }
function section(id, title, body = '<p class="empty">Loading…</p>') {
  return `<section class="card" id="${id}"><h2>${esc(title)}</h2><div class="card-body">${body}</div></section>`
}
function setBody(id, html) { const el = document.querySelector(`#${id} .card-body`); if (el) el.innerHTML = html }
function rangeBar(onChange) {
  return `<div class="range-bar" role="tablist" aria-label="Time range">${RANGES.map((r) =>
    `<button type="button" class="range-btn ${r.id === range ? 'active' : ''}" data-range="${r.id}">${r.label}</button>`).join('')}</div>`
}
function bindRangeBar(reload) {
  document.querySelectorAll('.range-btn').forEach((btn) => btn.addEventListener('click', () => {
    range = btn.dataset.range
    document.querySelectorAll('.range-btn').forEach((b) => b.classList.toggle('active', b === btn))
    reload()
  }))
}

/* ---------- rows & cards (all clickable) ---------- */
function trackRow(track, rank, side) {
  if (!track) return ''
  const cover = img(track.album?.images)
  return `<li><a class="row" href="#/track/${esc(track.id)}">
    ${rank ? `<span class="rank">${rank}</span>` : ''}
    ${cover ? `<img class="thumb" src="${esc(cover)}" alt="" loading="lazy" />` : '<span class="thumb blank"></span>'}
    <span class="row-main"><strong>${esc(track.name)}</strong><small>${esc(artistsOf(track))}</small></span>
    <span class="row-side">${esc(side ?? fmtMs(track.duration_ms))}</span></a></li>`
}
function artistRow(artist, rank) {
  const pic = img(artist.images)
  return `<li><a class="row" href="#/artist/${esc(artist.id)}">
    ${rank ? `<span class="rank">${rank}</span>` : ''}
    ${pic ? `<img class="thumb round" src="${esc(pic)}" alt="" loading="lazy" />` : '<span class="thumb round blank"></span>'}
    <span class="row-main"><strong>${esc(artist.name)}</strong><small>${esc((artist.genres || []).slice(0, 2).join(' · ') || 'Artist')}</small></span>
    <span class="row-side">${artist.popularity ?? '—'}</span></a></li>`
}
function playlistRow(p) {
  const cover = img(p.images)
  return `<li><a class="row" href="#/playlist/${esc(p.id)}">
    ${cover ? `<img class="thumb" src="${esc(cover)}" alt="" loading="lazy" />` : '<span class="thumb blank"></span>'}
    <span class="row-main"><strong>${esc(p.name)}</strong><small>${esc(p.owner?.display_name || '')}</small></span>
    <span class="row-side">${p.tracks?.total ?? 0} tracks</span></a></li>`
}
function coverCard(href, image, title, sub, round = false) {
  return `<a class="cover-card" href="${href}">
    ${image ? `<img class="${round ? 'round' : ''}" src="${esc(image)}" alt="" loading="lazy" />` : `<span class="cover-blank ${round ? 'round' : ''}"></span>`}
    <strong>${esc(title)}</strong><small>${esc(sub)}</small></a>`
}
function genreBars(genres, limit = 8) {
  const top = genres.slice(0, limit); const max = top[0]?.count || 1
  return top.length ? top.map((g) => `<div class="genre"><span class="genre-name">${esc(g.name)}</span>
    <span class="genre-bar"><i style="width:${Math.round((g.count / max) * 100)}%"></i></span>
    <span class="genre-count">${g.count}</span></div>`).join('')
    : emptyMsg('Spotify has no genre tags for your top artists in this range.')
}

/* ---------- landing ---------- */
function renderLanding(note = '') {
  shell(`
    <section class="hero">
      <p class="eyebrow">Your Spotify, in numbers</p>
      <h1>See your stats.<br />Get your Wrapped.</h1>
      <p class="lede">Top tracks, top artists, top genres, recently played and search — plus a Wrapped-style summary for 4 weeks, 6 months or all time. Any day of the year.</p>
      ${note ? `<p class="notice">${esc(note)}</p>` : ''}
      <button class="btn big" id="loginBtn" type="button">Log in with Spotify</button>
    </section>
    <section class="feature-grid">
      ${[['Top 50', 'Your most-played tracks and artists, ranked, across three time ranges.'],
         ['Wrapped, any time', 'Listening personality, decades, genres and a shareable card image.'],
         ['Now & recently', 'What is playing right now and everything you played lately, with times.'],
         ['Search & details', 'Find any track, artist or playlist and open its full details.'],
         ['Your playlists', 'Browse your playlists and every track inside them.'],
         ['Private by design', 'Data comes straight from Spotify to your browser. Nothing is stored here.']]
        .map(([t, d]) => `<div class="card feature"><h2>${esc(t)}</h2><p class="muted">${esc(d)}</p></div>`).join('')}
    </section>`, false)
  document.querySelector('#loginBtn').addEventListener('click', login)
}

/* ---------- home ---------- */
async function loadProfile() {
  try {
    const me = await api('me'); const pic = img(me.images)
    setBody('profile', `<div class="profile">
        ${pic ? `<img class="avatar" src="${esc(pic)}" alt="" />` : '<span class="avatar blank"></span>'}
        <div><p class="profile-name">${esc(me.display_name || me.id)}</p>
        <p class="muted">${esc(me.email || '')}</p>
        <p class="muted">${fmtNum(me.followers?.total)} followers · ${esc(me.product || 'free')} plan${me.country ? ` · ${esc(me.country)}` : ''}</p></div></div>
      <div class="stat-grid" id="libraryStats"><p class="empty">Loading library counts…</p></div>`)
    const [saved, following] = await Promise.allSettled([api('me/tracks?limit=1'), api('me/following?type=artist&limit=1')])
    const box = document.querySelector('#libraryStats')
    if (box) box.innerHTML = `
      <div class="stat"><strong>${saved.status === 'fulfilled' ? fmtNum(saved.value?.total) : '—'}</strong><span>Saved tracks</span></div>
      <div class="stat"><strong>${following.status === 'fulfilled' ? fmtNum(following.value?.artists?.total) : '—'}</strong><span>Followed artists</span></div>
      <div class="stat"><strong>${fmtNum(me.followers?.total)}</strong><span>Followers</span></div>
      ${[saved, following].some((r) => r.status === 'rejected' && [401, 403].includes(r.reason?.status))
        ? `<p class="empty">Library counts could not load — Spotify returned 403. Your login is missing a permission Statify now needs.</p>
           <p class="error-actions"><button class="btn reconnect-btn" type="button">Reconnect Spotify</button></p>` : ''}`
    bindReconnect()
  } catch (e) { handleError(e, 'profile') }
}
async function loadCurrentlyPlaying() {
  try {
    const data = await api('me/player/currently-playing?market=from_token')
    if (!data?.item) return setBody('nowPlaying', emptyMsg('Nothing playing right now. Press play on Spotify and refresh.'))
    const t = data.item; const cover = img(t.album?.images, true)
    setBody('nowPlaying', `<a class="now" href="#/track/${esc(t.id)}">
        ${cover ? `<img class="now-cover" src="${esc(cover)}" alt="" />` : ''}
        <div><p class="now-state">${data.is_playing ? '▶ Playing now' : '❚❚ Paused'}</p>
        <p class="now-title">${esc(t.name)}</p><p class="muted">${esc(artistsOf(t))}</p>
        <p class="muted">${fmtMs(data.progress_ms)} / ${fmtMs(t.duration_ms)}</p></div></a>`)
  } catch (e) { handleError(e, 'nowPlaying') }
}
async function loadHomeTop() {
  ;['numberOne', 'topTracks', 'topArtists', 'topGenres'].forEach((id) => setBody(id, '<p class="empty">Loading…</p>'))
  try {
    const [tracks, artists] = await Promise.all([topItems('tracks', range), topItems('artists', range)])
    const one = tracks[0]
    setBody('numberOne', one ? `<a class="number-one" href="#/track/${esc(one.id)}">
        ${img(one.album?.images, true) ? `<img src="${esc(img(one.album.images, true))}" alt="" />` : ''}
        <div><p class="eyebrow">Your #1 track · ${esc(RANGES.find((r) => r.id === range).label)}</p>
        <p class="now-title big-title">${esc(one.name)}</p><p class="muted">${esc(artistsOf(one))}</p>
        <p class="muted">Popularity ${one.popularity ?? '—'} · ${fmtMs(one.duration_ms)}</p></div></a>`
      : emptyMsg('No top track for this range yet. Listen a bit more, then check back.'))
    setBody('topTracks', tracks.length
      ? `<div class="carousel">${tracks.slice(0, 15).map((t, i) => coverCard(`#/track/${t.id}`, img(t.album?.images, true), `${i + 1}. ${t.name}`, artistsOf(t))).join('')}</div>
         <ul class="rows">${tracks.slice(0, 10).map((t, i) => trackRow(t, i + 1)).join('')}</ul>
         <p class="more-link"><a href="#/top">See your full Top 50 →</a></p>`
      : emptyMsg('No top tracks for this range yet.'))
    setBody('topArtists', artists.length
      ? `<div class="carousel">${artists.slice(0, 15).map((a, i) => coverCard(`#/artist/${a.id}`, img(a.images, true), `${i + 1}. ${a.name}`, (a.genres || [])[0] || 'Artist', true)).join('')}</div>
         <ul class="rows">${artists.slice(0, 10).map((a, i) => artistRow(a, i + 1)).join('')}</ul>`
      : emptyMsg('No top artists for this range yet.'))
    setBody('topGenres', genreBars(genreCounts(artists)))
  } catch (e) { ['numberOne', 'topTracks', 'topArtists', 'topGenres'].forEach((id) => handleError(e, id)) }
}
async function loadHomeRecent() {
  try {
    const items = (await api('me/player/recently-played?limit=10'))?.items || []
    setBody('recent', items.length
      ? `<ul class="rows">${items.map((i) => trackRow(i.track, null, fmtPlayedAt(i.played_at))).join('')}</ul>
         <p class="more-link"><a href="#/recently">See all recently played →</a></p>`
      : emptyMsg('No recently played tracks yet. Spotify needs some listening history first.'))
  } catch (e) { handleError(e, 'recent') }
}
async function loadHomePlaylists() {
  try {
    const items = ((await api('me/playlists?limit=20'))?.items || []).filter(Boolean)
    setBody('playlists', items.length
      ? `<div class="carousel">${items.map((p) => coverCard(`#/playlist/${p.id}`, img(p.images, true), p.name, `${p.tracks?.total ?? 0} tracks`)).join('')}</div>
         <ul class="rows">${items.slice(0, 8).map(playlistRow).join('')}</ul>`
      : emptyMsg('No playlists found on this account.'))
  } catch (e) { handleError(e, 'playlists') }
}
function renderHome() {
  shell(`${rangeBar()}
    ${section('numberOne', 'Top track')}
    <div class="grid">${section('profile', 'Profile')}${section('nowPlaying', 'Now playing')}</div>
    ${section('topTracks', 'Top tracks')}
    ${section('topArtists', 'Top artists')}
    <div class="grid">${section('topGenres', 'Top genres')}${section('recent', 'Recently played')}</div>
    ${section('playlists', 'Your playlists')}`, true)
  bindRangeBar(loadHomeTop)
  loadProfile(); loadCurrentlyPlaying(); loadHomeTop(); loadHomeRecent(); loadHomePlaylists()
}

/* ---------- top page ---------- */
async function loadTopPage() {
  setBody('topList', '<p class="empty">Loading…</p>')
  try {
    const items = await topItems(topTab, range)
    setBody('topList', items.length
      ? `<ul class="rows">${items.map((item, i) => topTab === 'tracks' ? trackRow(item, i + 1) : artistRow(item, i + 1)).join('')}</ul>`
      : emptyMsg(`No top ${topTab} for this range yet. Listen a bit more, then check back.`))
  } catch (e) { handleError(e, 'topList') }
}
function renderTop() {
  shell(`<h1 class="page-title">Your Top</h1>${rangeBar()}
    <div class="range-bar">
      <button type="button" class="range-btn tab-btn ${topTab === 'tracks' ? 'active' : ''}" data-tab="tracks">Top Tracks</button>
      <button type="button" class="range-btn tab-btn ${topTab === 'artists' ? 'active' : ''}" data-tab="artists">Top Artists</button>
    </div>
    ${section('topList', 'Ranked list')}`, true)
  bindRangeBar(loadTopPage)
  document.querySelectorAll('.tab-btn').forEach((btn) => btn.addEventListener('click', () => {
    topTab = btn.dataset.tab
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn))
    loadTopPage()
  }))
  loadTopPage()
}

/* ---------- recently page ---------- */
async function renderRecently() {
  shell(`<h1 class="page-title">Recently played</h1>${section('recentList', 'Your last 50 plays')}`, true)
  try {
    const items = (await api('me/player/recently-played?limit=50'))?.items || []
    setBody('recentList', items.length
      ? `<ul class="rows">${items.map((i) => trackRow(i.track, null, fmtPlayedAt(i.played_at))).join('')}</ul>`
      : emptyMsg('No recently played tracks yet. Play something on Spotify, then come back.'))
  } catch (e) { handleError(e, 'recentList') }
}

/* ---------- search ---------- */
async function runSearch(query) {
  const box = document.querySelector('#searchResults')
  if (!box) return
  if (!query.trim()) { box.innerHTML = emptyMsg('Type a song, artist or playlist name to search Spotify.'); return }
  box.innerHTML = '<p class="empty">Searching…</p>'
  try {
    const data = await api(`search?q=${encodeURIComponent(query)}&type=track,artist,playlist&limit=20&market=from_token`)
    const tracks = data?.tracks?.items || []
    const artists = data?.artists?.items || []
    const playlists = (data?.playlists?.items || []).filter(Boolean)
    if (!tracks.length && !artists.length && !playlists.length) {
      box.innerHTML = emptyMsg(`No results for “${query}”. Check the spelling or try a shorter search.`); return
    }
    box.innerHTML = `
      ${tracks.length ? `<section class="card"><h2>Tracks</h2><ul class="rows">${tracks.map((t) => trackRow(t)).join('')}</ul></section>` : ''}
      ${artists.length ? `<section class="card"><h2>Artists</h2><ul class="rows">${artists.map((a) => artistRow(a)).join('')}</ul></section>` : ''}
      ${playlists.length ? `<section class="card"><h2>Playlists</h2><ul class="rows">${playlists.map(playlistRow).join('')}</ul></section>` : ''}`
  } catch (e) {
    if (e.message === 'SESSION_EXPIRED') return handleError(e)
    box.innerHTML = errorHtml(e, 'Search'); bindReconnect()
  }
}
function renderSearch() {
  shell(`<h1 class="page-title">Search</h1>
    <div class="search-box"><input id="searchInput" type="search" placeholder="Search tracks, artists, playlists…" autocomplete="off" /></div>
    <div id="searchResults" class="search-results">${emptyMsg('Type a song, artist or playlist name to search Spotify.')}</div>`, true)
  const input = document.querySelector('#searchInput')
  let timer
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => runSearch(input.value), 400) })
  input.focus()
}

/* ---------- detail pages ---------- */
function detailHero(image, eyebrow, title, sub, spotifyUrl, round = false) {
  return `<section class="card detail-hero">
    ${image ? `<img class="detail-cover ${round ? 'round' : ''}" src="${esc(image)}" alt="" />` : '<span class="detail-cover blank"></span>'}
    <div><p class="eyebrow">${esc(eyebrow)}</p><h1 class="detail-title">${esc(title)}</h1>
    <p class="muted">${sub}</p>
    ${spotifyUrl ? `<p class="detail-actions"><a class="btn" href="${esc(spotifyUrl)}" target="_blank" rel="noreferrer">Open in Spotify</a></p>` : ''}
    </div></section>`
}
async function renderTrack(id) {
  shell('<p class="empty center">Loading track…</p>', true)
  try {
    const t = await api(`tracks/${encodeURIComponent(id)}?market=from_token`)
    setPage(`
      ${detailHero(img(t.album?.images, true), 'Track', t.name,
        `${(t.artists || []).map((a) => `<a class="inline-link" href="#/artist/${esc(a.id)}">${esc(a.name)}</a>`).join(', ')}`,
        t.external_urls?.spotify)}
      <div class="grid">
        <section class="card"><h2>Details</h2>
          <ul class="facts">
            <li><span>Album</span><strong>${esc(t.album?.name || '—')}</strong></li>
            <li><span>Release date</span><strong>${esc(t.album?.release_date || '—')}</strong></li>
            <li><span>Duration</span><strong>${fmtMs(t.duration_ms)}</strong></li>
            <li><span>Popularity</span><strong>${t.popularity ?? '—'} / 100</strong></li>
            <li><span>Explicit</span><strong>${t.explicit ? 'Yes' : 'No'}</strong></li>
            <li><span>Track</span><strong>${t.track_number ?? '—'}${t.album?.total_tracks ? ` of ${t.album.total_tracks}` : ''}</strong></li>
          </ul></section>
        <section class="card"><h2>Preview</h2>
          ${t.preview_url ? `<audio controls preload="none" src="${esc(t.preview_url)}"></audio><p class="muted small">30-second preview from Spotify.</p>`
            : emptyMsg('Spotify does not provide a preview for this track. Use “Open in Spotify” to play it.')}
          <h2 class="sub-head">Audio features</h2>
          ${emptyMsg('Spotify no longer shares audio-feature data (energy, danceability, tempo) with newer apps, so there is no chart to show here.')}
        </section>
      </div>`)
  } catch (e) { handleError(e, null, 'Track details') }
}
async function renderArtist(id) {
  shell('<p class="empty center">Loading artist…</p>', true)
  try {
    const a = await api(`artists/${encodeURIComponent(id)}`)
    setPage(`
      ${detailHero(img(a.images, true), 'Artist', a.name,
        `${fmtNum(a.followers?.total)} followers · Popularity ${a.popularity ?? '—'} / 100`,
        a.external_urls?.spotify, true)}
      <div class="grid">
        <section class="card"><h2>Genres</h2>
          ${(a.genres || []).length ? a.genres.map((g) => `<span class="chip">${esc(g)}</span>`).join(' ') : emptyMsg('Spotify has no genre tags for this artist.')}
          <h2 class="sub-head">Related artists</h2>
          ${emptyMsg('Spotify no longer shares related-artist data with newer apps, so this list is unavailable.')}
        </section>
        <section class="card" id="artistTop"><h2>Top tracks</h2><div class="card-body"><p class="empty">Loading…</p></div></section>
      </div>`)
    try {
      const data = await api(`artists/${encodeURIComponent(id)}/top-tracks?market=from_token`)
      const tracks = data?.tracks || []
      setBody('artistTop', tracks.length
        ? `<ul class="rows">${tracks.map((t, i) => trackRow(t, i + 1)).join('')}</ul>`
        : emptyMsg('No top tracks returned for this artist.'))
    } catch (e) { handleError(e, 'artistTop') }
  } catch (e) { handleError(e, null, 'Artist details') }
}
async function renderPlaylist(id) {
  shell('<p class="empty center">Loading playlist…</p>', true)
  try {
    const p = await api(`playlists/${encodeURIComponent(id)}`)
    const items = (p.tracks?.items || []).filter((i) => i?.track)
    const totalMs = items.reduce((s, i) => s + (i.track.duration_ms || 0), 0)
    setPage(`
      ${detailHero(img(p.images, true), 'Playlist', p.name,
        `By ${esc(p.owner?.display_name || 'Spotify')} · ${p.tracks?.total ?? items.length} tracks · ${Math.round(totalMs / 60000)} min${p.description ? `<br />${esc(p.description.replace(/<[^>]*>/g, ''))}` : ''}`,
        p.external_urls?.spotify)}
      <section class="card"><h2>Tracks</h2>
        ${items.length ? `<ul class="rows">${items.map((i, n) => trackRow(i.track, n + 1)).join('')}</ul>
          ${(p.tracks?.total ?? 0) > items.length ? `<p class="muted small">Showing the first ${items.length} of ${p.tracks.total} tracks.</p>` : ''}`
          : emptyMsg('This playlist has no tracks Spotify can show here.')}
      </section>`)
  } catch (e) {
    if (e.status === 403) {
      setPage(`<section class="card"><h2>Playlist</h2>
        <p class="empty">Spotify returned 403 for this playlist. Spotify only allows track lists for playlists you own or collaborate on, so playlists made by other people cannot be opened here. Use Search to find its tracks instead.</p>
        <p class="error-actions"><button class="btn reconnect-btn" type="button">Reconnect Spotify</button></p></section>`)
      bindReconnect()
    } else handleError(e, null, 'Playlist details')
  }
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
  if (artists.length && new Set(artists.flatMap((a) => a.genres || [])).size > 25) return ['The Genre Tourist', 'A little of everything, all of it on repeat.']
  return ['The All-Rounder', 'Balanced, curious and impossible to put in one box.']
}
function computeWrapped(tracks, artists) {
  const genres = genreCounts(artists); const decades = {}
  tracks.forEach((t) => {
    const year = parseInt((t.album?.release_date || '').slice(0, 4), 10)
    if (year) { const d = `${Math.floor(year / 10) * 10}s`; decades[d] = (decades[d] || 0) + 1 }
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
  setBody('wrapped', '<p class="empty">Loading…</p>')
  try {
    const [tracks, artists] = await Promise.all([topItems('tracks', range), topItems('artists', range)])
    if (!tracks.length && !artists.length) {
      wrappedData = null
      return setBody('wrapped', emptyMsg('Not enough listening history for a Wrapped yet. Play some music, then come back.'))
    }
    const w = computeWrapped(tracks, artists); wrappedData = w
    const decadeMax = w.decades[0]?.[1] || 1
    setBody('wrapped', `<div class="wrapped-grid">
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
          </div><p class="muted small" id="shareNote"></p>
        </div>
        <div>
          ${tracks[0] ? `<p class="wrapped-label">#1 track</p><ul class="rows">${trackRow(tracks[0], 1)}</ul>` : ''}
          ${artists[0] ? `<p class="wrapped-label">#1 artist</p><ul class="rows">${artistRow(artists[0], 1)}</ul>` : ''}
          <p class="wrapped-label">Top 5 tracks</p><ul class="rows">${tracks.slice(0, 5).map((t, i) => trackRow(t, i + 1)).join('')}</ul>
          <p class="wrapped-label">Top 5 artists</p><ul class="rows">${artists.slice(0, 5).map((a, i) => artistRow(a, i + 1)).join('')}</ul>
          <p class="wrapped-label">Top genres</p>
          ${w.genres.length ? w.genres.map((g) => `<span class="chip">${esc(g.name)}</span>`).join(' ') : emptyMsg('No genre tags available.')}
          <p class="wrapped-label">Decades in your top tracks</p>
          ${w.decades.length ? w.decades.map(([d, c]) => `<div class="genre"><span class="genre-name">${esc(d)}</span>
            <span class="genre-bar"><i style="width:${Math.round((c / decadeMax) * 100)}%"></i></span>
            <span class="genre-count">${c}</span></div>`).join('') : emptyMsg('No release dates available.')}
        </div></div>`)
    document.querySelector('#downloadCard')?.addEventListener('click', downloadCard)
    document.querySelector('#shareCard')?.addEventListener('click', shareCard)
  } catch (e) { handleError(e, 'wrapped') }
}
function renderWrapped() {
  shell(`<h1 class="page-title">Wrapped</h1>${rangeBar()}${section('wrapped', 'Your Wrapped')}`, true)
  bindRangeBar(loadWrapped)
  loadWrapped()
}
function wrapText(ctx, text, x, y, maxWidth, lineHeight, maxLines = 2) {
  const words = String(text).split(' '); let line = ''; let lines = 0
  for (const word of words) {
    const test = line ? `${line} ${word}` : word
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, y); y += lineHeight; lines++
      if (lines >= maxLines) return y
      line = word
    } else line = test
  }
  if (line && lines < maxLines) { ctx.fillText(line, x, y); y += lineHeight }
  return y
}
async function makeCardBlob() {
  const w = wrappedData; if (!w) return null
  const canvas = document.createElement('canvas'); canvas.width = 1080; canvas.height = 1350
  const ctx = canvas.getContext('2d')
  const grad = ctx.createLinearGradient(0, 0, 1080, 1350)
  grad.addColorStop(0, '#062b16'); grad.addColorStop(0.55, '#0a0a0a'); grad.addColorStop(1, '#123d22')
  ctx.fillStyle = grad; ctx.fillRect(0, 0, 1080, 1350)
  ctx.fillStyle = '#1ed760'
  ;[46, 78, 110, 142].forEach((x, i) => {
    const h = [60, 100, 140, 84][i]; ctx.beginPath(); ctx.roundRect(x, 150 - h, 22, h, 10); ctx.fill()
  })
  ctx.fillStyle = '#ffffff'; ctx.font = '700 54px system-ui, sans-serif'
  ctx.fillText('Statify Wrapped', 200, 140)
  ctx.fillStyle = '#1ed760'; ctx.font = '600 34px system-ui, sans-serif'
  ctx.fillText(w.rangeLabel.toUpperCase(), 84, 230)
  ctx.fillStyle = '#ffffff'; ctx.font = '800 76px system-ui, sans-serif'
  let y = wrapText(ctx, w.personalityTitle, 84, 330, 912, 88)
  ctx.fillStyle = '#c9c9c9'; ctx.font = '400 34px system-ui, sans-serif'
  y = wrapText(ctx, w.personalityBlurb, 84, y + 16, 912, 46, 3)
  const list = (title, items, startY) => {
    ctx.fillStyle = '#1ed760'; ctx.font = '700 32px system-ui, sans-serif'; ctx.fillText(title, 84, startY)
    ctx.fillStyle = '#ffffff'; ctx.font = '600 40px system-ui, sans-serif'
    let ly = startY + 58
    items.slice(0, 5).forEach((item, i) => { ly = wrapText(ctx, `${i + 1}. ${item}`, 84, ly, 912, 50, 1) })
    return ly
  }
  y = list('TOP TRACKS', w.tracks.map((t) => `${t.name} — ${artistsOf(t)}`), y + 60)
  y = list('TOP ARTISTS', w.artists.map((a) => a.name), y + 50)
  ctx.fillStyle = '#1ed760'; ctx.font = '700 32px system-ui, sans-serif'; ctx.fillText('TOP GENRES', 84, y + 50)
  ctx.fillStyle = '#ffffff'; ctx.font = '600 38px system-ui, sans-serif'
  wrapText(ctx, w.genres.map((g) => g.name).join(' · ') || '—', 84, y + 108, 912, 48, 2)
  ctx.fillStyle = '#8a8a8a'; ctx.font = '400 30px system-ui, sans-serif'
  ctx.fillText('statify.lightsout.in', 84, 1280)
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
}
async function downloadCard() {
  const blob = await makeCardBlob(); if (!blob) return
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob); a.download = 'statify-wrapped.png'; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 4000)
}
async function shareCard() {
  const note = document.querySelector('#shareNote')
  const blob = await makeCardBlob(); if (!blob) return
  const file = new File([blob], 'statify-wrapped.png', { type: 'image/png' })
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'My Statify Wrapped', text: 'My Wrapped, from Statify' }); return }
    catch { /* fall back to download */ }
  }
  if (note) note.textContent = 'Sharing is not available in this browser, so the card was downloaded instead.'
  downloadCard()
}

/* ---------- router & boot ---------- */
async function renderRoute() {
  const token = await getToken()
  if (!token) {
    if (sessionStorage.getItem('statify_needs_reconnect')) {
      sessionStorage.removeItem('statify_needs_reconnect')
      return renderLanding('Statify needs one extra Spotify permission for library counts. Log in again to grant it — this fixes sections that returned 403.')
    }
    return renderLanding()
  }
  const r = route()
  if (r === '/' || r === '') return renderHome()
  if (r === '/top') return renderTop()
  if (r === '/recently') return renderRecently()
  if (r === '/wrapped') return renderWrapped()
  if (r === '/search') return renderSearch()
  const m = r.match(/^\/(track|artist|playlist)\/([^/]+)$/)
  if (m) {
    const id = decodeURIComponent(m[2])
    if (m[1] === 'track') return renderTrack(id)
    if (m[1] === 'artist') return renderArtist(id)
    return renderPlaylist(id)
  }
  shell(`<h1 class="page-title">Page not found</h1><p class="empty">That page does not exist. <a class="inline-link" href="#/">Go home</a></p>`, true)
}
async function boot() {
  const params = new URLSearchParams(window.location.search)
  const code = params.get('code'); const error = params.get('error')
  if (error) return renderLanding('Spotify login was cancelled. Try again when ready.')
  if (code) {
    shell('<p class="empty center">Logging you in…</p>', false)
    try {
      await tokenRequest({
        grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI,
        code_verifier: sessionStorage.getItem('statify_verifier') || '',
      })
      sessionStorage.removeItem('statify_verifier')
      history.replaceState({}, '', window.location.pathname + '#/')
    } catch {
      history.replaceState({}, '', window.location.pathname)
      return renderLanding('Login did not complete. Please try again.')
    }
  }
  window.addEventListener('hashchange', renderRoute)
  renderRoute()
}
boot()
