// Sonido 100 % sintetizado con Web Audio (no hay archivos de audio):
// motor monocilíndrico de 4 tiempos, chirrido de neumáticos, viento, choques,
// pitidos del semáforo y música chiptune/synthwave generada por secuenciador.

const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);

class Motor {
  constructor(ctx, destino, ruido, vol = 1) {
    this.ctx = ctx;
    this.sal = ctx.createGain(); this.sal.gain.value = 0;
    this.pan = ctx.createStereoPanner();
    this.filtro = ctx.createBiquadFilter(); this.filtro.type = 'lowpass'; this.filtro.Q.value = 2.5;
    this.shaper = ctx.createWaveShaper();
    const curva = new Float32Array(256);
    for (let i = 0; i < 256; i++) { const x = i / 128 - 1; curva[i] = Math.tanh(x * 2.4); }
    this.shaper.curve = curva;
    this.mezcla = ctx.createGain(); this.mezcla.gain.value = 0.5;
    this.o1 = ctx.createOscillator(); this.o1.type = 'sawtooth';
    this.o2 = ctx.createOscillator(); this.o2.type = 'square';
    this.o3 = ctx.createOscillator(); this.o3.type = 'sawtooth';
    const g2 = ctx.createGain(); g2.gain.value = 0.6;
    const g3 = ctx.createGain(); g3.gain.value = 0.25;
    // "putt-putt": modulación de amplitud a la frecuencia de explosión
    this.lfo = ctx.createOscillator(); this.lfo.type = 'sine';
    this.lfoG = ctx.createGain(); this.lfoG.gain.value = 0.35;
    this.am = ctx.createGain(); this.am.gain.value = 0.65;
    this.lfo.connect(this.lfoG).connect(this.am.gain);
    this.o1.connect(this.mezcla); this.o2.connect(g2).connect(this.mezcla); this.o3.connect(g3).connect(this.mezcla);
    // un poco de ruido mecánico
    this.rui = ctx.createBufferSource(); this.rui.buffer = ruido; this.rui.loop = true;
    const rf = ctx.createBiquadFilter(); rf.type = 'bandpass'; rf.frequency.value = 2500; rf.Q.value = 0.8;
    this.ruiG = ctx.createGain(); this.ruiG.gain.value = 0.04;
    this.rui.connect(rf).connect(this.ruiG).connect(this.filtro);
    this.mezcla.connect(this.shaper).connect(this.am).connect(this.filtro).connect(this.sal).connect(this.pan).connect(destino);
    [this.o1, this.o2, this.o3, this.lfo, this.rui].forEach(o => o.start());
    this.vol = vol;
  }
  actualizar(rpm, carga, vol = 1, pan = 0) {
    const t = this.ctx.currentTime, f = rpm / 60;
    this.o1.frequency.setTargetAtTime(f, t, 0.03);
    this.o2.frequency.setTargetAtTime(f / 2, t, 0.03);
    this.o3.frequency.setTargetAtTime(f * 2.01, t, 0.03);
    this.lfo.frequency.setTargetAtTime(f / 2, t, 0.03);
    this.filtro.frequency.setTargetAtTime(220 + carga * 1300 + rpm * 0.12, t, 0.05);
    this.ruiG.gain.setTargetAtTime(0.02 + carga * 0.05, t, 0.05);
    this.sal.gain.setTargetAtTime(this.vol * vol * (0.22 + 0.3 * carga), t, 0.05);
    this.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, pan)), t, 0.05);
  }
  silencio() { this.sal.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1); }
}

// ---- Música grabada ----
// Banda sonora para juegos de carreras de MintoDog (opengameart.org), licencia CC0 (dominio
// público). Archivos en assets/musica/ (ver LICENCIA.txt ahí). Cada tema de carrera tiene una
// versión "climax", más rápida, que suena en la última vuelta.
// Si los archivos no están o no cargan, suena la melodía generada por programa (TEMAS, más abajo).
const RUTA_MUSICA = './assets/musica/';
const MUSICA_MENU = 'racing_game_menu_bpm165';
const MUSICA_CARRERA = [
  ['pure_raceway_bpm160', 'pure_raceway_climax_bpm175'],
  ['sunny_city_bpm120', 'sunny_city_climax_bpm135'],
  ['joyful_jungle_bpm140', 'joyful_jungle_climax_bpm155'],
  ['fever_stadium_bpm165', 'fever_stadium_climax_bpm180'],
];

