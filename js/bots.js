// Rivales de la CPU ("bots").
//
// Cada bot avanza a lo largo de la pista (s = distancia por la línea central) y se mueve
// lateralmente (lat = metros a la izquierda de la línea central). Eso le permite:
//   1. tener su propia trazada en cada curva (abrir, cerrar al vértice, abrir),
//   2. adelantar por dentro o por fuera cuando alcanza a alguien más lento,
//   3. equivocarse (irse ancho, hacer un trompo),
//   4. recibir golpes (lo desplazan y le quitan velocidad),
//   5. tener personalidad: ritmo, regularidad, agresividad y reacción en la partida,
//   6. variar su ritmo de una vuelta a otra.
// La velocidad sale de los mismos límites físicos del kart (agarre, motor, frenos).
import { KART, traccion, rpmDeVelocidad } from './fisica.js';

const G = 9.81;
const VMAX = 60 / 3.6;

// Dispersión de habilidad entre el mejor y el peor bot de la grilla. Es FIJA: la dificultad
// elegida mueve el promedio, no cuánto se diferencian entre ellos.
export const DISPERSION_HAB = 0.13;
const ANCHO_PASO = 1.75;       // m de separación lateral al adelantar (ancho de kart + margen)
const MARGEN_MURO = 0.95;      // m mínimos entre el centro del bot y un muro

const rnd = (a, b) => a + Math.random() * (b - a);
const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 0.5;   // ~N(0,1)
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Personalidades para una grilla de n bots. La habilidad se reparte pareja entre -1 y +1
// (siempre hay buenos y malos) y se baraja; el resto de los rasgos es al azar.
export function personalidades(n) {
  const us = Array.from({ length: n }, (_, j) => (n > 1 ? (j / (n - 1)) * 2 - 1 : 0) + rnd(-0.08, 0.08));
  for (let i = us.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [us[i], us[j]] = [us[j], us[i]]; }
  return us.map(u => {
    const regular = clamp(0.5 + 0.35 * u + rnd(-0.2, 0.2), 0.05, 0.95);   // los buenos suelen ser más regulares
    return {
      dHab: clamp(u, -1, 1) * DISPERSION_HAB,
      regular,                                   // 0 = errático, 1 = un reloj
      agres: Math.random(),                      // 0 = espera la recta, 1 = se tira en cualquier hueco
      reaccion: 0.15 + rnd(0, 0.45) + (1 - regular) * 0.35,   // s que tarda en partir
    };
  });
}

// aceleración disponible del motor a velocidad v (m/s) en una curva de curvatura k:
// mismo motor GX270 que el jugador, menos rodadura, aire y el arrastre del eje rígido.
export function acelMotor(v, hab = 1, k = 0) {
  const P = KART;
  let F = traccion(v, 1).F * (0.9 + 0.1 * hab);
  F -= 0.5 * P.rho * P.CdA * v * v + P.Crr * P.masa * G;
  F -= 260 * Math.min(1, Math.abs(k) * 2.5);           // eje rígido en horquillas
  return F / (P.masa + P.masaRot);
}

