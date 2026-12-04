// Testes com dados sintéticos (texto de cifra fictício, sinais gerados por código).
const assert = require('assert');
const L = require('../src/app.js');

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok -', name); };

// ---------- acordes ----------
t('parseChord/chordTones', () => {
  const tones = (s) => L.chordTones(L.parseChord(s)).sort((a, b) => a - b);
  assert.deepStrictEqual(tones('C'), [0, 4, 7]);
  assert.deepStrictEqual(tones('Am'), [0, 4, 9]);
  assert.deepStrictEqual(tones('G7'), [2, 5, 7, 11]);
  assert.deepStrictEqual(tones('Cmaj7'), [0, 4, 7, 11]);
  assert.deepStrictEqual(tones('Dsus4'), [2, 7, 9]);
  assert.deepStrictEqual(tones('Cadd9'), [0, 2, 4, 7]);   // add9 NÃO leva sétima menor
  assert.deepStrictEqual(tones('Bm7(b5)'), [2, 5, 9, 11]);
  assert.strictEqual(L.parseChord('Xyz'), null);
  assert.strictEqual(L.parseChord('C/E').bass, 4);
});

t('transposeChord', () => {
  assert.strictEqual(L.transposeChord('C', 2), 'D');
  assert.strictEqual(L.transposeChord('Am7', 3), 'Cm7');
  assert.strictEqual(L.transposeChord('Bb', 2), 'C');
  assert.strictEqual(L.transposeChord('F#m/C#', 1), 'Gm/D');
  assert.strictEqual(L.transposeChord('C', -1), 'B');
  assert.strictEqual(L.transposeChord('Eb', 1), 'E');
});

t('estimateKey', () => {
  assert.strictEqual(L.estimateKey(['C', 'G', 'Am', 'F', 'C']).label, 'C');
  assert.strictEqual(L.estimateKey(['Am', 'F', 'C', 'G', 'Am']).label, 'Am');
  assert.strictEqual(L.estimateKey(['G', 'Em', 'C', 'D']).label, 'G');       // termina na dominante
  assert.strictEqual(L.estimateKey(['D', 'A', 'Bm', 'G', 'D']).label, 'D');
  assert.strictEqual(L.estimateKey(['Em', 'C', 'G', 'D', 'Em']).label, 'Em');
});

// ---------- parser da cifra ----------
t('parseSong (texto fictício)', () => {
  const txt = '\u0001Am\u0002     \u0001F\u0002\nla la la la la\n\n\u0001C\u0002 palavra solta';
  const p = L.parseSong(txt);
  assert.deepStrictEqual(p.chords, ['Am', 'F', 'C']);
  assert.strictEqual(p.lines[0].chordLine, true);
  assert.strictEqual(p.lines[1].chordLine, false);
  assert.strictEqual(p.lines[3].chordLine, false);
});

// ---------- pitch (YIN) ----------
function sine(f, sr, n, harm) {
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0;
    (harm || [1]).forEach((a, h) => { v += a * Math.sin(2 * Math.PI * f * (h + 1) * i / sr); });
    b[i] = 0.3 * v;
  }
  return b;
}
t('detectPitch: seno e voz com harmônicos', () => {
  for (const sr of [44100, 48000]) {
    for (const f of [110, 196, 220, 329.63, 440, 523.25, 880]) {
      const r = L.detectPitch(sine(f, sr, 4096, [1, 0.5, 0.3]), sr, 80, 1000, 0.15);
      assert.ok(r, `sem pitch em ${f}`);
      assert.ok(Math.abs(1200 * Math.log2(r.freq / f)) < 8, `${f} -> ${r.freq}`);
    }
  }
  assert.strictEqual(L.detectPitch(new Float32Array(4096), 48000), null); // silêncio
});

t('freqToNote e cents', () => {
  const a = L.freqToNote(440); assert.deepStrictEqual([a.name, a.octave, Math.round(a.cents)], ['A', 4, 0]);
  const b = L.freqToNote(440 * Math.pow(2, 20 / 1200)); assert.strictEqual(Math.round(b.cents), 20);
  const c = L.freqToNote(261.63); assert.deepStrictEqual([c.name, c.octave], ['C', 4]);
});

