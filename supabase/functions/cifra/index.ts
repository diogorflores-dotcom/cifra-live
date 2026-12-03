// Supabase Edge Function: busca cifras no Cifra Club por link ou por nome.
// Deploy: supabase functions deploy cifra --no-verify-jwt
//
// GET ?url=<link do cifraclub>   -> { title, artist, url, text }
// GET ?q=<nome da música>        -> { results: [{ title, artist, url }] }
// GET ?suggest=<texto>           -> { artists: [{ name, slug }], songs: [{ title, artist, url }] }   (sugestões ao digitar)
// GET ?artist=<slug>             -> { name, slug, top: [{ title, url }], all: [{ title, url }] }      (top = mais famosas; all = A-Z)
//
// "text" vem com os acordes marcados entre \u0001 e \u0002 (ex.: \u0001Am\u0002),
// assim o app não precisa interpretar HTML vindo de fora.

const BASE_HEADERS: Record<string, string> = {
  "access-control-allow-headers": "authorization, x-client-info, apikey, content-type",
  "access-control-allow-methods": "GET, OPTIONS",
  "content-type": "application/json; charset=utf-8",
  "x-content-type-options": "nosniff",
};

// Só o site do app (e localhost, para desenvolvimento) pode chamar a função pelo navegador.
const ALLOWED_ORIGINS = new Set(["https://diogorflores-dotcom.github.io"]);
export function originAllowed(origin: string | null): boolean {
  if (!origin) return true; // chamadas fora do navegador (curl, testes) não enviam Origin
  return ALLOWED_ORIGINS.has(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}
export function corsHeaders(origin: string | null): Record<string, string> {
  const h = { ...BASE_HEADERS };
  if (origin && originAllowed(origin)) { h["access-control-allow-origin"] = origin; h["vary"] = "origin"; }
  return h;
}

// Limite de uso por IP (melhor esforço, em memória): máx. 90 pedidos por minuto (inclui sugestões ao digitar).
export function rateLimited(
  hits: Map<string, { n: number; t: number }>, key: string, now: number, max = 40, windowMs = 60_000,
): boolean {
  const h = hits.get(key);
  if (!h || now - h.t >= windowMs) { hits.set(key, { n: 1, t: now }); return false; }
  h.n++;
  return h.n > max;
}
const HITS = new Map<string, { n: number; t: number }>();
const MAX_BODY = 3_000_000; // bytes; páginas de cifra têm algumas dezenas de KB

const ALLOWED_HOSTS = new Set([
  "cifraclub.com.br", "www.cifraclub.com.br", "m.cifraclub.com.br",
  "cifraclub.com", "www.cifraclub.com", "m.cifraclub.com",
]);

const UA =
  "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36";

function json(body: unknown, status = 200, headers: Record<string, string> = BASE_HEADERS) {
  return new Response(JSON.stringify(body), { status, headers });
}

export function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, "&");
}

// Normaliza e valida um link do Cifra Club (/artista/musica/). Evita SSRF.
export function cleanUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (!ALLOWED_HOSTS.has(u.hostname)) return null;
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.length < 2) return null;
    return `https://www.${u.hostname.replace(/^(www|m)\./, "")}/${parts[0]}/${parts[1]}/`;
  } catch {
    return null;
  }
}

// Extrai título, artista e o texto da cifra (acordes entre \u0001 \u0002).
export function parseCifraHtml(html: string) {
  const pre = /<pre[^>]*>([\s\S]*?)<\/pre>/i.exec(html);
  if (!pre) return null;

  let body = pre[1]
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<b[^>]*>([\s\S]*?)<\/b>/gi, (_, c) => "\u0001" + c.replace(/<[^>]+>/g, "").trim() + "\u0002")
    .replace(/<[^>]+>/g, "");
  body = decodeEntities(body).replace(/\r/g, "");

  const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  const og = /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html);
  const strip = (s: string) => decodeEntities(s.replace(/<[^>]+>/g, "")).trim();

  let title = h1 ? strip(h1[1]) : "";
  let artist = "";
  // 1) dado estruturado da página (JSON-LD): byArtist.name
  const ld = /"byArtist"\s*:\s*\{[^}]*?"name"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(html);
  if (ld) {
    try { artist = JSON.parse('"' + ld[1] + '"'); } catch { artist = ld[1]; }
  }
  // 2) título da página: "Música - Artista - Cifra Club"
  if (og) {
    const bits = decodeEntities(og[1]).split(" - ").map((x) => x.trim());
    if (!artist && bits.length >= 3) artist = bits[bits.length - 2];
    if (!title) title = bits[0] || "";
  }
  return { title, artist: decodeEntities(artist).trim(), text: body.trim() };
}

