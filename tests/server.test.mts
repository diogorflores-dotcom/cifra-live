// Teste do parser da função (HTML fictício no formato esperado do Cifra Club).
// Rodar com: node --experimental-strip-types tests/server.test.ts
import assert from "node:assert";
import { cleanUrl, parseCifraHtml, extractSongLinks, parseSolr, parseSuggest, parseArtistSongs, parseTotal, originAllowed, corsHeaders, rateLimited } from "../supabase/functions/cifra/index.ts";

const html = `<html><head><meta property="og:title" content="Musica Teste - Artista Teste - Cifra Club"></head><body>
<h2 class="u-srOnly">Menu principal</h2><h1 class="t1">Musica Teste</h1>
<script type="application/ld+json">{"name":"Artista Teste - Musica Teste","byArtist":{"@type":"MusicGroup","name":"Artista Teste","url":"https://x/"}}</script>
<pre><b>Am</b>       <b>F</b>
la la la la la
<span class="tablatura">e|---0---|</span>
<b>C</b>   <b>G/B</b> &amp; fim</pre></body></html>`;

const p = parseCifraHtml(html)!;
assert.strictEqual(p.title, "Musica Teste");
assert.strictEqual(p.artist, "Artista Teste");
assert.ok(p.text.includes("\u0001Am\u0002"));
assert.ok(p.text.includes("\u0001G/B\u0002 & fim"));
assert.ok(!p.text.includes("<"));

assert.strictEqual(cleanUrl("https://m.cifraclub.com.br/artista-teste/musica-teste/letra/"), "https://www.cifraclub.com.br/artista-teste/musica-teste/");
assert.strictEqual(cleanUrl("https://evil.com/a/b/"), null);
assert.strictEqual(cleanUrl("http://localhost/a/b/"), null);
assert.strictEqual(cleanUrl("https://cifraclub.com.br.evil.com/a/b/"), null);
assert.strictEqual(cleanUrl("https://www.cifraclub.com.br/so-artista/"), null);

const links = extractSongLinks(`<a href="https://www.cifraclub.com.br/artista-teste/musica-teste/">x</a>
<a href="https://www.cifraclub.com.br/artista-teste/musica-teste/">dup</a>
<a href="https://www.cifraclub.com.br/artista-teste/outra-musica/letra/">y</a>`);
assert.strictEqual(links.length, 2);
const solr = `({"response":{"numFound":3,"docs":[
{"t":"2","m":"Musica Teste","a":"Artista Teste","d":"artista-teste","u":"musica-teste"},
{"t":"1","m":"Artista Teste","d":"artista-teste"},
{"t":"2","m":"Ruim","a":"X","d":"../x","u":"y"}]},"highlighting":{}})`;
const s1 = parseSolr(solr);
assert.strictEqual(s1.length, 1);
assert.deepStrictEqual(s1[0], { title: "Musica Teste", artist: "Artista Teste", url: "https://www.cifraclub.com.br/artista-teste/musica-teste/" });
assert.deepStrictEqual(parseSolr("lixo"), []);
const og = parseCifraHtml('<meta property="og:title" content="Outra - Banda Z - Cifra Club"><pre><b>C</b></pre>')!;
assert.deepStrictEqual([og.title, og.artist], ["Outra", "Banda Z"]);
// origem: só o site do app e localhost; sem Origin (curl) passa
assert.strictEqual(originAllowed("https://diogorflores-dotcom.github.io"), true);
assert.strictEqual(originAllowed("http://localhost:8080"), true);
assert.strictEqual(originAllowed(null), true);
assert.strictEqual(originAllowed("https://evil.example"), false);
assert.strictEqual(originAllowed("https://diogorflores-dotcom.github.io.evil.example"), false);
assert.strictEqual(corsHeaders("https://diogorflores-dotcom.github.io")["access-control-allow-origin"], "https://diogorflores-dotcom.github.io");
assert.strictEqual(corsHeaders("https://evil.example")["access-control-allow-origin"], undefined);

// limite de uso: 40 por minuto por IP; janela renova
const hits = new Map<string, { n: number; t: number }>();
for (let i = 0; i < 40; i++) assert.strictEqual(rateLimited(hits, "1.1.1.1", 1000 + i), false);
assert.strictEqual(rateLimited(hits, "1.1.1.1", 2000), true);
assert.strictEqual(rateLimited(hits, "2.2.2.2", 2000), false);          // outro IP não é afetado
assert.strictEqual(rateLimited(hits, "1.1.1.1", 1000 + 60_001), false);   // janela nova
console.log("server ok");

// sugestões e lista de músicas do artista
const sg = parseSuggest('({"response":{"docs":[{"t":"1","m":"Titãs","d":"titas"},{"t":"2","m":"Epitáfio","a":"Titãs","d":"titas","u":"epitafio"},{"t":"1","m":"x","d":"a/b"}]}})');
assert.deepStrictEqual(sg.artists, [{ name: "Titãs", slug: "titas" }]);
assert.deepStrictEqual(sg.songs, [{ title: "Epitáfio", artist: "Titãs", url: "https://www.cifraclub.com.br/titas/epitafio/" }]);
assert.deepStrictEqual(parseSuggest("lixo"), { artists: [], songs: [] });
const row = (sl: string, t: string) => `<div><a href="/titas/${sl}/"><div><p class="_5QAC primaryLabel">${t}</p></div></a><a href="/titas/${sl}/?autoplay=true">play</a></div>`;
const page = `<h1>187 resultados para Titãs</h1>${row("epitafio", "Epit&aacute;fio".replace("&aacute;", "á"))}${row("flores", "Flores")}<a href="/titas/discografia/">x</a>${row("epitafio", "Epitáfio")}`;
assert.deepStrictEqual(parseArtistSongs(page, "titas").map((x) => x.title), ["Epitáfio", "Flores"]);   // sem repetir, sem links de discografia
assert.strictEqual(parseArtistSongs(page, "titas")[0].url, "https://www.cifraclub.com.br/titas/epitafio/");
assert.strictEqual(parseTotal(page), 187);
const ver = `<a href="/titas/epitafio/"><p class="x primaryLabel"><span class="a">Epitáfio</span><span><i></i></span></p></a>`;   // música verificada: título dentro de <span>
assert.deepStrictEqual(parseArtistSongs(ver, "titas").map((x) => x.title), ["Epitáfio"]);
console.log("ok - sugestões e lista do artista");