// ---------- chroma / acompanhar acordes (FFT sintético) ----------
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = i + k + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}
const SR = 48000, N = 16384;
function guitarChord(name) {
  // violão sintético: cada nota com 6 harmônicos decrescentes + ruído leve
  const c = L.parseChord(name);
  const tones = L.chordTones(c);
  const notes = [];
  tones.forEach((pc) => { let midi = 36 + ((pc - 36 % 12 + 120) % 12); if (pc === c.root) midi = 40 + ((pc - 4 + 120) % 12); notes.push(midi); });
  const x = new Float64Array(N), im = new Float64Array(N);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  for (let i = 0; i < N; i++) {
    let v = 0;
    notes.forEach((m) => {
      const f = 440 * Math.pow(2, (m - 69) / 12);
      for (let h = 1; h <= 6; h++) v += (1 / h) * Math.sin(2 * Math.PI * f * h * i / SR);
    });
    x[i] = (v / notes.length) * 0.3 * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)) + rnd() * 0.0005;
  }
  fft(x, im);
  const db = new Float32Array(N / 2);
  for (let k = 0; k < N / 2; k++) db[k] = 20 * Math.log10(Math.hypot(x[k], im[k]) / N * 2 + 1e-12);
  return db;
}

t('chroma: o acorde tocado é o que mais pontua', () => {
  const all = ['C', 'Dm', 'Em', 'F', 'G', 'Am', 'G7', 'Bm', 'D', 'E', 'A'];
  let ok = 0;
  all.forEach((played) => {
    const { chroma, peakDb } = L.chromaFromSpectrum(guitarChord(played), SR, N);
    assert.ok(peakDb > -65, 'gate de energia');
    const best = all.map((c) => [c, L.chordScore(chroma, c)]).sort((a, b) => b[1] - a[1])[0][0];
    if (best === played) ok++; else console.log('   (aviso) tocado', played, 'detectado', best);
  });
  assert.ok(ok >= all.length - 1, `acertos ${ok}/${all.length}`);
});

t('followStep avança na progressão e ignora ruído', () => {
  const prog = ['Am', 'F', 'C', 'G', 'Am', 'F', 'C', 'G'];
  const st = { pos: -1, cand: -1, votes: 0 };
  const seq = [];
  for (const c of ['Am', 'F', 'C', 'G']) {
    const { chroma } = L.chromaFromSpectrum(guitarChord(c), SR, N);
    for (let i = 0; i < 4; i++) L.followStep(st, prog, chroma);  // 4 ticks por acorde
    seq.push(st.pos);
  }
  assert.deepStrictEqual(seq, [0, 1, 2, 3]);
  // ruído sem acorde claro não deve mexer
  const flat = new Float32Array(12).fill(1 / Math.sqrt(12));
  const before = st.pos;
  for (let i = 0; i < 10; i++) L.followStep(st, prog, flat);
  assert.strictEqual(st.pos, before);
});


t('followStep: acordes parecidos (E, E/G#, E/A, E/B) não travam antes do Am', () => {
  const prog = ['F', 'E', 'E/G#', 'E/A', 'E/B', 'Am', 'Dm'];
  const C = (n) => L.chromaFromSpectrum(guitarChord(n), SR, N).chroma;
  const st = { pos: 1, cand: -1, votes: 0 };
  for (let i = 0; i < 30; i++) L.followStep(st, prog, C('E'));
  assert.strictEqual(st.pos, 1, 'andou sozinho ouvindo o mesmo acorde');
  for (let i = 0; i < 4; i++) L.followStep(st, prog, C('Am'));
  assert.strictEqual(st.pos, 5);
  assert.ok(L.similarChords('E', 'E/G#'));
  ['Am', 'F', 'G', 'Dm', 'Em', 'C'].forEach((x) => assert.ok(!L.similarChords('E', x), x));
  assert.ok(!L.similarChords('C', 'Am') && !L.similarChords('A', 'Am'));
});

t('variação do acorde: uma posição, todos iguais e restaurar', () => {
  const sh = L.chordShapes('E');
  let s = L.setShape(null, 'E', 3, sh, 1, false);
  assert.deepStrictEqual([L.pickShape(s, 'E', 3, sh), L.pickShape(s, 'E', 8, sh)], [1, 0]);
  s = L.setShape(s, 'E', 3, sh, 1, true);
  assert.deepStrictEqual([L.pickShape(s, 'E', 3, sh), L.pickShape(s, 'E', 8, sh)], [1, 1]);
  s = L.setShape(s, 'E', 8, sh, 0, false);       // exceção: só este volta à original
  assert.deepStrictEqual([L.pickShape(s, 'E', 3, sh), L.pickShape(s, 'E', 8, sh)], [1, 0]);
  s = L.clearShape(s, 'E', 3, true);
  assert.deepStrictEqual(s, { all: {}, at: {} });
});

