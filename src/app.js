(function (root) {
  'use strict';

  /* ========================= lógica pura (testável em Node) ========================= */
  const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const ALIAS = { Db: 1, Eb: 3, Gb: 6, Ab: 8, Bb: 10, Cb: 11, Fb: 4, 'E#': 5, 'B#': 0 };

  function noteIndex(n) {
    if (!n) return -1;
    n = n[0].toUpperCase() + n.slice(1);
    if (n in ALIAS) return ALIAS[n];
    return SHARP.indexOf(n);
  }

  function parseChord(s) {
    const m = /^([A-G][#b]?)([^/]*?)(?:\/([A-G][#b]?))?$/.exec((s || '').trim());
    if (!m) return null;
    const root = noteIndex(m[1]);
    if (root < 0) return null;
    const ext = m[2] || '';
    if (ext && !/^[A-Za-z0-9#b+\-º°()ø,]*$/.test(ext)) return null;
    return {
      root, ext,
      bass: m[3] ? noteIndex(m[3]) : null,
      flat: /b/.test(m[1]) || (!!m[3] && /b/.test(m[3])),
    };
  }

  function chordTones(c) {
    const e = c.ext;
    const eNoAdd = e.replace(/add\d+/g, '');
    let third = 4, fifth = 7;
    const extra = [];
    if (/^(m(?!aj)|min|-)/.test(e)) third = 3;
    if (/dim|º|°/.test(e)) { third = 3; fifth = 6; }
    if (/aug|\+/.test(e)) fifth = 8;
    if (/sus2/.test(e)) third = 2; else if (/sus/.test(e)) third = 5;
    if (/b5/.test(e)) fifth = 6; else if (/#5/.test(e)) fifth = 8;
    if (/maj\d|M\d|\dM/.test(e)) extra.push(11);
    else if (/dim7|º7|°7/.test(e)) extra.push(9);
    else if (/7|9|11|13/.test(eNoAdd) && !/dim|º|°/.test(e)) extra.push(10);
    if (/6/.test(e)) extra.push(9);
    if (/9|add2/.test(e)) extra.push(2);
    if (/add4|11/.test(e)) extra.push(5);
    if (/^5$/.test(e)) return [c.root, (c.root + 7) % 12];   // power chord
    const set = new Set([0, third, fifth, ...extra].map((i) => (c.root + i) % 12));
    return [...set];
  }

  function transposeChord(str, n) {
    const c = parseChord(str);
    if (!c) return str;
    const names = c.flat ? FLAT : SHARP;
    const r = names[(((c.root + n) % 12) + 12) % 12];
    const b = c.bass == null ? '' : '/' + names[(((c.bass + n) % 12) + 12) % 12];
    return r + c.ext + b;
  }

  function freqToNote(f) {
    const midi = 69 + 12 * Math.log2(f / 440);
    const n = Math.round(midi);
    const pc = ((n % 12) + 12) % 12;
    return { midi: n, pc, name: SHARP[pc], octave: Math.floor(n / 12) - 1, cents: (midi - n) * 100 };
  }

  // YIN simplificado: devolve { freq, clarity } ou null.
  function detectPitch(buf, sr, minF, maxF, threshold) {
    minF = minF || 70; maxF = maxF || 1000; threshold = threshold || 0.15;
    let rms = 0;
    for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i];
    rms = Math.sqrt(rms / buf.length);
    if (rms < 0.01) return null;
    const maxTau = Math.min(Math.floor(sr / minF), Math.floor(buf.length / 2) - 1);
    const minTau = Math.max(2, Math.floor(sr / maxF));
    const d = new Float32Array(maxTau + 2);
    for (let tau = 1; tau <= maxTau + 1; tau++) {
      let sum = 0;
      for (let i = 0; i < maxTau; i++) { const x = buf[i] - buf[i + tau]; sum += x * x; }
      d[tau] = sum;
    }
    const cm = new Float32Array(maxTau + 2);
    cm[0] = 1;
    let run = 0;
    for (let tau = 1; tau <= maxTau + 1; tau++) { run += d[tau]; cm[tau] = run ? (d[tau] * tau) / run : 1; }
    let tau = minTau;
    while (tau < maxTau) {
      if (cm[tau] < threshold) { while (tau + 1 < maxTau && cm[tau + 1] < cm[tau]) tau++; break; }
      tau++;
    }
    if (tau >= maxTau) return null;
    const a = cm[tau - 1], b = cm[tau], c = cm[tau + 1];
    const den = a - 2 * b + c;
    const shift = den ? (0.5 * (a - c)) / den : 0;
    return { freq: sr / (tau + shift), clarity: 1 - b };
  }

  // Espectro (dB, de AnalyserNode) -> vetor de 12 classes de altura, norma L2 = 1.
  function chromaFromSpectrum(db, sr, fftSize, fmin, fmax) {
    fmin = fmin || 80; fmax = fmax || 1500;
    const binHz = sr / fftSize;
    const k0 = Math.max(1, Math.ceil(fmin / binHz));
    const k1 = Math.min(db.length - 1, Math.floor(fmax / binHz));
    let peak = -Infinity;
    for (let k = k0; k <= k1; k++) if (db[k] > peak) peak = db[k];
    const ch = new Float32Array(12);
    if (!isFinite(peak)) return { chroma: ch, peakDb: -Infinity };
    for (let k = k0; k <= k1; k++) {
      const d = db[k];
      if (d < peak - 35) continue;
      const midi = 69 + 12 * Math.log2((k * binHz) / 440);
      const r = Math.round(midi);
      if (Math.abs(midi - r) > 0.38) continue;
      ch[((r % 12) + 12) % 12] += Math.sqrt(Math.pow(10, d / 20));
    }
    let n = 0;
    for (let i = 0; i < 12; i++) n += ch[i] * ch[i];
    n = Math.sqrt(n);
    if (n > 0) for (let i = 0; i < 12; i++) ch[i] /= n;
    return { chroma: ch, peakDb: peak };
  }

  const tplCache = {};
  function chordTemplate(str) {
    if (str in tplCache) return tplCache[str];
    const c = parseChord(str);
    let t = null;
    if (c) {
      const tones = chordTones(c);
      const v = new Float32Array(12);
      // cada nota soa com harmônicos: 2º/4º = mesma nota, 3º/6º = quinta, 5º = terça maior
      const HARM = [0, 0, 7, 0, 4, 7];
      const add = (p, w) => HARM.forEach((semi, h) => { v[(p + semi) % 12] += w / (h + 1); });
      tones.forEach((p) => add(p, 1));
      add(c.root, 0.6);
      if (c.bass != null) add(c.bass, 0.6);
      let n = 0;
      for (let i = 0; i < 12; i++) n += v[i] * v[i];
      n = Math.sqrt(n);
      for (let i = 0; i < 12; i++) v[i] /= n;
      // notas essenciais (fundamental, terça/sus, quinta): se faltarem no som, penaliza
      t = { v, core: tones.slice(0, 3) };
    }
    tplCache[str] = t;
    return t;
  }

  function chordScore(chroma, str) {
    const t = chordTemplate(str);
    if (!t) return 0;
    let s = 0;
    for (let i = 0; i < 12; i++) s += chroma[i] * t.v[i];
    t.core.forEach((p) => { if (chroma[p] < 0.2) s -= 0.12; });
    return s;
  }

  // Próximo acorde DIFERENTE do atual (ignora os que não sei montar, como se já tivessem passado).
  function nextDistinct(chords, pos, from) {
    const ref = chords[pos];
    for (let i = (from == null ? pos : from) + 1; i < chords.length; i++) {
      if (chords[i] !== ref && chordTemplate(chords[i])) return i;
    }
    return -1;
  }

  // Acordes que soam quase iguais pelo microfone: mesmo acorde com outro baixo (E, E/G#, E/A) ou modelos quase idênticos.
  const SIMILAR = 0.93;
  function similarChords(a, b) {
    const ca = parseChord(a), cb = parseChord(b);
    if (!ca || !cb) return false;
    if (ca.root === cb.root && ca.ext === cb.ext) return true;
    const x = chordTemplate(a).v, y = chordTemplate(b).v;
    let s = 0;
    for (let i = 0; i < 12; i++) s += x[i] * y[i];
    return s >= SIMILAR;
  }
  // Primeiro acorde depois de pos que soa claramente diferente do atual.
  function nextContrast(chords, pos) {
    for (let i = pos + 1; i < chords.length; i++) if (chordTemplate(chords[i]) && !similarChords(chords[pos], chords[i])) return i;
    return -1;
  }

  // Decide se o violão avançou. Segue a ORDEM da cifra:
  //  - normal: só o próximo acorde diferente pode virar o atual;
  //  - pulo (raro): o seguinte a ele só vale se o som for muito claro, durar ~1,5 s e nem o acorde atual
  //    nem o próximo estiverem soando (ou seja, as intermediárias realmente ficaram para trás);
  //  - parecidos: se os próximos soam quase como o atual, o primeiro acorde diferente depois deles também pode virar o atual;
  //  - no começo (ainda sem posição): qualquer um dos primeiros acordes.
  // state: { pos, cand, votes, skip }
  function followStep(state, chords, chroma, opts) {
    opts = opts || {};
    const minScore = opts.minScore || 0.7, margin = opts.margin || 0.08, need = opts.votes || 2;
    const vote = (idx, n) => {
      if (state.cand === idx) state.votes++; else { state.cand = idx; state.votes = 1; }
      if (state.votes >= n) { state.pos = idx; state.cand = -1; state.votes = 0; state.skip = 0; return true; }
      return false;
    };

    if (state.pos < 0) {                                   // começo da música
      let best = -1, bs = 0;
      for (let k = 0; k < Math.min(chords.length, opts.look || 4); k++) {
        const sc = chordScore(chroma, chords[k]);
        if (sc > bs + 0.02) { bs = sc; best = k; }
      }
      if (best >= 0 && bs >= minScore) return vote(best, need + 1);
      state.cand = -1; state.votes = 0;
      return false;
    }

    const n1 = nextDistinct(chords, state.pos);
    if (n1 < 0) return false;
    const cur = chordScore(chroma, chords[state.pos]);
    const s1 = chordScore(chroma, chords[n1]);

    if (s1 >= minScore && s1 > cur + margin) { state.skip = 0; return vote(n1, need); }

    // trecho de acordes parecidos (o microfone não separa): avança ao ouvir o primeiro diferente depois dele
    if (similarChords(chords[state.pos], chords[n1])) {
      const t = nextContrast(chords, state.pos);
      if (t >= 0) {
        const st = chordScore(chroma, chords[t]);
        if (st >= minScore && st > cur + margin && st > s1 + margin) { state.skip = 0; return vote(t, need + 1); }
      }
    }
    state.cand = -1; state.votes = 0;

    const n2 = nextDistinct(chords, state.pos, n1);
    if (n2 >= 0) {
      const s2 = chordScore(chroma, chords[n2]);
      if (s2 >= 0.85 && s2 > s1 + 0.25 && cur < 0.5 && s1 < 0.5) {
        state.skip = (state.skip || 0) + 1;
        if (state.skip >= 15) { state.pos = n2; state.skip = 0; return true; }
        return false;
      }
    }
    state.skip = 0;
    return false;
  }

  function estimateKey(chords) {
    const parsed = chords.map(parseChord).filter(Boolean);
    if (!parsed.length) return { tonic: 0, scale: [0, 2, 4, 5, 7, 9, 11], label: '–' };
    const maj = [0, 2, 4, 5, 7, 9, 11];
    let best = 0, bestScore = -1;
    for (let t = 0; t < 12; t++) {
      const sc = new Set(maj.map((i) => (t + i) % 12));
      let s = 0;
      parsed.forEach((c) => { chordTones(c).forEach((p) => { if (sc.has(p)) s += 3; }); });   // encaixe das notas pesa mais que o acorde final
      const first = parsed[0].root, last = parsed[parsed.length - 1].root, rel = (t + 9) % 12;
      if (last === t || last === rel) s += 2;
      if (first === t || first === rel) s += 1;
      if (s > bestScore) { bestScore = s; best = t; }
    }
    const scale = maj.map((i) => (best + i) % 12);
    const last = parsed[parsed.length - 1].root;
    const minorish = last === (best + 9) % 12;
    return { tonic: best, scale, label: minorish ? SHARP[(best + 9) % 12] + 'm' : SHARP[best] };
  }

  // Texto da função (acordes entre \u0001 e \u0002) -> estrutura de linhas.
  function parseSong(text) {
    const lines = [];
    const chords = [];
    (text || '').split('\n').forEach((raw) => {
      const segs = [];
      let last = 0, m;
      const re = /\u0001([^\u0002]*)\u0002/g;
      while ((m = re.exec(raw))) {
        if (m.index > last) segs.push({ c: false, v: raw.slice(last, m.index) });
        segs.push({ c: true, v: m[1] });
        chords.push(m[1]);
        last = re.lastIndex;
      }
      if (last < raw.length) segs.push({ c: false, v: raw.slice(last) });
      const hasChord = segs.some((s) => s.c);
      const onlyChords = hasChord && segs.every((s) => s.c || !s.v.trim());
      lines.push({ segs, chordLine: onlyChords });
    });
    return { lines, chords };
  }

  function median(a) {
    const s = a.slice().sort((x, y) => x - y);
    return s[Math.floor(s.length / 2)];
  }

  function pct(arr, p) {
    if (!arr.length) return null;
    const s = arr.slice().sort((x, y) => x - y);
    return s[Math.round((p / 100) * (s.length - 1))];
  }
  // Notas de reconhecimento de um acorde (pontuações 0..1 colhidas enquanto ele era o atual) -> 0..1.
  // Usa a média da melhor metade, para ignorar o início (som do acorde anterior) e pausas.
  function recognitionQuality(scores) {
    if (!scores || scores.length < 3) return null;
    const s = scores.slice().sort((a, b) => b - a);
    const top = s.slice(0, Math.max(2, Math.ceil(s.length / 2)));
    const m = top.reduce((a, b) => a + b, 0) / top.length;
    return Math.max(0, Math.min(1, (m - 0.5) / 0.4));
  }
  function midiName(m) { return SHARP[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1); }

  // Desvio (em semitons inteiros) que melhor encaixa o intervalo cantado [lo, hi] no alcance [rlo, rhi].
  function suggestShift(lo, hi, rlo, rhi) {
    let best = null;
    for (let s = -6; s <= 6; s++) {
      if (lo + s >= rlo && hi + s <= rhi && (best === null || Math.abs(s) < Math.abs(best))) best = s;
    }
    return best;
  }

  // Tira o selo do site do nome da música.
  const cleanTitle = (t) => (t || '').replace(/\s*\(cifra verificada\)/i, '').trim();

  /* ---- recorde, cadernos e passagem de música ---- */
  const MIN_TICKS = 200;   // ~20 s tocando para valer como recorde
  function bestScore(prev, hit, total) {
    if (total < MIN_TICKS) return prev == null ? null : prev;
    const p = Math.round((100 * hit) / total);
    return prev == null || p > prev ? p : prev;
  }
  function moveItem(list, i, d) {
    const out = list.slice(), j = i + d;
    if (i < 0 || i >= out.length || j < 0 || j >= out.length) return out;
    const x = out[i]; out[i] = out[j]; out[j] = x;
    return out;
  }
  // Está no último acorde (daqui até o fim nada soa claramente diferente).
  function isLastChord(chords, pos) { return pos >= 0 && pos === chords.length - 1 || (pos >= 0 && nextContrast(chords, pos) < 0); }
  // Ouve se a próxima música começou. cur = último acorde, first = primeiro da próxima; chroma null = silêncio.
  // Se os dois soam parecidos, exige antes uma pausa, para não pular enquanto o último acorde ainda soa.
  function handoffStep(st, cur, first, chroma) {
    st.t = (st.t || 0) + 1;
    if (!chroma) { st.quiet = (st.quiet || 0) + 1; if (st.quiet >= 8) st.paused = true; st.n = 0; return false; }
    st.quiet = 0;
    const s = chordScore(chroma, first);
    const heard = similarChords(cur, first) ? st.paused && s >= 0.7 : s >= 0.7 && s > chordScore(chroma, cur) + 0.08;
    st.n = heard && st.t > 10 ? (st.n || 0) + 1 : 0;
    return st.n >= 3;
  }

  // Quantas mudanças de som faltam até o fim da música.
  function changesLeft(chords, pos) {
    let n = 0, i = pos;
    while (i >= 0 && (i = nextContrast(chords, i)) >= 0) n++;
    return n;
  }
  // Facilidade de emendar a música a em b, pelos acordes (a cifra não traz o ritmo). 0..6
  function transitionScore(textA, textB) {
    const a = parseSong(textA).chords, b = parseSong(textB).chords;
    const x = a.length && parseChord(a[a.length - 1]), y = b.length && parseChord(b[0]);
    if (!x || !y) return 0;
    const ty = chordTones(y);
    let s = chordTones(x).filter((p) => ty.includes(p)).length;          // notas em comum na emenda (até 3 contam)
    s = Math.min(3, s);
    const tonic = (list) => { const k = estimateKey(list).label, c = parseChord(k); return c ? (c.root + (/m$/.test(k) ? 3 : 0)) % 12 : null; };
    const ka = tonic(a), kb = tonic(b);                                   // relativos menores contam como o mesmo tom
    if (ka != null && kb != null) { const d = (kb - ka + 12) % 12; s += d === 0 ? 3 : d === 5 || d === 7 ? 2 : 0; }
    return s;
  }
  const transitionLabel = (s) => (s >= 5 ? 'Emenda fácil' : s >= 3 ? 'Emenda média' : 'Pede uma pausa');
  // Mantém a primeira e vai escolhendo a que emenda melhor.
  function orderByTransition(songs) {
    const rest = songs.slice(), out = rest.splice(0, 1);
    while (rest.length) {
      let best = 0, bs = -1;
      rest.forEach((r, i) => { const s = transitionScore(out[out.length - 1].text, r.text); if (s > bs) { bs = s; best = i; } });
      out.push(rest.splice(best, 1)[0]);
    }
    return out;
  }

  const transposeText = (text, n) => (n ? (text || '').replace(/\u0001([^\u0002]*)\u0002/g, (_, c) => '\u0001' + transposeChord(c, n) + '\u0002') : text);
  // Semitons para transpor b e emendar melhor em a. 0 quando já emenda ou quando o ganho é pequeno.
  function bestShift(a, b) {
    const base = transitionScore(a, b);
    if (base >= 3) return 0;
    let best = 0, bs = base;
    [1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6].forEach((n) => { const s = transitionScore(a, transposeText(b, n)); if (s > bs) { bs = s; best = n; } });
    return bs - base >= 2 ? best : 0;
  }
  function chainShifts(songs) {
    const out = [];
    songs.forEach((r, i) => out.push(i ? bestShift(transposeText(songs[i - 1].text, out[i - 1]), r.text) : 0));
    return out;
  }

  /* ---- variação escolhida para cada acorde ---- */
  // store = { all: { nome: casas }, at: { posição: { n: nome, f: casas } } }. A escolha de uma posição vale mais que a geral.
  const shapeId = (sh) => sh.frets.join(',');
  function pickShape(store, name, i, shapes) {
    const at = store && store.at && store.at[i];
    const id = at && at.n === name ? at.f : store && store.all && store.all[name];
    const v = shapes.findIndex((s) => shapeId(s) === id);
    return v < 0 ? 0 : v;
  }
  function clearShape(store, name, i, every) {
    const all = Object.assign({}, store && store.all), at = Object.assign({}, store && store.at);
    if (every) { delete all[name]; Object.keys(at).forEach((k) => { if (at[k].n === name) delete at[k]; }); }
    else delete at[i];
    return { all, at };
  }
  // every = vale para todos os acordes iguais da música; senão, só para a posição i. v = 0 é a original.
  function setShape(store, name, i, shapes, v, every) {
    const s = clearShape(store, name, i, every);
    if (every) { if (v > 0) s.all[name] = shapeId(shapes[v]); }
    else if (v > 0 || s.all[name]) s.at[i] = { n: name, f: shapeId(shapes[v]) };
    return s;
  }

  /* ---- diagramas de acordes (violão, afinação padrão E A D G B e; cordas da mais grave à mais aguda) ---- */
  const STRING_PC = [4, 9, 2, 7, 11, 4];
  // Formas móveis: casas relativas à casa base (-1 = corda abafada).
  const SHAPES_E = { '': [0, 2, 2, 1, 0, 0], m: [0, 2, 2, 0, 0, 0], '7': [0, 2, 0, 1, 0, 0], m7: [0, 2, 0, 0, 0, 0], maj7: [0, 2, 1, 1, 0, 0], sus4: [0, 2, 2, 2, 0, 0], '5': [0, 2, 2, -1, -1, -1], '6': [0, 2, 2, 1, 2, 0], '9': [0, 2, 0, 1, 0, 2] };
  const SHAPES_A = { '': [-1, 0, 2, 2, 2, 0], m: [-1, 0, 2, 2, 1, 0], '7': [-1, 0, 2, 0, 2, 0], m7: [-1, 0, 2, 0, 1, 0], maj7: [-1, 0, 2, 1, 2, 0], sus4: [-1, 0, 2, 2, 3, 0], sus2: [-1, 0, 2, 2, 0, 0], '5': [-1, 0, 2, 2, -1, -1], '6': [-1, 0, 2, 2, 2, 2], dim: [-1, 0, 1, 2, 1, -1], aug: [-1, 0, 3, 2, 2, 1] };
  // Posições abertas mais usadas.
  const OPEN = {
    C: [-1, 3, 2, 0, 1, 0], D: [-1, -1, 0, 2, 3, 2], G: [3, 2, 0, 0, 0, 3], F: [-1, -1, 3, 2, 1, 1],
    Dm: [-1, -1, 0, 2, 3, 1], C7: [-1, 3, 2, 3, 1, 0], G7: [3, 2, 0, 0, 0, 1], D7: [-1, -1, 0, 2, 1, 2],
    B7: [-1, 2, 1, 2, 0, 2], Dm7: [-1, -1, 0, 2, 1, 1], Cmaj7: [-1, 3, 2, 0, 0, 0], Fmaj7: [-1, -1, 3, 2, 1, 0],
    Dmaj7: [-1, -1, 0, 2, 2, 2], Gmaj7: [3, 2, 0, 0, 0, 2], Dsus4: [-1, -1, 0, 2, 3, 3], Dsus2: [-1, -1, 0, 2, 3, 0],
    Cadd9: [-1, 3, 2, 0, 3, 0],
  };

  function qualityKey(ext) {
    const e = ext.replace(/add\d+/g, '');
    if (/^5$/.test(e)) return '5';
    if (/dim|º|°/.test(e)) return 'dim';
    if (/aug|\+/.test(e)) return 'aug';
    if (/sus2/.test(e)) return 'sus2';
    if (/sus/.test(e)) return 'sus4';
    const minor = /^(m(?!aj)|min|-)/.test(e);
    if (/maj\d|M\d|\dM/.test(e)) return 'maj7';
    if (minor) return /7|9|11|13/.test(e) ? 'm7' : 'm';
    if (/6/.test(e)) return '6';
    if (/9/.test(e) && !/7/.test(e)) return '9';
    if (/7|9|11|13/.test(e)) return '7';
    return '';
  }

  function shapeNotes(frets) {
    const pcs = [];
    frets.forEach((f, i) => { if (f >= 0) pcs.push((STRING_PC[i] + f) % 12); });
    return pcs;
  }

  // Lista de posições possíveis: { frets[6], barre|null, label, exact }.
  function chordShapes(str) {
    const c = parseChord(str);
    if (!c) return [];
    const tones = chordTones(c);
    const out = [], seen = new Set();
    const push = (frets, label, barreFret) => {
      const id = frets.join(',');
      if (seen.has(id)) return;
      seen.add(id);
      let barre = null;
      if (barreFret > 0) {
        const idx = frets.map((f, i) => (f >= 0 ? i : -1)).filter((i) => i >= 0);
        barre = { fret: barreFret, from: idx[0], to: idx[idx.length - 1] };
      }
      const pcs = new Set(shapeNotes(frets));
      const exact = tones.every((p) => pcs.has(p)) && [...pcs].every((p) => tones.includes(p));
      out.push({ frets, barre, label, exact });
    };
    const open = OPEN[str.split('/')[0]];
    if (open) push(open.slice(), 'Posição aberta', 0);
    const minor = /^(m(?!aj)|min|-)/.test(c.ext);
    for (const key of [qualityKey(c.ext), minor ? 'm' : '']) {
      const mov = [];
      if (SHAPES_E[key]) { const f = (c.root - 4 + 12) % 12; mov.push({ f, frets: SHAPES_E[key].map((v) => (v < 0 ? -1 : v + f)) }); }
      if (SHAPES_A[key]) { const f = (c.root - 9 + 12) % 12; mov.push({ f, frets: SHAPES_A[key].map((v) => (v < 0 ? -1 : v + f)) }); }
      mov.sort((a, b) => a.f - b.f);
      mov.forEach((m) => push(m.frets, m.f === 0 ? 'Posição aberta' : 'Pestana na ' + m.f + 'ª casa', m.f));
      if (out.length) break;
    }
    return out;
  }

  // Nota do tom mais próxima de uma altura (MIDI com fração). diff = alvo - cantado, em semitons.
  function nearestScaleNote(midiF, pcs) {
    let best = null;
    const base = Math.round(midiF);
    for (let m = base - 7; m <= base + 7; m++) {
      if (!pcs.includes(((m % 12) + 12) % 12)) continue;
      const d = m - midiF;
      if (!best || Math.abs(d) < Math.abs(best.diff)) best = { midi: m, diff: d };
    }
    return best;
  }
  // Texto de direção para chegar na nota alvo.
  function guidance(diff, tolCents) {
    const c = Math.abs(diff) * 100;
    if (c <= tolCents) return { hit: true, dir: 0, how: 'nota certa' };
    const dir = diff > 0 ? 1 : -1;
    const verb = dir > 0 ? 'suba' : 'desça';
    const st = Math.abs(diff);
    const how = st < 0.75 ? verb + ' só um pouco (' + Math.round(c) + '¢)' : verb + ' ~' + Math.round(st) + (Math.round(st) === 1 ? ' semitom' : ' semitons');
    return { hit: false, dir, how };
  }
  // Calibração: dadas as notas (MIDI) que a pessoa cantou e as notas do tom atual da cifra (pcs),
  // acha quantos semitons transpor a cifra para que o tom case com o que ela cantou.
  function calibrateShift(mids, pcs) {
    if (!mids.length) return null;
    const cov = [];
    for (let s = -6; s <= 6; s++) {
      const set = new Set(pcs.map((p) => (p + s + 120) % 12));
      let hit = 0;
      mids.forEach((m) => { if (set.has(((m % 12) + 12) % 12)) hit++; });
      cov.push({ s, c: hit / mids.length });
    }
    cov.sort((a, b) => b.c - a.c || Math.abs(a.s) - Math.abs(b.s));
    const best = cov[0], second = cov[1];
    const distinct = new Set(mids.map((m) => ((m % 12) + 12) % 12)).size;
    // confiança: cobertura alta e bem acima da segunda melhor opção
    const conf = best.c >= 0.85 && best.c - second.c > 0.05 && distinct >= 4 ? 'alta' : best.c >= 0.7 ? 'média' : 'baixa';
    return { shift: best.s, coverage: best.c, conf, distinct };
  }
  /* ---- acompanhar a letra pela fala (não depende de afinação) ---- */
  function normWords(t) {
    return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/'/g, '').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  }
  function edit1(a, b) {   // distância de edição <= 1
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
    if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
    return a.length > b.length ? a.slice(i + 1) === b.slice(i) : b.slice(i + 1) === a.slice(i);
  }
  function wordEq(a, b) {
    if (a === b) return true;
    if (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a))) return true;
    return a.length >= 5 && b.length >= 5 && edit1(a, b);
  }
  // lines: [{ i, text }] (só linhas de letra) -> tokens [{ w, li }]
  function buildLyricIndex(lines) {
    const tokens = [];
    lines.forEach((L) => normWords(L.text).forEach((w) => tokens.push({ w, li: L.i })));
    return tokens;
  }
  // Move a posição da letra com as últimas palavras reconhecidas. Só avança (volta só com evidência forte).
  function lyricStep(st, tokens, rawWords) {
    const words = rawWords.filter((w) => w.length >= 3).slice(-6);
    if (!words.length || !tokens.length) return null;
    const pos = st.pos, wide = (st.miss || 0) >= 4;
    const lo = wide ? 0 : Math.max(0, pos - 2);
    const hi = wide ? tokens.length - 1 : Math.min(tokens.length - 1, pos < 0 ? 80 : pos + 30);
    let best = null;
    for (let e = lo; e <= hi; e++) {
      let j = e, m = 0, last = -1; const hits = [];
      for (let k = words.length - 1; k >= 0; k--) {
        let found = -1;
        for (let q = j; q >= Math.max(0, j - 3); q--) if (wordEq(words[k], tokens[q].w)) { found = q; break; }
        if (found >= 0) { m++; hits.push({ q: found, kind: words[k] === tokens[found].w ? 2 : 1 }); j = found - 1; if (last < 0) last = found; }
      }
      if (!m) continue;
      if (!best || m > best.m || (m === best.m && Math.abs(last - (pos + 1)) < Math.abs(best.last - (pos + 1)))) best = { m, last, hits };
    }
    let ok = false;
    if (best) {
      if (wide) ok = best.m >= 3;
      else if (best.m >= 2) ok = best.last >= pos - 2 && (best.last >= pos || best.m >= 3);
      else if (best.m === 1) { const w = words[words.length - 1]; ok = w.length >= 6 && pos >= 0 && best.last > pos && best.last <= pos + 6; }
    }
    if (!ok) { st.miss = (st.miss || 0) + 1; return null; }
    st.miss = 0; st.pos = best.last;
    return { pos: best.last, line: tokens[best.last].li, hits: best.hits };
  }

  /* ---- tablatura: lê os números das casas e acompanha o som, nota por nota ---- */
  const TAB_STD = { 6: [64, 59, 55, 50, 45, 40], 4: [43, 38, 33, 28] };   // do agudo para o grave
  // "(x4)", "x4", "4x" ao lado da tablatura = repete aquele trecho 4 vezes
  const TAB_REP = /(?<=[|\s])[(\[]?\s*(?:[xX]\s*(\d{1,2})|(\d{1,2})\s*[xX])\s*[)\]]?\s*$/;
  function tabRepeat(t) { const m = TAB_REP.exec(t || ''); return m ? +(m[1] || m[2]) : 0; }
  function isTabLine(t) { return /^\s*[a-gA-G][#b]?\s*\|[-\dxXhpbrs\/\\~()<>^.*|:\s]{6,}$/.test((t || '').replace(TAB_REP, '')); }
  // texts: texto de cada linha da cifra (null = linha com acordes marcados). Devolve os blocos de tablatura.
  function parseTabs(texts) {
    const blocks = [];
    let i = 0;
    while (i < texts.length) {
      if (texts[i] == null || !isTabLine(texts[i])) { i++; continue; }
      let j = i; while (j + 1 < texts.length && texts[j + 1] != null && isTabLine(texts[j + 1])) j++;
      const n = j - i + 1, size = n >= 6 ? 6 : n >= 4 ? 4 : 0;
      for (let g = 0; size && (g + 1) * size <= n; g++) {
        const start = i + g * size, lines = texts.slice(start, start + size);
        const tuning = lines.map((ln, k) => {
          const lab = /^\s*([a-gA-G][#b]?)/.exec(ln)[1];
          const pc = noteIndex(lab[0].toUpperCase() + lab.slice(1));
          const std = TAB_STD[size][k];
          return pc < 0 ? std : std + ((((pc - (std % 12)) % 12) + 18) % 12 - 6);
        });
        const byCol = {};
        lines.forEach((ln, k) => {
          const body = ln.replace(TAB_REP, '');
          for (let c = body.indexOf('|') + 1; c < body.length; c++) {
            if (!/\d/.test(body[c]) || (c > 0 && /\d/.test(body[c - 1]))) continue;
            const m = /^\d{1,2}/.exec(body.slice(c)), fret = +m[0];
            if (fret > 24) continue;
            const e = byCol[c] || (byCol[c] = { col: c, w: 1, midis: [] });
            e.midis.push(tuning[k] + fret); e.w = Math.max(e.w, m[0].length);
          }
        });
        const events = Object.keys(byCol).map(Number).sort((a, b) => a - b).map((c) => {
          const e = byCol[c]; e.midis.sort((a, b) => a - b); e.pcs = Array.from(new Set(e.midis.map((m) => m % 12)));
          return e;
        });
        const rep = Math.max.apply(null, [0].concat(lines.map(tabRepeat)));
        if (events.length) blocks.push({ start, end: start + size - 1, size, tuning, events, rep: rep >= 2 ? rep : 1 });
      }
      i = j + 1;
    }
    return blocks;
  }
  // Modo misto: ordem da música em trechos. texts = texto de cada linha (null = linha com acordes), cis = índices dos acordes de cada
  // linha, blocks = parseTabs. Os cabeçalhos "[Intro]", "[Tab - Final]" dão nome ao trecho. O acorde na linha logo acima de uma
  // tablatura faz parte do trecho da tab. Devolve { segs:[{k:'ch'|'tab', ci:[...], bi:[...], name}], segOfChord, segOfBlock }.
  function mixSegments(texts, cis, blocks) {
    const blockAt = {}, segs = [], segOfChord = {}, segOfBlock = {};
    blocks.forEach((b, bi) => { for (let l = b.start; l <= b.end; l++) blockAt[l] = bi; });
    let head = '';
    const seg = (k) => {
      let s = segs[segs.length - 1];
      if (!s || s.k !== k) { s = { k, ci: [], bi: [], name: head }; segs.push(s); }
      return s;
    };
    for (let li = 0; li < texts.length; li++) {
      const t = texts[li], m = t == null ? null : /^\s*\[(.+)\]\s*$/.exec(t);
      if (m) head = m[1].trim();
      if (blockAt[li] != null) { if (blocks[blockAt[li]].start === li) seg('tab').bi.push(blockAt[li]); continue; }
      const c = cis[li]; if (!c || !c.length) continue;
      const above = blockAt[li + 1] != null && blocks[blockAt[li + 1]].start === li + 1;
      const sg = seg(above ? 'tab' : 'ch'); c.forEach((x) => sg.ci.push(x));
    }
    segs.forEach((s, k) => { s.ci.forEach((c) => { segOfChord[c] = k; }); s.bi.forEach((b) => { segOfBlock[b] = k; }); });
    return { segs, segOfChord, segOfBlock };
  }
  // 0..1: quantas das notas esperadas estão soando no espectro (db). 0 se a nota mais forte não é uma delas (nem harmônico).
  function tabScore(db, sr, fftSize, midis) {
    const binHz = sr / fftSize;
    const k0 = Math.max(1, Math.ceil(70 / binHz)), k1 = Math.min(db.length - 1, Math.floor(2000 / binHz));
    let peak = -Infinity, pk = -1;
    for (let k = k0; k <= k1; k++) if (db[k] > peak) { peak = db[k]; pk = k; }
    if (!isFinite(peak) || peak < -70) return 0;
    const fd = pk * binHz, W = Math.pow(2, 0.4 / 12);
    let present = 0, domOk = false;
    midis.forEach((m) => {
      const f = 440 * Math.pow(2, (m - 69) / 12);
      const lo = Math.max(1, Math.floor(f / W / binHz)), hi = Math.min(db.length - 1, Math.ceil((f * W) / binHz));
      let lv = -Infinity; for (let k = lo; k <= hi; k++) if (db[k] > lv) lv = db[k];
      if (lv >= peak - 30) present++;
      for (let h = 1; h <= 4; h++) if (fd / (f * h) < W && fd / (f * h) > 1 / W) domOk = true;
    });
    return domOk ? present / midis.length : 0;
  }
  const sameNotes = (a, b) => !!a && !!b && a.midis.length === b.midis.length && a.midis.every((m, i) => m === b.midis[i]);
  // Avança o cursor da tablatura. st.i = último evento tocado; testa os próximos 3. onset = houve um ataque novo agora.
  // Devolve o índice do evento reconhecido, ou null.
  function tabStep(st, events, db, sr, fftSize, onset) {
    const last = st.i >= 0 ? events[st.i] : null;
    for (let c = st.i + 1; c <= st.i + 3 && c < events.length; c++) {
      const ev = events[c], need = ev.midis.length >= 3 ? 0.67 : 1;
      if (sameNotes(ev, last) && !onset) continue;
      if (tabScore(db, sr, fftSize, ev.midis) >= need) { st.i = c; return c; }
    }
    return null;
  }
  function gradeOf(p) {
    if (p >= 90) return { stars: 5, label: 'Excelente!' };
    if (p >= 75) return { stars: 4, label: 'Muito bom' };
    if (p >= 60) return { stars: 3, label: 'Bom' };
    if (p >= 40) return { stars: 2, label: 'Continue treinando' };
    return { stars: 1, label: 'Vamos praticar' };
  }

  const api = {
    nearestScaleNote, guidance, gradeOf, calibrateShift, normWords, wordEq, buildLyricIndex, lyricStep, noteIndex, parseChord, chordTones, transposeChord, freqToNote, detectPitch,
    lyricJump, isTabLine, tabRepeat, parseTabs, mixSegments, tabScore, tabStep, chromaFromSpectrum, chordScore, followStep, estimateKey, parseSong, median, SHARP, FLAT,
    pct, midiName, suggestShift, chordShapes, shapeNotes, OPEN, recognitionQuality, cleanTitle, similarChords, bestScore, moveItem, isLastChord, handoffStep, changesLeft, transitionScore, orderByTransition, transposeText, bestShift, chainShifts, pickShape, setShape, clearShape,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  /* ========================= interface ========================= */
  const $ = (s) => document.querySelector(s);
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sem storage */ } },
  };

  const DEFAULT_API = 'https://wdulvdrilcamsdcnyjfu.supabase.co/functions/v1/cifra';

  // Cores usadas em SVG/canvas (mesmos valores dos tokens em DESIGN.md).
  const COL = { ok: '#5ad87e', mid: '#f4c947', bad: '#ff6557', acc: '#faab35', fg: '#efe9dc', mut: '#a69d91', line: '#6b6258' };
  const SMOOTH = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  const S = {
    song: null, parsed: null, key: null, tr: 0, fs: 14, chords: [], els: [],
    live: false, scroll: false, listen: false, voice: false, speed: 30,
    follow: { pos: -1, cand: -1, votes: 0 }, audio: null, timer: null,
    pitchHist: [], lastVoice: 0, wake: null,
    nextIdx: -1, dlg: null, ch: {}, uniq: [], hintN: 0,
    tol: 20, trail: [], stab: { m: null, c: 0 }, sess: [], cap: null, shift: 0,
    sc: { on: 0, hit: 0, key: 0, dev: 0, total: 0, byPos: {}, recent: [] },
    tgt: null, mute: 0, out: null, cal: null,
    cs: { hit: 0, total: 0, recent: [], byPos: {} },
    lyr: null, lyrIdx: null,
    mix: { on: false, k: 0, segs: [], segOfChord: {}, segOfBlock: {}, fs: { pos: -1, cand: -1, votes: 0, skip: 0 }, pk: { i: -1, n: 0, at: 0 } },
    tabs: [], tab: { on: false, st: { i: -1 }, rms: 0, ev: [], lock: 0, onsetAt: 0, playing: false, timer: null, spd: 2 },
  };

  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.className = 'show';
    clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ''), 3200);
  }
  function setStatus(msg, err) { const s = $('#status'); s.textContent = msg || ''; s.className = err ? 'err' : 'muted'; }
  function show(id) { ['home', 'song'].forEach((x) => ($('#' + x).hidden = x !== id)); }

  /* ---- rede ---- */
  async function callApi(params) {
    const base = LS.get('cl_api', DEFAULT_API);
    if (!base) throw new Error('Toque em Ajustes e informe a URL da função de busca.');
    const u = new URL(base);
    Object.keys(params).forEach((k) => u.searchParams.set(k, params[k]));
    let r;
    try { r = await fetch(u.toString()); } catch (e) { throw new Error('Sem conexão com a função de busca.'); }
    let j = {};
    try { j = await r.json(); } catch (e) { /* corpo vazio */ }
    if (!r.ok || j.error) throw new Error(j.error || 'Erro ' + r.status);
    return j;
  }

  const URL_RE = /(?:https?:\/\/)?(?:www\.|m\.)?cifraclub\.com(?:\.br)?\/[a-z0-9-]+\/[a-z0-9-]+\/?/i;

  async function openByUrl(url) {
    setStatus('Buscando cifra…');
    const j = await callApi({ url });
    setStatus('');
    saveRecent(j);
    openSong(j);
  }

  async function search(q) {
    q = q.trim();
    if (!q) return;
    $('#results').textContent = '';
    try {
      const m = URL_RE.exec(q);
      if (m) return await openByUrl(/^https?:/i.test(m[0]) ? m[0] : 'https://' + m[0]);
      setStatus('Procurando…');
      const j = await callApi({ q });
      if (!j.results || !j.results.length) return setStatus('Nada encontrado. Tente "artista música" ou cole o link.', true);
      if (j.results.length === 1) return await openByUrl(j.results[0].url);
      setStatus('Escolha a música:');
      const groups = groupByArtist(j.results);
      groups.forEach((g) => {
        if (groups.length > 1) { const h = document.createElement('li'); h.className = 'ghead'; h.textContent = g.artist + ' · ' + g.items.length; $('#results').append(h); }
        g.items.forEach((r) => {
          const li = document.createElement('li');
          li.append(songButton(r, groups.length === 1, () => openByUrl(r.url).catch((e) => setStatus(e.message, true))));
          $('#results').append(li);
        });
      });
    } catch (e) { setStatus(e.message, true); }
  }

  /* ---- sugestões ao digitar + músicas do artista (mais famosas primeiro, depois A-Z) ---- */
  const sugCache = {}, artistCache = {};
  let sugN = 0, sugT = null;
  function head(text, cls) { const h = document.createElement('li'); h.className = cls || 'ghead'; h.textContent = text; $('#results').append(h); }
  function rowLi(btn) { const li = document.createElement('li'); li.append(btn); $('#results').append(li); }
  function renderSuggest(q, d) {
    $('#results').textContent = ''; setStatus('');
    if (!d.artists.length && !d.songs.length) { setStatus('Nenhuma sugestão. Toque em Buscar para procurar "' + q + '".'); return; }
    if (d.artists.length) {
      head('Artistas');
      d.artists.slice(0, 5).forEach((a) => {
        const b = document.createElement('button'); b.className = 'item arrow';
        const t = document.createElement('b'); t.textContent = a.name;
        const m = document.createElement('small'); m.textContent = 'Ver músicas';
        b.append(t, m); b.onclick = () => openArtist(a); rowLi(b);
      });
    }
    if (d.songs.length) {
      head('Músicas');
      d.songs.forEach((r) => rowLi(songButton(r, true, () => openByUrl(r.url).catch((e) => setStatus(e.message, true)))));
    }
  }
  function onType() {
    clearTimeout(sugT);
    const q = $('#q').value.trim();
    if (!q) { sugN++; $('#results').textContent = ''; setStatus(''); return; }
    if (q.length < 2 || URL_RE.test(q)) return;
    sugT = setTimeout(async () => {
      const key = norm(q), n = ++sugN;
      try {
        const d = sugCache[key] || (sugCache[key] = await callApi({ suggest: q }));
        if (n === sugN) renderSuggest(q, d);
      } catch (e) { delete sugCache[key]; /* sugestão é só um extra: erros ficam quietos */ }
    }, 250);
  }
  async function openArtist(a) {
    sugN++;
    $('#results').textContent = ''; setStatus('Carregando as músicas de ' + a.name + '…');
    try {
      const d = artistCache[a.slug] || (artistCache[a.slug] = await callApi({ artist: a.slug }));
      renderArtist(a.name || d.name, d);
    } catch (e) { delete artistCache[a.slug]; setStatus('Não consegui carregar as músicas desse artista agora.', true); }
  }
  function renderArtist(name, d) {
    const ul = $('#results'); ul.textContent = ''; setStatus('');
    const all = (d.all || []).slice().sort((x, y) => norm(x.title).localeCompare(norm(y.title), 'pt'));
    const li = document.createElement('li'); li.className = 'ahead';
    const t = document.createElement('div');
    const b = document.createElement('b'); b.textContent = name;
    const c = document.createElement('small'); c.textContent = all.length + ' músicas';
    t.append(b, c);
    const back = document.createElement('button'); back.className = 'ib'; back.textContent = 'Voltar'; back.setAttribute('aria-label', 'Voltar às sugestões');
    back.onclick = () => { const q = $('#q').value.trim(), s = sugCache[norm(q)]; if (s) renderSuggest(q, s); else { ul.textContent = ''; } };
    li.append(t, back); ul.append(li);
    const open = (r) => () => openByUrl(r.url).catch((e) => setStatus(e.message, true));
    if (d.top && d.top.length) {
      head('Mais famosas');
      d.top.forEach((r) => rowLi(songButton(r, false, open(r))));
    }
    head('Todas · ordem alfabética');
    let letter = '';
    all.forEach((r) => {
      const ch = norm(r.title).charAt(0), L = /[a-z]/.test(ch) ? ch.toUpperCase() : '#';
      if (L !== letter) { letter = L; head(L, 'lhead'); }
      rowLi(songButton(r, false, open(r)));
    });
    ul.scrollIntoView({ block: 'start', behavior: SMOOTH });
  }

  /* ---- recentes ---- */
  const norm = (t) => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  // agrupa por artista (ordem alfabética), músicas em ordem alfabética
  function groupByArtist(list) {
    const map = {};
    list.forEach((r) => { const k = norm(r.artist) || '~'; (map[k] || (map[k] = { artist: r.artist || 'Sem artista', items: [] })).items.push(r); });
    return Object.keys(map).sort().map((k) => { const g = map[k]; g.items.sort((x, y) => norm(x.title).localeCompare(norm(y.title))); return g; });
  }
  const hasTab = (text) => (text || '').split('\n').some((l) => isTabLine(l.replace(/[\u0001\u0002]/g, '')));
  function songButton(r, showArtist, onclick) {
    const b = document.createElement('button'); b.className = 'item';
    const t = document.createElement('b'); t.textContent = cleanTitle(r.title) || r.url;
    b.append(t);
    let a = null;
    if (showArtist) { a = document.createElement('small'); const n = document.createElement('span'); n.textContent = r.artist || ''; a.append(n); b.append(a); }
    if (r.text && hasTab(r.text)) { const g = document.createElement('i'); g.className = 'tag'; g.textContent = 'Tab'; t.append(' ', g); }
    const best = LS.get('cl_best', {})[r.url || r.title];
    if (best != null) { const p = document.createElement('i'); p.className = 'best'; p.textContent = best + '%'; p.style.color = 'hsl(' + hueOf(best / 100) + ' 62% 56%)'; p.title = 'Maior nota no modo Acordes'; if (a) a.append(p); else t.append(' ', p); }
    b.onclick = onclick;
    return b;
  }
  function saveRecent(j) {
    const list = LS.get('cl_recent', []).filter((x) => x.url !== j.url);
    list.unshift({ title: j.title, artist: j.artist, url: j.url, text: j.text });
    LS.set('cl_recent', list.slice(0, 60));
    renderRecent();
  }
  function renderRecent() {
    const ul = $('#recent'); ul.textContent = '';
    const all = LS.get('cl_recent', []);
    $('#rfilt').hidden = all.length < 6;
    if (!all.length) { const li = document.createElement('li'); li.className = 'muted'; li.textContent = 'Nada ainda.'; ul.append(li); return; }
    const f = norm($('#rfilt').value);
    const list = f ? all.filter((r) => norm(r.title).includes(f) || norm(r.artist).includes(f)) : all;
    if (!list.length) { const li = document.createElement('li'); li.className = 'muted'; li.textContent = 'Nenhuma cifra com "' + $('#rfilt').value.trim() + '".'; ul.append(li); return; }
    const lastArtist = norm(all[0].artist) || '~';
    groupByArtist(list).forEach((g) => {
      const li = document.createElement('li');
      const d = document.createElement('details'); d.className = 'grp';
      d.open = !!f || (all.length < 6) || (norm(g.artist) || '~') === lastArtist;   // poucas: tudo aberto; muitas: só o artista mais recente
      const sm = document.createElement('summary');
      const n = document.createElement('span'); n.textContent = g.artist;
      const c = document.createElement('em'); c.textContent = g.items.length;
      sm.append(n, c); d.append(sm);
      g.items.forEach((r) => {
        const row = document.createElement('div'); row.className = 'srow';
        const del = document.createElement('button'); del.className = 'del'; del.textContent = '×';
        del.setAttribute('aria-label', 'Remover ' + (r.title || 'cifra') + ' dos recentes');
        del.onclick = () => { LS.set('cl_recent', LS.get('cl_recent', []).filter((x) => x.url !== r.url)); renderRecent(); toast('Removida dos recentes.'); };
        row.append(songButton(r, false, () => openSong(r)), del);
        d.append(row);
      });
      li.append(d); ul.append(li);
    });
  }

  /* ---- cifra ---- */
  function openSong(j, tr) {
    stopLive();
    S.book = null;
    loadSong(j, tr);
  }
  function loadSong(j, tr) {
    S.song = j; S.parsed = parseSong(j.text); S.tr = tr || 0; S.mix.on = false; S.mix.k = 0; S.follow = { pos: -1, cand: -1, votes: 0 }; S.sess = []; S.ch = {}; S.hintN = 0; S.cs = { hit: 0, total: 0, recent: [], byPos: {} };
    S.key = estimateKey(S.parsed.chords);
    S.shapes = LS.get('cl_shapes', {})[songKey()] || null;
    $('#stitle').textContent = cleanTitle(j.title) || 'Cifra';
    $('#sartist').textContent = j.artist || '';
    S.hand = {};
    renderSheet(); show('song'); paintFav();
    $('#sheet').scrollTop = 0;
  }

  function renderSheet() {
    const sheet = $('#sheet'); sheet.textContent = '';
    sheet.style.fontSize = S.fs + 'px';
    S.els = []; S.chords = [];
    let ci = 0;
    const startCi = [], lineEls = [], tokens = [], fc = {};
    const lyricText = (L) => {
      if (L.chordLine) return null;
      const t = L.segs.filter((x) => !x.c).map((x) => x.v).join(' ').trim();
      return t.length < 3 || /^\[.*\]$/.test(t) || /[-|]{3,}/.test(t) || !/\p{L}{3}/u.test(t) ? null : t;
    };
    // blocos de tablatura (as linhas de cada bloco ficam juntas num <div> para o cursor se posicionar sobre elas)
    S.tabs = parseTabs(S.parsed.lines.map((L) => (L.segs.some((x) => x.c) ? null : L.segs.map((x) => x.v).join(''))));
    const blockAt = {}, colsAt = {};
    S.tabs.forEach((b, bi) => { for (let l = b.start; l <= b.end; l++) blockAt[l] = bi; });
    S.parsed.lines.forEach((L, li) => {
      startCi[li] = ci;
      const d = document.createElement('div'); lineEls[li] = d;
      d.className = 'ln' + (L.chordLine ? ' cl' : '');
      const isLyr = lyricText(L) != null;
      let pending = 0, off = 0;
      L.segs.forEach((s) => {
        if (s.c) {
          const name = transposeChord(s.v, S.tr);
          (colsAt[li] || (colsAt[li] = [])).push({ ci, col: off });
          off += name.length;
          const sp = document.createElement('span');
          sp.className = 'ch'; sp.textContent = name; sp.dataset.i = ci;
          sp.onclick = () => openChord(+sp.dataset.i);
          S.els.push(sp); S.chords.push(name); ci++;
          pending += name.length - s.v.length;
          d.append(sp);
        } else {
          let t = s.v;
          if (pending > 0) { const lead = /^ */.exec(t)[0].length; t = t.slice(Math.min(pending, lead)); }
          else if (pending < 0) t = ' '.repeat(-pending) + t;
          pending = 0;
          off += t.length;
          if (!isLyr) { d.append(t); return; }
          // letra: cada palavra vira um <span>, para pintar conforme o entendimento da fala
          t.split(/(\s+)/).forEach((piece) => {
            if (!piece) return;
            const ws = /\s/.test(piece[0]) ? [] : normWords(piece);
            if (!ws.length) { d.append(piece); return; }
            const sp = document.createElement('span'); sp.textContent = piece; d.append(sp);
            ws.forEach((w) => tokens.push({ w, li, el: sp }));
          });
        }
      });
      if (!L.segs.length) d.textContent = ' ';
      let host = sheet;
      if (blockAt[li] != null) {
        const b = S.tabs[blockAt[li]];
        if (!b.el) { b.el = document.createElement('div'); b.el.className = 'tabblock'; sheet.append(b.el); b.el.onclick = (e) => tabTap(blockAt[li], e); }
        host = b.el;
      }
      host.append(d);
    });
    S.tabs.forEach((b) => { b.chordCols = colsAt[b.start - 1] || []; });
    S.tab.ev = [];
    S.tab.bStart = []; S.tab.bEnd = [];
    S.tabs.forEach((b, bi) => { S.tab.bStart[bi] = S.tab.ev.length; b.events.forEach((e) => S.tab.ev.push({ bi, col: e.col, w: e.w, midis: e.midis, pcs: e.pcs })); S.tab.bEnd[bi] = S.tab.ev.length - 1; });
    S.tab.rnBi = -1; S.tab.rn = 1;
    {   // ordem da música: trechos de acordes e de tablatura (modo misto)
      const M = S.mix, mx = mixSegments(S.parsed.lines.map((L) => (L.segs.some((x) => x.c) ? null : L.segs.map((x) => x.v).join(''))), S.parsed.lines.map((_, li) => (colsAt[li] || []).map((c) => c.ci)), S.tabs);
      M.segs = mx.segs; M.segOfChord = mx.segOfChord; M.segOfBlock = mx.segOfBlock;
      if (M.k >= M.segs.length) M.k = Math.max(0, M.segs.length - 1);
    }
    if (S.tab.st.i >= S.tab.ev.length) S.tab.st.i = -1;
    S.uniq = Array.from(new Set(S.chords));
    // primeiro acorde de cada linha de letra (para seguir pela fala)
    S.parsed.lines.forEach((L, li) => {
      if (lyricText(L) == null) return;
      const prev = li > 0 && S.parsed.lines[li - 1].chordLine ? startCi[li - 1] : L.segs.some((x) => x.c) ? startCi[li] : null;
      fc[li] = prev != null && prev < S.chords.length ? prev : null;
    });
    S.lyrIdx = { tokens, els: lineEls, fc };
    if (S.lyr) { repaintWords(); if (S.lyr.cur != null) markLyric(S.lyr.cur, false); }
    tabMark(false);
    const kn = transposeChord(S.key.label.replace(/m$/, ''), S.tr) + (/m$/.test(S.key.label) ? 'm' : '');
    $('#keyl').textContent = S.tr ? kn + ' (' + (S.tr > 0 ? '+' : '') + S.tr + ')' : kn;
    $('#trr').hidden = $('#vorig').hidden = !S.tr;
    paintPos();
  }

  function hueOf(q) { return Math.round(120 * q); }   // 0 = vermelho, 120 = verde

  function paintPos() {
    const pos = S.follow.pos;
    const cur = pos >= 0 ? S.chords[pos] : '–';
    let nxt = '–';
    S.nextIdx = -1;
    for (let i = pos + 1; i < S.chords.length; i++) if (S.chords[i] !== cur) { nxt = S.chords[i]; S.nextIdx = i; break; }
    S.els.forEach((e, i) => {
      e.classList.toggle('on', i === pos);
      e.classList.toggle('next', i === S.nextIdx);
      const q = i < pos && S.ch[i] ? recognitionQuality(S.ch[i].scores) : null;
      if (q == null) { e.style.background = ''; e.style.color = ''; e.style.boxShadow = ''; }
      else {
        const h = hueOf(q);
        e.style.background = 'hsl(' + h + ' 55% 22%)'; e.style.color = 'hsl(' + h + ' 90% 66%)';
        e.style.boxShadow = '0 0 0 1px hsl(' + h + ' 70% 40%)';
      }
    });
    const hand = handoffInfo();
    if (hand && S.nextIdx < 0) nxt = hand.first;
    $('#cur').textContent = cur; $('#nxt').textContent = nxt;
    paintMini('#dCur', pos >= 0 ? cur : null, pos);
    paintMini('#dNxt', S.nextIdx >= 0 || hand ? nxt : null, S.nextIdx);
    paintHandoff(hand);
  }
  // Esquema pequeno do acorde na barra de cima (refaz só quando o acorde muda).
  function paintMini(sel, name, idx) {
    const box = $(sel); if (!box) return;
    box.dataset.i = idx;
    const shapes = name ? chordShapes(name) : [];
    const v = shapes.length ? pickShape(songShapes(), name, idx, shapes) : 0;
    const key = name + '|' + v;
    if (box.dataset.name === key) return;
    box.dataset.name = key;
    box.textContent = '';
    if (!name) return;
    if (!shapes.length) { const q = document.createElement('span'); q.className = 'mq'; q.textContent = '?'; box.append(q); return; }
    box.append(drawChord(shapes[v], true));
  }

  /* ---- diagrama do acorde ---- */
  const SVGNS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs, text) {
    const e = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach((k) => e.setAttribute(k, attrs[k]));
    if (text != null) e.textContent = text;
    return e;
  }

  // Casa em que o diagrama começa (1 = perto da pestana do violão; >1 = acorde mais acima no braço).
  function chordBase(shape) {
    const pressed = shape.frets.filter((f) => f > 0);
    const maxF = pressed.length ? Math.max.apply(null, pressed) : 0;
    return maxF <= 5 ? 1 : Math.min.apply(null, pressed);
  }
  function drawChord(shape, mini) {
    const x0 = mini ? 58 : 36, W = x0 + 5 * 20 + 14, H = mini ? 196 : 222, dx = 20, y0 = 44, dy = 30, rows = 5;
    const svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, width: '100%', role: 'img', 'aria-label': 'Diagrama do acorde' });
    const frets = shape.frets;
    const pressed = frets.filter((f) => f > 0);
    const maxF = pressed.length ? Math.max.apply(null, pressed) : 0;
    const base = maxF <= rows ? 1 : Math.min.apply(null, pressed);
    const sx = (i) => x0 + i * dx;
    const line = COL.line;
    // casas e cordas
    for (let r = 0; r <= rows; r++) svg.append(svgEl('line', { x1: sx(0), x2: sx(5), y1: y0 + r * dy, y2: y0 + r * dy, stroke: line, 'stroke-width': r === 0 && base === 1 ? 5 : 1.5 }));
    for (let i = 0; i < 6; i++) svg.append(svgEl('line', { x1: sx(i), x2: sx(i), y1: y0, y2: y0 + rows * dy, stroke: line, 'stroke-width': 1.5 }));
    // número da casa ao lado do esquema (casa da pestana, ou a mais baixa pressionada), grande para dar pra ler
    const lblFret = shape.barre ? shape.barre.fret : pressed.length ? Math.min.apply(null, pressed) : 0;
    if ((shape.barre || base > 1) && lblFret >= 2 && lblFret >= base && lblFret < base + rows) {
      const fs = mini ? 54 : 26;
      svg.append(svgEl('text', { x: 2, y: y0 + (lblFret - base + 0.5) * dy + fs * 0.34, fill: COL.acc, 'font-size': fs, 'font-weight': 800 }, lblFret + 'ª'));
    }
    // pestana
    if (shape.barre && shape.barre.fret >= base && shape.barre.fret < base + rows) {
      const cy = y0 + (shape.barre.fret - base + 0.5) * dy;
      svg.append(svgEl('rect', { x: sx(shape.barre.from) - 9, y: cy - 9, width: sx(shape.barre.to) - sx(shape.barre.from) + 18, height: 18, rx: 9, fill: COL.acc, opacity: 0.9 }));
    }
    // dedos, cordas soltas e abafadas
    frets.forEach((f, i) => {
      if (f < 0) svg.append(svgEl('text', { x: sx(i), y: y0 - 12, fill: COL.bad, 'font-size': 16, 'text-anchor': 'middle', 'font-weight': 700 }, '×'));
      else if (f === 0) svg.append(svgEl('circle', { cx: sx(i), cy: y0 - 17, r: 6, fill: 'none', stroke: COL.fg, 'stroke-width': 2 }));
      else svg.append(svgEl('circle', { cx: sx(i), cy: y0 + (f - base + 0.5) * dy, r: 10, fill: COL.acc }));
    });
    if (!mini) ['E', 'A', 'D', 'G', 'B', 'E'].forEach((n, i) => svg.append(svgEl('text', { x: sx(i), y: y0 + rows * dy + 20, fill: COL.mut, 'font-size': 13, 'text-anchor': 'middle' }, n)));
    return svg;
  }

  const songKey = () => (S.song && (S.song.url || S.song.title)) || '';
  function songShapes() { return S.shapes || { all: {}, at: {} }; }
  function saveShapes(store) {
    S.shapes = store;
    const m = LS.get('cl_shapes', {});
    if (Object.keys(store.all).length || Object.keys(store.at).length) m[songKey()] = store; else delete m[songKey()];
    LS.set('cl_shapes', m);
    paintPos();
  }
  // Aplica a variação mostrada no pop-up, conforme a marca "todos iguais".
  function applyShape() {
    const d = S.dlg;
    saveShapes(setShape(songShapes(), S.chords[d.i], d.i, d.shapes, d.v, $('#call').checked));
    renderChordDialog();
  }
  function renderChordDialog() {
    const d = S.dlg;
    const name = S.chords[d.i];
    const c = parseChord(name);
    $('#cname').textContent = name;
    const box = $('#cdraw'); box.textContent = '';
    const info = $('#cinfo');
    if (!d.shapes.length) {
      info.textContent = 'Não tenho diagrama para este acorde.';
      $('#cvar').textContent = ''; $('#cprev').hidden = $('#cnext').hidden = true;
      $('#cvopt').hidden = true;
      return;
    }
    const sh = d.shapes[d.v];
    box.append(drawChord(sh));
    const notes = c ? chordTones(c).map((p) => SHARP[p]).join(' · ') : '';
    const fr = sh.frets.map((f) => (f < 0 ? 'x' : f)).join(' ');
    let t = 'Notas: ' + notes + '\nCasas (grave → aguda): ' + fr;
    if (c && c.bass != null) t += '\nBaixo no ' + SHARP[c.bass] + ': toque essa nota na corda mais grave.';
    if (!sh.exact) t += '\nVersão simplificada (sem algumas notas extras).';
    info.textContent = t;
    $('#cvar').textContent = sh.label + '  (' + (d.v + 1) + '/' + d.shapes.length + ')';
    $('#cprev').hidden = $('#cnext').hidden = d.shapes.length < 2;
    $('#cvopt').hidden = d.shapes.length < 2;
    $('#calln').textContent = name;
    const st = songShapes();
    $('#crest').disabled = !(st.all[name] || (st.at[d.i] && st.at[d.i].n === name));
  }

  function openChord(i) {
    const name = S.chords[i], shapes = chordShapes(name), st = songShapes();
    S.dlg = { i, v: pickShape(st, name, i, shapes), shapes };
    $('#call').checked = !!st.all[name] && !(st.at[i] && st.at[i].n === name);
    $('#cdlg').hidden = false;
    renderChordDialog();
  }
  function closeChord() { $('#cdlg').hidden = true; S.dlg = null; }

  function setPos(i, auto) {
    mixOnPos(i);
    if (i < S.follow.pos) Object.keys(S.ch).forEach((k) => { if (+k >= i) delete S.ch[k]; });   // voltou: refaz a cor dali em diante
    S.follow.pos = i; S.follow.cand = -1; S.follow.votes = 0; S.hintN = 0;
    paintPos();
    const el = S.els[i];
    if (el && (auto || S.live)) {
      const sheet = $('#sheet');
      const ln = el.parentElement;
      sheet.scrollTo({ top: Math.max(0, ln.offsetTop - sheet.clientHeight * 0.3), behavior: SMOOTH });
    }
  }

  /* ---- modo live ---- */
  function chip(id, on) { $(id).classList.toggle('on', !!on); }

  // Tela cheia: esconde o cabeçalho da cifra (e usa a Fullscreen API onde o navegador tem; no iPhone só o modo do app)
  function setFs(on) {
    document.body.classList.toggle('fs', on); chip('#tFs', on);
    const d = document, el = d.documentElement;
    try {
      if (on && !d.fullscreenElement && el.requestFullscreen) { S.fsApi = true; el.requestFullscreen({ navigationUI: 'hide' }).catch(() => { S.fsApi = false; }); }
      else if (!on && d.fullscreenElement && d.exitFullscreen) d.exitFullscreen().catch(() => {});
    } catch (e) { /* sem Fullscreen API */ }
  }
  function startLive() {
    S.live = true;
    document.body.classList.add('live');
    $('#tools').hidden = true; $('#golive').hidden = true; $('#hud').hidden = false; $('#ctl').hidden = false;
    lockScreen(); scrollLoop();
    paintPos();
    if (S.chords.length) setChords(true);   // modo padrão: Acordes já ligado
  }
  async function setChords(on) {
    if (on === S.listen) return;
    if (on) {
      if (!(await startAudio())) return;
      if (!S.live) { maybeStopAudio(); return; }   // saiu enquanto o microfone era liberado
      if (S.listen) return;
      S.cs = { hit: 0, total: 0, recent: [], byPos: {} };
    } else scoreSummary();
    S.listen = on; chip('#tChords', on); updateWarn(); maybeStopAudio();
    mixCheck(); paintPos();
  }
  function stopLive() {
    setFs(false);
    cancelCal(); stopLyrics(); chip('#tLyrics', false); setLetra(false);
    if (S.voice) scoreSummary();
    closeChord();
    if (S.listen && !S.voice) scoreSummary();
    S.live = false; S.scroll = false; $('#speed').hidden = true; S.listen = false; S.voice = false;
    document.body.classList.remove('live', 'ending'); $('#hand').hidden = true;
    ['#tScroll', '#tChords', '#tVoice', '#tTab', '#tMix'].forEach((x) => chip(x, false)); S.mix.on = false;
    tabStopPlay(false); S.tab.on = false; $('#tPlay').hidden = $('#tSpd').hidden = true; tabMark(false);
    $('#tools').hidden = false; $('#golive').hidden = false; $('#hud').hidden = true; $('#ctl').hidden = true;
    $('#voice').hidden = true; $('#warn').hidden = true;
    stopAudio(); unlockScreen();
  }
  async function lockScreen() {
    try { if ('wakeLock' in navigator) S.wake = await navigator.wakeLock.request('screen'); } catch (e) { /* sem wake lock */ }
  }
  function unlockScreen() { try { if (S.wake) S.wake.release(); } catch (e) { /* ok */ } S.wake = null; }

  let y = 0, lastSet = 0, tPrev = 0;
  function scrollLoop() {
    const sheet = $('#sheet');
    tPrev = performance.now(); y = sheet.scrollTop; lastSet = y;
    sheet.onscroll = () => { if (Math.abs(sheet.scrollTop - lastSet) > 3) y = sheet.scrollTop; };
    (function frame(t) {
      if (!S.live) return;
      const dt = (t - tPrev) / 1000; tPrev = t;
      if (S.scroll && !S.lyr && !S.tab.on) { y += S.speed * dt; lastSet = y; sheet.scrollTop = y; }
      requestAnimationFrame(frame);
    })(tPrev);
  }

  let audioReq = null;
  function startAudio() {
    if (S.audio) return Promise.resolve(true);
    if (!audioReq) audioReq = openAudio().finally(() => { audioReq = null; });
    return audioReq;
  }
  async function openAudio() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      const ctx = new (root.AudioContext || root.webkitAudioContext)();
      const src = ctx.createMediaStreamSource(stream);
      const an = ctx.createAnalyser();
      an.fftSize = 16384; an.smoothingTimeConstant = 0.4; an.minDecibels = -110;
      src.connect(an);
      S.audio = { ctx, stream, an, time: new Float32Array(an.fftSize), spec: new Float32Array(an.frequencyBinCount) };
      S.timer = setInterval(tick, 100);
      return true;
    } catch (e) {
      toast('Não consegui usar o microfone. Libere a permissão no navegador (precisa de https).');
      return false;
    }
  }
  function stopAudio() {
    clearInterval(S.timer); S.timer = null;
    if (S.audio) {
      try { S.audio.stream.getTracks().forEach((t) => t.stop()); S.audio.ctx.close(); } catch (e) { /* ok */ }
      S.audio = null;
    }
  }

  /* ---- tablatura: cursor sobre a coluna esperada ---- */
  function tabCharW(el) {
    const pr = document.createElement('span');
    pr.textContent = '0'.repeat(20); pr.style.cssText = 'position:absolute;visibility:hidden;white-space:pre';
    el.append(pr); const w = pr.getBoundingClientRect().width / 20; pr.remove();
    return w || 8;
  }
  // Próximo evento depois de i, respeitando "(xN)": volta ao começo do bloco até completar as repetições.
  function tabNextIdx(i) {
    const T = S.tab, ev = T.ev[i], b = S.tabs[ev.bi];
    if (T.rnBi !== ev.bi) { T.rnBi = ev.bi; T.rn = 1; }
    if (b.rep > 1 && i === T.bEnd[ev.bi] && T.rn < b.rep) { T.rn++; return T.bStart[ev.bi]; }
    return i + 1;
  }
  function tabMark(move) {
    const T = S.tab, hint = $('#thint');
    ['curEl', 'nxtEl'].forEach((k) => { if (T[k]) T[k].remove(); });
    if (!T.on) { if (hint) hint.hidden = true; return; }
    hint.hidden = false;
    const M = S.mix;
    if (M.on && move !== false && T.ev[T.st.i + 1]) { const k = M.segOfBlock[T.ev[T.st.i + 1].bi]; if (k != null && k !== M.k) { M.k = k; mixReset(); } }
    const mseg = M.on ? M.segs[M.k] : null;
    const mk = (k, cls) => { if (!T[k]) { T[k] = document.createElement('div'); T[k].className = cls; } return T[k]; };
    const put = (el, e, b, cw) => { el.style.left = (e.col * cw - 2) + 'px'; el.style.width = (e.w * cw + 4) + 'px'; b.el.append(el); };
    if (mseg && mseg.k === 'ch') {   // seguindo acordes: a tablatura que vem depois fica só marcada (sem rolar a tela)
      const nx = M.segs[M.k + 1], tb = nx && nx.k === 'tab' ? nx : null;
      T.st.i = tb ? T.bStart[tb.bi[0]] - 1 : T.ev.length - 1;
      const e0 = tb ? T.ev[T.st.i + 1] : null, b0 = e0 && S.tabs[e0.bi];
      if (e0 && b0.el) put(mk('curEl', 'tabcur'), e0, b0, tabCharW(b0.el));
      hint.textContent = 'Misto · acordes' + (mseg.name ? ' (' + mseg.name + ')' : '') + (tb ? ' → tab' + (tb.name ? ' "' + tb.name + '"' : '') : '');
      return;
    }
    const i = T.st.i + 1, ev = T.ev[i];
    if (!ev) { hint.textContent = M.on ? 'Misto: fim da cifra. Toque num acorde ou na tab para recomeçar dali.' : 'Tablatura: fim. Toque em outro trecho da tab para recomeçar dali.'; return; }
    const b = S.tabs[ev.bi]; if (!b.el) return;
    const cw = tabCharW(b.el);
    put(mk('curEl', 'tabcur'), ev, b, cw);
    const nx = T.ev[i + 1];
    if (nx && nx.bi === ev.bi) put(mk('nxtEl', 'tabnxt'), nx, b, cw);
    const rp = b.rep > 1 ? ' · repetição ' + (T.rnBi === ev.bi ? T.rn : 1) + '/' + b.rep : '';
    hint.textContent = (M.on ? 'Misto · tab' + (mseg && mseg.name ? ' (' + mseg.name + ')' : '') + ' ' : 'Tab ') + (i + 1) + '/' + T.ev.length + rp + ' · toque ' + ev.midis.map(midiName).join(' ');
    // acorde da cifra que está sobre esta coluna
    const cc = b.chordCols.filter((c) => c.col <= ev.col + 1).pop();
    if (cc && cc.ci !== S.follow.pos && move !== false) setPos(cc.ci, false);
    if (move === false) return;
    // a rolagem acompanha o cursor: na vertical mantém o bloco (e o acorde acima dele) à vista; na horizontal, tocando, o cursor fica a ~35% da tela
    const sheet = $('#sheet'), x = 14 + ev.col * cw;
    const anchor = b.chordCols.length && b.el.previousElementSibling ? b.el.previousElementSibling : b.el;
    const top = anchor.offsetTop, bottom = b.el.offsetTop + b.el.offsetHeight;
    if (T.lastBi !== ev.bi || top < sheet.scrollTop + 10 || bottom > sheet.scrollTop + sheet.clientHeight - 10) sheet.scrollTo({ top: Math.max(0, top - sheet.clientHeight * 0.3), behavior: SMOOTH });
    T.lastBi = ev.bi;
    const want = Math.max(0, x - sheet.clientWidth * 0.35);
    if (T.playing ? Math.abs(want - sheet.scrollLeft) > 4 : (x < sheet.scrollLeft + 40 || x > sheet.scrollLeft + sheet.clientWidth - 70)) sheet.scrollTo({ left: want, behavior: SMOOTH });
  }

  /* ---- tocar a tablatura: sintetiza as notas na ordem e leva o cursor junto ---- */
  const TAB_SPD = [0.5, 0.75, 1, 1.25];
  const IC_PLAY = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4l13 8-13 8z" fill="currentColor"/></svg><span class="lb">Tocar</span>';
  const IC_STOP = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1" fill="currentColor"/></svg><span class="lb">Parar</span>';
  function outCtx() {
    const AC = root.AudioContext || root.webkitAudioContext;
    const ctx = (S.audio && S.audio.ctx) || S.out || (S.out = new AC());
    try { if (ctx.state === 'suspended') ctx.resume(); } catch (e) { /* ok */ }
    return ctx;
  }
  function tabPluck(ctx, midi, t, vol) {   // corda beliscada: parciais que morrem mais rápido quanto mais agudas
    const f = 440 * Math.pow(2, (midi - 69) / 12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0008, t + 1.7);
    [[1, 1, 1.7], [2, 0.5, 1.1], [3, 0.3, 0.75], [4, 0.15, 0.5], [5, 0.08, 0.35]].forEach((h) => {
      if (f * h[0] > ctx.sampleRate / 2.2) return;
      const o = ctx.createOscillator(), gg = ctx.createGain();
      o.type = 'sine'; o.frequency.value = f * h[0];
      gg.gain.setValueAtTime(h[1], t); gg.gain.exponentialRampToValueAtTime(0.0008, t + h[2]);
      o.connect(gg); gg.connect(g); o.start(t); o.stop(t + h[2] + 0.05);
    });
    g.connect(ctx.destination);
  }
  function tabPlayStep(i) {
    const T = S.tab, ev = T.ev[i];
    if (!T.playing) { tabStopPlay(false); return; }
    if (S.mix.on && (!ev || i > mixSegEnd())) { tabStopPlay(false); T.st.i = i - 1; mixNext(); return; }   // acabou o trecho da tab: volta aos acordes
    if (!ev) { tabStopPlay(true); return; }
    T.st.i = i - 1; tabMark(true);                       // o cursor mostra o que está soando
    const ctx = outCtx(), t = ctx.currentTime + 0.02;
    ev.midis.forEach((m, k) => tabPluck(ctx, m, t + k * 0.014, 0.3 / Math.sqrt(ev.midis.length)));
    const ni = tabNextIdx(i), nx = T.ev[ni];
    const dt = (nx ? (ni <= i ? 0.5 : nx.bi === ev.bi ? Math.max(0.12, (nx.col - ev.col) * 0.11) : 0.7) : 0.8) / TAB_SPD[T.spd];
    S.mute = performance.now() + dt * 1000 + 900;         // o microfone não escuta o próprio som
    T.timer = setTimeout(() => tabPlayStep(ni), dt * 1000);
  }
  function tabStopPlay(finished) {
    const T = S.tab;
    clearTimeout(T.timer); T.playing = false; T.timer = null;
    chip('#tPlay', false); $('#tPlay').innerHTML = IC_PLAY;
    S.mute = performance.now() + 300;
    if (finished) { T.st.i = T.ev.length - 1; T.rms = 0; tabMark(true); }
  }
  function tabStartPlay(from) {
    const T = S.tab;
    if (!T.ev.length) return;
    T.playing = true; chip('#tPlay', true); $('#tPlay').innerHTML = IC_STOP;
    const i0 = from != null ? from : T.st.i + 1 >= T.ev.length ? 0 : T.st.i + 1;
    if (S.mix.on) { const k = S.mix.segOfBlock[T.ev[i0].bi]; if (k != null && k !== S.mix.k) { S.mix.k = k; mixReset(); } }   // tocar = entrar no trecho da tab
    tabPlayStep(i0);
  }
  function tabTap(bi, e) {
    if (!S.tab.on) return;
    const b = S.tabs[bi], r = b.el.getBoundingClientRect(), col = (e.clientX - r.left) / tabCharW(b.el);
    let best = -1, bd = 1e9;
    S.tab.ev.forEach((ev, k) => { if (ev.bi !== bi) return; const d = Math.abs(ev.col - col); if (d < bd) { bd = d; best = k; } });
    if (best < 0) return;
    const was = S.tab.playing;
    if (was) tabStopPlay(false);
    S.tab.st.i = best - 1; S.tab.rms = 0; S.tab.rnBi = -1; tabMark(true);
    if (was) tabStartPlay(best);
  }
  // Escuta o microfone: devolve o índice (em events) do evento de tab reconhecido, ou null.
  function tabListen(A, now, st, events) {
    const T = S.tab;
    A.an.getFloatFrequencyData(A.spec);
    A.an.getFloatTimeDomainData(A.time);
    const n = 2048, t = A.time; let e = 0;
    for (let k = t.length - n; k < t.length; k++) e += t[k] * t[k];
    const rms = Math.sqrt(e / n);
    if (now > T.lock && rms > T.rms * 1.3 && rms > 0.004) T.onsetAt = now;   // ataque novo (nota repetida precisa de um)
    T.rms = rms;
    return tabStep(st, events, A.spec, A.ctx.sampleRate, A.an.fftSize, now - (T.onsetAt || 0) < 350);
  }
  function tabTick(A, now) {
    const T = S.tab; if (!T.on || !T.ev.length) return;
    const got = tabListen(A, now, T.st, T.ev);
    if (got != null) {
      T.onsetAt = 0; T.lock = now + 250; T.st.i = tabNextIdx(got) - 1;
      if (!mixAfterTab()) tabMark(true);
    }
  }

  /* ---- modo misto: acordes e tablaturas na ordem da música ----
     A cifra vira uma lista de trechos (mixSegments). Em trecho de acordes segue só os acordes dele; ao chegar no último acorde e
     ouvir as duas primeiras notas da tab seguinte, passa para a tab; ao terminar a tab, volta aos acordes do trecho seguinte. */
  const mixFresh = () => ({ fs: { pos: -1, cand: -1, votes: 0, skip: 0 }, pk: { i: -1, n: 0, at: 0 } });
  function mixReset() { const f = mixFresh(); S.mix.fs = f.fs; S.mix.pk = f.pk; }
  // marcou/foi para um acorde: acompanha o trecho dele
  function mixOnPos(ci) {
    const M = S.mix; if (!M.on) return;
    const k = M.segOfChord[ci];
    if (k == null || k === M.k) return;
    M.k = k; mixReset();
    if (M.segs[k].k === 'tab') S.tab.st.i = S.tab.bStart[M.segs[k].bi[0]] - 1;
    tabMark(false);
  }
  function mixCheck() { if (S.mix.on && (!S.listen || !S.tab.on)) { S.mix.on = false; chip('#tMix', false); tabMark(false); } }
  function mixSegEnd() { const sg = S.mix.segs[S.mix.k]; return sg && sg.k === 'tab' && sg.bi.length ? S.tab.bEnd[sg.bi[sg.bi.length - 1]] : -1; }
  // Fim do trecho de tab? Então passa ao trecho seguinte. Devolve true se tratou (e já redesenhou).
  function mixAfterTab() {
    const M = S.mix; if (!M.on || S.tab.st.i < mixSegEnd()) return false;
    mixNext(); return true;
  }
  function mixNext() {
    const M = S.mix, T = S.tab, nx = M.segs[M.k + 1];
    mixReset();
    if (!nx) { T.st.i = T.ev.length - 1; tabMark(false); return; }
    M.k++; T.rnBi = -1;
    if (nx.k === 'tab') { T.st.i = T.bStart[nx.bi[0]] - 1; tabMark(true); return; }
    tabMark(false);
    const el = S.els[nx.ci[0]], sheet = $('#sheet');
    if (el) sheet.scrollTo({ top: Math.max(0, el.parentElement.offsetTop - sheet.clientHeight * 0.3), behavior: SMOOTH });
    paintPos();
  }
  // Seguir os acordes só dentro do trecho atual.
  function mixFollow(chroma) {
    const M = S.mix, seg = M.segs[M.k], base = seg.ci[0], sub = seg.ci.map((c) => S.chords[c]);
    const rel = S.follow.pos - base;
    M.fs.pos = rel >= 0 && rel < sub.length ? rel : -1;
    const before = M.fs.pos;
    if (followStep(M.fs, sub, chroma) && M.fs.pos !== before) { if (before >= 0) fillPassed(base + before, base + M.fs.pos); setPos(base + M.fs.pos, true); }
    return M.fs.pos >= 0;
  }
  // No último acorde do trecho, ouve se a tablatura seguinte começou (2 notas em ordem, cada uma com ataque novo).
  function mixPeek(A, now) {
    const M = S.mix, T = S.tab, seg = M.segs[M.k], nx = M.segs[M.k + 1];
    if (!seg || seg.k !== 'ch' || !nx || nx.k !== 'tab' || !T.ev.length) return;
    const base = seg.ci[0], rel = S.follow.pos - base;
    if (!(rel >= 0 && rel < seg.ci.length)) return;
    const cur = S.chords[S.follow.pos];
    if (S.chords.slice(S.follow.pos + 1, base + seg.ci.length).some((c) => chordTemplate(c) && !similarChords(cur, c))) return;   // ainda há outros acordes
    const evs = T.ev.slice(T.bStart[nx.bi[0]], T.bEnd[nx.bi[nx.bi.length - 1]] + 1), pk = M.pk;
    if (pk.n && now - pk.at > 3500) { pk.i = -1; pk.n = 0; }
    const prev = pk.i, got = tabListen(A, now, pk, evs);
    if (got == null) return;
    if (now - (T.onsetAt || 0) >= 350) { pk.i = prev; return; }       // sem ataque novo: é o acorde ainda soando
    T.onsetAt = 0; T.lock = now + 250; pk.n++; pk.at = now;
    if (pk.n < 2) return;
    const idx = T.bStart[nx.bi[0]] + got;
    M.k++; mixReset(); T.rnBi = -1; T.st.i = tabNextIdx(idx) - 1;
    tabMark(true);
  }
  function maybeStopAudio() { if (!S.listen && !S.voice && !S.tab.on) stopAudio(); }

  function tick() {
    const A = S.audio; if (!A) return;
    const muted = performance.now() < S.mute; // tocando o som de referência: não escutar
    if (muted) { S.pitchHist = []; if (S.voice) voiceFrame(null); return; }
    const M = S.mix, mseg = M.on ? M.segs[M.k] : null, chPh = !mseg || mseg.k === 'ch';
    if (S.listen && S.chords.length && chPh) {
      A.an.getFloatFrequencyData(A.spec);
      const r = chromaFromSpectrum(A.spec, A.ctx.sampleRate, A.an.fftSize);
      const hand = handoffInfo();
      if (hand && hand.last && handoffStep(S.hand, S.chords[S.follow.pos], hand.first, r.peakDb > -65 ? r.chroma : null)) { goNext(true); return; }
      if (r.peakDb > -65) {
        const before = S.follow.pos;
        if (mseg) {
          if (mixFollow(r.chroma)) trackChord(r.chroma);
          else $('#chint').textContent = 'Toque o primeiro acorde deste trecho' + (mseg.name ? ' (' + mseg.name + ')' : '') + '.';
        } else {
          if (followStep(S.follow, S.chords, r.chroma) && S.follow.pos !== before) { fillPassed(before, S.follow.pos); setPos(S.follow.pos, true); }
          trackChord(r.chroma);
        }
      } else {
        $('#cmatchbar').style.transform = 'scaleX(0)';
      }
    }
    if (!mseg || mseg.k === 'tab') tabTick(A, performance.now()); else if (S.tab.on) mixPeek(A, performance.now());
    if (S.voice) {
      A.an.getFloatTimeDomainData(A.time);
      const p = detectPitch(A.time.subarray(A.time.length - 4096), A.ctx.sampleRate, 80, 1000, 0.15);
      const now = performance.now();
      if (p && p.clarity > 0.8) { S.pitchHist.push(p.freq); if (S.pitchHist.length > 5) S.pitchHist.shift(); S.lastVoice = now; }
      else if (now - S.lastVoice > 500) S.pitchHist = [];
      voiceFrame(S.pitchHist.length >= 3 ? median(S.pitchHist) : null);
    }
    updateGauges();
  }

  // Acordes parecidos que ficaram para trás num avanço em bloco herdam a cor do acorde que estava soando.
  function fillPassed(from, to) {
    const src = S.ch[from];
    if (!src) return;
    for (let i = from + 1; i < to; i++) if (!S.ch[i] && similarChords(S.chords[from], S.chords[i])) S.ch[i] = { scores: src.scores.slice() };
  }
  // Guarda o quanto o som bate com o acorde atual, mostra a barra e avisa se está soando outro acorde.
  function trackChord(chroma) {
    const pos = S.follow.pos;
    const hint = $('#chint');
    if (pos < 0) { hint.textContent = 'Toque o primeiro acorde (ou toque nele na cifra para marcar).'; return; }
    const curName = S.chords[pos];
    const curS = chordScore(chroma, curName);
    // placar do violão: o acorde esperado soou bem neste instante?
    const chit = curS >= 0.7;
    S.cs.total++; if (chit) S.cs.hit++;
    S.cs.recent.push(chit ? 1 : 0); if (S.cs.recent.length > 100) S.cs.recent.shift();
    const cb = S.cs.byPos[pos] || (S.cs.byPos[pos] = { on: 0, total: 0 }); cb.total++; if (chit) cb.on++;
    const d = S.ch[pos] || (S.ch[pos] = { scores: [] });
    d.scores.push(curS); if (d.scores.length > 200) d.scores.shift();
    const q = Math.max(0, Math.min(1, (curS - 0.5) / 0.4));
    const bar = $('#cmatchbar');
    bar.style.transform = 'scaleX(' + q.toFixed(2) + ')'; bar.style.background = 'hsl(' + hueOf(q) + ' 62% 56%)';
    let best = null, bs = 0;
    S.uniq.forEach((c) => { const s = chordScore(chroma, c); if (s > bs) { bs = s; best = c; } });
    if (best && best !== curName && bs >= 0.75 && bs > curS + 0.15) S.hintN++; else S.hintN = 0;
    hint.textContent = S.hintN >= 4 ? 'Estou ouvindo ' + best + '. O esperado agora é ' + curName + '.' : 'Verde: reconhecido · vermelho: não reconhecido';
  }

  // Alvo da voz = notas do TOM da música (a melodia não segue as notas do acorde do violão).
  function scalePcs() { return S.key.scale.map((p) => (p + S.tr + 120) % 12); }
  function keyName() {
    return transposeChord(S.key.label.replace(/m$/, ''), S.tr) + (/m$/.test(S.key.label) ? 'm' : '');
  }

  // Chamado a cada 100 ms com a frequência suavizada da voz (ou null se não há canto).
  function voiceFrame(f) {
    const now = performance.now();
    let n = null, tg = null;
    if (f) {
      n = freqToNote(f);
      const ok = Math.abs(n.cents) <= S.tol;
      const mf = 69 + 12 * Math.log2(f / 440);
      tg = nearestScaleNote(mf, scalePcs());
      const gd = guidance(tg.diff, S.tol);
      S.tgt = { midi: tg.midi, t: now };
      S.trail.push({ m: mf, ok, mid: Math.abs(n.cents) <= 2 * S.tol, tg: tg.midi });
      // placar: afinação (perto de qualquer semitom) e assertividade (perto de uma nota do tom)
      S.sc.total++; if (ok) S.sc.on++;
      if (gd.hit) S.sc.hit++;
      if (scalePcs().includes(n.pc)) S.sc.key++;
      S.sc.dev += Math.min(100, Math.abs(tg.diff) * 100);
      S.sc.recent.push(gd.hit ? 1 : 0); if (S.sc.recent.length > 100) S.sc.recent.shift();
      const p = S.follow.pos;
      if (p >= 0) { const b = S.sc.byPos[p] || (S.sc.byPos[p] = { on: 0, total: 0 }); b.total++; if (gd.hit) b.on++; }
      // nota estável (segurada por ~300 ms): alimenta alcance e sugestão de tom
      if (S.stab.m === n.midi) S.stab.c++; else S.stab = { m: n.midi, c: 1 };
      if (S.stab.c >= 3) {
        if (S.sess.length < 3000) S.sess.push(n.midi);
        if (S.cap) S.cap.vals.push(n.midi);
        if (S.cal && S.cal.phase === 'listen') S.cal.vals.push(n.midi);
      }
    } else {
      S.trail.push({ m: null });
      S.stab = { m: null, c: 0 };
    }
    if (S.trail.length > 60) S.trail.shift();
    showVoice(f, n, tg);
    drawTrail();
    showScore();
    updateCapture(now);
    updateCal(now);
  }

  // Agulha do afinador: cents (-50..50) -> deslocamento em px (só transform, sem animar left).
  function setNeedle(el, cents) {
    const c = Math.max(-50, Math.min(50, cents));
    el.style.transform = 'translateX(' + ((c / 100) * $('#vbar').clientWidth).toFixed(1) + 'px)';
  }
  function showVoice(f, n, target) {
    const note = $('#vnote'), needle = $('#vneedle'), tag = $('#vtag'), tg = $('#vtarget'), gl = $('#vguide');
    tg.textContent = 'Notas do tom ' + keyName() + ': ' + scalePcs().map((p) => SHARP[p]).join(' · ');
    if (!f) { note.textContent = '–'; setNeedle(needle, 0); tag.textContent = 'Cante…'; tag.className = 'muted'; if (!S.cal) gl.textContent = ''; return; }
    if (S.cal) { const nn = n; note.textContent = nn.name + nn.octave; setNeedle(needle, nn.cents); tag.textContent = ''; return; }
    const gd = guidance(target.diff, S.tol);
    gl.className = gd.hit ? 'ok' : Math.abs(target.diff) * 100 <= 2 * S.tol ? 'mid' : 'bad';
    gl.textContent = gd.hit ? 'Nota certa: ' + midiName(target.midi) : 'Alvo ' + midiName(target.midi) + ' → ' + gd.how;
    const c = Math.max(-50, Math.min(50, n.cents));
    setNeedle(needle, c);
    note.textContent = n.name + n.octave;
    const a = Math.abs(n.cents);
    let msg, cls;
    if (a <= S.tol) { msg = 'Afinado'; cls = 'ok'; }
    else if (a <= 2 * S.tol) { msg = n.cents > 0 ? 'Quase · um pouco alto ↑' : 'Quase · um pouco baixo ↓'; cls = 'mid'; }
    else { msg = n.cents > 0 ? 'Alto ↑' : 'Baixo ↓'; cls = 'bad'; }
    const inKey = scalePcs().includes(n.pc);
    msg += ' (' + (n.cents > 0 ? '+' : '') + Math.round(n.cents) + '¢)';
    if (!inKey) msg += ' · fora do tom';
    tag.textContent = msg; tag.className = cls;
  }

  // Trilha minimalista com o "agora" no centro. À esquerda: os últimos ~6 s (sua voz e a sombra do alvo que passou).
  // À direita: o fantasma do que vem pela frente, uma faixa por acorde (atual e os próximos), na nota-base do acorde.
  // Faixa cheia = acorde dentro do tom; contorno tracejado = acorde fora do tom (mudança de tom).
  function drawTrail() {
    const cv = $('#vtrail');
    if (!cv || cv.offsetParent === null) return;
    const dpr = root.devicePixelRatio || 1;
    const W = Math.max(80, Math.round(cv.clientWidth * dpr)), H = Math.round(cv.clientHeight * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const g = cv.getContext('2d');
    g.clearRect(0, 0, W, H);
    const n = S.trail.length, cx = W / 2, step = cx / 59;
    const vals = S.trail.filter((p) => p.m != null).map((p) => p.m);
    const cur = S.tgt ? S.tgt.midi : null;
    const centre = cur != null ? cur : vals.length ? median(vals) : (S.range ? (S.range.lo + S.range.hi) / 2 : 60);
    const span = 6.5, lo = centre - span, hi = centre + span;
    const Y = (m) => H - ((m - lo) / (hi - lo)) * H;
    const half = Math.max(S.tol / 100, 0.7) * (H / (hi - lo));
    // sombra do passado (alvo que você tinha), preenchendo os silêncios com o último alvo
    let t = null;
    for (let i = 0; i < n; i++) if (S.trail[i].tg != null) { t = S.trail[i].tg; break; }
    g.fillStyle = 'rgba(250,171,53,.22)';
    for (let i = 0; i < n; i++) {
      if (S.trail[i].tg != null) t = S.trail[i].tg;
      if (t == null) continue;
      g.fillRect(cx - (n - 1 - i) * step - 0.5, Y(t) - half, step + 1, half * 2);
    }
    // fantasma à frente: acorde atual e os próximos, cada um numa fatia da metade direita
    const pos = S.follow.pos;
    if (pos >= 0 && S.chords[pos]) {
      const sc = scalePcs(), slotW = cx / 3;
      const seq = [pos];
      for (let i = pos + 1; i < S.chords.length && seq.length < 3; i++) if (S.chords[i] !== S.chords[seq[seq.length - 1]]) seq.push(i);
      g.font = '600 ' + Math.round(10 * dpr) + 'px system-ui, sans-serif'; g.textBaseline = 'top';
      seq.forEach((ci, k) => {
        const c = parseChord(S.chords[ci]); if (!c) return;
        let m = centre + ((((c.root - Math.round(centre)) % 12) + 18) % 12 - 6);   // oitava mais perto de onde você está
        m = Math.round(m);
        const x = cx + k * slotW + (k ? 2 * dpr : 0), w = slotW - (k ? 2 * dpr : 0);
        const out = chordTones(c).some((p) => !sc.includes(p));
        if (out) {
          g.save(); g.setLineDash([4 * dpr, 3 * dpr]); g.strokeStyle = 'rgba(239,233,220,.6)'; g.lineWidth = 1.2 * dpr;
          g.fillStyle = 'rgba(239,233,220,.10)'; g.fillRect(x, Y(m) - half, w, half * 2);
          g.strokeRect(x + 0.5, Y(m) - half, w - 1, half * 2); g.restore();
        } else {
          g.fillStyle = k === 0 ? 'rgba(250,171,53,.5)' : 'rgba(250,171,53,.28)';
          g.fillRect(x, Y(m) - half, w, half * 2);
        }
        g.fillStyle = COL.mut; g.fillText(S.chords[ci], x + 3 * dpr, 3 * dpr);
      });
    }
    // linha da voz, terminando no centro
    g.lineWidth = 2.5 * dpr; g.lineCap = 'round'; g.lineJoin = 'round';
    for (let i = 1; i < n; i++) {
      const a = S.trail[i - 1], b = S.trail[i];
      if (a.m == null || b.m == null) continue;
      g.strokeStyle = b.ok ? COL.ok : b.mid ? COL.mid : COL.bad;
      g.beginPath();
      g.moveTo(cx - (n - i) * step, Y(a.m));
      g.lineTo(cx - (n - 1 - i) * step, Y(b.m));
      g.stroke();
    }
    // ponteiro do agora, centralizado
    g.strokeStyle = 'rgba(239,233,220,.7)'; g.lineWidth = 1.2 * dpr;
    g.beginPath(); g.moveTo(cx, 0); g.lineTo(cx, H); g.stroke();
    const lastP = S.trail[n - 1];
    if (lastP && lastP.m != null) { g.fillStyle = COL.fg; g.beginPath(); g.arc(cx, Y(lastP.m), 3.5 * dpr, 0, 6.2832); g.fill(); }
  }

  function showScore() {
    const s = S.sc;
    const el = $('#vscore');
    if (!s.total) { el.textContent = 'Assertividade: –'; return; }
    const all = Math.round((100 * s.hit) / s.total);
    const rec = s.recent.length ? Math.round((100 * s.recent.reduce((a, b) => a + b, 0)) / s.recent.length) : all;
    el.textContent = 'Assertividade: ' + all + '% · últimos 10 s: ' + rec + '%';
  }

  // Pop-up de pontuação. auto=true: aberto ao parar (só se cantou o bastante).
  function scoreSummary() { openScore(true); }
  // Melhor e pior acorde (por posição na cifra) em um mapa byPos {on,total}.
  function bestWorst(byPos) {
    let worst = null, best = null;
    Object.keys(byPos).forEach((k) => {
      const b = byPos[k]; if (b.total < 10 || !S.chords[k]) return;
      const p = b.on / b.total;
      if (!worst || p < worst.p) worst = { p, k: +k };
      if (!best || p > best.p) best = { p, k: +k };
    });
    return { worst, best };
  }
  function openScore(auto) {
    const v = S.sc, c = S.cs;
    const hasV = v.total >= (auto ? 30 : 1), hasC = c.total >= (auto ? 30 : 1);
    if (auto && !hasV && !hasC) return;
    const el = $('#sdlg');
    if (!hasV && !hasC) {
      $('#sbig').textContent = '–'; $('#sbig').style.color = ''; $('#sgrade').textContent = 'Toque ou cante um pouco para ver sua pontuação.';
      $('#smeters').innerHTML = ''; $('#sinfo').textContent = '';
      el.hidden = false; return;
    }
    const P = (x, t) => Math.round((100 * x) / t);
    const vHit = hasV ? P(v.hit, v.total) : null, vTune = hasV ? P(v.on, v.total) : null, vKey = hasV ? P(v.key, v.total) : null;
    const cHit = hasC ? P(c.hit, c.total) : null;
    const overall = hasV && hasC ? Math.round((vHit + cHit) / 2) : hasV ? vHit : cHit;
    const gr = gradeOf(overall);
    const record = hasC ? saveBest() : null;
    $('#sbig').textContent = overall + '%'; $('#sbig').style.color = 'hsl(' + hueOf(overall / 100) + ' 62% 56%)';
    $('#sgrade').textContent = '★'.repeat(gr.stars) + '☆'.repeat(5 - gr.stars) + '  ' + gr.label;
    const row = (name, x) => '<div class="mrow"><span>' + name + '</span><div class="mbar"><i style="width:' + x + '%;background:hsl(' + hueOf(x / 100) + ' 75% 50%)"></i></div><b>' + x + '%</b></div>';
    let rows = '';
    if (hasC) rows += row('Violão', cHit);
    if (hasV) rows += row('Voz', vHit) + row('Afinação', vTune) + row('Dentro do tom', vKey);
    $('#smeters').innerHTML = rows;
    const lines = [];
    if (hasC) {
      const bw = bestWorst(c.byPos);
      lines.push('Violão: ' + Math.round(c.total / 10) + ' s tocando');
      if (bw.worst && bw.best && bw.worst.k !== bw.best.k) lines.push('Acorde mais firme: ' + S.chords[bw.best.k] + ' (' + Math.round(bw.best.p * 100) + '%) · mais errado: ' + S.chords[bw.worst.k] + ' (' + Math.round(bw.worst.p * 100) + '%)');
    }
    if (hasV) {
      lines.push('Voz: ' + Math.round(v.total / 10) + ' s cantando · desvio médio do alvo: ' + Math.round(v.dev / v.total) + '¢');
      const bw = bestWorst(v.byPos);
      if (bw.worst && bw.best && bw.worst.k !== bw.best.k) lines.push('Voz mais difícil no acorde ' + S.chords[bw.worst.k] + ' (' + Math.round(bw.worst.p * 100) + '%)');
      lines.push(vKey < 70 ? 'Dica: muitas notas fora do tom. Use "Ouvir nota alvo" para ouvir a nota antes de cantar.' : vTune < 70 ? 'Dica: você está no tom, mas oscilando. Segure cada nota com calma.' : 'Dica: tente a tolerância "Afiado" em "Ajustes da voz".');
    }
    if (hasC && cHit < 60) lines.push('Dica: acordes com pouca clareza. Deixe as cordas soarem e ajuste a afinação do violão.');
    if (record != null) lines.unshift('Maior nota nesta música: ' + record + '%');
    $('#sinfo').textContent = lines.join('\n');
    el.hidden = false;
  }
  /* ---- velocímetros: média de assertividade em tempo real ---- */
  const GAUGE = '<svg viewBox="0 0 120 68" aria-hidden="true"><path d="M12 60A48 48 0 0 1 36 18.43" stroke="' + COL.bad + '"/><path d="M36 18.43A48 48 0 0 1 84 18.43" stroke="' + COL.mid + '"/><path d="M84 18.43A48 48 0 0 1 108 60" stroke="' + COL.ok + '"/><path class="ticks" d="M28.9 28.9L23.2 23.2M60 16V8M91.1 28.9L96.8 23.2"/><g class="needle" style="transform:rotate(-90deg)"><line x1="60" y1="60" x2="60" y2="22"/></g><circle cx="60" cy="60" r="5"/></svg>';
  function setGauge(id, stat) {
    const el = $(id); if (!el) return;
    const v = stat.total ? stat.hit / stat.total : null;
    el.querySelector('.needle').style.transform = 'rotate(' + ((v == null ? 0 : v) - 0.5) * 180 + 'deg)';
    const b = el.querySelector('.gval');
    b.textContent = v == null ? '–' : Math.round(v * 100) + '%';
    b.style.color = v == null ? '' : 'hsl(' + hueOf(v) + ' 62% 56%)';
    const r = stat.recent;
    el.querySelector('.gsub').textContent = r.length ? 'agora ' + Math.round((100 * r.reduce((a, x) => a + x, 0)) / r.length) + '%' : ' ';
  }
  function updateGauges() {
    const g = $('#gauges'); if (!g) return;
    g.hidden = !(S.listen || S.voice);
    $('#gC').hidden = !S.listen; $('#gV').hidden = !S.voice;
    if (S.listen) setGauge('#gC', S.cs);
    if (S.voice) setGauge('#gV', S.sc);
  }
  function closeScore() { $('#sdlg').hidden = true; }

  /* ---- recorde do modo Acordes ---- */
  function saveBest() {
    if (!S.song) return null;
    const m = LS.get('cl_best', {}), k = songKey();
    const v = bestScore(m[k], S.cs.hit, S.cs.total);
    if (v != null && v !== m[k]) { m[k] = v; LS.set('cl_best', m); renderRecent(); }
    return v;
  }

  /* ---- meus cadernos ---- */
  const books = () => LS.get('cl_books', []);
  function saveBooks(b) { LS.set('cl_books', b); paintFav(); }
  const sameSong = (a, b) => (a.url || a.title) === (b.url || b.title);
  function paintFav() {
    const on = !!S.song && books().some((b) => b.songs.some((x) => sameSong(x, S.song)));
    const el = $('#fav'); el.textContent = on ? '★' : '☆'; el.classList.toggle('on', on);
  }
  function newBook(name, song) {
    const all = books();
    const b = { id: Date.now().toString(36) + all.length, name, songs: song ? [song] : [] };
    all.push(b); saveBooks(all);
    return b;
  }
  function changeBook(id, fn) { const all = books(); const b = all.find((x) => x.id === id); if (b) { fn(b, all); saveBooks(all); } }
  function mk(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function mkBtn(cls, text, label, onclick) { const b = mk('button', cls, text); b.type = 'button'; if (label) b.setAttribute('aria-label', label); b.onclick = onclick; return b; }
  function newBookForm(song, after) {
    const f = mk('form', 'row');
    const i = mk('input'); i.type = 'search'; i.placeholder = 'Nome do novo caderno'; i.maxLength = 60; i.setAttribute('aria-label', 'Nome do novo caderno');
    const ok = mk('button', 'btn pri', 'Criar'); ok.type = 'submit';
    f.append(i, ok);
    f.onsubmit = (e) => { e.preventDefault(); const n = i.value.trim(); if (!n) { i.focus(); return; } newBook(n, song); after(); };
    return f;
  }
  // view: { k: 'fav' } escolher cadernos da música aberta · { k: 'list' } todos · { k: 'book', id } um caderno
  function showBooks(view) {
    const body = $('#bbody'); body.textContent = '';
    $('#bdlg').hidden = false;
    if (view.k === 'sug') { showSuggested(body, view.g); return; }
    const all = books(), book = view.k === 'book' && all.find((b) => b.id === view.id);
    $('#btitle').textContent = view.k === 'fav' ? 'Salvar em' : book ? book.name : 'Meus cadernos';
    if (view.k === 'fav') {
      const j = S.song, song = { title: j.title, artist: j.artist, url: j.url, text: j.text };
      body.append(genreSelect(genreOf(j), 'Gênero desta música', (g) => { const m = LS.get('cl_genre', {}); m[j.url || j.title] = g; LS.set('cl_genre', m); }));
      all.forEach((b) => {
        const l = mk('label', 'bcheck'), c = mk('input'); c.type = 'checkbox'; c.checked = b.songs.some((x) => sameSong(x, song));
        c.onchange = () => changeBook(b.id, (x) => { x.songs = x.songs.filter((y) => !sameSong(y, song)); if (c.checked) x.songs.push(song); });
        l.append(c, mk('span', '', b.name)); body.append(l);
      });
      body.append(newBookForm(song, () => showBooks(view)));
      return;
    }
    if (!book) {
      if (!all.length) body.append(mk('p', 'muted', 'Nenhum caderno ainda. Crie um aqui e, dentro de uma cifra, toque na estrela para guardar a música.'));
      all.forEach((b) => body.append(mkBtn('item bitem', b.name + ' (' + b.songs.length + ')', null, () => showBooks({ k: 'book', id: b.id }))));
      body.append(newBookForm(null, () => showBooks(view)), mkBtn('btn', 'Cadernos sugeridos', null, () => showBooks({ k: 'sug' })));
      return;
    }
    if (!book.songs.length) body.append(mk('p', 'muted', 'Caderno vazio. Abra uma cifra e toque na estrela.'));
    if (book.rec) body.append(mk('p', 'muted', 'Ordem de um pot-pourri gravado por ' + book.rec + '.'));
    body.append(genreSelect(book.genre, 'Gênero do caderno', (g) => { changeBook(book.id, (b) => { b.genre = g || null; }); showBooks(view); }));
    const au = mk('label', 'bcheck'), ac = mk('input'); ac.type = 'checkbox'; ac.checked = book.auto !== false;
    ac.onchange = () => { changeBook(book.id, (b) => { b.auto = ac.checked; }); showBooks(view); };
    au.append(ac, mk('span', '', 'Ajustar o tom sozinho para emendar')); body.append(au);
    const shifts = bookShifts(book);
    book.songs.forEach((r, i) => {
      const row = mk('div', 'srow brow');
      const move = (d) => { changeBook(book.id, (b) => { b.songs = moveItem(b.songs, i, d); }); showBooks(view); };
      const up = mkBtn('del', '↑', 'Subir ' + r.title, () => move(-1)), down = mkBtn('del', '↓', 'Descer ' + r.title, () => move(1));
      up.disabled = i === 0; down.disabled = i === book.songs.length - 1;
      if (i > 0) {
        const p = book.songs[i - 1];
        const parts = [transitionLabel(transitionScore(transposeText(p.text, shifts[i - 1]), transposeText(r.text, shifts[i])))];
        if (shifts[i]) parts.push('tom ' + semis(shifts[i]));
        if (grooveChange(p, r)) parts.push('muda a batida');
        body.append(mk('small', 'join', '↓ ' + parts.join(' · ')));
      }
      row.append(songButton(r, true, () => openFromBook(book.id, i)), up, down,
        mkBtn('del', '×', 'Tirar ' + r.title + ' do caderno', () => { changeBook(book.id, (b) => { b.songs.splice(i, 1); }); showBooks(view); }));
      body.append(row);
    });
    const foot = mk('div', 'vrow');
    foot.append(mkBtn('chip sm', '‹ Cadernos', null, () => showBooks({ k: 'list' })),
      mkBtn('chip sm', 'Renomear', null, () => { const n = (prompt('Nome do caderno:', book.name) || '').trim(); if (n) { changeBook(book.id, (b) => { b.name = n.slice(0, 60); }); showBooks(view); } }),
      mkBtn('chip sm', 'Apagar caderno', null, () => { if (!confirm('Apagar o caderno "' + book.name + '"?')) return; saveBooks(books().filter((b) => b.id !== book.id)); showBooks({ k: 'list' }); }));
    body.append(foot);
  }

  /* ---- cadernos sugeridos ---- */
  const GENRES = ['Pagode', 'Samba', 'Sertanejo', 'Forró', 'Reggae', 'Rock', 'Roda de violão', 'Pop'];
  const pl = (list) => list.map((t) => ['Turma do Pagode', t]);
  // rec = sequência de um pot-pourri gravado (mantém a ordem). Sem rec = sugestão do app (ordenada pelos acordes).
  const SUGGESTED = [
    { genre: 'Pagode', rec: 'Turma do Pagode', name: 'Desliga e Vem', songs: pl(['Desliga e Vem', 'Gamei', 'Gandaia']) },
    { genre: 'Pagode', rec: 'Turma do Pagode', name: 'Zé do Caroço', songs: pl(['Ainda É Tempo Pra Ser Feliz', 'Fogueira de Uma Paixão', 'Zé do Caroço']) },
    { genre: 'Pagode', rec: 'Turma do Pagode e Fundo de Quintal', name: 'Batucada', songs: [['Fundo de Quintal', 'A Batucada Dos Nossos Tantãs'], ['Fundo de Quintal', 'Vai Lá, Vai Lá']] },
    { genre: 'Samba', rec: 'Alcione', name: 'Não Deixe o Samba Morrer', songs: [['Alcione', 'O Surdo'], ['Alcione', 'Pandeiro É Meu Nome'], ['Alcione', 'Não Deixe o Samba Morrer']] },
    { genre: 'Samba', rec: 'Diogo Nogueira', name: 'Martinho da Vila', songs: ['Segure Tudo', 'Casa de Bamba', 'Quem É do Mar Não Enjoa', 'Pra Que Dinheiro'].map((t) => ['Martinho da Vila', t]) },
    { genre: 'Sertanejo', rec: 'Marília Mendonça e Maiara & Maraisa', name: 'Modão', songs: ['Chora Viola', 'Caminheiro', 'Ladrão de Mulher', 'O Campeão', 'A Vaca Já Foi Pro Brejo'].map((t) => ['Marília Mendonça', t]) },
    { genre: 'Forró', rec: 'Fulô de Mandacaru', name: 'Xote', songs: [['Luiz Gonzaga', 'O Xote das Meninas'], ['Luiz Gonzaga', 'Numa Sala de Reboco']] },
    { genre: 'Forró', rec: 'Adelmário Coêlho', name: 'Juazeiro, Petrolina', songs: ['Juazeiro, Petrolina', 'Procurando Tu', 'Neném Mulher'].map((t) => ['Adelmário Coêlho', t]) },
    { genre: 'Reggae', name: 'Reggae Natiruts', songs: ['Presente de Um Beija-Flor', 'Andei Só', 'Meu Reggae É Roots', 'Quero Ser Feliz Também'].map((t) => ['Natiruts', t]) },
    { genre: 'Rock', name: 'Rock BR anos 80', songs: [['Titãs', 'Sonífera Ilha'], ['RPM', 'Alvorada Voraz'], ['Os Paralamas do Sucesso', 'Meu Erro'], ['Legião Urbana', 'Tempo Perdido'], ['Capital Inicial', 'Primeiros Erros'], ['Barão Vermelho', 'Pro Dia Nascer Feliz']] },
    { genre: 'Rock', rec: 'Raul Seixas', name: 'Rock antigo', songs: ['Estúpido Cupido', 'Banho de Lua', 'Lacinhos Cor de Rosa'].map((t) => ['Raul Seixas', t]) },
    { genre: 'Roda de violão', name: 'Roda de violão', songs: [['Legião Urbana', 'Pais e Filhos'], ['Raul Seixas', 'Tente Outra Vez'], ['Cássia Eller', 'Malandragem'], ['Raul Seixas', 'Metamorfose Ambulante'], ['Skank', 'Vou Deixar']] },
    { genre: 'Pop', name: 'Pop leve', songs: [['Nando Reis', 'Por Onde Andei'], ['Armandinho', 'Desenho de Deus'], ['Natiruts', 'Quero Ser Feliz Também'], ['Charlie Brown Jr.', 'Só Os Loucos Sabem'], ['Jota Quest', 'Só Hoje']] },
  ];
  const savedSongs = () => {
    const seen = new Set(), out = [];
    books().reduce((a, b) => a.concat(b.songs), LS.get('cl_recent', [])).forEach((r) => { const k = r.url || r.title; if (r.text && !seen.has(k)) { seen.add(k); out.push(r); } });
    return out;
  };
  async function fetchSong(artist, title, anyArtist) {
    const key = (t) => norm(cleanTitle(t)).replace(/[^a-z0-9]+/g, ' ').trim();
    const byArtist = (r) => norm(r.artist).includes(norm(artist)) || norm(artist).includes(norm(r.artist));
    const have = savedSongs().find((r) => key(r.title) === key(title) && byArtist(r));
    if (have) return have;
    let j = await callApi({ q: artist + ' ' + title });
    let hit = (j.results || []).find((r) => key(r.title) === key(title) && byArtist(r));
    if (!hit && anyArtist) {
      j = await callApi({ q: title });
      const same = (j.results || []).filter((r) => key(r.title) === key(title));
      hit = same.find(byArtist) || same[0];
    }
    if (!hit) return null;
    const s = await callApi({ url: hit.url });
    return { title: s.title, artist: s.artist, url: s.url, text: s.text };
  }
  async function createSuggested(sg, btn) {
    if (S.sugBusy) return;
    S.sugBusy = true;
    const got = [], other = [];
    for (let i = 0; i < sg.songs.length; i++) {
      btn.textContent = 'Buscando ' + (i + 1) + ' de ' + sg.songs.length + '…';
      try {
        const want = sg.songs[i], s = await fetchSong(want[0], want[1], !!sg.rec);
        if (s) { got.push(Object.assign({}, s, { genre: sg.genre })); if (!norm(s.artist).includes(norm(want[0])) && !norm(want[0]).includes(norm(s.artist))) other.push(cleanTitle(s.title)); }
      } catch (e) { /* segue com as outras */ }
    }
    S.sugBusy = false; btn.textContent = 'Criar caderno';
    if (!got.length) { toast('Não achei essas cifras. Confira a conexão ou tente outro caderno.'); return; }
    const b = newBook(sg.genre === sg.name ? sg.name : sg.genre + ' · ' + sg.name);
    changeBook(b.id, (x) => { x.genre = sg.genre; x.rec = sg.rec || null; x.songs = sg.rec ? got : orderByTransition(got); });
    const msg = [];
    if (got.length < sg.songs.length) msg.push((sg.songs.length - got.length) + ' música(s) não encontrada(s)');
    if (other.length) msg.push('confira o intérprete de ' + other.join(', '));
    if (msg.length) toast(msg.join(' · ') + '.');
    if (!$('#bdlg').hidden && btn.isConnected) showBooks({ k: 'book', id: b.id });
  }
  function showSuggested(body, genre) {
    $('#btitle').textContent = 'Sugeridos';
    const bar = mk('div', 'genres');
    ['Todos'].concat(GENRES).forEach((g) => { const on = (genre || 'Todos') === g; const b = mkBtn('chip sm' + (on ? ' on' : ''), g, null, () => showBooks({ k: 'sug', g: g === 'Todos' ? null : g })); b.setAttribute('aria-pressed', on); bar.append(b); });
    body.append(bar);
    const card = (tag, name, detail, onclick) => {
      const d = mk('div', 'sug'); const b = mkBtn('chip sm', 'Criar caderno', null, () => onclick(b));
      d.append(mk('i', 'tag', tag), mk('b', '', name), mk('span', 'muted', detail), b); body.append(d);
    };
    const saved = savedSongs(), mine = genre ? saved.filter((s) => genreOf(s) === genre) : saved;
    if (mine.length >= (genre ? 2 : 3)) {
      const chain = orderByTransition(mine).slice(0, 8);
      card('Das suas músicas', genre || 'Todas', chain.map((s) => cleanTitle(s.title)).join(' → '), () => { const b = newBook('Minhas · ' + (genre || 'todas')); changeBook(b.id, (x) => { x.genre = genre || null; x.songs = chain; }); showBooks({ k: 'book', id: b.id }); });
    }
    SUGGESTED.filter((sg) => !genre || sg.genre === genre).forEach((sg) => card(sg.rec ? 'Pot-pourri gravado' : 'Sugestão do app', sg.genre + ' · ' + sg.name,
      sg.songs.map((s) => s[1]).join(sg.rec ? ' → ' : ' · ') + (sg.rec ? ' (gravado por ' + sg.rec + ')' : ''), (b) => createSuggested(sg, b)));
    body.append(mkBtn('chip sm', '‹ Cadernos', null, () => showBooks({ k: 'list' })));
  }
  // Gênero marcado na música, ou no caderno onde ela está.
  function genreOf(song) {
    const marks = LS.get('cl_genre', {}), k = song.url || song.title;
    if (marks[k] != null) return marks[k] || null;
    if (song.genre) return song.genre;
    const b = books().find((x) => x.genre && x.songs.some((y) => sameSong(y, song)));
    return b ? b.genre : null;
  }
  function genreSelect(value, label, onchange) {
    const l = mk('label', 'gsel'), sel = mk('select');
    [''].concat(GENRES).forEach((g) => { const o = mk('option', '', g || 'Sem gênero'); o.value = g; sel.append(o); });
    sel.value = value || ''; sel.onchange = () => onchange(sel.value);
    l.append(mk('span', 'muted', label), sel);
    return l;
  }
  // Tom de cada música do caderno: só muda quando a emenda original é ruim.
  const bookShifts = (book) => (book.auto === false ? book.songs.map(() => 0) : chainShifts(book.songs));
  function openFromBook(id, i) {
    const b = books().find((x) => x.id === id), r = b.songs[i], tr = bookShifts(b)[i];
    $('#bdlg').hidden = true;
    openSong(r, tr);
    S.book = { id, key: r.url || r.title };
    paintPos();
    if (tr) toast('Tom ajustado ' + semis(tr) + ' para emendar. "Acordes originais" desfaz.');
  }
  const semis = (n) => (n > 0 ? '+' : '') + n;
  // Tom da próxima, calculado sobre o tom em que esta está sendo tocada.
  function nextShift(song) {
    const b = books().find((x) => x.id === S.book.id);
    return !b || b.auto === false ? 0 : bestShift(transposeText(S.song.text, S.tr), song.text);
  }
  const grooveChange = (a, b) => { const x = genreOf(a), y = genreOf(b); return !!(x && y && x !== y); };

  /* ---- passagem para a próxima música do caderno ---- */
  function nextInBook() {
    if (!S.book) return null;
    const b = books().find((x) => x.id === S.book.id);
    if (!b) return null;
    const i = b.songs.findIndex((x) => (x.url || x.title) === S.book.key);
    return i >= 0 ? b.songs[i + 1] || null : null;
  }
  // Aparece quando faltam no máximo 2 mudanças para acabar; last = já está no último acorde.
  function handoffInfo() {
    const pos = S.follow.pos;
    if (!S.live || pos < 0 || changesLeft(S.chords, pos) > 2) return null;
    const song = nextInBook();
    if (!song) return null;
    const tr = nextShift(song), parsed = parseSong(transposeText(song.text, tr)), first = parsed.chords[0];
    return first ? { song, tr, first, parsed, last: isLastChord(S.chords, pos) } : null;
  }
  // Tela dividida: em cima o fim desta música, embaixo o começo da próxima.
  function paintHandoff(h) {
    const was = !$('#hand').hidden;
    $('#hand').hidden = !h;
    document.body.classList.toggle('ending', !!h);
    if (!h) { S.hand = {}; return; }
    if (!h.last) S.hand = {};
    $('#handt').textContent = cleanTitle(h.song.title) || 'Próxima música';
    // sequência: acorde atual, o que falta desta e os primeiros da próxima
    const seq = $('#handseq'); seq.textContent = '';
    let i = S.follow.pos;
    seq.append(mk('b', 'now', S.chords[i]));
    while ((i = nextContrast(S.chords, i)) >= 0) seq.append(mk('i', '', '→'), mk('b', '', S.chords[i]));
    seq.append(mk('i', 'cutline', '┃'));
    h.parsed.chords.filter((c, k, a) => k === 0 || c !== a[k - 1]).slice(0, 4).forEach((c, k) => { if (k) seq.append(mk('i', '', '→')); seq.append(mk('b', k ? 'nx' : 'nx first', c)); });
    $('#handc').textContent = !h.last ? 'Termine a música: depois vem ' + h.first
      : !S.listen ? 'Começa em ' + h.first
      : 'Toque ' + h.first + ' para mudar' + (similarChords(S.chords[S.follow.pos], h.first) ? ' (faça uma pausa antes)' : '');
    const notes = [];
    if (h.tr) notes.push('tom ' + semis(h.tr));
    if (grooveChange(S.song, h.song)) notes.push('muda a batida');
    if (notes.length) $('#handc').textContent += ' · ' + notes.join(' · ');
    const key = (h.song.url || h.song.title) + '|' + h.tr, box = $('#handprev');
    if (box.dataset.key !== key) {
      box.dataset.key = key; box.textContent = '';
      let first = true;
      h.parsed.lines.filter((l) => l.segs.some((s) => s.c || s.v.trim())).slice(0, 14).forEach((l) => {
        const d = mk('div', 'ln');
        l.segs.forEach((s) => { if (!s.c) { d.append(s.v); return; } d.append(mk('span', first ? 'ch next' : 'ch', s.v)); first = false; });
        box.append(d);
      });
      box.scrollTop = 0;
    }
    const mini = $('#handmini');
    if (mini.dataset.name !== h.first) { mini.dataset.name = h.first; mini.textContent = ''; const sh = chordShapes(h.first); if (sh.length) mini.append(drawChord(sh[0], true)); }
    // abriu a divisão: reposiciona o acorde atual na metade de cima
    if (!was) { const el = S.els[S.follow.pos], sheet = $('#sheet'); if (el) sheet.scrollTo({ top: Math.max(0, el.parentElement.offsetTop - sheet.clientHeight * 0.4), behavior: SMOOTH }); }
  }
  // heard = o primeiro acorde da próxima já foi ouvido (começa marcado nele).
  function goNext(heard) {
    const song = nextInBook();
    if (!song) return;
    saveBest();
    const tr = nextShift(song);
    cancelCal(); closeChord(); closeScore(); tabStopPlay(false);
    if (S.lyr) { stopLyrics(); chip('#tLyrics', false); }
    S.mix.on = false; chip('#tMix', false); S.tab.st.i = -1;
    S.book = { id: S.book.id, key: song.url || song.title };
    loadSong(song, tr);
    y = 0; tPrev = performance.now();
    if (heard) setPos(0, true);
    const sh = $('#sheet'); sh.classList.remove('enter'); void sh.offsetWidth; sh.classList.add('enter');
    toast('Agora: ' + (cleanTitle(song.title) || 'próxima música') + (tr ? ' · tom ' + semis(tr) : ''));
  }

  // Som de referência (seno suave) para achar a nota. O microfone fica mudo enquanto toca.
  function playTone(midi, dur) {
    dur = dur || 1.6;
    const AC = root.AudioContext || root.webkitAudioContext;
    const ctx = (S.audio && S.audio.ctx) || S.out || (S.out = new AC());
    try { if (ctx.state === 'suspended') ctx.resume(); } catch (e) { /* ok */ }
    const f = 440 * Math.pow(2, (midi - 69) / 12), t0 = ctx.currentTime;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(0.3, t0 + 0.03);
    g.gain.setValueAtTime(0.3, t0 + dur - 0.25); g.gain.linearRampToValueAtTime(0, t0 + dur);
    [[1, 1], [2, 0.25], [3, 0.08]].forEach((h) => {
      const o = ctx.createOscillator(), gg = ctx.createGain();
      o.type = 'sine'; o.frequency.value = f * h[0]; gg.gain.value = h[1];
      o.connect(gg); gg.connect(g); o.start(t0); o.stop(t0 + dur);
    });
    g.connect(ctx.destination);
    S.mute = performance.now() + dur * 1000 + 300;
    toast('' + midiName(midi));
  }
  function centreMidi() {
    const v = S.sess.length ? median(S.sess.slice(-60)) : S.range && S.range.lo != null ? (S.range.lo + S.range.hi) / 2 : 60;
    return v;
  }
  function playTarget() {
    const fresh = S.tgt && performance.now() - S.tgt.t < 4000;
    if (fresh) return playTone(S.tgt.midi);
    playTonic();
  }
  function playTonic() {
    const t = (S.key.tonic + S.tr + 120) % 12;
    const c = centreMidi();
    let m = Math.round(c);
    for (let d = 0; d < 12; d++) { if ((((m + d) % 12) + 12) % 12 === t) { m = m + d; break; } }
    if (m - c > 6) m -= 12;
    playTone(m);
  }

  function resetVoiceSession() {
    S.trail = []; S.stab = { m: null, c: 0 }; S.sess = []; S.cap = null; S.shift = 0;
    S.sc = { on: 0, hit: 0, key: 0, dev: 0, total: 0, byPos: {}, recent: [] }; S.tgt = null;
    $('#vapply').hidden = true; $('#vmsg').textContent = '';
    showScore();
  }

  /* ---- alcance da voz e sugestão de tom ---- */
  function showRange() {
    const r = S.range;
    $('#vrange').textContent = r && r.lo != null && r.hi != null ? 'Alcance: ' + midiName(r.lo) + '–' + midiName(r.hi) : 'Alcance: não medido';
  }

  function startCapture(which) {
    if (!S.voice) { $('#vmsg').textContent = 'Ligue o botão Voz primeiro.'; return; }
    S.cap = { which, end: performance.now() + 6000, vals: [] };
    $('#vmsg').textContent = which === 'lo' ? 'Cante a nota mais GRAVE que você alcança sem forçar…' : 'Cante a nota mais AGUDA que você alcança sem forçar…';
  }

  function updateCapture(now) {
    const c = S.cap;
    if (!c) return;
    if (now < c.end) { $('#vmsg').textContent = (c.which === 'lo' ? 'Mais GRAVE' : 'Mais AGUDA') + ': cante e segure… ' + Math.ceil((c.end - now) / 1000) + ' s'; return; }
    S.cap = null;
    if (c.vals.length < 5) { $('#vmsg').textContent = 'Não ouvi bem. Chegue mais perto do microfone e tente de novo.'; return; }
    const v = c.which === 'lo' ? pct(c.vals, 10) : pct(c.vals, 90);
    const r = Object.assign({}, S.range || {});
    r[c.which] = v;
    if (r.lo != null && r.hi != null && r.lo >= r.hi) { $('#vmsg').textContent = 'A nota grave precisa ficar abaixo da aguda. Meça de novo.'; return; }
    S.range = r; LS.set('cl_range', r); showRange();
    $('#vmsg').textContent = (c.which === 'lo' ? 'Grave: ' : 'Agudo: ') + midiName(v) + ' salvo.';
  }

  /* ---- Letra: reconhecimento de fala do navegador segue a música, mesmo fora do tom ---- */
  // Devolve a posição de acorde para onde pular quando a letra mudou de linha, ou null para não mexer.
  // Violão e letra juntos: qualquer um dos dois avança. A letra puxa o acorde para frente (ou volta se repetiu bem atrás);
  // se a letra ainda está num acorde anterior ao atual, o violão manda.
  function lyricJump(pos, fc, listening) {
    if (fc == null || fc === pos) return null;
    if (!listening) return fc;
    if (pos < 0) return fc;
    return fc > pos || fc < pos - 2 ? fc : null;
  }
  function markLyric(li, scroll) {
    document.querySelectorAll('.ln.lyr').forEach((e) => e.classList.remove('lyr'));
    const el = S.lyrIdx && S.lyrIdx.els[li]; if (!el) return;
    el.classList.add('lyr');
    if (scroll) { const sheet = $('#sheet'); sheet.scrollTo({ top: Math.max(0, el.offsetTop - sheet.clientHeight * 0.3), behavior: SMOOTH }); }
  }
  // Pinta cada palavra conforme o entendimento: verde = reconhecida igual, amarelo = parecida / pouca confiança,
  // vermelho = ficou no caminho e não foi reconhecida. Uma palavra só melhora de cor (vermelho < amarelo < verde).
  const WCLS = ['w0', 'w1', 'w2'];
  function paintWord(i, kind) {
    const L = S.lyr, tk = S.lyrIdx && S.lyrIdx.tokens[i]; if (!L || !tk) return;
    const old = L.q[i];
    if (old != null && old >= kind) return;
    L.q[i] = kind;
    if (tk.el) { tk.el.classList.remove.apply(tk.el.classList, WCLS); tk.el.classList.add(WCLS[kind]); }
  }
  function repaintWords() {
    const L = S.lyr; if (!L || !S.lyrIdx) return;
    Object.keys(L.q).forEach((i) => { const tk = S.lyrIdx.tokens[i]; if (tk && tk.el) tk.el.classList.add(WCLS[L.q[i]]); });
  }
  function onSpeech(text, conf) {
    const L = S.lyr; if (!L || !S.lyrIdx) return;
    const words = normWords(text);
    $('#lhear').textContent = 'Ouvindo: ' + words.slice(-6).join(' ');
    const prev = L.st.pos;
    const r = lyricStep(L.st, S.lyrIdx.tokens, words.slice(-6));
    if (!r) return;
    const got = new Set();
    r.hits.forEach((h) => { got.add(h.q); paintWord(h.q, conf != null && conf < 0.6 ? Math.min(h.kind, 1) : h.kind); });
    // palavras puladas no caminho (até 8) e que o reconhecimento não pegou ficam vermelhas
    if (prev >= 0 && r.pos > prev && r.pos - prev <= 8) {
      for (let q = prev + 1; q < r.pos; q++) if (!got.has(q) && S.lyrIdx.tokens[q].w.length >= 3) paintWord(q, 0);
    }
    if (r.line !== L.cur) {
      L.cur = r.line; markLyric(r.line, true);
      const fc = S.lyrIdx.fc[r.line], before = S.follow.pos;
      const j = lyricJump(before, fc, S.listen);
      if (j != null) {
        setPos(j, false);
        if (S.listen && before >= 0 && Math.abs(j - before) > 2) toast('A letra pulou: fui para o acorde ' + S.chords[j] + '.');
      }
    }
  }
  async function startLyrics() {
    const SR = root.SpeechRecognition || root.webkitSpeechRecognition;
    if (!SR) { toast('Este navegador não tem reconhecimento de fala. Use o Chrome ou um Safari recente.'); return false; }
    if (!LS.get('cl_lyr_ok', false)) {
      if (!confirm('A função Letra usa o reconhecimento de fala do seu navegador. No Chrome, o áudio é enviado ao Google para virar texto. Continuar?')) return false;
      LS.set('cl_lyr_ok', true);
    }
    const rec = new SR();
    rec.lang = 'pt-BR'; rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = 1;
    S.lyr = { rec, st: { pos: -1, miss: 0 }, cur: null, q: {} };
    rec.onresult = (ev) => {
      let t = '', cs = 0, cn = 0;
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        t += ev.results[i][0].transcript + ' ';
        if (ev.results[i].isFinal && ev.results[i][0].confidence > 0) { cs += ev.results[i][0].confidence; cn++; }
      }
      onSpeech(t, cn ? cs / cn : null);
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { toast('Sem permissão para o reconhecimento de fala.'); stopLyrics(); chip('#tLyrics', false); }
    };
    rec.onend = () => { if (S.lyr && S.lyr.rec === rec) { try { rec.start(); } catch (e) { /* reinicia no próximo ciclo */ } } };
    try { rec.start(); } catch (e) { S.lyr = null; toast('Não consegui iniciar o reconhecimento de fala.'); return false; }
    $('#lhear').hidden = false; $('#lhear').textContent = 'Ouvindo a letra… cante ou fale a música.';
    return true;
  }
  function setLetra(on) {
    document.body.classList.toggle('letra', !!on);
    chip('#vlyr', on);
    $('#vlyr').textContent = on ? 'Sair do modo letra' : 'Modo letra';
    if (on && S.lyr && S.lyr.cur != null) markLyric(S.lyr.cur, true);
  }
  function stopLyrics() {
    const L = S.lyr; S.lyr = null;
    if (L) { try { L.rec.onend = null; L.rec.stop(); } catch (e) { /* ok */ } }
    $('#lhear').hidden = true;
    document.querySelectorAll('.ln.lyr').forEach((e) => e.classList.remove('lyr'));
    document.querySelectorAll('#sheet .w0,#sheet .w1,#sheet .w2').forEach((e) => e.classList.remove('w0', 'w1', 'w2'));
  }

  /* ---- calibração: cante um trecho da música e o app sugere o tom ---- */
  async function startCal() {
    if (!S.voice) { await $('#tVoice').onclick(); if (!S.voice) return; }
    closeScore();
    S.cal = { phase: 'wait', end: performance.now() + 3000, vals: [] };
    $('#vguide').className = 'mid';
  }
  function updateCal(now) {
    const c = S.cal; if (!c) return;
    const g = $('#vguide');
    if (c.phase === 'wait') {
      g.textContent = 'Prepare-se… ' + Math.max(1, Math.ceil((c.end - now) / 1000));
      if (now >= c.end) { c.phase = 'listen'; c.end = now + 12000; c.vals = []; }
      return;
    }
    if (now < c.end) {
      g.textContent = 'Cante um trecho da música (como se sente confortável)… ' + Math.ceil((c.end - now) / 1000) + ' s';
      return;
    }
    S.cal = null; g.textContent = '';
    showCalResult(c.vals);
  }
  function cancelCal() { S.cal = null; $('#vguide').textContent = ''; }
  function showCalResult(vals) {
    const el = $('#kdlg'), body = $('#kbody'), ap = $('#kapply');
    ap.hidden = true; S.shift = 0;
    if (vals.length < 20) {
      $('#ktitle').textContent = 'Não consegui ouvir direito';
      body.textContent = 'Cante um pouco mais alto e perto do microfone, de preferência um trecho que você conheça bem.';
      el.hidden = false; return;
    }
    const r = calibrateShift(vals, scalePcs());
    const lo = pct(vals, 10), hi = pct(vals, 90);
    const range = 'Você cantou de ' + midiName(lo) + ' a ' + midiName(hi) + '.\n';
    const sure = r.conf === 'alta' ? '' : r.conf === 'média' ? '\nConfiança média: cante outro trecho para confirmar.' : '\nConfiança baixa: poucas notas ou muito variadas. Tente de novo com a melodia principal.';
    if (r.shift === 0) {
      $('#ktitle').textContent = 'O tom atual combina com você';
      body.textContent = range + 'A cifra em ' + keyName() + ' encaixa nas notas que você cantou (' + Math.round(r.coverage * 100) + '%).' + sure;
    } else {
      S.shift = r.shift;
      const novo = transposeChord(S.key.label.replace(/m$/, ''), S.tr + r.shift) + (/m$/.test(S.key.label) ? 'm' : '');
      $('#ktitle').textContent = 'Tom sugerido: ' + novo + ' (' + (r.shift > 0 ? '+' : '') + r.shift + ')';
      body.textContent = range + 'Hoje a cifra está em ' + keyName() + '. Em ' + novo + ' as notas que você cantou encaixam ' + Math.round(r.coverage * 100) + '%.' + sure;
      ap.hidden = false; ap.textContent = 'Aplicar ' + (r.shift > 0 ? '+' : '') + r.shift;
    }
    el.hidden = false;
  }
  function suggestTone() {
    const msg = $('#vmsg');
    $('#vapply').hidden = true;
    const r = S.range;
    if (!r || r.lo == null || r.hi == null) { msg.textContent = 'Meça seu alcance primeiro (grave e agudo).'; return; }
    if (S.sess.length < 40) { msg.textContent = 'Cante um trecho da música com a voz ligada (uns 15 s) e toque de novo.'; return; }
    const lo = pct(S.sess, 5), hi = pct(S.sess, 95);
    const s = suggestShift(lo, hi, r.lo, r.hi);
    const base = 'Você cantou de ' + midiName(lo) + ' a ' + midiName(hi) + ' (seu alcance: ' + midiName(r.lo) + '–' + midiName(r.hi) + '). ';
    if (s === null) { msg.textContent = base + 'Esse trecho é mais largo que seu alcance em qualquer tom. Tente outro trecho ou cante só a melodia principal.'; return; }
    if (s === 0) { msg.textContent = base + 'O tom atual cabe na sua voz. (Estimativa pelas notas que você cantou.)'; return; }
    S.shift = s;
    msg.textContent = base + 'Sugestão: ' + (s > 0 ? '+' : '') + s + ' semitom(ns). (Estimativa pelas notas que você cantou.)';
    $('#vapply').hidden = false;
    $('#vapply').textContent = 'Aplicar ' + (s > 0 ? '+' : '') + s;
  }

  function applyTone() {
    if (!S.shift) return;
    S.tr = Math.max(-11, Math.min(11, S.tr + S.shift));
    renderSheet();
    S.sess = []; S.shift = 0;
    $('#vapply').hidden = true;
    $('#vmsg').textContent = 'Tom aplicado. Cante de novo para conferir.';
  }

  function updateWarn() {
    const w = $('#warn');
    w.hidden = !(S.listen && S.voice);
    w.textContent = 'Com Acordes e Voz juntos o microfone mistura violão e voz. Use fone com microfone perto da boca.';
    $('#voice').hidden = !S.voice;
    updateGauges();
  }

  /* ---- eventos ---- */
  function init() {
    $('#go').onclick = () => search($('#q').value);
    $('#q').addEventListener('keydown', (e) => { if (e.key === 'Enter') search($('#q').value); });
    $('#cfg').onclick = () => {
      const v = prompt('URL da função de busca (Supabase Edge Function "cifra"):', LS.get('cl_api', DEFAULT_API));
      if (v !== null) { LS.set('cl_api', v.trim()); toast('Salvo.'); }
    };
    $('#back').onclick = () => { stopLive(); show('home'); };
    $('#trr').onclick = $('#vorig').onclick = () => { S.tr = 0; S.shift = 0; S.sess = []; $('#vapply').hidden = true; renderSheet(); toast('Acordes originais restaurados.'); };
    $('#trm').onclick = () => { S.tr = Math.max(-11, S.tr - 1); renderSheet(); };
    $('#trp').onclick = () => { S.tr = Math.min(11, S.tr + 1); renderSheet(); };
    $('#fm').onclick = () => { S.fs = Math.max(10, S.fs - 1); $('#sheet').style.fontSize = S.fs + 'px'; };
    $('#fp').onclick = () => { S.fs = Math.min(32, S.fs + 1); $('#sheet').style.fontSize = S.fs + 'px'; };
    $('#golive').onclick = startLive;
    $('#books').onclick = () => showBooks({ k: 'list' });
    $('#fav').onclick = () => showBooks({ k: 'fav' });
    $('#bclose').onclick = () => { $('#bdlg').hidden = true; if (S.live) paintPos(); };
    $('#bdlg').addEventListener('click', (e) => { if (e.target.id === 'bdlg') $('#bclose').onclick(); });
    $('#handgo').onclick = () => goNext(false);
    const goHome = () => {
      stopLive(); S.book = null; show('home'); $('#bdlg').hidden = true;
      $('#q').value = ''; $('#results').textContent = ''; setStatus(''); renderRecent(); $('#home .pad').scrollTop = 0;
    };
    document.querySelectorAll('.logo, .bar h1').forEach((el) => { el.style.cursor = 'pointer'; el.onclick = goHome; });
    document.querySelectorAll('.logo').forEach((el) => {
      el.setAttribute('role', 'button'); el.setAttribute('aria-label', 'Ir para o início'); el.setAttribute('tabindex', '0');
      el.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goHome(); } };
    });
    $('#reload').onclick = async () => {
      toast('Recarregando…');
      try {   // baixa a versão nova antes de recarregar; sem conexão, não mexe em nada
        const r = await fetch(location.pathname, { cache: 'reload' });
        if (!r.ok) throw new Error();
        const reg = 'serviceWorker' in navigator && (await navigator.serviceWorker.getRegistration());
        if (reg) await reg.update().catch(() => {});
      } catch (e) { if (location.protocol !== 'file:') { toast('Sem conexão para recarregar.'); return; } }
      location.reload();
    };
    $('#tFs').onclick = () => setFs(!document.body.classList.contains('fs'));
    document.addEventListener('fullscreenchange', () => { if (S.fsApi && !document.fullscreenElement) { S.fsApi = false; document.body.classList.remove('fs'); chip('#tFs', false); } });
    $('#exit').onclick = stopLive;
    $('#speed').oninput = (e) => (S.speed = +e.target.value);
    $('#tScroll').onclick = () => { S.scroll = !S.scroll; chip('#tScroll', S.scroll); $('#speed').hidden = !S.scroll; if (S.scroll) { y = $('#sheet').scrollTop; tPrev = performance.now(); } };
    $('#tChords').onclick = () => setChords(!S.listen);
    $('#tMix').onclick = async () => {
      const M = S.mix;
      if (M.on) {
        M.on = false; chip('#tMix', false);
        if (S.tab.on) await $('#tTab').onclick();
        if (S.listen) await $('#tChords').onclick();
        return;
      }
      if (!S.tab.ev.length) { toast('Não achei tablatura nesta cifra. O modo Misto é para cifras com acordes e tablaturas.'); return; }
      if (!(await startAudio())) return;
      if (!S.listen) { S.cs = { hit: 0, total: 0, recent: [], byPos: {} }; S.listen = true; chip('#tChords', true); updateWarn(); }
      if (!S.tab.on) { S.tab.on = true; chip('#tTab', true); S.tab.rms = 0; S.tab.lock = 0; $('#tPlay').hidden = $('#tSpd').hidden = false; }
      M.on = true; chip('#tMix', true); mixReset();
      const p = S.follow.pos, k = p >= 0 ? M.segOfChord[p] : null;
      M.k = k != null ? k : 0;
      if (M.segs[M.k] && M.segs[M.k].k === 'tab') { S.tab.st.i = S.tab.bStart[M.segs[M.k].bi[0]] - 1; tabMark(true); } else tabMark(false);
      toast('Modo misto: acordes e tablaturas na ordem da cifra.');
    };
    $('#tTab').onclick = async () => {
      if (!S.tab.ev.length) { toast('Não achei tablatura nesta cifra.'); return; }
      if (!S.tab.on && !(await startAudio())) return;
      if (S.tab.on) tabStopPlay(false);
      S.tab.on = !S.tab.on; chip('#tTab', S.tab.on); S.tab.rms = 0; S.tab.lock = 0;
      $('#tPlay').hidden = $('#tSpd').hidden = !S.tab.on;
      tabMark(true); maybeStopAudio();
      mixCheck();
    };
    S.tab.spd = Math.max(0, Math.min(TAB_SPD.length - 1, LS.get('cl_tabspd', 2)));
    $('#tSpdV').textContent = TAB_SPD[S.tab.spd] + '×';
    $('#tSpd').onclick = () => { S.tab.spd = (S.tab.spd + 1) % TAB_SPD.length; LS.set('cl_tabspd', S.tab.spd); $('#tSpdV').textContent = TAB_SPD[S.tab.spd] + '×'; };
    $('#tPlay').onclick = () => { if (S.tab.playing) tabStopPlay(false); else tabStartPlay(); };
    $('#tVoice').onclick = async () => {
      if (!S.voice && !(await startAudio())) return;
      cancelCal();
      if (S.voice) scoreSummary();
      S.voice = !S.voice; chip('#tVoice', S.voice); S.pitchHist = []; updateWarn(); maybeStopAudio();
      if (S.voice) resetVoiceSession();
    };
    // diagrama do acorde
    $('#cclose').onclick = closeChord;
    $('#cdlg').addEventListener('click', (e) => { if (e.target.id === 'cdlg') closeChord(); });
    $('#cprev').onclick = () => { const d = S.dlg; d.v = (d.v + d.shapes.length - 1) % d.shapes.length; applyShape(); };
    $('#cnext').onclick = () => { const d = S.dlg; d.v = (d.v + 1) % d.shapes.length; applyShape(); };
    $('#call').onchange = applyShape;
    $('#crest').onclick = () => {
      const d = S.dlg, name = S.chords[d.i], every = $('#call').checked;
      saveShapes(clearShape(songShapes(), name, d.i, every));
      d.v = pickShape(songShapes(), name, d.i, d.shapes); $('#call').checked = false;
      renderChordDialog(); toast(every ? 'Todos os ' + name + ' voltaram ao original.' : 'Acorde restaurado.');
    };
    $('#cmark').onclick = () => { const i = S.dlg.i; closeChord(); setPos(i, true); };
    $('#dCur').onclick = () => { if (S.follow.pos >= 0) openChord(S.follow.pos); };
    $('#dNxt').onclick = () => { if (S.nextIdx >= 0) openChord(S.nextIdx); };
    $('#cur').onclick = () => { if (S.follow.pos >= 0) openChord(S.follow.pos); };
    $('#nxt').onclick = () => { if (S.nextIdx >= 0) openChord(S.nextIdx); };
    // extras da voz
    S.tol = LS.get('cl_tol', 20); $('#vtol').value = String(S.tol);
    S.range = LS.get('cl_range', null); showRange();
    $('#vtol').onchange = (e) => { S.tol = +e.target.value; LS.set('cl_tol', S.tol); };
    ['#gC', '#gV'].forEach((id) => { $(id).innerHTML = GAUGE + '<div class="glab">' + (id === '#gC' ? 'Violão' : 'Voz') + '</div><b class="gval">–</b><small class="gsub"> </small>'; });
    $('#gauges').onclick = () => openScore(false);
    $('#tLyrics').onclick = async () => {
      if (S.lyr) { stopLyrics(); chip('#tLyrics', false); return; }
      if (await startLyrics()) chip('#tLyrics', true);
    };
    $('#vcal').onclick = startCal;
    $('#vlyr').onclick = async () => {
      if (document.body.classList.contains('letra')) { setLetra(false); return; }
      setLetra(true);
      if (!S.lyr && (await startLyrics())) chip('#tLyrics', true);
    };
    $('#kclose').onclick = () => { $('#kdlg').hidden = true; };
    $('#kagain').onclick = () => { $('#kdlg').hidden = true; startCal(); };
    $('#kapply').onclick = () => { $('#kdlg').hidden = true; applyTone(); toast('Tom aplicado. Cante de novo para conferir.'); };
    $('#kdlg').addEventListener('click', (e) => { if (e.target.id === 'kdlg') $('#kdlg').hidden = true; });
    $('#vplay').onclick = playTarget;
    $('#vton').onclick = playTonic;
    $('#vpts').onclick = () => openScore(false);
    $('#sclose').onclick = closeScore; $('#sclose2').onclick = closeScore;
    $('#sreset').onclick = () => { resetVoiceSession(); closeScore(); toast('Pontuação zerada.'); };
    $('#sdlg').addEventListener('click', (e) => { if (e.target.id === 'sdlg') closeScore(); });
    $('#vmore').onclick = () => { const x = $('#vextra'); x.hidden = !x.hidden; };
    $('#vlo').onclick = () => startCapture('lo');
    $('#vhi').onclick = () => startCapture('hi');
    $('#vtone').onclick = suggestTone;
    $('#vapply').onclick = applyTone;
    $('#wipe').onclick = () => {
      if (!confirm('Apagar cifras recentes, cadernos, notas, alcance de voz e preferências deste aparelho?')) return;
      ['cl_recent', 'cl_range', 'cl_tol', 'cl_lyr_ok', 'cl_shapes', 'cl_best', 'cl_books', 'cl_genre'].forEach((k) => { try { localStorage.removeItem(k); } catch (e) { /* ok */ } });
      S.shapes = null; S.range = null; S.tol = 20; $('#vtol').value = '20'; showRange(); renderRecent(); toast('Dados apagados.');
    };
    $('#rfilt').oninput = renderRecent;
    $('#q').addEventListener('input', onType);
    renderRecent();
    if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  if (/[?&]debug\b/.test(location.search)) root.__cl = { S, paintPos, setPos };
  init();
})(typeof window !== 'undefined' ? window : globalThis);
