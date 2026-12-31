// Mi Lector de Inglés 4.0 alfa 13.1 — GitHub Pages.
// Scope-specific caches prevent one repository from deleting another's offline data.
const BASE = new URL('./', self.location.href);
const INDEX = new URL('index.html', BASE).href;
const MANIFEST = new URL('manifest.webmanifest', BASE).href;
const OCR_PATH = new URL('ocr/', BASE).pathname;
const PREFIX = 'mi-lector-' + encodeURIComponent(BASE.pathname) + '-';
const CACHE_VERSION = PREFIX + '4.0-alpha13-1-modes-v1';
const STATIC_CACHE = CACHE_VERSION + '-static';
// Stable OCR cache version: increment when the bundled OCR assets change.
const OCR_CACHE = PREFIX + 'ocr-v1';
const LEGACY = 'mi-lector-a0912d7900bb52';
const CORE_URLS = ['index.html','manifest.webmanifest','icon-192.png','icon-512.png'].map(p=>new URL(p,BASE).href);
const valid = res => res && res.ok && res.type !== 'opaque' && res.type !== 'opaqueredirect' && res.status !== 206;
const html = res => valid(res) && /^(text\/html|application\/xhtml\+xml)\b/i.test(res.headers.get('content-type')||'');
async function manifest(res){
  if(!valid(res)||/^(text\/html|application\/xhtml\+xml)\b/i.test(res.headers.get('content-type')||''))return false;
  try{const data=await res.clone().json();return !!data&&typeof data==='object'&&!Array.isArray(data)&&typeof data.name==='string';}catch(_){return false;}
}
const acceptableAsset = res => valid(res) && !/^(text\/html|application\/xhtml\+xml)\b/i.test(res.headers.get('content-type')||'');
const unavailable = () => new Response('Sin conexión. Abre el lector conectado a Internet una vez.', {status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}});
async function openCache(name){try{return await caches.open(name);}catch(_){return null;}}
async function read(cache,key){try{return cache?await cache.match(key):undefined;}catch(_){return undefined;}}
async function write(cache,key,res){if(cache)try{await cache.put(key,res.clone());}catch(_){}}
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache=await caches.open(STATIC_CACHE);
  await cache.addAll(CORE_URLS.map(url=>new Request(url,{cache:'reload'})));
  // Avoid activating a partially deployed release if the host serves an HTML error page.
  if(!html(await cache.match(INDEX)) || !await manifest(await cache.match(MANIFEST)))throw new Error('El lector o manifiesto no está disponible.');
  await self.skipWaiting();
})()));
function isOcrAsset(url){return url.pathname.startsWith(OCR_PATH)&&/\.(?:js|gz|wasm)$/i.test(url.pathname);}
self.addEventListener('activate', event => event.waitUntil((async () => {
  const ocr=await openCache(OCR_CACHE);
  for(const key of await caches.keys()){
    if(key===STATIC_CACHE||key===OCR_CACHE)continue;
    // Only caches created by this reader at this exact path; old cache name had no scope.
    if(key.startsWith(PREFIX)){
      // Preserve previously downloaded OCR when updating code without changing OCR files.
      let migrated=true;
      if(/^4\.0-alpha[1-7]-/.test(key.slice(PREFIX.length))){
        if(!ocr){continue;}
        try{
          const source=await caches.open(key);
          for(const req of await source.keys()){
            const url=new URL(req.url);
            if(url.origin===BASE.origin&&isOcrAsset(url)&&!await read(ocr,req)){
              const res=await read(source,req);
              if(acceptableAsset(res)){await write(ocr,req,res);if(!await read(ocr,req))migrated=false;}
            }
          }
        }catch(_){migrated=false;}
      }
      if(migrated)await caches.delete(key);
    }else if(key===LEGACY){
      // A shared legacy cache can contain other projects; delete only this scope's entries.
      const old=await openCache(key);
      if(old)for(const req of await old.keys()){
        const url=new URL(req.url);
        if(url.origin===BASE.origin && (CORE_URLS.includes(url.href)||isOcrAsset(url)))await old.delete(req);
      }
    }
  }
  await self.clients.claim();
})()));
async function networkFirst(req,key,check){
  const cache=await openCache(STATIC_CACHE);
  try{
    const res=await fetch(req,{cache:'no-cache'});
    if(await check(res)){await write(cache,key,res);return res;}
    return (await read(cache,key))||(res.ok?unavailable():res);
  }catch(_){return (await read(cache,key))||unavailable();}
}
async function cacheFirstOcr(req){
  const cache=await openCache(OCR_CACHE);
  const old=await read(cache,req);
  if(acceptableAsset(old))return old;
  // A prior cache may have been retained if copying the OCR assets exceeded quota.
  try{for(const key of await caches.keys())if(key.startsWith(PREFIX)&&/^4\.0-alpha[1-7]-/.test(key.slice(PREFIX.length))){
    const previous=await read(await openCache(key),req);
    if(acceptableAsset(previous))return previous;
  }}catch(_){}
  try{
    const res=await fetch(req);
    if(acceptableAsset(res))await write(cache,req,res);
    // If the server returned a HTML error page, do not give it to the OCR script/runtime.
    return acceptableAsset(res)||!res.ok?res:unavailable();
  }catch(_){return unavailable();}
}
self.addEventListener('fetch', event => {
  const req=event.request,url=new URL(req.url);
  if(req.method!=='GET'||url.origin!==BASE.origin||!url.pathname.startsWith(BASE.pathname)||req.headers.has('range'))return;
  if(isOcrAsset(url)){event.respondWith(cacheFirstOcr(req));return;}
  if(req.mode==='navigate'&&(url.pathname===BASE.pathname||url.pathname===new URL(INDEX).pathname)){
    event.respondWith(networkFirst(req,INDEX,html));return;
  }
  if(url.pathname===new URL(MANIFEST).pathname){
    event.respondWith(networkFirst(req,MANIFEST,manifest));return;
  }
  // Restrict SWR to known static app icons; no caching arbitrary same-origin pages.
  if(CORE_URLS.includes(url.href)&&url.href!==INDEX&&url.href!==MANIFEST){
    const cachePromise=openCache(STATIC_CACHE);
    const cached=cachePromise.then(cache=>read(cache,req));
    const refresh=cachePromise.then(async cache=>{
      try{const res=await fetch(req);if(acceptableAsset(res)){await write(cache,req,res);return res;}}catch(_){}
      return (await cached)||unavailable();
    });
    event.waitUntil(refresh.then(()=>{},()=>{}));
    event.respondWith(cached.then(res=>res||refresh));
  }
});
