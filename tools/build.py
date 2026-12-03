"""Junta src/app.js dentro de src/index.src.html -> index.html (raiz) e gera manifest, service worker e ícones."""
import json, pathlib, shutil
from PIL import Image, ImageDraw

root = pathlib.Path(__file__).resolve().parent.parent
dist = root   # saída na raiz: é o que o GitHub Pages publica

html = (root / "src/index.src.html").read_text(encoding="utf-8")
js = (root / "src/app.js").read_text(encoding="utf-8").replace("</script>", "<\\/script>")
(dist / "index.html").write_text(html.replace("//APP_JS", js), encoding="utf-8")

(dist / "manifest.webmanifest").write_text(json.dumps({
    "name": "Cifra Live", "short_name": "Cifra Live", "start_url": ".", "display": "standalone",
    "background_color": "#0f1115", "theme_color": "#0f1115", "lang": "pt-BR",
    "icons": [{"src": "icon-192.png", "sizes": "192x192", "type": "image/png"},
              {"src": "icon-512.png", "sizes": "512x512", "type": "image/png"}],
}, ensure_ascii=False, indent=2), encoding="utf-8")

(dist / "sw.js").write_text("""const C='cifra-live-v1';
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(['./','index.html'])).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin)return;
  e.respondWith(fetch(e.request).then(r=>{const cp=r.clone();caches.open(C).then(c=>c.put(e.request,cp));return r}).catch(()=>caches.match(e.request)));
});
""", encoding="utf-8")

for size in (192, 512):
    im = Image.new("RGB", (size, size), "#0f1115")
    d = ImageDraw.Draw(im)
    m = size // 8
    d.rounded_rectangle([m, m, size - m, size - m], radius=size // 6, fill="#ff9f1c")
    cx, cy = size // 2, size // 2
    r = size // 5
    d.ellipse([cx - r, cy - r // 2, cx + r, cy + r + r // 2], fill="#0f1115")          # corpo
    d.rectangle([cx + r - 6, m + size // 8, cx + r + size // 24, cy], fill="#0f1115")   # braço
    im.save(dist / f"icon-{size}.png")
print("ok")
