// Física del kart: modelo de bicicleta dinámico con neumáticos tipo Pacejka,
// círculo de fricción (frenar o acelerar resta agarre lateral), transferencia
// de carga longitudinal y lateral, eje trasero rígido (sin diferencial),
// motor Honda GX270 con curva de torque, embrague centrífugo, gobernador y
// freno motor, arrastre aerodinámico, rodadura y choques por impulso (SDF).
//
// Convención: rumbo psi medido desde el este (x) hacia el norte (y), en radianes.
// Velocidades en el marco del kart: u = hacia adelante, v = hacia la izquierda.
// Giro delta > 0 = volante a la izquierda.

export const KART = {
  masa: 165,          // kg: kart de arriendo ~95 kg + piloto ~70 kg
  masaRot: 10,        // kg equivalentes de inercia rotacional (ruedas, eje, volante del motor)
  Iz: 34,             // kg·m² momento de inercia de guiñada (kart ~95 kg de 1,85x1,3 m + piloto)
  a: 0.56,            // m: CG -> eje delantero
  b: 0.49,            // m: CG -> eje trasero  (batalla 1.05 m)
  trocha: 1.2,        // m: ancho entre ruedas traseras
  hCG: 0.24,          // m: altura del centro de gravedad (kart + piloto sentado)
  mu: 1.10,           // coeficiente de roce neumático duro / asfalto (misma superficie en toda la pista)
  muDesliz: 0.85,     // fracción del roce cuando la rueda patina o bloquea (bloquear frena menos)
  sensCarga: 0.35,    // sensibilidad a la carga del neumático (0 = lineal)
  Bf: 10, Br: 16, C: 1.25,      // forma Pacejka: peak ~17° adelante, ~11° atrás (subviraje de kart);
                                // C bajo = neumático duro de arriendo, pierde poco agarre al deslizar

  // --- motor Honda GX270 (ficha Honda: 19,1 N·m a 2500 rpm, 8,4 hp netos a 3600 rpm) ---
  torque: [[1500, 15.0], [2000, 17.6], [2500, 19.1], [3000, 18.6], [3600, 16.7], [3800, 15.0]],
  rpmRalenti: 1700,
  rpmEmbrague: 2000,  // el embrague centrífugo empieza a agarrar
  rpmAcople: 2600,    // embrague totalmente acoplado
  rpmGobernador: 3600,// el gobernador corta sobre estas rpm (=> ~60 km/h)
  radioRueda: 0.14,   // m, rueda trasera 11x7.10-5
  eficiencia: 0.90,   // cadena + rodamientos
  torqueFrenoMotor: 4.0, // N·m de compresión al soltar el acelerador (embrague acoplado)
  CdA: 0.75, rho: 1.2,
  Crr: 0.018,         // resistencia a la rodadura

  frenoMax: 1350,     // N de fuerza de frenado a fondo
  repartoFreno: 0.60, // fracción al eje trasero (kart de arriendo: freno principalmente trasero)

  deltaMax: 0.52,     // rad (~30°) giro máximo de ruedas
  tVolante: 0.25,     // s para llevar el volante de centro a tope
  tRetorno: 0.16,     // s para volver al centro al soltar
  ayudaMargen: 0.95,  // la ayuda de dirección apunta al 95 % del agarre disponible

  // eje trasero rígido: la rueda interior gira "de más" y la exterior "de menos" -> arrastre
  ejeK: 12,           // rigidez longitudinal del neumático (fuerza ~ tanh(ejeK·deslizamiento))
  ejeFactor: 0.30,    // fracción efectiva (flexión del chasis, neumático no saturado)
  ejeFlex: 1.5,       // amplifica la descarga de la rueda interior (el chasis la "levanta")

  vReversa: 2.2,      // m/s máx en reversa (ayuda: los karts reales no tienen)
  // forma de choque = dos círculos (adelante y atrás) de 0,70 m de radio: 2,06 x 1,40 m,
  // igual que el kart dibujado (kart de arriendo real: ~2,0 x 1,45 m). Sirve contra muros y karts.
  radioChoque: 0.70,
  offsetsChoque: [0.33, -0.33],
  restitucion: 0.18,  // muro de neumáticos: absorbe bastante
  roceMuro: 0.5,
};

