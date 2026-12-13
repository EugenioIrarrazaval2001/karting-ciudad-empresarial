// Multijugador con Supabase Realtime (sin servidor propio):
//  - "presence" para la sala de espera (quién está, quién es el anfitrión)
//  - "broadcast" para el inicio de la carrera, el estado de cada kart y los resultados.
// Cada jugador simula su propio kart y envía su posición unas veces por segundo;
// los demás karts se dibujan interpolando esas posiciones.
import { clienteRealtime as supabase } from './supa.js';
import { CONFIG } from './config.js';

// Frecuencia de envío de posición. Supabase (plan gratis) permite ~100 mensajes/s por
// proyecto y cada envío cuenta 1 + (número de receptores): n·hz·n <= ~90.
export function hzEnvio(n) { return Math.max(1.5, Math.min(10, 90 / (n * n))); }

export function codigoSala() {
  const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c = ''; for (let i = 0; i < 4; i++) c += L[Math.floor(Math.random() * L.length)];
  return c;
}

export class Red {
  constructor() {
    this.miId = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random())).slice(0, 12);
    this.canal = null;
    this.codigo = null;
    this.tJoin = 0;
    this.alCambiarSala = () => {};
    this.alIniciar = () => {};
    this.alEstado = () => {};
    this.alFin = () => {};
    this.alSalir = () => {};
    this.alPausa = () => {};
    this.lista = [];
    this.perfil = null;
  }

  async entrar(codigo, perfil) {
    await this.salir();
    const sb = await supabase();
    if (!sb) throw new Error('Supabase no está configurado');
    this.codigo = codigo.toUpperCase();
    this.tJoin = Date.now();
    this.enCarrera = false;
    this.perfil = perfil;
    const canal = sb.channel('kh-sala-' + this.codigo, {
      config: { broadcast: { self: false, ack: false }, presence: { key: this.miId } },
    });
    canal.on('presence', { event: 'sync' }, () => this.sincronizar());
    // Ojo: Supabase avisa "leave" también cuando un jugador solo ACTUALIZA su estado en la sala
    // (por ejemplo al pasar a "en carrera": llega leave + join del mismo jugador). Por eso se
    // confirma un momento después que de verdad ya no está antes de darlo por ido.
    canal.on('presence', { event: 'leave' }, ({ key }) => {
      setTimeout(() => {
        if (this.canal === canal && !canal.presenceState()[key]) this.alSalir(key);
      }, 1500);
    });
    canal.on('broadcast', { event: 'inicio' }, ({ payload }) => this.alIniciar(payload));
    canal.on('broadcast', { event: 'e' }, ({ payload }) => this.alEstado(payload));
    canal.on('broadcast', { event: 'fin' }, ({ payload }) => this.alFin(payload));
    canal.on('broadcast', { event: 'pausa' }, ({ payload }) => this.alPausa(payload));
    this.canal = canal;
    await new Promise((ok, mal) => {
      const to = setTimeout(() => mal(new Error('Tiempo de espera agotado al conectar')), 12000);
      canal.subscribe(async (st) => {
        if (st === 'SUBSCRIBED') {
          clearTimeout(to);
          // también se llama al RECONECTAR: reanunciarse con el estado actual (en carrera o no)
          await canal.track({ ...perfil, t: this.tJoin, enCarrera: !!this.enCarrera });
          ok();
        } else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT') { clearTimeout(to); mal(new Error(st)); }
      });
    });
  }

  sincronizar() {
    if (!this.canal) return;
    const st = this.canal.presenceState();
    this.lista = Object.entries(st).map(([id, metas]) => ({ id, ...metas[metas.length - 1] }))   // la más reciente
      // anfitrión = quien creó la sala. (Antes se decidía solo por la hora de entrada, que depende
      // del reloj de cada PC: con un reloj adelantado, el creador podía no quedar como anfitrión.)
      .sort((a, b) => (b.creador ? 1 : 0) - (a.creador ? 1 : 0) || a.t - b.t || (a.id < b.id ? -1 : 1));
    this.alCambiarSala(this.lista);
  }

  get esAnfitrion() { return this.lista.length > 0 && this.lista[0].id === this.miId; }

  async marcarEnCarrera(v) {
    this.enCarrera = v;
    if (this.canal) await this.canal.track({ ...this.perfil, t: this.tJoin, enCarrera: v }).catch(() => {});
  }

  // El anfitrión arma la grilla (jugadores primero, bots después) y reparte un color al azar
  // distinto a cada kart; todos usan esa misma asignación, así cada kart se ve igual en todas las
  // pantallas. Los bots los maneja el anfitrión y manda sus posiciones dentro de su propio mensaje.
  iniciar(paleta, vueltas, bots = { n: 0, hab: 0.95 }, maxKarts = 14) {
    // fuera quedan los que siguen en otra carrera / resultados; el anfitrión siempre entra
    const jugadores = this.lista.filter(j => !j.enCarrera || j.id === this.miId).slice(0, CONFIG.MAX_JUGADORES);
    const nBots = Math.max(0, Math.min(maxKarts - jugadores.length, Math.round(bots.n || 0)));
    const colores = paleta.slice();
    for (let i = colores.length - 1; i > 0; i--) { const k = Math.floor(Math.random() * (i + 1)); [colores[i], colores[k]] = [colores[k], colores[i]]; }
    const payload = {
      carreraId: Math.random().toString(36).slice(2, 10),
      vueltas,
      anfitrion: this.miId,
      grilla: jugadores.map(j => j.id),
      perfiles: Object.fromEntries(jugadores.map((j, i) => [j.id, { nombre: j.nombre, color: colores[i % colores.length] }])),
      bots: { n: nBots, hab: bots.hab, colores: Array.from({ length: nBots }, (_, k) => colores[(jugadores.length + k) % colores.length]) },
    };
    this.enviarVarias('inicio', payload);
    this.alIniciar(payload);
  }

  enviarEstado(e) { this.canal?.send({ type: 'broadcast', event: 'e', payload: e }); }
  enviarFin(r) { this.enviarVarias('fin', r); }
  // pausa compartida: { carreraId, accion: 'pausar' | 'continuar', nombre }
  enviarPausa(m) { this.enviarVarias('pausa', { ...m, id: Math.random().toString(36).slice(2, 10) }); }

  // Los mensajes por broadcast no tienen confirmación de llegada: los importantes (inicio, pausa,
  // fin) se mandan 3 veces en ~1 s y quien los recibe ignora los repetidos.
  enviarVarias(evento, payload) {
    const canal = this.canal; if (!canal) return;
    for (const ms of [0, 350, 900]) setTimeout(() => { if (this.canal === canal) canal.send({ type: 'broadcast', event: evento, payload }); }, ms);
  }

  async salir() {
    if (!this.canal) return;
    const sb = await supabase();
    try { await this.canal.untrack(); } catch { /* */ }
    try { await sb.removeChannel(this.canal); } catch { /* */ }
    this.canal = null; this.lista = []; this.codigo = null;
  }
}