t('recorde, ordem do caderno e último acorde', () => {
  assert.strictEqual(L.bestScore(undefined, 30, 30), null);      // pouco tempo não vale
  assert.strictEqual(L.bestScore(undefined, 174, 200), 87);
  assert.strictEqual(L.bestScore(87, 100, 200), 87);
  assert.strictEqual(L.bestScore(87, 190, 200), 95);
  assert.deepStrictEqual(L.moveItem([1, 2, 3], 2, -1), [1, 3, 2]);
  assert.deepStrictEqual(L.moveItem([1, 2, 3], 0, -1), [1, 2, 3]);
  assert.ok(L.isLastChord(['C', 'E', 'E/G#'], 1) && L.isLastChord(['C', 'E'], 1));
  assert.ok(!L.isLastChord(['C', 'E'], 0) && !L.isLastChord(['C'], -1));
});

t('passagem para a próxima música', () => {
  const C = (n) => L.chromaFromSpectrum(guitarChord(n), SR, N).chroma;
  const run = (st, cur, first, ch, n) => { let r = false; for (let i = 0; i < n; i++) r = L.handoffStep(st, cur, first, ch) || r; return r; };
  assert.ok(!run({}, 'E', 'Am', C('E'), 40), 'mudou ouvindo o último acorde');
  assert.ok(run({}, 'E', 'Am', C('Am'), 20));
  const st = {};
  assert.ok(!run(st, 'Am', 'Am', C('Am'), 40), 'mesmo acorde sem pausa');
  run(st, 'Am', 'Am', null, 10);
  assert.ok(run(st, 'Am', 'Am', C('Am'), 4));
});

t('emenda entre músicas', () => {
  const song = (...c) => c.map((x) => '\u0001' + x + '\u0002').join(' ');
  assert.strictEqual(L.changesLeft(['C', 'F', 'G', 'C'], 1), 2);
  assert.strictEqual(L.changesLeft(['C', 'E', 'E/G#'], 1), 0);
  const a = song('C', 'F', 'G', 'C'), near = song('C', 'G', 'F', 'C'), far = song('F#', 'B', 'C#', 'F#');
  assert.ok(L.transitionScore(a, near) > L.transitionScore(a, far));
  assert.deepStrictEqual(L.orderByTransition([{ id: 1, text: a }, { id: 2, text: far }, { id: 3, text: near }]).map((x) => x.id), [1, 3, 2]);
});

t('transposição automática para emendar', () => {
  const song = (...c) => c.map((x) => '\u0001' + x + '\u0002').join(' ');
  const a = song('C', 'F', 'G', 'C'), near = song('C', 'G', 'F', 'C'), far = song('F#', 'B', 'C#', 'F#');
  assert.strictEqual(L.bestShift(a, near), 0);
  const n = L.bestShift(a, far);
  assert.ok(n !== 0 && L.transitionScore(a, L.transposeText(far, n)) >= 5, String(n));
  assert.deepStrictEqual(L.chainShifts([{ text: a }, { text: far }, { text: far }]), [0, n, n]);
});

// ---------- diagramas de acordes ----------
t('chordShapes: toda forma só soa notas do acorde e inclui a fundamental', () => {
  const NAMES = L.SHARP;
  const exts = ['', 'm', '7', 'm7', 'maj7', '7M', 'sus4', 'sus2', '5', '6', '9', 'dim', 'aug', 'm9', 'add9', 'm6', '7(9)', 'dim7'];
  let n = 0;
  NAMES.forEach((r) => exts.forEach((e) => {
    const name = r + e, c = L.parseChord(name), tones = L.chordTones(c);
    const shapes = L.chordShapes(name);
    assert.ok(shapes.length > 0, 'sem forma para ' + name);
    shapes.forEach((sh) => {
      assert.strictEqual(sh.frets.length, 6);
      const pcs = L.shapeNotes(sh.frets);
      assert.ok(pcs.length >= 3, name + ' toca poucas cordas');
      assert.ok(pcs.every((p) => tones.includes(p)), name + ' ' + sh.frets + ' soa nota fora do acorde');
      assert.ok(pcs.includes(c.root), name + ' ' + sh.frets + ' sem fundamental');
      assert.ok(Math.max.apply(null, sh.frets) <= 15, name + ' casa muito alta');
      n++;
    });
  }));
  Object.keys(L.OPEN).forEach((name) => {
    const c = L.parseChord(name), tones = L.chordTones(c), pcs = L.shapeNotes(L.OPEN[name]);
    assert.ok(pcs.every((p) => tones.includes(p)) && pcs.includes(tones[0]) && pcs.includes(tones[1]), 'aberto errado: ' + name);
  });
  assert.ok(n > 200, "poucas formas: " + n);
});

