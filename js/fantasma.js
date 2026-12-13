// Fantasma de tu mejor vuelta (se guarda en este navegador, por nombre de piloto).
// Sirve para ver dónde ganas o pierdes tiempo: el HUD muestra la diferencia en vivo.

const CLAVE = (nombre) => 'kh_fantasma_' + (nombre || 'anon').toLowerCase();

export class Fantasma {
  constructor(nombre) {
    this.nombre = nombre;
    this.mejor = null;          // { tiempo, m: [[t, prog, x, y, psi], ...] }
    try { this.mejor = JSON.parse(localStorage.getItem(CLAVE(nombre)) || 'null'); } catch { this.mejor = null; }
    this.grab = [];
    this.tUlt = -1;
  }

  nuevaVuelta() { this.grab = []; this.tUlt = -1; }

  grabar(tVuelta, prog, x, y, psi) {
    if (tVuelta - this.tUlt < 0.1) return;
    this.tUlt = tVuelta;
    this.grab.push([+tVuelta.toFixed(3), +prog.toFixed(2), +x.toFixed(2), +y.toFixed(2), +psi.toFixed(3)]);
  }

  // al completar una vuelta: guarda si es la mejor. Devuelve true si mejoró.
  cerrarVuelta(tiempo) {
    let mejoro = false;
    if (this.grab.length > 20 && (!this.mejor || tiempo < this.mejor.tiempo)) {
      this.mejor = { tiempo, m: this.grab };
      try { localStorage.setItem(CLAVE(this.nombre), JSON.stringify(this.mejor)); } catch { /* sin espacio */ }
      mejoro = true;
    }
    this.nuevaVuelta();
    return mejoro;
  }

  // posición del fantasma en el instante t de la vuelta
  pose(t) {
    const m = this.mejor?.m; if (!m || !m.length) return null;
    if (t >= m[m.length - 1][0]) return null;
    let lo = 0, hi = m.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (m[mid][0] <= t) lo = mid; else hi = mid; }
    const a = m[lo], b = m[hi], f = Math.max(0, Math.min(1, (t - a[0]) / ((b[0] - a[0]) || 1)));
    let dp = b[4] - a[4]; if (dp > Math.PI) dp -= 2 * Math.PI; if (dp < -Math.PI) dp += 2 * Math.PI;
    return { x: a[2] + (b[2] - a[2]) * f, y: a[3] + (b[3] - a[3]) * f, psi: a[4] + dp * f };
  }

  // tiempo que el fantasma tardó en llegar al progreso p de la vuelta
  tiempoEn(p) {
    const m = this.mejor?.m; if (!m || m.length < 2 || p < m[0][1]) return null;
    let lo = 0, hi = m.length - 1;
    if (p >= m[hi][1]) return null;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (m[mid][1] <= p) lo = mid; else hi = mid; }
    const a = m[lo], b = m[hi], f = (p - a[1]) / ((b[1] - a[1]) || 1);
    return a[0] + (b[0] - a[0]) * f;
  }
}