const G = 9.81;
const P0 = KART;
// relación de transmisión: el gobernador (3600 rpm) coincide con 60 km/h
export const RELACION = (P0.rpmGobernador * 2 * Math.PI / 60) / ((60 / 3.6) / P0.radioRueda);

export function torqueMotor(rpm, P = KART) {
  const t = P.torque;
  if (rpm <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) {
    if (rpm <= t[i][0]) {
      const [r0, q0] = t[i - 1], [r1, q1] = t[i];
      return q0 + (q1 - q0) * (rpm - r0) / (r1 - r0);
    }
  }
  return t[t.length - 1][1];
}

// rpm del motor que corresponde a la velocidad de la rueda (embrague acoplado)
export const rpmDeVelocidad = (u, P = KART) => Math.abs(u) / P.radioRueda * RELACION * 60 / (2 * Math.PI);

// Fuerza de tracción en la rueda (N) con acelerador 0..1 a velocidad u.
// Devuelve también las rpm del motor (en un objeto reutilizado: no guardar la referencia).
const _trac = { F: 0, rpm: 0 };
export function traccion(u, acel, P = KART) {
  const rpmR = rpmDeVelocidad(u, P);
  let rpm, F = 0;
  const k = RELACION * P.eficiencia / P.radioRueda;
  if (acel > 0) {
    // embrague patinando: el motor sube a ~rpmAcople y entrega su torque
    rpm = Math.max(rpmR, P.rpmAcople + 150 * acel);
    let T = torqueMotor(rpm, P) * acel;
    if (rpm > P.rpmGobernador) T *= Math.max(0, 1 - (rpm - P.rpmGobernador) / 120);
    F = T * k;
  } else {
    rpm = Math.max(P.rpmRalenti, rpmR);
    // freno motor solo con el embrague acoplado
    if (rpmR > P.rpmEmbrague) {
      const acople = Math.min(1, (rpmR - P.rpmEmbrague) / (P.rpmAcople - P.rpmEmbrague));
      F = -P.torqueFrenoMotor * acople * k * Math.sign(u);
    }
  }
  _trac.F = F; _trac.rpm = rpm;
  return _trac;
}

// Giro máximo útil a velocidad v: el que usa el agarre disponible sin saturar
// las ruedas delanteras (lo que haría un buen piloto con las manos).
// usoLong (0..1): fracción del agarre que ya se está usando para frenar; el piloto
// "abre" el volante para no pasarse del círculo de fricción.
export function deltaAyuda(v, P = KART, usoLong = 0) {
  const L = P.a + P.b;
  const v2 = Math.max(v * v, 0.01);
  const alfaPico = Math.tan(Math.PI / (2 * P.C)) / P.Bf;
  const margen = P.ayudaMargen * Math.sqrt(Math.max(0.25, 1 - usoLong * usoLong));
  return Math.min(P.deltaMax, L * P.mu * G * margen / v2 + 0.5 * alfaPico * margen);
}

export class FisicaKart {
  constructor(pista, p = KART) {
    this.p = p;
    this.pista = pista;
    this.ayuda = true;          // ayuda de dirección (siempre activa: se juega con teclado)
    this.reset(0, 0, 0);
  }

  reset(x, y, psi) {
    this.x = x; this.y = y; this.psi = psi;
    this.u = 0; this.v = 0; this.r = 0;
    this.delta = 0; this.volante = 0; this.dmaxAyuda = undefined;
    this.ax = 0; this.ay = 0;
    this.deslizTras = 0; this.deslizDel = 0;
    this.bloqueo = 0;
    this.impacto = 0;           // energía del último choque (para sonido / cámara)
    this.tiempoDetenido = 0;
    this.reversa = false;
    this.rpm = this.p.rpmRalenti;
    this.ruedaLevantada = 0;    // 0..1, rueda trasera interior descargada (visual)
    this.giroRuedas = 0;        // ángulo acumulado de las ruedas (visual)
  }

  get velocidad() { return Math.hypot(this.u, this.v); }

