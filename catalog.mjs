const idPattern = /^[a-f0-9-]{36}$/;
const mediaPath = /^\/catalog-media\/([a-f0-9-]{36})$/;
const formats = new Set(['image/jpeg','image/png','image/webp','image/gif','image/avif']);
const maxParts = 96;
let initialization;
async function schema(db) {
  initialization ??= db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS public_series (id TEXT PRIMARY KEY, document TEXT NOT NULL, updated INTEGER NOT NULL)'),
    db.prepare('CREATE TABLE IF NOT EXISTS public_media (id TEXT NOT NULL, part INTEGER NOT NULL, total INTEGER NOT NULL, format TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(id,part))'),
    db.prepare('CREATE TABLE IF NOT EXISTS removed_series (id TEXT PRIMARY KEY)')
  ]).catch(error => { initialization = undefined; throw error; });
  await initialization;
}
function imageUrl(value) {
  if (typeof value !== 'string' || value.length > 2000) return false;
  if (mediaPath.test(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
}
function text(value, limit) {
  return typeof value === 'string' ? value.trim().slice(0,limit) : '';
}
function normalize(value) {
  if (!value || !idPattern.test(value.id) || !text(value.title,120) ||
      !Array.isArray(value.chapters) || !value.chapters.length || value.chapters.length > 300) return null;
  if (value.cover && !imageUrl(value.cover)) return null;
  const chapters = [];
  for (const chapter of value.chapters) {
    if (!chapter || !text(chapter.title,120) || !Array.isArray(chapter.images) ||
        chapter.images.length > 250 || chapter.images.some(image => !imageUrl(image))) return null;
    const story = text(chapter.text,20000);
    if (!story && !chapter.images.length) return null;
    chapters.push({title:text(chapter.title,120),text:story,images:chapter.images});
  }
  return {id:value.id,title:text(value.title,120),genre:text(value.genre,40),status:value.status === 'Completed' ? 'Completed' : 'Ongoing',
    summary:text(value.summary,3000),cover:value.cover || '',chapters};
}
export async function catalogRoute(request,env,{json,signedIn}) {
  const url = new URL(request.url);
  const path = url.pathname;
  const db = env.DB;
  if (!db) return json({error:'Catalog storage is unavailable.'},503);
  if (request.method === 'GET' && path === '/api/catalog') {
    await schema(db);
    const {results} = await db.prepare('SELECT document FROM public_series WHERE id NOT IN (SELECT id FROM removed_series) ORDER BY updated DESC').all();
    return json({series:results.map(row=>JSON.parse(row.document))});
  }
  const media = path.match(mediaPath);
  if (request.method === 'GET' && media) {
    await schema(db);
    const {results} = await db.prepare('SELECT part,total,format,data FROM public_media WHERE id=? ORDER BY part').bind(media[1]).all();
    if (!results.length || results.length !== results[0].total || !formats.has(results[0].format)) return json({error:'Image not found.'},404);
    const stream = new ReadableStream({
      start(controller) {
        for (const row of results) controller.enqueue(Uint8Array.from(atob(row.data),character=>character.charCodeAt(0)));
        controller.close();
      }
    });
    return new Response(stream,{headers:{'Content-Type':results[0].format,'Cache-Control':'public,max-age=31536000,immutable','X-Content-Type-Options':'nosniff'}});
  }
  if (request.method !== 'POST' || !['/api/creator/catalog','/api/creator/media','/api/creator/delete-series'].includes(path)) return json({error:'Not found.'},404);
  if (request.headers.get('Origin') !== url.origin) return json({error:'Invalid request origin.'},403);
  if (!await signedIn(request,env.CREATOR_PASSWORD)) return json({error:'Sign in as creator to publish.'},401);
  const body = await request.text();
  if (body.length > 600000) return json({error:'This upload exceeds the size limit.'},413);
  const data = JSON.parse(body);
  await schema(db);
  if (path.endsWith('/delete-series')) {
    if (typeof data?.id !== 'string' || !idPattern.test(data.id)) return json({error:'Invalid series.'},400);
    const result = await db.prepare('INSERT OR IGNORE INTO removed_series SELECT id FROM public_series WHERE id=?').bind(data.id).run();
    if (!result.meta.changes) {
      const removed = await db.prepare('SELECT id FROM removed_series WHERE id=?').bind(data.id).first();
      if (!removed) return json({error:'Series not found.'},404);
    }
    return json({deleted:true});
  }
  if (path.endsWith('/media')) {
    const {id,part,total,format,chunk} = data;
    if (!idPattern.test(id) || !Number.isInteger(part) || !Number.isInteger(total) || part<0 || part>=total ||
        total>maxParts || !formats.has(format) || typeof chunk !== 'string' || !chunk.length || chunk.length>350000 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(chunk) || chunk.length%4) return json({error:'Invalid image data.'},400);
    await db.prepare('INSERT OR IGNORE INTO public_media VALUES (?,?,?,?,?)').bind(id,part,total,format,chunk).run();
    return json({url:'/catalog-media/'+id});
  }
  const document = normalize(data);
  if (!document) return json({error:'Add a series title and at least one complete episode with a title and pages or text.'},400);
  await db.batch([
    db.prepare('INSERT INTO public_series VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document,updated=excluded.updated')
      .bind(document.id,JSON.stringify(document),Date.now()),
    db.prepare('DELETE FROM removed_series WHERE id=?').bind(document.id)
  ]);
  return json({series:document});
}
