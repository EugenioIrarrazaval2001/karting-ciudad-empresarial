// Rivales de la CPU. Siguen una trayectoria propia (línea central desplazada
// lateralmente) con un perfil de velocidad calculado con los mismos límites
// físicos del kart (agarre lateral, motor, frenos), escalados por su "habilidad".
import { KART, traccion, rpmDeVelocidad } from './fisica.js';

const G = 9.81;
const VMAX = 60 / 3.6;

// aceleración disponible del motor a velocidad v (m/s) en una curva de curvatura k:
// mismo motor GX270 que el jugador, menos rodadura, aire y el arrastre del eje rígido.
export function acelMotor(v, hab = 1, k = 0) {
  const P = KART;
  let F = traccion(v, 1).F * (0.9 + 0.1 * hab);
  F -= 0.5 * P.rho * P.CdA * v * v + P.Crr * P.masa * G;
  F -= 260 * Math.min(1, Math.abs(k) * 2.5);           // eje rígido en horquillas
  return F / (P.masa + P.masaRot);
}

// perfil de velocidad sobre una trayectoria cerrada (x[], y[], ds), con agarre mu·g·hab
export function perfilVelocidad(k, ds, hab = 1, frenG = 0.62) {
  const n = k.length, vmax = VMAX * Math.min(1, 0.94 + 0.06 * hab);
  const aLat = KART.mu * 0.80 * G * hab;
  const v = new Float32Array(n);
  for (let i = 0; i < n; i++) v[i] = Math.min(vmax, Math.sqrt(aLat / Math.max(Math.abs(k[i]), 1e-4)));
  for (let pasada = 0; pasada < 3; pasada++) {
    for (let j = 0; j < 2 * n; j++) {
      const a = j % n, b = (j + 1) % n;
      v[b] = Math.min(v[b], Math.sqrt(v[a] * v[a] + 2 * Math.max(0.2, acelMotor(v[a], hab, k[a])) * ds));
    }
    for (let j = 2 * n; j > 0; j--) {
      const a = j % n, b = (j - 1 + n) % n;
      v[b] = Math.min(v[b], Math.sqrt(v[a] * v[a] + 2 * frenG * G * hab * ds));
    }
  }
  return v;
}

function suavizar(arr, w) {
  const n = arr.length, out = new Float32Array(n);
  let acc = 0;
  for (let i = -w; i <= w; i++) acc += arr[(i + n) % n];
  for (let i = 0; i < n; i++) {
    out[i] = acc / (2 * w + 1);
    acc += arr[(i + w + 1) % n] - arr[(i - w + n) % n];
  }
  return out;
}

