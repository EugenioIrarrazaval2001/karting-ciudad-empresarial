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
const ADELANTO = 0.06;   // s: compensa el retraso típico de la red

// Kart remoto con predicción ("dead reckoning"): desde el último estado recibido se proyecta
// dónde va AHORA usando su velocidad y su giro (avanza en arco). Cuando llega un estado nuevo,
// la diferencia entre lo dibujado y lo real se corrige suavemente en ~0,15 s, sin saltos.
export class KartRemoto {
  constructor(id, nombre, color) {
    this.id = id; this.nombre = nombre; this.color = color;
    this.base = null;                         // último estado recibido
    this.x = 0; this.y = 0; this.psi = 0; this.v = 0; this.delta = 0;
    this.offX = 0; this.offY = 0; this.offPsi = 0;
    this.prog = -10; this.terminado = false; this.total = null; this.mejor = null;
    this.giroRuedas = 0; this.rpm = 1800; this.ay = 0; this.ax = 0;
    this.ultimo = 0;
  }

  // posición predicha h segundos después del estado b
  predecir(b, h, out) {
    const psi = b.psi + b.r * h;
    if (Math.abs(b.r) < 1e-3) {
      out.x = b.x + Math.cos(b.psi) * b.v * h;
      out.y = b.y + Math.sin(b.psi) * b.v * h;
    } else {
      const R = b.v / b.r;
      out.x = b.x + R * (Math.sin(psi) - Math.sin(b.psi));
      out.y = b.y - R * (Math.cos(psi) - Math.cos(b.psi));
    }
    out.psi = psi;
    return out;
  }

  recibir(e, ahora) {
    const ant = this.base;
    // giro: promedio entre lo medido (cambio de rumbo entre mensajes) y lo que dice el volante
    const rVolante = e.v * Math.tan(e.d || 0) / 1.05;
    let r = rVolante;
    if (ant) {
      const dts = (ahora - ant.t) / 1000;
      if (dts > 0.02 && dts < 1.5) r = 0.5 * rVolante + 0.5 * angDif(e.p, ant.psi) / dts;
      this.ax = ant && dts > 0.02 ? (e.v - ant.v) / dts : 0;
    }
    const nuevo = { t: ahora, x: e.x, y: e.y, psi: e.p, v: e.v, r: Math.max(-4, Math.min(4, r)), d: e.d || 0 };
    if (ant) {
      // lo que se está dibujando ahora vs. dónde dice el estado nuevo que está (con adelanto)
      const p = this.predecir(nuevo, ADELANTO, {});
      const ex = this.x - p.x, ey = this.y - p.y;
      if (Math.hypot(ex, ey) < 3) { this.offX = ex; this.offY = ey; this.offPsi = angDif(this.psi, p.psi); }
      else { this.offX = this.offY = this.offPsi = 0; }   // salto grande (reubicó): sin suavizar
    }
    this.base = nuevo;
    this.prog = e.pr;
    if (e.f) this.terminado = true;
    if (e.tt != null) { this.total = e.tt; this.mejor = e.mv; }   // tiempo final (respaldo del aviso 'fin')
    this.ultimo = ahora;
  }

  actualizar(ahora, dt) {
    const b = this.base; if (!b) return;
    const h = Math.min(0.5, (ahora - b.t) / 1000 + ADELANTO);
    const p = this.predecir(b, h, this._p || (this._p = {}));
    const decae = Math.exp(-dt / 0.15);
    this.offX *= decae; this.offY *= decae; this.offPsi *= decae;
    this.x = p.x + this.offX; this.y = p.y + this.offY; this.psi = p.psi + this.offPsi;
    this.v = b.v; this.delta = b.d;
    this.ay = b.v * b.r;
    this.giroRuedas += this.v * dt / 0.14;
    this.rpm = Math.max(1700, Math.abs(this.v) / (60 / 3.6) * 3600);
  }
}
