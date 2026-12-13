// Cronometraje y progreso. El progreso es la distancia recorrida a lo largo de la
// línea central desde la línea de meta (negativo en la grilla). La vuelta k se
// completa al pasar progreso = k·L. Los tiempos se interpolan al instante exacto
// del cruce (precisión de milisegundos aunque el cuadro dure 16 ms).

export class Cronometro {
  constructor(L, N) { this.L = L; this.N = N; }

  iniciar(prog0) {
    this.prog = prog0;
    this.vueltas = [];          // segundos
    this.tIniVuelta = 0;
    this.terminado = false;
    this.total = 0;
    this.mejor = Infinity;
  }

  get completas() { return this.vueltas.length; }
  get vueltaActual() { return Math.min(this.N, this.vueltas.length + 1); }
  // progreso dentro de la vuelta actual (m)
  get progVuelta() { return this.prog - this.vueltas.length * this.L; }

  // avanza el progreso en dProg entre tPrev y t; devuelve eventos
  avanzar(dProg, tPrev, t) {
    const ev = [];
    if (this.terminado) return ev;
    const p0 = this.prog, p1 = p0 + dProg;
    this.prog = p1;
    const meta = (this.vueltas.length + 1) * this.L;
    if (p0 < meta && p1 >= meta) {
      const tc = tPrev + (t - tPrev) * (meta - p0) / (p1 - p0);
      const tv = tc - this.tIniVuelta;
      this.vueltas.push(tv);
      this.tIniVuelta = tc;
      const esMejor = tv < this.mejor;
      if (esMejor) this.mejor = tv;
      ev.push({ tipo: 'vuelta', n: this.vueltas.length, tiempo: tv, esMejor });
      if (this.vueltas.length >= this.N) {
        this.terminado = true;
        this.total = tc;
        ev.push({ tipo: 'fin', total: tc });
      }
    }
    return ev;
  }
}

export function fmt(t, signo = false) {
  if (!isFinite(t)) return '—';
  const neg = t < 0; t = Math.abs(t);
  const m = Math.floor(t / 60), s = t - m * 60;
  const txt = (m > 0 ? m + ':' + (s < 10 ? '0' : '') : '') + s.toFixed(3);
  return (neg ? '-' : (signo ? '+' : '')) + txt;
}
export const fmtMs = (ms) => fmt(ms / 1000);

// Diferencia de progreso entre dos proyecciones (0..L), envuelta a ±L/2
export function difS(s1, s0, L) {
  let d = s1 - s0;
  if (d > L / 2) d -= L; else if (d < -L / 2) d += L;
  return d;
}