  // entrada: { acel: 0..1, freno: 0..1, giro: -1..1 (+ = izquierda) }
  paso(dt, e) {
    const P = this.p, m = P.masa, L = P.a + P.b;
    const u = this.u, v = this.v, r = this.r;
    const au = Math.abs(u);

    // ---- volante: las manos tardan tVolante en llegar a tope ----
    const objetivoV = e.giro;
    const tasa = Math.abs(objetivoV) < Math.abs(this.volante) || Math.sign(objetivoV) !== Math.sign(this.volante)
      ? 1 / P.tRetorno : 1 / P.tVolante;
    const dv0 = objetivoV - this.volante;
    this.volante += Math.max(-tasa * dt, Math.min(tasa * dt, dv0));
    let dmax = P.deltaMax;
    if (this.ayuda) {
      // como un buen piloto: (1) gira hasta donde da el agarre a esta velocidad, (2) no agrega
      // giro más rápido de lo que agregarían las manos, (3) si la cola se va, abre el volante
      const usoFreno = Math.min(1, 1.6 * e.freno * P.frenoMax / (P.mu * m * G));
      const alfaPicoR = Math.tan(Math.PI / (2 * P.C)) / P.Br;
      const exceso = Math.max(0, this.deslizTras - alfaPicoR) / alfaPicoR;
      const objetivo = deltaAyuda(au, P, usoFreno) * Math.max(0.35, 1 - 0.8 * exceso);
      this.dmaxAyuda = Math.min(objetivo, (this.dmaxAyuda ?? objetivo) + 0.35 * dt);
      dmax = this.dmaxAyuda;
    }
    this.delta = this.volante * dmax;
    const delta = this.delta;

    // ---- reversa (ayuda) ----
    if (e.freno > 0 && e.acel === 0 && au < 0.25) this.tiempoDetenido += dt; else if (u > 0.3 || e.acel > 0) this.tiempoDetenido = 0;
    this.reversa = this.tiempoDetenido > 0.45 && e.freno > 0;

    // ---- cargas por eje con transferencia longitudinal ----
    let Fzf = m * G * P.b / L - m * this.ax * P.hCG / L;
    let Fzr = m * G * P.a / L + m * this.ax * P.hCG / L;
    Fzf = Math.max(Fzf, 0.15 * m * G); Fzr = Math.max(Fzr, 0.15 * m * G);

    // ---- motor y frenos ----
    let Fmotor = 0;
    if (this.reversa) {
      Fmotor = u > -P.vReversa ? -260 : 0;
      this.rpmObj = P.rpmAcople;
    } else {
      const t = traccion(u, e.acel, P);
      Fmotor = t.F; this.rpmObj = t.rpm;
    }
    const sgn = u > 0.05 ? 1 : (u < -0.05 ? -1 : 0);
    const freno = this.reversa ? 0 : e.freno * P.frenoMax;
    let Fxr = Fmotor - freno * P.repartoFreno * sgn;
    let Fxf = -freno * (1 - P.repartoFreno) * sgn;
    // sensibilidad a la carga: un neumático con el doble de carga NO agarra el doble
    const FzfN = m * G * P.b / L, FzrN = m * G * P.a / L;
    const maxR = P.mu * Fzr * Math.pow(Fzr / FzrN, -P.sensCarga);
    const maxF = P.mu * Fzf * Math.pow(Fzf / FzfN, -P.sensCarga);
    this.bloqueo = 0;
    if (Math.abs(Fxr) > maxR) { Fxr = Math.sign(Fxr) * maxR * P.muDesliz; this.bloqueo = 1; }
    if (Math.abs(Fxf) > maxF) { Fxf = Math.sign(Fxf) * maxF * P.muDesliz; this.bloqueo = 1; }

    // ---- eje trasero rígido ----
    // En curva la rueda exterior recorre más camino que la interior, pero el eje las obliga
    // a girar igual: la exterior frena y la interior empuja. Como el kart carga la exterior
    // (y el chasis levanta la interior), queda un arrastre neto y un momento que se opone al giro.
    const dFzLat = Math.abs(this.ay) * m * P.hCG / P.trocha * (P.a / L) * P.ejeFlex;
    const Fz_ext = Math.min(Fzr, Fzr / 2 + dFzLat), Fz_int = Fzr - Fz_ext;
    this.ruedaLevantada = Math.max(0, 1 - Fz_int / (Fzr / 2));
    const slipEje = Math.abs(r) * P.trocha / 2 / Math.max(au, 1.0);
    const sat = Math.tanh(P.ejeK * slipEje) * P.ejeFactor * P.mu;
    const F_ext = sat * Fz_ext, F_int = sat * Fz_int;
    const arrastreEje = (F_ext - F_int) * Math.tanh(u * 2);
    const momentoEje = -(F_ext + F_int) * P.trocha / 2 * Math.sign(r) * Math.min(1, au / 1.5);

    // ---- fuerzas laterales (Pacejka simplificado + círculo de fricción) ----
    const uef = Math.max(au, 0.8);
    const sd = u >= 0 ? 1 : -1;
    const alfaF = Math.atan2(v + P.a * r, uef) - delta * sd;
    const alfaR = Math.atan2(v - P.b * r, uef);
    const usoLongR = Math.hypot(Fxr, (F_ext + F_int) / 2);
    const Df = Math.sqrt(Math.max(0, maxF * maxF - Fxf * Fxf));
    const Dr = Math.sqrt(Math.max(0, maxR * maxR - usoLongR * usoLongR));
    const Fyf = -Df * Math.sin(P.C * Math.atan(P.Bf * alfaF));
    const Fyr = -Dr * Math.sin(P.C * Math.atan(P.Br * alfaR));
    this.deslizDel = Math.abs(alfaF); this.deslizTras = Math.abs(alfaR);

    // ---- resistencias ----
    const Faero = 0.5 * P.rho * P.CdA * u * Math.abs(u);
    const Froll = P.Crr * m * G * Math.tanh(u * 4);

    const cd = Math.cos(delta), sdl = Math.sin(delta);
    // a muy baja velocidad el ángulo de deriva no tiene sentido (lo resuelve el modelo cinemático):
    // sin esto, el volante a tope frenaría el kart detenido
    const w0 = Math.min(1, Math.max(0, (au - 0.8) / 2.2));
    const Fx = Fxr + Fxf * cd - Fyf * sdl * w0 - Faero - Froll - arrastreEje;
    const Fy = Fyr + Fyf * cd + Fxf * sdl;
    const Mz = P.a * (Fyf * cd + Fxf * sdl) - P.b * Fyr + momentoEje;

    const du = Fx / (m + P.masaRot) + v * r;
    const dv = Fy / m - u * r;
    const dr = Mz / P.Iz;

    let nu = u + du * dt, nv = v + dv * dt, nr = r + dr * dt;
    // el freno no invierte el sentido de marcha
    if (freno > 0 && sgn !== 0 && Math.sign(nu) !== sgn) nu = 0;
    if (e.acel === 0 && !this.reversa && Math.abs(nu) < 0.05 && freno > 0) nu = 0;

    // ---- mezcla con modelo cinemático a muy baja velocidad (estabilidad) ----
    const w = Math.min(1, Math.max(0, (Math.abs(nu) - 0.8) / 2.2));
    if (w < 1) {
      const rk = nu * Math.tan(delta) / L;
      const vk = rk * P.b;
      nr = w * nr + (1 - w) * rk;
      nv = w * nv + (1 - w) * vk;
    }
    this.ax = (nu - u) / dt - v * r;   // aceleración longitudinal (para transferencia de carga)
    this.ax = Math.max(-12, Math.min(12, this.ax));
    this.ay = Fy / m;
    this.u = nu; this.v = nv; this.r = nr;

    // ---- integrar posición ----
    const c = Math.cos(this.psi), s = Math.sin(this.psi);
    this.x += (this.u * c - this.v * s) * dt;
    this.y += (this.u * s + this.v * c) * dt;
    this.psi += this.r * dt;

    this.choques();

    // rpm del motor (sonido y HUD): sube rápido, baja con la inercia del volante del motor
    const k = this.rpmObj > this.rpm ? 10 : 5;
    this.rpm += (this.rpmObj - this.rpm) * Math.min(1, dt * k);
    this.giroRuedas += this.u * dt / P.radioRueda;
  }