const angDif = (a, b) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };

// Kart de otro jugador (o un bot que maneja el anfitrión).
//
// Se dibuja con un pequeño retraso (~0,15–0,25 s) INTERPOLANDO entre posiciones que ya llegaron,
// en vez de adivinar dónde va ahora. Así el movimiento es continuo aunque los mensajes lleguen
// solo 10 veces por segundo y con demoras irregulares:
//   - cada mensaje trae la hora del emisor (t): se interpola en la línea de tiempo del emisor,
//     no según cuándo llegó cada mensaje (eso es lo que antes producía los saltos);
//   - el retraso se adapta solo: crece si la conexión llega a tirones y baja cuando mejora;
//   - entre dos posiciones se usa una curva que respeta la velocidad y el rumbo de cada una;
//   - si se acaban los datos, sigue en línea recta un momento (máx. 0,25 s) y luego espera.
export class KartRemoto {
  constructor(id, nombre, color) {
    this.id = id; this.nombre = nombre; this.color = color;
    this.buf = [];                            // posiciones recibidas, ordenadas por hora del emisor
    this.base = null;                         // la última recibida
    this.x = 0; this.y = 0; this.psi = 0; this.v = 0; this.delta = 0;
    this.prog = -10; this.terminado = false; this.total = null; this.mejor = null;
    this.giroRuedas = 0; this.rpm = 1800; this.ay = 0; this.ax = 0;
    this.ultimo = 0;
    this.desfase = null;                      // (mi reloj - reloj del emisor) en el mensaje más rápido
    this.jitter = 0;                          // cuánto se atrasan los mensajes respecto del más rápido (ms)
    this.intervalo = 100;                     // ms entre mensajes del emisor
    this.retardo = null; this.tRep = null;    // retraso de reproducción y hora (del emisor) que se está mostrando
  }