t('chordShapes: acordes comuns', () => {
  assert.deepStrictEqual(L.chordShapes('C')[0].frets, [-1, 3, 2, 0, 1, 0]);
  assert.deepStrictEqual(L.chordShapes('Am')[0].frets, [-1, 0, 2, 2, 1, 0]);
  assert.deepStrictEqual(L.chordShapes('Em')[0].frets, [0, 2, 2, 0, 0, 0]);
  const bm = L.chordShapes('Bm')[0];                    // pestana na 2ª casa
  assert.deepStrictEqual(bm.frets, [-1, 2, 4, 4, 3, 2]);
  assert.strictEqual(bm.barre.fret, 2);
  assert.strictEqual(L.chordShapes('Xyz').length, 0);
  assert.strictEqual(L.chordShapes('Cadd9')[0].exact, true);
  assert.strictEqual(L.chordShapes('Am9')[0].exact, false);   // simplificado
});

// ---------- alcance e tom ----------
t('pct, midiName e suggestShift', () => {
  assert.strictEqual(L.pct([5, 1, 3, 2, 4], 0), 1);
  assert.strictEqual(L.pct([5, 1, 3, 2, 4], 100), 5);
  assert.strictEqual(L.pct([], 50), null);
  assert.strictEqual(L.midiName(69), 'A4');
  assert.strictEqual(L.midiName(40), 'E2');
  // cantou 50..64 (D3..E4); alcance 48..60 => precisa descer 4 (menor |s|)
  assert.strictEqual(L.suggestShift(50, 64, 48, 62), -2);
  assert.strictEqual(L.suggestShift(50, 60, 48, 62), 0);
  assert.strictEqual(L.suggestShift(40, 70, 48, 60), null);
});

t('followStep é sequencial: não pula para acordes lá da frente', () => {
  const prog = ['Am', 'F', 'C', 'G7', 'Am', 'F', 'C', 'G7'];
  const C = (n) => L.chromaFromSpectrum(guitarChord(n), SR, N).chroma;
  // ouvir o acorde 3 posições à frente (G7) nunca move a posição
  let st = { pos: 0, cand: -1, votes: 0 };
  for (let i = 0; i < 30; i++) L.followStep(st, prog, C('G7'));
  assert.strictEqual(st.pos, 0);
  // ouvir o acorde 2 à frente (C): só pula depois de ~1,5 s sustentado (15 ticks)
  st = { pos: 0, cand: -1, votes: 0 };
  for (let i = 0; i < 14; i++) L.followStep(st, prog, C('C'));
  assert.strictEqual(st.pos, 0, 'pulou cedo demais');
  L.followStep(st, prog, C('C'));
  assert.strictEqual(st.pos, 2, 'não pulou com som claro e sustentado');
  // se o próximo acorde (F) também está soando, é passagem normal e nunca pulo
  st = { pos: 3, cand: -1, votes: 0 };
  for (let i = 0; i < 10; i++) L.followStep(st, prog, C('Am'));   // Am é o próximo de G7
  assert.strictEqual(st.pos, 4);
  // passar pelo próximo avança um de cada vez
  st = { pos: 0, cand: -1, votes: 0 };
  for (let i = 0; i < 3; i++) L.followStep(st, prog, C('F'));
  assert.strictEqual(st.pos, 1);
  // sem posição: começa em um dos primeiros acordes (3 ticks), nunca num acorde distante
  st = { pos: -1, cand: -1, votes: 0 };
  for (let i = 0; i < 10; i++) L.followStep(st, prog, C('G7'));
  assert.ok(st.pos === 3 || st.pos === -1);
  st = { pos: -1, cand: -1, votes: 0 };
  for (let i = 0; i < 3; i++) L.followStep(st, prog, C('Am'));
  assert.strictEqual(st.pos, 0);
});