// perfil de velocidad sobre una trayectoria cerrada (curvatura k[], paso ds), con agarre mu·g·hab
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
  constructor(pista, idx, habilidad, pers = null) {
    this.pista = pista;
    this.id = 'bot' + idx;
    this.nombre = `Bot ${idx + 1}`;
    pers = pers || personalidades(1)[0];
    this.hab = habilidad + pers.dHab;
    this.regular = pers.regular; this.agres = pers.agres; this.reaccion = pers.reaccion;
    const u = pers.dHab / DISPERSION_HAB;               // -1 (el peor) .. +1 (el mejor)
    const P = pista, n = P.n;

    // ---- 1. trazada propia ----
    // Curvatura normalizada: "narrow" marca el vértice, "wide" la zona alrededor. Su diferencia
    // pone al bot por dentro en el vértice y por fuera antes y después de la curva.
    const kn = new Float32Array(n);
    for (let i = 0; i < n; i++) kn[i] = clamp(P.k[i] * 6, -1, 1);
    const fino = suavizar(kn, 6), ancho = suavizar(kn, 40);
    const amplitud = 1.2 + 0.9 * (u + 1) / 2 + rnd(-0.2, 0.2);        // los buenos usan más pista
    const desfase = Math.round((1 - this.regular) * rnd(-10, 6));     // los malos giran antes o después
    const linea = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const j = ((i + desfase) % n + n) % n;
      let o = amplitud / 0.55 * (fino[j] - 1.3 * ancho[j]);
      o = clamp(o, -(P.aDer[i] - 1.2), P.aIzq[i] - 1.2);
      linea[i] = clamp(o, -3.2, 3.2);
    }
    this.linea = suavizar(linea, 5);
    // nunca más cerca de un muro que el margen
    for (let i = 0; i < n; i++) this.linea[i] = this.latSeguro(i, this.linea[i]);
    this.linea = suavizar(this.linea, 3);

    // curvatura y perfil de velocidad de la trazada propia
    const px = new Float32Array(n), py = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      px[i] = P.cx[i] - P.ty[i] * this.linea[i];
      py[i] = P.cy[i] + P.tx[i] * this.linea[i];
    }
    const k = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = (i - 3 + n) % n, b = (i + 3) % n;
      const ax = px[i] - px[a], ay = py[i] - py[a];
      const bx = px[b] - px[i], by = py[b] - py[i];
      let dh = Math.atan2(by, bx) - Math.atan2(ay, ax);
      while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
      k[i] = dh / (Math.hypot(ax, ay) + Math.hypot(bx, by) + 1e-6) * 2;
    }
    this.k = suavizar(k, 2);
    this.perfil = perfilVelocidad(this.k, P.ds, this.hab);

    this.v = 0; this.s = 0; this.lat = 0; this.delta = 0; this.giroRuedas = 0; this.rpm = 1800;
    this.ay = 0; this.ax = 0; this.x = 0; this.y = 0; this.psi = 0; this.rumbo = 0; this.idx = 0;
    this.latAnt = 0; this.latVel = 0;
    this.desvio = 0; this.desvioObj = 0;        // separación de su trazada (para adelantar)
    this.pasoLado = 0; this.pasoT = 0;          // lado por el que está adelantando y cuánto le queda
    this.empujeLat = 0;                         // desplazamiento por golpes
    this.err = null;                            // error en curso: { tipo, t, dur, lat, giro }
    this.enCurva = false;
    this.ritmo = 1; this.vuelta = -99;
    this.tVida = 0; this.golpeT = 0;
    this.bloqueoT = 0; this.pasarT = 0;
  }

  // reduce |lat| hasta quedar a más de MARGEN_MURO del muro en el punto i de la línea central
  latSeguro(i, lat) {
    const P = this.pista;
    for (let k = 0; k < 8; k++) {
      const x = P.cx[i] - P.ty[i] * lat, y = P.cy[i] + P.tx[i] * lat;
      if (P.sdf(x, y) >= MARGEN_MURO) break;
      lat *= 0.8;
    }
    return lat;
  }

  // s = progreso (puede ser negativo en la grilla), lat = posición lateral al partir
  colocar(s, lat = null) {
    const P = this.pista;
    this.s = s; this.s0 = s; this.v = 0;
    const i = Math.floor((((s % P.L) + P.L) % P.L) / P.ds) % P.n;
    this.idx = i;
    this.lat = lat === null ? this.linea[i] : lat;
    this.latPartida = lat === null ? undefined : lat;
    this.desvio = this.lat - this.linea[i]; this.desvioObj = 0;
    this.psi = Math.atan2(P.ty[i], P.tx[i]);
    this.err = null; this.empujeLat = 0; this.tVida = 0;
    this.actualizarPose(0);
  }

  actualizarPose(dt) {
    const P = this.pista, n = P.n;
    const f = (((this.s % P.L) + P.L) % P.L) / P.ds;
    const i = Math.floor(f) % n, j = (i + 1) % n, a = f - Math.floor(f);
    const cx = P.cx[i] + (P.cx[j] - P.cx[i]) * a, cy = P.cy[i] + (P.cy[j] - P.cy[i]) * a;
    let tx = P.tx[i] + (P.tx[j] - P.tx[i]) * a, ty = P.ty[i] + (P.ty[j] - P.ty[i]) * a;
    const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
    const x = cx - ty * this.lat, y = cy + tx * this.lat;
    // rumbo = dirección del movimiento: la tangente de la pista más la deriva lateral.
    // Se calcula con la tangente (que cambia en forma continua) y NO midiendo el desplazamiento
    // entre un paso y el siguiente: la pista está guardada como tramos rectos cortos, y medido así
    // el rumbo daba un saltito en cada unión de tramos (el kart se veía temblar).
    if (dt > 0) {
      const vl = (this.lat - this.latAnt) / dt;
      this.latVel += (vl - this.latVel) * Math.min(1, dt * 10);
      if (this.v > 0.4) {
        let d = Math.atan2(ty, tx) + Math.atan2(this.latVel, Math.max(this.v, 2)) - this.rumbo;
        while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
        this.rumbo += d * Math.min(1, dt * 18);
      }
    } else { this.rumbo = Math.atan2(ty, tx); this.latVel = 0; }
    this.latAnt = this.lat;
    this.x = x; this.y = y; this.idx = i;
    this.psi = this.rumbo + (this.err?.giro || 0);
    // giro de las ruedas delanteras: suavizado (la curvatura también viene por tramos)
    const dObj = Math.atan(1.05 * (this.k[i] + (this.k[j] - this.k[i]) * a));
    this.delta = dt > 0 ? this.delta + (dObj - this.delta) * Math.min(1, dt * 14) : dObj;
  }

  // El jugador lo chocó desde (fx, fy): lo desplaza hacia el otro lado, pierde velocidad
  // y, si es poco regular, puede perder el control.
  // ladoFijo (+1 izquierda, −1 derecha): hacia dónde se desplaza, cuando el choque lo avisa otro
  // computador (multijugador) que ya calculó el lado con lo que veía en su pantalla.
  golpe(fx, fy, fuerza = 0.6, ladoFijo = 0) {
    if (this.golpeT > 0) return;
    this.golpeT = 0.4;
    const nx = -Math.sin(this.rumbo), ny = Math.cos(this.rumbo);             // izquierda del bot
    const lado = ladoFijo || (((this.x - fx) * nx + (this.y - fy) * ny) >= 0 ? 1 : -1);
    const f = clamp(fuerza, 0.3, 1.5);
    this.empujeLat += lado * 0.8 * f;
    this.v *= 1 - 0.14 * f;
    if (!this.err && Math.random() < (0.05 + 0.3 * (1 - this.regular)) * f) this.equivocarse(lado, f > 1.1);
  }

  equivocarse(ladoFuera, grave = false) {
    if (grave || Math.random() < 0.15) {
      // trompo: gira sobre sí mismo, queda detenido un momento
      this.err = { tipo: 'trompo', t: 0, dur: 1.1 + rnd(0.7, 1.6), lat: ladoFuera * rnd(0.4, 1.0), giro: 0, sentido: Math.random() < 0.5 ? 1 : -1 };
    } else {
      // se pasa de frenada: se va ancho hacia afuera y pierde velocidad
      this.err = { tipo: 'ancho', t: 0, dur: rnd(1.2, 2.4), lat: ladoFuera * rnd(1.2, 2.4), giro: 0 };
    }
  }

  // obstaculos: [{x,y,v,ref}] todos los karts (incluido el jugador); se ignora el propio
  paso(dt, obstaculos) {
    const P = this.pista, n = P.n, i = this.idx;
    this.tVida += dt;
    if (this.golpeT > 0) this.golpeT -= dt;

    // ---- 6. ritmo de esta vuelta ----
    const vuelta = Math.floor(this.s / P.L);
    if (vuelta !== this.vuelta) { this.vuelta = vuelta; this.ritmo = 1 + gauss() * (0.006 + 0.022 * (1 - this.regular)); }

    let objetivo = this.perfil[(i + 2) % n] * this.ritmo;
    const libre = objetivo;
    if (this.tVida < this.reaccion) objetivo = 0;             // reacción en la partida

    // ---- 3. errores: al entrar a cada curva puede equivocarse ----
    const kAd = P.k[(i + 10) % n];                             // curvatura 5 m más adelante
    const enCurva = Math.abs(kAd) > 0.1;
    if (enCurva && !this.enCurva && !this.err && this.v > 5) {
      if (Math.random() < 0.01 + 0.065 * Math.pow(1 - this.regular, 1.5)) this.equivocarse(kAd > 0 ? -1 : 1);
    }
    this.enCurva = enCurva;
    let errLat = 0;
    if (this.err) {
      const e = this.err; e.t += dt;
      const fase = e.t / e.dur;
      if (e.tipo === 'trompo') {
        const tGiro = 1.1;
        e.giro = e.sentido * 2 * Math.PI * Math.min(1, e.t / tGiro) * (1 - 0.0);
        if (e.t >= tGiro) e.giro = 0;                          // dio la vuelta completa
        objetivo = 0;
        errLat = e.lat * Math.min(1, e.t / 0.6);
      } else {
        objetivo *= 0.68;
        errLat = e.lat * Math.sin(Math.PI * Math.min(1, fase));   // sale y vuelve
      }
      if (fase >= 1) { if (e.tipo === 'trompo') this.desvio += e.lat; this.err = null; }
    }

    // ---- 2. tráfico: adelantar o seguir ----
    const hx = Math.cos(this.rumbo), hy = Math.sin(this.rumbo);
    const limIzq = Math.min(4, P.aIzq[i] - 1.1), limDer = -Math.min(4, P.aDer[i] - 1.1);
    let bloqueador = null, dBloq = 1e9, latBloq = 0, tope = Infinity;
    let cotaIzq = Infinity, cotaDer = -Infinity;               // límites laterales por karts que van al lado
    if (this.pasarT > 0) this.pasarT -= dt;                    // atascado mucho rato: pasa "a través"
    else {
      const vista = 3.5 + this.v * 0.55;
      for (const o of obstaculos) {
        if (o.ref === this) continue;
        const dx = o.x - this.x, dy = o.y - this.y;
        if (dx * dx + dy * dy > 400) continue;
        const adel = dx * hx + dy * hy, latRel = -dx * hy + dy * hx;      // + = a mi izquierda
        const ov = o.v ?? 0;
        // al lado (se traslapan a lo largo): no puede acercarse a menos de un ancho de kart.
        // Es un límite duro: así los karts no se atraviesan ni aplastan al jugador contra el muro.
        if (Math.abs(adel) < 2.2 && Math.abs(latRel) < 3) {
          if (latRel >= 0) cotaIzq = Math.min(cotaIzq, this.lat + latRel - 1.5);
          else cotaDer = Math.max(cotaDer, this.lat + latRel + 1.5);
          // si además se están tocando y él va (aunque sea un poco) adelante, cedo
          if (adel > 0.2 && Math.abs(latRel) < 1.35) tope = Math.min(tope, Math.max(0, ov * 0.92));
        }
        // justo adelante y en mi carril: no embestirlo
        if (adel > 0 && adel < 3.2 && Math.abs(latRel) < 1.35) tope = Math.min(tope, Math.max(0, ov - 0.3 + (adel - 2.2) * 0.9));
        // 4. contacto entre karts: el de atrás pierde velocidad
        if (adel > 0 && dx * dx + dy * dy < 1.4 * 1.4 && this.golpeT <= 0) {
          this.golpeT = 0.5; this.v = Math.min(this.v, ov) * 0.92;
        }
        // candidato a adelantar: más lento que lo que yo podría ir
        if (adel > 0.5 && adel < vista && Math.abs(latRel) < 1.6 && ov < libre - 0.4 && adel < dBloq) {
          bloqueador = o; dBloq = adel; latBloq = latRel;
        }
      }
    }
    if (this.pasoEspera > 0) this.pasoEspera -= dt;
    if (bloqueador) {
      const detenido = (bloqueador.v ?? 0) < 1.5;               // kart parado (trompo, choque): hay que esquivarlo
      if (!this.pasoLado && (detenido || !(this.pasoEspera > 0))) {
        // en curvas cerradas solo se tiran los agresivos
        const umbral = Math.abs(P.k[i]) > 0.12 ? 0.62 : 0.12;
        if (detenido || this.agres > umbral) {
          const latOtro = this.lat + latBloq;
          let pref = Math.abs(latBloq) < 0.3 ? ((limIzq - latOtro) > (latOtro - limDer) ? 1 : -1) : (latBloq > 0 ? -1 : 1);
          for (const lado of [pref, -pref]) {
            const destino = latOtro + lado * ANCHO_PASO;
            if (destino <= limIzq && destino >= limDer) { this.pasoLado = lado; break; }
          }
        }
      }
      if (this.pasoLado) {
        this.pasoT = 1.3;
        this.pasoDur = (this.pasoDur || 0) + dt;
        this.desvioObj = this.lat + latBloq + this.pasoLado * ANCHO_PASO - this.linea[i];
        // lleva mucho rato al lado sin lograr pasar: desiste y vuelve a su trazada por un rato
        if (this.pasoDur > 6) { this.pasoLado = 0; this.pasoDur = 0; this.pasoEspera = 5; this.desvioObj = 0; }
      }
    } else if (this.pasoLado) {
      this.pasoT -= dt;
      if (this.pasoT <= 0) { this.pasoLado = 0; this.pasoDur = 0; this.desvioObj = 0; }
    } else if (this.tVida < 5 && this.latPartida !== undefined) {
      // recién largados: cada uno mantiene su fila de la grilla, no se tiran todos a la misma línea
      this.desvioObj = this.latPartida - this.linea[i];
    } else this.desvioObj = 0;
    objetivo = Math.min(objetivo, tope);

    // ---- movimiento lateral ----
    const velLat = 0.6 + 1.9 * Math.min(1, this.v / 7);                    // m/s
    const dd = this.desvioObj - this.desvio;
    this.desvio += clamp(dd, -velLat * dt, velLat * dt);
    this.empujeLat *= Math.exp(-dt / 0.7);
    let lat = this.linea[i] + this.desvio + errLat + this.empujeLat;
    // karts al lado: límite duro (si quedo apretado entre dos, me quedo al medio y freno)
    if (cotaDer > cotaIzq) { lat = (cotaDer + cotaIzq) / 2; objetivo *= 0.85; }
    else lat = clamp(lat, cotaDer, cotaIzq);
    lat = clamp(lat, limDer, limIzq);
    lat = this.latSeguro(i, lat);
    this.lat += clamp(lat - this.lat, -3.5 * dt, 3.5 * dt);
    this.desvio = clamp(this.lat - this.linea[i] - errLat - this.empujeLat, limDer - this.linea[i], limIzq - this.linea[i]);

    // fuera de su trazada en plena curva no puede ir tan rápido
    const fuera = Math.abs(this.lat - this.linea[i]);
    objetivo *= 1 - Math.min(0.18, 0.05 * fuera * Math.min(1, Math.abs(P.k[i]) * 8));

    // ---- atasco: si lleva rato detenido detrás de alguien, sigue de largo un momento ----
    const bloqueado = objetivo < libre - 0.5 && this.v < 1.0 && !this.err && this.tVida > this.reaccion + 1;
    this.bloqueoT = bloqueado ? this.bloqueoT + dt : Math.max(0, this.bloqueoT - dt);
    if (this.bloqueoT > 1.0) { this.bloqueoT = 0; this.pasarT = 2.5; this.pasoLado = 0; }

    // ---- velocidad ----
    const v0 = this.v;
    if (this.v < objetivo) this.v = Math.min(objetivo, this.v + acelMotor(this.v, this.hab, this.k[i]) * dt);
    else this.v = Math.max(objetivo, this.v - (this.err?.tipo === 'trompo' ? 1.0 : 0.65) * G * dt);
    // aceleraciones para la animación (inclinación de la carrocería): suavizadas, porque la
    // velocidad objetivo cambia a saltos y sin esto la carrocería cabeceaba en cada cuadro
    this.ax += ((this.v - v0) / dt - this.ax) * Math.min(1, dt * 7);
    this.ay += (this.v * this.v * this.k[i] - this.ay) * Math.min(1, dt * 9);
    // por dentro de la curva el camino es más corto: avanza más por la línea central
    this.s += this.v * dt / clamp(1 - this.lat * P.k[i], 0.6, 1.6);
    this.actualizarPose(dt);
    // red de seguridad: si aun así quedó muy cerca de un muro, vuelve hacia el centro
    if (P.sdf(this.x, this.y) < 0.85) { this.lat *= 1 - Math.min(1, dt * 6); this.empujeLat *= 0.9; }
    this.giroRuedas += this.v * dt / 0.14;
    const rpmObj = this.ax > 0.2 ? Math.max(rpmDeVelocidad(this.v), KART.rpmAcople + 150) : Math.max(KART.rpmRalenti, rpmDeVelocidad(this.v));
    this.rpm += (rpmObj - this.rpm) * Math.min(1, dt * 6);
  }
}