  recibir(e, ahora) {
    this.prog = e.pr;
    if (e.f) this.terminado = true;
    if (e.tt != null) { this.total = e.tt; this.mejor = e.mv; }   // tiempo final (respaldo del aviso 'fin')
    this.ultimo = ahora;
    const te = e.t ?? ahora;                  // hora del emisor (versiones antiguas no la mandan)
    const ult = this.buf[this.buf.length - 1];
    if (ult && te <= ult.t) return;           // repetido o fuera de orden
    const d = ahora - te;
    // el mensaje que llega más rápido marca el retraso base de la red; sube muy lento para seguir
    // posibles derivas de reloj
    this.desfase = this.desfase === null ? d : Math.min(d, this.desfase + 1);
    // "peor atraso reciente": sube de inmediato y baja lento (se reduce a la mitad en ~14 s), así
    // con una conexión irregular se mantiene un colchón suficiente y el movimiento no se corta
    this.jitter = Math.max(Math.min(350, d - this.desfase), this.jitter * 0.995);
    if (ult) {
      const dt = te - ult.t;
      if (dt < 1500) this.intervalo += (Math.max(40, Math.min(700, dt)) - this.intervalo) * 0.1;
      // salto grande (se reubicó con R): no interpolar a través de la pista
      if (Math.hypot(e.x - ult.x, e.y - ult.y) > 6 || dt > 1500) { this.buf.length = 0; this.tRep = null; }
    }
    this.base = { t: te, x: e.x, y: e.y, psi: e.p, v: e.v, d: e.d || 0 };
    this.buf.push(this.base);
    if (this.buf.length > 24) this.buf.shift();
  }

  actualizar(ahora, dt) {
    const B = this.buf, n = B.length;
    if (!n) return;
    // retraso de reproducción: 1,25 intervalos + lo que se atrasan los mensajes; cambia con suavidad
    const obj = Math.min(600, this.intervalo * 1.25 + this.jitter + 15);
    this.retardo = this.retardo === null ? obj : this.retardo + (obj - this.retardo) * Math.min(1, dt * 1.2);
    const ideal = ahora - this.desfase - this.retardo;
    // la hora mostrada avanza pareja (al ritmo de mi pantalla) y se corrige de a poco hacia la ideal
    if (this.tRep === null || Math.abs(ideal - this.tRep) > 500) this.tRep = ideal;
    else this.tRep += dt * 1000 + (ideal - (this.tRep + dt * 1000)) * Math.min(1, dt * 2);
    // si un mensaje viene atrasado, no se adivina hacia adelante: el kart "espera" (casi sin avanzar)
    // y cuando llega el dato se pone al día acelerando un poco, sin saltar
    const tope = this.buf[n - 1].t + 60;
    if (this.tRep > tope) this.tRep = tope;
    const t = this.tRep;

    const vPrev = this.v, psiPrev = this.psi;
    const ult = B[n - 1];
    if (t <= B[0].t) {
      const a = B[0]; this.x = a.x; this.y = a.y; this.psi = a.psi; this.v = a.v; this.delta = a.d;
    } else if (t >= ult.t) {
      // sin datos más nuevos: seguir recto un momento
      const h = Math.min(0.25, (t - ult.t) / 1000);
      this.x = ult.x + Math.cos(ult.psi) * ult.v * h; this.y = ult.y + Math.sin(ult.psi) * ult.v * h;
      this.psi = ult.psi; this.v = ult.v; this.delta = ult.d;
    } else {
      let i = n - 2; while (i > 0 && B[i].t > t) i--;
      const a = B[i], b = B[i + 1], h = (b.t - a.t) / 1000, u = (t - a.t) / (b.t - a.t);
      // curva de Hermite: pasa por las dos posiciones con la velocidad y el rumbo de cada una
      const u2 = u * u, u3 = u2 * u;
      const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
      this.x = h00 * a.x + h10 * h * Math.cos(a.psi) * a.v + h01 * b.x + h11 * h * Math.cos(b.psi) * b.v;
      this.y = h00 * a.y + h10 * h * Math.sin(a.psi) * a.v + h01 * b.y + h11 * h * Math.sin(b.psi) * b.v;
      this.psi = a.psi + angDif(b.psi, a.psi) * u;
      this.v = a.v + (b.v - a.v) * u; this.delta = b.d;
    }
    if (dt > 0) {
      this.ax = (this.v - vPrev) / dt;
      this.ay = this.v * angDif(this.psi, psiPrev) / dt;
    }
    this.giroRuedas += this.v * dt / 0.14;
    this.rpm = Math.max(1700, Math.abs(this.v) / (60 / 3.6) * 3600);
  }
}