export class Sonido {
  constructor() {
    this.sinArchivos = false;    // true si la música grabada no cargó: se usa la generada
    this.final = false;          // última vuelta: versión acelerada
    this.orden = []; this.iPista = 0;
    this.ctx = null;
    this.volMusica = 0.45; this.volEfectos = 0.8;
    this.musicaOn = localStorage.getItem('kh_musica') !== '0';
    this.tema = null; this.paso = 0; this.siguiente = 0;
  }

  // Pestaña oculta o ventana minimizada: se detiene TODO el sonido (música y motor).
  // Al volver, sigue donde estaba.
  suspender() {
    if (this.audio) this.audio.pause();
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend();
  }
  reanudar() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
    if (this.audio && this.tema && !this.sinArchivos && this.audio.src) this.audio.play().catch(() => {});
  }

  // ---- música grabada ----
  sonarArchivo(nombre, alTerminar = null) {
    const a = this.audio;
    a.loop = !alTerminar; a.onended = alTerminar;
    a.src = RUTA_MUSICA + nombre + '.mp3';
    if (!document.hidden) a.play().catch(() => {});
  }
  // tema de carrera que toca: al terminar pasa al siguiente de la lista (orden al azar en cada carrera)
  sonarCarrera() {
    const [normal, climax] = MUSICA_CARRERA[this.orden[this.iPista % this.orden.length]];
    this.sonarArchivo(this.final ? climax : normal, () => { this.iPista++; this.sonarCarrera(); });
  }
  arrancarMusica() {
    if (!this.audio || this.sinArchivos) return;
    if (!this.tema) { this.audio.pause(); return; }
    if (this.tema === 'menu') { this.sonarArchivo(MUSICA_MENU); return; }
    this.orden = MUSICA_CARRERA.map((_, i) => i);
    for (let i = this.orden.length - 1; i > 0; i--) { const k = Math.floor(Math.random() * (i + 1)); [this.orden[i], this.orden[k]] = [this.orden[k], this.orden[i]]; }
    this.iPista = 0;
    this.sonarCarrera();
  }
  // última vuelta: el mismo tema, en su versión más rápida
  ultimaVuelta() {
    if (this.tema !== 'carrera' || this.final) return;
    this.final = true;
    if (this.audio && !this.sinArchivos) this.sonarCarrera();
  }

  iniciar() {
    if (this.ctx) { if (this.ctx.state === 'suspended' && !document.hidden) this.ctx.resume(); return; }
    const ctx = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.master = ctx.createGain(); this.master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(ctx.destination);
    this.gMusica = ctx.createGain(); this.gMusica.connect(this.master);
    this.gEfectos = ctx.createGain(); this.gEfectos.connect(this.master);
    this.aplicarVolumen();
    // música grabada: pasa por el mismo control de volumen que la generada
    this.audio = new Audio(); this.audio.preload = 'auto';
    this.audio.onerror = () => { this.sinArchivos = true; };   // sin archivos: queda la melodía generada
    try { ctx.createMediaElementSource(this.audio).connect(this.gMusica); } catch { /* suena directo */ }
    this.arrancarMusica();
    // ruido blanco
    const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.ruido = b;
    this.motor = new Motor(ctx, this.gEfectos, b, 1);
    this.rivales = [new Motor(ctx, this.gEfectos, b, 0.55), new Motor(ctx, this.gEfectos, b, 0.55)];
    // chirrido y viento
    const loop = (tipo, f, q) => {
      const s = ctx.createBufferSource(); s.buffer = b; s.loop = true;
      const fl = ctx.createBiquadFilter(); fl.type = tipo; fl.frequency.value = f; fl.Q.value = q;
      const g = ctx.createGain(); g.gain.value = 0;
      s.connect(fl).connect(g).connect(this.gEfectos); s.start();
      return { g, fl };
    };
    this.chirrido = loop('bandpass', 1500, 7);
    this.viento = loop('lowpass', 420, 0.7);
    setInterval(() => this.programar(), 25);
  }

  aplicarVolumen() {
    if (!this.ctx) return;
    this.gMusica.gain.value = this.musicaOn ? this.volMusica * 0.5 : 0;
    this.gEfectos.gain.value = this.volEfectos;
  }
  alternarMusica() { this.musicaOn = !this.musicaOn; localStorage.setItem('kh_musica', this.musicaOn ? '1' : '0'); this.aplicarVolumen(); return this.musicaOn; }

  // estado del kart propio
  kart({ rpm, acel, vel, desliz, enCarrera }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (!enCarrera) { this.motor.silencio(); this.chirrido.g.gain.setTargetAtTime(0, t, 0.1); this.viento.g.gain.setTargetAtTime(0, t, 0.1); return; }
    this.motor.actualizar(rpm, acel, 1, 0);
    const ch = Math.max(0, Math.min(1, (desliz - 0.10) * 4)) * Math.min(1, vel / 4);
    this.chirrido.g.gain.setTargetAtTime(ch * 0.22, t, 0.04);
    this.chirrido.fl.frequency.setTargetAtTime(1200 + ch * 700, t, 0.05);
    this.viento.g.gain.setTargetAtTime(Math.min(0.25, vel * vel * 0.0009), t, 0.1);
  }

  // motores de los dos rivales más cercanos: [{rpm, dist, pan}]
  rivalesCerca(lista) {
    if (!this.ctx) return;
    for (let i = 0; i < 2; i++) {
      const r = lista[i];
      if (!r) { this.rivales[i].silencio(); continue; }
      const vol = Math.max(0, 1 - r.dist / 35) ** 2;
      this.rivales[i].actualizar(r.rpm * (0.97 + i * 0.05), 0.7, vol, r.pan);
    }
  }
  silenciarTodo() { if (!this.ctx) return; this.motor.silencio(); this.rivales.forEach(r => r.silencio()); this.kart({ enCarrera: false }); }

  choque(fuerza) {
    if (!this.ctx || fuerza < 0.6) return;
    const ctx = this.ctx, t = ctx.currentTime, v = Math.min(1, fuerza / 6);
    const s = ctx.createBufferSource(); s.buffer = this.ruido;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500 + v * 900;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.6 * v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    s.connect(f).connect(g).connect(this.gEfectos); s.start(t, Math.random()); s.stop(t + 0.3);
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.18);
    const g2 = ctx.createGain(); g2.gain.setValueAtTime(0.7 * v, t); g2.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    o.connect(g2).connect(this.gEfectos); o.start(t); o.stop(t + 0.22);
  }

  pitido(alto = false) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = alto ? 880 : 440;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.18, t); g.gain.setValueAtTime(0.18, t + (alto ? 0.5 : 0.18)); g.gain.linearRampToValueAtTime(0, t + (alto ? 0.6 : 0.22));
    o.connect(g).connect(this.gEfectos); o.start(t); o.stop(t + 0.65);
  }

  fanfarria() {
    if (!this.ctx) return;
    const notas = [72, 76, 79, 84, 79, 84];
    notas.forEach((n, i) => this.nota(this.gEfectos, 'square', midi(n), this.ctx.currentTime + i * 0.12, i === 5 ? 0.6 : 0.11, 0.12));
  }

  // ------------------------------ música ------------------------------
  musica(tema) { // 'menu' | 'carrera' | null
    if (this.tema === tema) return;
    this.tema = tema; this.paso = 0; this.final = false;
    if (this.ctx) this.siguiente = this.ctx.currentTime + 0.1;
    this.arrancarMusica();
  }

  nota(dest, tipo, f, t, dur, vol, filtro = 0) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.type = tipo; o.frequency.value = f;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    let n = o;
    if (filtro) { const fl = ctx.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = filtro; n.connect(fl); n = fl; }
    n.connect(g).connect(dest); o.start(t); o.stop(t + dur + 0.05);
  }

  bombo(t, v = 1) {
    const ctx = this.ctx, o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    g.gain.setValueAtTime(0.9 * v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    o.connect(g).connect(this.gMusica); o.start(t); o.stop(t + 0.32);
  }
  ruidoCorto(t, tipo, f, dur, v) {
    const ctx = this.ctx, s = ctx.createBufferSource(); s.buffer = this.ruido;
    const fl = ctx.createBiquadFilter(); fl.type = tipo; fl.frequency.value = f;
    const g = ctx.createGain(); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(fl).connect(g).connect(this.gMusica); s.start(t, Math.random()); s.stop(t + dur + 0.02);
  }

  programar() {
    // la melodía generada suena solo si la música grabada no está disponible
    if (!this.ctx || !this.tema || !this.musicaOn || !this.sinArchivos) { if (this.ctx) this.siguiente = this.ctx.currentTime + 0.1; return; }
    const T = TEMAS[this.tema];
    const dt16 = 60 / T.bpm / 4;
    while (this.siguiente < this.ctx.currentTime + 0.15) {
      const t = this.siguiente, p = this.paso;
      const compas = Math.floor(p / 16) % T.acordes.length, s = p % 16;
      const [raiz, tipo] = T.acordes[compas];
      const tri = tipo === 'm' ? [0, 3, 7] : [0, 4, 7];
      // batería
      if (T.bombo[s]) this.bombo(t, T.bombo[s]);
      if (T.caja[s]) this.ruidoCorto(t, 'highpass', 1200, 0.16, 0.35 * T.caja[s]);
      if (T.hat[s]) this.ruidoCorto(t, 'highpass', 7000, 0.04, 0.12 * T.hat[s]);
      // bajo
      if (T.bajo[s] !== null) this.nota(this.gMusica, 'sawtooth', midi(raiz + T.bajo[s]), t, dt16 * 1.8, 0.22, 600);
      // arpegio
      if (s % T.arpCada === 0) {
        const k = (s / T.arpCada) % 4;
        const n = raiz + 24 + [tri[0], tri[1], tri[2], 12][k];
        this.nota(this.gMusica, 'square', midi(n), t, dt16 * 1.5, 0.045, 2500);
      }
      // colchón
      if (s === 0) tri.forEach(iv => this.nota(this.gMusica, 'triangle', midi(raiz + 12 + iv), t, dt16 * 15, 0.05));
      // melodía (cada dos vueltas del ciclo)
      const ciclo = Math.floor(p / (16 * T.acordes.length));
      if (T.melodia && ciclo % 2 === 1 && s % 2 === 0) {
        const m = T.melodia[compas % T.melodia.length][s / 2];
        if (m) this.nota(this.gMusica, 'square', midi(m), t, dt16 * 2.6, 0.07, 3200);
      }
      this.paso++;
      this.siguiente += dt16;
    }
  }
}