async function fetchText(url: string): Promise<string> {
  const r = await fetch(url, {
    headers: { "user-agent": UA, "accept-language": "pt-BR,pt;q=0.9" },
    signal: AbortSignal.timeout(8000), // não fica pendurado se o site demorar
  });
  if (!r.ok) throw new Error(`HTTP ${r.status} ao abrir ${url}`);
  if (Number(r.headers.get("content-length") || 0) > MAX_BODY) throw new Error("Resposta grande demais.");
  const t = await r.text();
  if (t.length > MAX_BODY) throw new Error("Resposta grande demais.");
  return t;
}

// Extrai links de música do HTML de uma busca (qualquer fonte).
export function extractSongLinks(html: string, max = 6) {
  const out: { title: string; artist: string; url: string }[] = [];
  const seen = new Set<string>();
  const re = /https?:(?:\/\/|%2F%2F)(?:www\.)?cifraclub\.com(?:\.br)?(?:\/|%2F)([a-z0-9-]+)(?:\/|%2F)([a-z0-9-]+)(?:\/|%2F)?/gi;
  const skip = new Set(["busca", "musico", "aulas", "estudio", "blog", "afinador", "partituras", "letras", "playlists"]);
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && out.length < max) {
    const [, a, s] = m;
    if (skip.has(a) || skip.has(s) || /^(letra|cifra|simplificada|ukulele|violao|teclado|baixo|bateria|guitarra)$/.test(s)) continue;
    const url = `https://www.cifraclub.com.br/${a}/${s}/`;
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({
      title: s.replace(/-/g, " "),
      artist: a.replace(/-/g, " "),
      url,
    });
  }
  return out;
}

// Resposta do autocomplete do site: ({ response: { docs: [{ t, m, a, d, u }] } })
// t "2" = música; m = título; a = artista; d/u = trechos do link (/d/u/).
export function parseSolr(text: string, max = 6) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return [];
  try {
    const docs = JSON.parse(text.slice(start, end + 1))?.response?.docs ?? [];
    const out: { title: string; artist: string; url: string }[] = [];
    for (const d of docs) {
      if (String(d.t) !== "2" || !/^[a-z0-9-]+$/i.test(d.d || "") || !/^[a-z0-9-]+$/i.test(d.u || "")) continue;
      out.push({ title: String(d.m || d.u), artist: String(d.a || d.d), url: `https://www.cifraclub.com.br/${d.d}/${d.u}/` });
      if (out.length >= max) break;
    }
    return out;
  } catch {
    return [];
  }
}


// Sugestões do autocomplete: t "1" = artista (d = slug), t "2" = música.
export function parseSuggest(text: string) {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  const out = { artists: [] as { name: string; slug: string }[], songs: [] as { title: string; artist: string; url: string }[] };
  if (start < 0 || end <= start) return out;
  try {
    const docs = JSON.parse(text.slice(start, end + 1))?.response?.docs ?? [];
    for (const d of docs) {
      if (!/^[a-z0-9-]+$/i.test(d.d || "")) continue;
      if (String(d.t) === "1") out.artists.push({ name: String(d.m || d.a || d.d), slug: d.d });
      else if (String(d.t) === "2" && /^[a-z0-9-]+$/i.test(d.u || "")) {
        out.songs.push({ title: String(d.m || d.u), artist: String(d.a || d.d), url: `https://www.cifraclub.com.br/${d.d}/${d.u}/` });
      }
    }
  } catch { /* vazio */ }
  return out;
}

// Lista de músicas de uma página "explorar/musicas" do artista, na ordem em que aparecem.
export function parseArtistSongs(html: string, slug: string) {
  const out: { title: string; url: string }[] = [];
  const seen = new Set<string>();
  const re = new RegExp(`href="/${slug}/([a-z0-9-]+)/"[^>]*>`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const song = m[1];
    if (seen.has(song) || /^(letras|discografia|videoaulas|fotos|noticias)$/.test(song)) continue;
    // o título fica em <p class="primaryLabel">; em músicas verificadas vem dentro de um <span>
    const t = /primaryLabel[^>]*>([\s\S]{1,500}?)<\/p>/.exec(html.slice(re.lastIndex, re.lastIndex + 2500));
    const title = t ? decodeEntities(t[1].replace(/<[^>]+>/g, "")).trim() : "";
    if (!title) continue;
    seen.add(song);
    out.push({ title, url: `https://www.cifraclub.com.br/${slug}/${song}/` });
  }
  return out;
}
export function parseTotal(html: string): number {
  const m = /(\d[\d.]*)\s+resultados?\s+para/.exec(html.replace(/<[^>]+>/g, " "));
  return m ? parseInt(m[1].replace(/\./g, ""), 10) : 0;
}