t('followStep: acorde que não sei montar não trava a sequência', () => {
  const prog = ['Am', 'X?', 'F'];
  const st = { pos: 0, cand: -1, votes: 0 };
  const F = L.chromaFromSpectrum(guitarChord('F'), SR, N).chroma;
  for (let i = 0; i < 3; i++) L.followStep(st, prog, F);
  assert.strictEqual(st.pos, 2);
});

t('recognitionQuality', () => {
  assert.strictEqual(L.recognitionQuality([0.9, 0.9]), null);          // poucos dados
  assert.ok(L.recognitionQuality([0.4, 0.9, 0.92, 0.95, 0.9, 0.3]) > 0.9);   // início/fim ruins não pesam
  assert.ok(L.recognitionQuality([0.3, 0.35, 0.4, 0.3]) === 0);
  const mid = L.recognitionQuality([0.7, 0.7, 0.7, 0.7]);
  assert.ok(mid > 0.4 && mid < 0.6);
});

// alvo do tom, direção e nota
{
  const C = [0, 2, 4, 5, 7, 9, 11];
  let t = L.nearestScaleNote(66.4, C); assert.strictEqual(t.midi, 67);          // F#4 sobe para G4
  assert.ok(Math.abs(t.diff - 0.6) < 1e-9);
  t = L.nearestScaleNote(61.2, C); assert.strictEqual(t.midi, 62);              // C#4 alto: D4 está mais perto
  t = L.nearestScaleNote(60.05, C); assert.strictEqual(t.midi, 60);
  assert.strictEqual(L.guidance(0.1, 20).hit, true);
  assert.ok(/suba/.test(L.guidance(1, 20).how) && /semitom/.test(L.guidance(1, 20).how));
  assert.ok(/desça só um pouco/.test(L.guidance(-0.4, 20).how));
  assert.ok(/semitons/.test(L.guidance(-2, 20).how));
  assert.strictEqual(L.gradeOf(95).stars, 5); assert.strictEqual(L.gradeOf(10).stars, 1);
}
// calibração de tom: cantou em D, cifra em C -> +2
{
  const C = [0, 2, 4, 5, 7, 9, 11];
  const sungD = [62, 64, 66, 67, 69, 71, 73, 69, 66, 62, 64, 66, 69, 67, 64, 62, 66, 69, 71, 73];
  let r = L.calibrateShift(sungD, C);
  assert.strictEqual(r.shift, 2); assert.strictEqual(r.conf, 'alta');
  const sungC = [60, 62, 64, 65, 67, 69, 71, 67, 64, 60, 62, 64, 67, 65, 62, 60, 64, 67, 69, 71];
  r = L.calibrateShift(sungC, C); assert.strictEqual(r.shift, 0);
  // cantou uma oitava acima: mesmo resultado (só classes de nota importam)
  assert.strictEqual(L.calibrateShift(sungD.map((m) => m + 12), C).shift, 2);
  // poucas notas diferentes: confiança não é alta
  assert.notStrictEqual(L.calibrateShift([62, 62, 64, 64, 62], C).conf, 'alta');
  assert.strictEqual(L.calibrateShift([], C), null);
}
// seguir a letra pela fala (texto inventado para teste)
{
  const lines = ['o gato azul dorme na janela', 'chove muito forte sobre a montanha', 'meu violao canta baixinho', 'o gato azul dorme na janela', 'a lua vermelha sobe devagar'];
  const idx = L.buildLyricIndex(lines.map((text, i) => ({ i, text })));
  assert.deepStrictEqual(L.normWords("Violão, canta! D'água"), ['violao', 'canta', 'dagua']);
  assert.ok(L.wordEq('violao', 'violoes') || L.wordEq('montanha', 'montanhas'));
  assert.ok(!L.wordEq('gato', 'pato'));
  const st = { pos: -1, miss: 0 };
  let r = L.lyricStep(st, idx, L.normWords('gato azul dorme')); assert.strictEqual(r.line, 0);
  r = L.lyricStep(st, idx, L.normWords('chove muito forte')); assert.strictEqual(r.line, 1);
  assert.ok(r.hits.length >= 3 && r.hits.every((h) => h.kind === 2));      // iguais = verde
  assert.strictEqual(L.lyricStep(st, idx, L.normWords('banana laranja')), null);          // ruído não move
  r = L.lyricStep(st, idx, L.normWords('violão canta baixinho')); assert.strictEqual(r.line, 2);  // acento ok
  r = L.lyricStep(st, idx, L.normWords('o gato azul dorme na janela')); assert.strictEqual(r.line, 3); // repetição: pega a da frente
  r = L.lyricStep(st, idx, L.normWords('lua vermelha sobe')); assert.strictEqual(r.line, 4);
  // palavra errada no meio e palavra curta não atrapalham
  const st2 = { pos: -1, miss: 0 };
  r = L.lyricStep(st2, idx, L.normWords('gato azul dormi na janela')); assert.strictEqual(r.line, 0);
  assert.ok(r.hits.some((h) => h.kind === 1) && r.hits.some((h) => h.kind === 2));   // 'dormi' ~ 'dorme' = amarelo
  // perdeu o fio: depois de várias falhas, procura na música toda
  const st3 = { pos: 5, miss: 0 };
  for (let k = 0; k < 4; k++) assert.strictEqual(L.lyricStep(st3, idx, L.normWords('xyzzy qwerty')), null);
  r = L.lyricStep(st3, idx, L.normWords('chove muito forte sobre')); assert.strictEqual(r.line, 1);
  // letra + acordes: pula o acorde só se a letra foi bem além ou voltou; sem violão, sempre acompanha
  assert.strictEqual(L.lyricJump(4, 5, true), 5);       // a letra também puxa o acorde para frente
  assert.strictEqual(L.lyricJump(10, 9, true), null);   // letra ainda no acorde anterior: o violão manda
  assert.strictEqual(L.lyricJump(4, 4, true), null);
  assert.strictEqual(L.lyricJump(4, 9, true), 9);       // letra pulou para a frente
  assert.strictEqual(L.lyricJump(10, 2, true), 2);      // repetiu um trecho
  assert.strictEqual(L.lyricJump(-1, 3, true), 3);
  assert.strictEqual(L.lyricJump(4, 5, false), 5);
  assert.strictEqual(L.lyricJump(4, null, true), null);
}