export class Bot {
  constructor(pista, idx, habilidad) {
    this.pista = pista;
    this.id = 'bot' + idx;
    this.nombre = `Bot ${idx + 1}`;
    // cada bot varía al azar ±6 % alrededor de la dificultad elegida (antes ±3 %: el doble de dispersión)
    this.hab = habilidad * (0.94 + Math.random() * 0.12);
    const P = pista, n = P.n;
    // carril propio: desplazamiento lateral suave, limitado por el ancho y el radio local
    const base = [-0.9, 0.9, -0.3, 0.4, -1.2, 1.2, 0][idx % 7];
    const fase = Math.random() * 6.28;
    const off = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const R = 1 / Math.max(Math.abs(P.k[i]), 1e-3);
      let o = base + 0.5 * Math.sin(P.s[i] / 37 + fase);
      const lim = Math.min(1.6, R * 0.35);
      o = Math.max(-lim, Math.min(lim, o));
      o = Math.max(-(P.aDer[i] - 1.1), Math.min(P.aIzq[i] - 1.1, o));
      off[i] = o;
    }
    this.off = suavizar(suavizar(off, 12), 8);
    this.px = new Float32Array(n); this.py = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      this.px[i] = P.cx[i] - P.ty[i] * this.off[i];
      this.py[i] = P.cy[i] + P.tx[i] * this.off[i];
    }
    // curvatura y perfil propios
    const k = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = (i - 3 + n) % n, b = (i + 3) % n;
      const ax = this.px[i] - this.px[a], ay = this.py[i] - this.py[a];
      const bx = this.px[b] - this.px[i], by = this.py[b] - this.py[i];
      const h1 = Math.atan2(ay, ax), h2 = Math.atan2(by, bx);
      let dh = h2 - h1; while (dh > Math.PI) dh -= 6.2832; while (dh < -Math.PI) dh += 6.2832;
      k[i] = dh / (Math.hypot(ax, ay) + Math.hypot(bx, by) + 1e-6) * 2;
    }
    this.k = suavizar(k, 2);
    this.perfil = perfilVelocidad(this.k, P.ds, this.hab);
    this.v = 0; this.s = 0; this.delta = 0; this.giroRuedas = 0; this.rpm = 1800;
    this.ay = 0; this.ax = 0;
    this.lento = 0;
  }

  // s = progreso (puede ser negativo en la grilla), lat = posición lateral deseada al partir
  colocar(s, lat = null) {
    this.s = s; this.s0 = s; this.v = 0; this.offIni = 0;
    const P = this.pista;
    const f = (((s % P.L) + P.L) % P.L) / P.ds;
    const i = Math.floor(f) % P.n;
    if (lat !== null) this.offIni = lat - this.off[i];
    this.actualizarPose();
  }

  actualizarPose() {
    const P = this.pista, n = P.n;
    const f = (((this.s % P.L) + P.L) % P.L) / P.ds;
    const i = Math.floor(f) % n, j = (i + 1) % n, a = f - Math.floor(f);
    // transición suave desde la posición de grilla a su carril
    const ex = this.offIni * Math.max(0, 1 - (this.s - this.s0) / 35);
    const nx = -P.ty[i], ny = P.tx[i];
    this.x = this.px[i] + (this.px[j] - this.px[i]) * a + nx * ex;
    this.y = this.py[i] + (this.py[j] - this.py[i]) * a + ny * ex;
    const i2 = (i + 2) % n;
    this.psi = Math.atan2(this.py[i2] - this.py[i], this.px[i2] - this.px[i]);
    this.idx = i;
    this.delta = Math.atan(1.05 * this.k[i]);
  }

  // obstaculos: [{x,y,v,ref}] todos los karts (incluido el jugador); se ignora el propio (ref === this)
  paso(dt, obstaculos) {
    const P = this.pista, n = P.n;
    const i = this.idx ?? 0;
    let objetivo = this.perfil[(i + 2) % n];
    // no atravesar al de adelante: si hay alguien muy cerca adelante en mi carril, igualo su ritmo
    const hx = Math.cos(this.psi), hy = Math.sin(this.psi);
    const libre = objetivo;
    // si lleva rato bloqueado detrás de alguien detenido (un kart chocado), sigue de largo un momento
    if (this.pasarT > 0) this.pasarT -= dt;
    else {
      for (const o of obstaculos) {
        if (o.ref === this) continue;
        const dx = o.x - this.x, dy = o.y - this.y;
        const adel = dx * hx + dy * hy, lat = Math.abs(-dx * hy + dy * hx);
        if (adel > 0 && adel < 3.2 && lat < 1.3) objetivo = Math.min(objetivo, Math.max(0, (o.v ?? 0) - 0.3 + (adel - 2) * 0.8));
      }
    }
    const bloqueado = objetivo < libre - 0.5 && this.v < 1.0;
    this.bloqueoT = bloqueado ? (this.bloqueoT || 0) + dt : Math.max(0, (this.bloqueoT || 0) - dt);
    if (this.bloqueoT > 1.5) { this.bloqueoT = 0; this.pasarT = 2.5; }
    if (this.lento > 0) { this.lento -= dt; objetivo *= 0.6; }
    const v0 = this.v;
    if (this.v < objetivo) this.v = Math.min(objetivo, this.v + acelMotor(this.v, this.hab, this.k[i]) * dt);
    else this.v = Math.max(objetivo, this.v - 0.65 * G * dt);
    this.ax = (this.v - v0) / dt;
    this.ay = this.v * this.v * this.k[i];
    this.s += this.v * dt;
    this.actualizarPose();
    this.giroRuedas += this.v * dt / 0.135;
    const rpmObj = this.ax > 0.2 ? Math.max(rpmDeVelocidad(this.v), KART.rpmAcople + 150) : Math.max(KART.rpmRalenti, rpmDeVelocidad(this.v));
    this.rpm += (rpmObj - this.rpm) * Math.min(1, dt * 6);
  }
}