  // Choques con los muros: tres círculos contra el campo de distancias.
  choques() {
    const P = this.p, pista = this.pista;
    const c = Math.cos(this.psi), s = Math.sin(this.psi);
    const n = this._n || (this._n = { x: 0, y: 0 });
    for (const o of P.offsetsChoque) {
      const px = this.x + c * o, py = this.y + s * o;
      const dd = pista.sdf(px, py);
      if (dd >= P.radioChoque) continue;
      pista.normal(px, py, n);
      const pen = P.radioChoque - dd;
      this.x += n.x * pen; this.y += n.y * pen;
      // punto de contacto relativo al CG
      const rx = c * o - n.x * P.radioChoque, ry = s * o - n.y * P.radioChoque;
      this.impulso(rx, ry, n.x, n.y, P.restitucion, P.roceMuro, Infinity);
    }
  }

  // Impulso en el punto (rx,ry) con normal (nx,ny). masaOtro = Infinity para muros.
  impulso(rx, ry, nx, ny, e, muRoce, masaOtro, velOtroX = 0, velOtroY = 0) {
    const P = this.p, m = P.masa;
    const c = Math.cos(this.psi), s = Math.sin(this.psi);
    let vx = this.u * c - this.v * s, vy = this.u * s + this.v * c;
    // velocidad del punto de contacto
    const pvx = vx - this.r * ry - velOtroX, pvy = vy + this.r * rx - velOtroY;
    const vn = pvx * nx + pvy * ny;
    if (vn >= 0) return 0;
    const rxn = rx * ny - ry * nx;
    const invM = 1 / m + (masaOtro === Infinity ? 0 : 1 / masaOtro);
    const J = -(1 + e) * vn / (invM + rxn * rxn / P.Iz);
    vx += J * nx / m; vy += J * ny / m; this.r += rxn * J / P.Iz;
    // roce tangencial
    const tx = -ny, ty = nx;
    const vt = pvx * tx + pvy * ty;
    const rxt = rx * ty - ry * tx;
    let Jt = -vt / (invM + rxt * rxt / P.Iz);
    Jt = Math.max(-muRoce * J, Math.min(muRoce * J, Jt));
    vx += Jt * tx / m; vy += Jt * ty / m; this.r += rxt * Jt / P.Iz;
    this.r *= 0.9;
    this.u = vx * c + vy * s; this.v = -vx * s + vy * c;
    this.impacto = Math.max(this.impacto, J / m);
    return J;
  }