async function artistSongs(slug: string) {
  // /artista/musicas.html redireciona para a lista "explorar" (50 por página, mais famosas primeiro)
  const r = await fetch(`https://www.cifraclub.com.br/${slug}/musicas.html`, {
    headers: { "user-agent": UA, "accept-language": "pt-BR,pt;q=0.9" }, signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error("artista não encontrado");
  const html = await r.text();
  if (html.length > MAX_BODY) throw new Error("Resposta grande demais.");
  const id = /[?&]artist=(\d+)/.exec(r.url)?.[1];
  const popular = parseArtistSongs(html, slug);
  const total = parseTotal(html) || popular.length;
  const name = /resultados?\s+para\s+(.{1,80}?)\s+Filtros/.exec(html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "))?.[1]?.trim() || slug;
  let all = popular;
  if (id && total > 0) {
    const pages = Math.min(6, Math.ceil(total / 50));
    const got = await Promise.all(Array.from({ length: pages }, (_, i) =>
      fetchText(`https://www.cifraclub.com.br/explorar/musicas/?artist=${id}&order=alphabetical&page=${i + 1}`)
        .then((h) => parseArtistSongs(h, slug)).catch(() => [])));
    const merged: { title: string; url: string }[] = [];
    const seen = new Set<string>();
    for (const g of got) for (const x of g) if (!seen.has(x.url)) { seen.add(x.url); merged.push(x); }
    if (merged.length) all = merged;
  }
  return { name, slug, top: popular.slice(0, 10), all };
}

async function searchSongs(q: string) {
  // 1) Busca do próprio site (endpoint de autocomplete). Pode mudar sem aviso.
  try {
    const t = await fetchText(`https://solr.sscdn.co/cc/h2/?q=${encodeURIComponent(q)}`);
    const found = parseSolr(t);
    if (found.length) return found;
  } catch (_) { /* cai para o plano B */ }
  // 2) Plano B: busca web restrita ao site.
  const html = await fetchText(
    `https://html.duckduckgo.com/html/?q=${encodeURIComponent("site:cifraclub.com.br " + q)}`,
  );
  return extractSongLinks(decodeURIComponent(html));
}

if (typeof Deno !== "undefined") {
  Deno.serve(async (req) => {
    const origin = req.headers.get("origin");
    const cors = corsHeaders(origin);
    if (!originAllowed(origin)) return json({ error: "Origem não permitida." }, 403, cors);
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    if (req.method !== "GET") return json({ error: "Método não permitido." }, 405, cors);
    const ip = (req.headers.get("x-forwarded-for") || "anon").split(",")[0].trim();
    if (rateLimited(HITS, ip, Date.now(), 90)) {
      return json({ error: "Muitos pedidos. Espere um minuto e tente de novo." }, 429, { ...cors, "retry-after": "60" });
    }
    const ok = { ...cors, "cache-control": "public, max-age=600" };
    const p = new URL(req.url).searchParams;
    try {
      const rawUrl = p.get("url");
      if (rawUrl) {
        const url = cleanUrl(rawUrl);
        if (!url) return json({ error: "Link inválido (use um link do Cifra Club)." }, 400, cors);
        const parsed = parseCifraHtml(await fetchText(url));
        if (!parsed) return json({ error: "Não encontrei a cifra nessa página." }, 404, cors);
        return json({ ...parsed, url }, 200, ok);
      }
      const sg = (p.get("suggest") || "").trim().slice(0, 60);
      if (sg) {
        const t = await fetchText(`https://solr.sscdn.co/cc/h2/?q=${encodeURIComponent(sg)}`);
        return json(parseSuggest(t), 200, { ...cors, "cache-control": "public, max-age=3600" });
      }
      const art = (p.get("artist") || "").trim().toLowerCase();
      if (art) {
        if (!/^[a-z0-9-]{1,80}$/.test(art)) return json({ error: "Artista inválido." }, 400, cors);
        return json(await artistSongs(art), 200, { ...cors, "cache-control": "public, max-age=3600" });
      }
      const q = (p.get("q") || "").trim().slice(0, 120);
      if (q) return json({ results: await searchSongs(q) }, 200, ok);
      return json({ error: "Informe ?url= ou ?q=" }, 400, cors);
    } catch (e) {
      return json({ error: "Não consegui consultar o Cifra Club agora. Tente de novo em instantes." }, 502, cors);
    }
  });
}