// ---- tablatura ----
{
  const tab = ['E|-0--------1-0-------|', 'B|---3-1-------------|', 'G|-------2-----0-----|', 'D|-------2-----0-----|', 'A|-------0-----2-----|', 'E|-------------3-----|'];
  const texts = ['Parte 1 de 2', null, ...tab, '', 'E|-5\\3-3---X-----|'];
  const bl = L.parseTabs(texts);
  assert.strictEqual(bl.length, 1);                                  // a linha sozinha não é um bloco
  assert.strictEqual(bl[0].start, 2); assert.strictEqual(bl[0].end, 7); assert.strictEqual(bl[0].size, 6);
  assert.deepStrictEqual(bl[0].tuning, [64, 59, 55, 50, 45, 40]);     // E4 B3 G3 D3 A2 E2
  const ev = bl[0].events;
  assert.strictEqual(ev[0].midis[0], 64);                            // E|-0: corda E aguda solta
  assert.deepStrictEqual(ev[1].midis, [62]);                         // B|3 => D4
  assert.deepStrictEqual(ev.find((e) => e.midis.length === 4).midis, [43, 47, 50, 55]);   // G (3 2 0 0 0 3)
  assert.deepStrictEqual(ev[3].midis, [45, 52, 57]);                                         // Am
  assert.ok(L.isTabLine('E|-----X---------X---------X---------X------|') && !L.isTabLine('Parte 1 de 8') && !L.isTabLine('Vocês esperam uma intervenção'));
  // números de duas casas
  const b2 = L.parseTabs(['e|--12--|', 'B|------|', 'G|------|', 'D|------|', 'A|------|', 'E|--10--|']);
  assert.deepStrictEqual(b2[0].events[0].midis, [50, 76].sort((a, b) => a - b)); assert.strictEqual(b2[0].events[0].w, 2);
  // afinação alternativa (Drop D): corda grave rotulada D
  const b3 = L.parseTabs(['E|--0---|', 'B|------|', 'G|------|', 'D|------|', 'A|------|', 'D|--0---|']);
  assert.strictEqual(b3[0].tuning[5], 38);

  // repetições "(x4)" ao lado da tablatura
  assert.strictEqual(L.tabRepeat('D|---2-2---|  (x4)'), 4); assert.strictEqual(L.tabRepeat('D|---2-2---| 11x'), 11);
  assert.strictEqual(L.tabRepeat('D|---2-2---|'), 0); assert.strictEqual(L.tabRepeat('A|-0-2-3-x3'), 0);   // x de abafado dentro da tab não conta
  const rb = L.parseTabs(['E|----0-0-0-0-----|', 'B|----1-1-1-1-----|', 'G|----2-2-2-2-----|', 'D|----2-2-2-2-----| (x4)', 'A|-0-2-3-0-0-0-0---|', 'E|-----------------|']);
  assert.strictEqual(rb.length, 1); assert.strictEqual(rb[0].rep, 4);                  // a linha com (x4) continua sendo da tablatura
  assert.strictEqual(L.parseTabs(['E|-0-0-0-0-----|', 'B|-1-1-1-1-----|', 'G|-2-2-2-2-----|', 'D|-2-2-2-2-----|', 'A|-0-0-0-0-----|', 'E|--------------|'])[0].rep, 1);

  // pontuação no espectro e avanço sequencial
  const sr = 48000, N = 16384, hz = sr / N;
  const spec = (midis, amp = 0) => {
    const db = new Float32Array(N / 2).fill(-110);
    midis.forEach((m) => { const f = 440 * Math.pow(2, (m - 69) / 12); for (let h = 1; h <= 5; h++) { const k = Math.round((f * h) / hz); if (k < db.length) db[k] = Math.max(db[k], -30 - 6 * (h - 1) + amp); } });
    return db;
  };
  assert.ok(L.tabScore(spec([64]), sr, N, [64]) === 1);               // a nota certa
  assert.ok(L.tabScore(spec([62]), sr, N, [64]) === 0);               // outra nota: nada
  assert.ok(L.tabScore(spec([45, 52, 57]), sr, N, [45, 52, 57]) === 1);
  assert.ok(L.tabScore(new Float32Array(N / 2).fill(-110), sr, N, [64]) === 0);   // silêncio
  const evs = [{ midis: [64] }, { midis: [62] }, { midis: [62] }, { midis: [55] }, { midis: [45, 52, 57] }];
  const st = { i: -1 };
  assert.strictEqual(L.tabStep(st, evs, spec([64]), sr, N, false), 0);
  assert.strictEqual(L.tabStep(st, evs, spec([64]), sr, N, false), null);      // ainda soando a mesma: não anda
  assert.strictEqual(L.tabStep(st, evs, spec([62]), sr, N, false), 1);
  assert.strictEqual(L.tabStep(st, evs, spec([62]), sr, N, false), null);      // nota repetida sem ataque novo: espera
  assert.strictEqual(L.tabStep(st, evs, spec([62]), sr, N, true), 2);          // com ataque novo: anda
  assert.strictEqual(L.tabStep(st, evs, spec([45, 52, 57]), sr, N, false), 4); // errou o 55: pula até 2 notas à frente

  // modo misto: ordem dos trechos (cabeçalhos [..], acorde sobre a tab, blocos seguidos)
  const tb = ['E|-0-----|', 'B|-------|', 'G|-------|', 'D|-2-3---|', 'A|-0-----|', 'E|-------|'];
  const mt = ['[Intro]', null, 'Sossega minha boca', '', '[Tab - Final]', '', ...tb, '', null, ...tb, '[Refrão]', null, 'la la la'];
  const mc = mt.map((t, i) => (t == null ? [i === 1 ? 0 : i === 15 ? 1 : 2] : []));
  mc[1] = [0, 1]; mc[15] = [2]; mc[mt.length - 2] = [3, 4];
  const mx = L.mixSegments(mt, mc, L.parseTabs(mt));
  assert.deepStrictEqual(mx.segs.map((g) => g.k), ['ch', 'tab', 'ch']);
  assert.deepStrictEqual(mx.segs[0].ci, [0, 1]); assert.strictEqual(mx.segs[0].name, 'Intro');
  assert.strictEqual(mx.segs[1].name, 'Tab - Final'); assert.deepStrictEqual(mx.segs[1].bi, [0, 1]); assert.deepStrictEqual(mx.segs[1].ci, [2]);   // 2 blocos seguidos + acorde sobre o 2º
  assert.deepStrictEqual(mx.segs[2].ci, [3, 4]); assert.strictEqual(mx.segOfChord[2], 1); assert.strictEqual(mx.segOfBlock[1], 1);
  assert.deepStrictEqual(L.mixSegments(['E', 'letra'], [[0], []], []).segs.map((g) => g.k), ['ch']);   // sem tab: um trecho só
}

console.log(`\n${n} grupos de testes passaram`);