  // Choque contra otro kart de la misma forma (dos círculos), en (ox,oy) con rumbo opsi y
  // velocidad (ovx,ovy). El otro se trata con su masa; solo se modifica este kart
  // (cada cliente resuelve el suyo).
  choqueKart(ox, oy, opsi, ovx, ovy) {
    const P = this.p, rc = P.radioChoque;
    const dx0 = this.x - ox, dy0 = this.y - oy;
    const alcance = 2 * (rc + Math.abs(P.offsetsChoque[0]));
    if (dx0 * dx0 + dy0 * dy0 >= alcance * alcance) return false;   // lejos: nada que revisar
    let hubo = false;
    for (const a of P.offsetsChoque) {
      for (const b of P.offsetsChoque) {
        const c = Math.cos(this.psi), s = Math.sin(this.psi);
        const ax = this.x + c * a, ay = this.y + s * a;
        const bx = ox + Math.cos(opsi) * b, by = oy + Math.sin(opsi) * b;
        const dx = ax - bx, dy = ay - by, d = Math.hypot(dx, dy);
        if (d >= 2 * rc || d < 1e-4) continue;
        const nx = dx / d, ny = dy / d, pen = 2 * rc - d;
        this.x += nx * pen * 0.5; this.y += ny * pen * 0.5;
        // punto de contacto (borde de mi círculo) relativo a mi centro de gravedad
        this.impulso(c * a - nx * rc, s * a - ny * rc, nx, ny, 0.25, 0.2, P.masa, ovx, ovy);
        hubo = true;
      }
    }
    return hubo;
  }

  velMundo() {
    const c = Math.cos(this.psi), s = Math.sin(this.psi);
    return { x: this.u * c - this.v * s, y: this.u * s + this.v * c };
  }
}