const TEMAS = {
  carrera: {
    bpm: 136,
    acordes: [[45, 'm'], [41, 'M'], [48, 'M'], [43, 'M']],          // Am F C G
    bombo: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0.6, 0],
    caja: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0.4],
    hat: [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1],
    bajo: [0, null, 12, 0, null, 0, 12, null, 0, null, 12, 0, null, 0, 7, 12],
    arpCada: 1,
    melodia: [
      [76, 0, 81, 0, 79, 76, 74, 0], [72, 0, 74, 76, 0, 0, 72, 69],
      [67, 0, 72, 0, 76, 0, 79, 76], [74, 0, 71, 0, 67, 0, 74, 0],
    ],
  },
  menu: {
    bpm: 100,
    acordes: [[38, 'm'], [46, 'M'], [41, 'M'], [48, 'M']],          // Dm Bb F C
    bombo: [0.7, 0, 0, 0, 0, 0, 0, 0, 0.7, 0, 0, 0, 0, 0, 0, 0],
    caja: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    hat: [0, 0, 0.6, 0, 0, 0, 0.6, 0, 0, 0, 0.6, 0, 0, 0, 0.6, 0],
    bajo: [0, null, null, null, null, null, 0, null, 12, null, null, null, 7, null, null, null],
    arpCada: 2,
    melodia: null,
  },
};
