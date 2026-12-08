import { catalogRoute } from './catalog.mjs';

const cookieName = '__Host-manhwaspicy_creator';
const lifetime = 8 * 60 * 60;
const clock = () => Math.floor(Date.now() / 1000);
const encoder = new TextEncoder();
const json = (body, status = 200, headers = {}) => Response.json(body, {
  status, headers: { 'Cache-Control': 'no-store', ...headers }
});
const cookie = (value, age) => `${cookieName}=${value}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Strict`;

async function signingKey(secret) {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function signedIn(request, secret) {
  if (!secret) return false;
  const token = request.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-manhwaspicy_creator=([^;]+)/)?.[1];
  const match = token?.match(/^(\d{10}\.[a-f0-9-]{36})\.([a-f0-9]{64})$/);
  if (!match || Number(match[1].split('.')[0]) <= clock()) return false;
  const bytes = Uint8Array.from(match[2].match(/../g), pair => parseInt(pair, 16));
  return crypto.subtle.verify('HMAC', await signingKey(secret), bytes, encoder.encode(match[1]));
}

async function login(request, env) {
  if (!env.CREATOR_PASSWORD || !env.DB) return json({ error: 'Creator sign-in is still being configured.' }, 503);
  const body = await request.text();
  if (body.length > 2048) return json({ error: 'Invalid credentials.' }, 400);
  const { username, password } = JSON.parse(body);
  if (username !== 'MOLLYBK' || typeof password !== 'string') return json({ error: 'Invalid credentials.' }, 401);
  const source = request.headers.get('CF-Connecting-IP') || 'unknown';
  const window = Math.floor(clock() / 900);
  const attempt = await env.DB.prepare('INSERT INTO creator_attempts (subject,window,attempts) VALUES (?,?,1) ON CONFLICT(subject,window) DO UPDATE SET attempts=attempts+1 RETURNING attempts').bind(source,window).first();
  if (attempt.attempts > 8) return json({ error: 'Too many attempts. Try again in 15 minutes.' }, 429);
  const key = await signingKey(env.CREATOR_PASSWORD);
  const context = encoder.encode('creator-password-check');
  const supplied = await crypto.subtle.sign('HMAC', await signingKey(password || ' '), context);
  if (!await crypto.subtle.verify('HMAC', key, supplied, context)) return json({ error: 'Invalid credentials.' }, 401);
  const session = `${clock() + lifetime}.${crypto.randomUUID()}`;
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(session));
  const hex = Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, '0')).join('');
  return json({ signedIn: true }, 200, { 'Set-Cookie': cookie(session + '.' + hex, lifetime) });
}

async function homepageLayout(request, env) {
  if (!env.DB) return json({error:'Layout storage is unavailable.'},503);
  if (request.method === 'GET') {
    const table = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='homepage_layout'").first();
    if (!table) return json({slides:[]});
    const stored = await env.DB.prepare('SELECT slides FROM homepage_layout WHERE id=1').first();
    return json({slides:stored ? JSON.parse(stored.slides) : []});
  }
  if (request.method !== 'POST') return json({error:'Method not allowed.'},405);
  if (request.headers.get('Origin') !== new URL(request.url).origin) return json({error:'Invalid request origin.'},403);
  if (!await signedIn(request, env.CREATOR_PASSWORD)) return json({error:'Sign in as creator to publish.'},401);
  const body = await request.text();
  if (body.length > 15000) return json({error:'The slideshow is too large.'},400);
  const {slides} = JSON.parse(body);
  const titles = new Set(['midnight','seoul','ember','glass','tide','ink']);
  const catalog = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='public_series'").first();
  if (catalog) {
    const {results} = await env.DB.prepare('SELECT id FROM public_series').all();
    for (const entry of results) titles.add(entry.id);
  }
  if (!Array.isArray(slides) || slides.length > 6) return json({error:'Use up to six slides.'},400);
  const saved = [];
  for (const slide of slides) {
    if (!slide || !titles.has(slide.series) || typeof slide.image !== 'string' || slide.image.length > 2000) {
      return json({error:'Each slide needs an image URL and a series.'},400);
    }
    let image;
    try { image = new URL(slide.image); } catch { return json({error:'Enter a valid HTTPS image URL.'},400); }
    if (image.protocol !== 'https:' || image.username || image.password) return json({error:'Use a public HTTPS image URL.'},400);
    const bounded = (value,min,max,fallback) => Number.isFinite(value)
      ? Math.min(max,Math.max(min,Math.round(value))) : fallback;
    saved.push({
      image:image.href, series:slide.series,
      height:bounded(slide.height,240,720,420),
      fit:slide.fit === 'contain' ? 'contain' : 'cover',
      x:bounded(slide.x,0,100,50), y:bounded(slide.y,0,100,50),
      overlay:bounded(slide.overlay,0,90,65)
    });
  }
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS homepage_layout (id INTEGER PRIMARY KEY, slides TEXT NOT NULL)'),
    env.DB.prepare('INSERT INTO homepage_layout VALUES (1,?) ON CONFLICT(id) DO UPDATE SET slides=excluded.slides').bind(JSON.stringify(saved))
  ]);
  return json({slides:saved});
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const route = url.pathname;
    try {
      if (['/api/catalog','/api/creator/catalog','/api/creator/media','/api/creator/delete-series'].includes(route) || route.startsWith('/catalog-media/')) return await catalogRoute(request,env,{json,signedIn});
      if (route === '/api/homepage-layout' || route === '/api/creator/layout') return await homepageLayout(request,env);
      if (route === '/api/creator/session' && request.method === 'GET') {
        return json({ signedIn: await signedIn(request, env.CREATOR_PASSWORD) });
      }
      if (request.method === 'POST' && ['/api/creator/login','/api/creator/logout'].includes(route)) {
        if (request.headers.get('Origin') !== url.origin) return json({ error: 'Invalid request origin.' }, 403);
        if (route.endsWith('/logout')) return json({ signedIn: false }, 200, { 'Set-Cookie': cookie('', 0) });
        return await login(request, env);
      }
      if (route.startsWith('/api/')) return json({ error: 'Not found.' }, 404);
      if (['/creator.js','/creator-import.js'].includes(route)) {
        if (!await signedIn(request, env.CREATOR_PASSWORD)) return json({ error: 'Creator sign-in required.' }, 401);
        const response = await env.ASSETS.fetch(request);
        const headers = new Headers(response.headers);
        headers.set('Cache-Control', 'private, no-store');
        return new Response(response.body,{status:response.status,headers});
      }
      return env.ASSETS.fetch(request);
    } catch (error) {
      if (error instanceof SyntaxError) return json({ error: 'Invalid request.' }, 400);
      return json({ error: 'Creator sign-in is temporarily unavailable.' }, 503);
    }
  }
};
