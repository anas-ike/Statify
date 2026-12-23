const MODE = import.meta.env.MODE;
const DEV_URL = 'http://localhost:5173/';
// Works on both hosts: https://anas-ike.github.io/Statify/ and https://statify-xi.vercel.app/
const PROD_URL = window.location.origin + import.meta.env.BASE_URL;

const SCOPES = [
    'user-read-email',
    'user-read-private',
    'user-read-recently-played',
    'user-read-currently-playing',
    'user-top-read',
    'playlist-read-private',
    'playlist-read-collaborative'
];

export const SPOTIFY = {
    REDIRECT_URI: MODE !== 'development' ? PROD_URL : DEV_URL,
    AUTH_ENDPOINT: 'https://accounts.spotify.com/authorize',
    TOKEN_ENDPOINT: 'https://accounts.spotify.com/api/token',
    SCOPES: SCOPES,
}
