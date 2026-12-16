// Punto de entrada: carga la pista, arma la escena y maneja el flujo del juego
// (menú -> semáforo -> carrera -> resultados), en modo un jugador o multijugador.
import * as THREE from 'three';
import { CONFIG, hayOnline } from './config.js';
import { Pista } from './pista.js';
import { Escena, w2t } from './escena.js';
import { FisicaKart } from './fisica.js';
import { crearKart, animarKart, etiquetaNombre } from './kart_modelo.js';
import { Controles } from './controles.js';
import { Sonido } from './audio.js';
import { HUD } from './hud.js';
import { Bot, personalidades } from './bots.js';
import { Cronometro, fmt, fmtMs, difS } from './carrera.js';
import { guardarResultado, obtenerRecords, mejoresPersonales, revisarAdmin, ocultarRecord } from './records.js';
import { Red, KartRemoto, codigoSala, hzEnvio, HZ_DIRECTO } from './red.js';
import { multijugadorDisponible, redLocal } from './supa.js';
import { Diferencias, Torre, ventana, miFoto, guardarFoto, capturarFoto, fotoSegura } from './torre.js';
import { Tactil, esTactil } from './tactil.js';

const difs = new Diferencias();
const torre = new Torre(document.getElementById('torre'));

const $ = (id) => document.getElementById(id);
// 14 colores bien distintos (máximo 14 karts en pista). El primero (rojo) es el tuyo en un jugador.
const COLORES = ['#e8202a', '#2f7de1', '#ffcf33', '#1fbf5f', '#ff8a00', '#a040ff', '#ff3c8e', '#f2f2f2',
  '#00c2c7', '#1b1b1b', '#9be22d', '#8b5a2b', '#1a2f8a', '#7a0f2e'];
const MAX_KARTS = 14;
const H = 1 / 240;                 // paso de la física (240 Hz)
const ENTRADA_CERO = Object.freeze({ acel: 0, freno: 0, giro: 0 });
const ENTRADA_FIN = { acel: 0, freno: 0, giro: 0 };
const OBST = [];                   // lista reutilizada de karts (obstáculos para los bots)

let pista, escena, hud, controles, sonido, red;
let tUltimoCuadro = performance.now(), acumulado = 0;

const J = {
  estado: 'cargando',   // menu | cuenta | carrera | resultados
  modo: 'demo',         // demo | solo | multi
  pausa: false,         // simulación detenida (solo)
  menuAbierto: false,   // (ya no se usa: en multijugador la pausa es para todos)
  camara: localStorage.getItem('kh_camara') || 'piloto',
  part: [],             // participantes
  yo: null,
  tCarrera: 0,
  tCuenta: 0, finCuenta: 4.6, lucesEncendidas: 0,
  config: null,
  vueltas: CONFIG.VUELTAS,   // vueltas de la carrera en curso (configurable)
  entrada: { acel: 0, freno: 0, giro: 0 },
  contrarioT: 0,
  sacudida: 0,
  demoT: 0, demoIdx: 0,
  envioT: 0,
  carreraId: null,
  resultadoGuardado: null,
  refrescoRes: 0,
};
const camPos = new THREE.Vector3(), camMira = new THREE.Vector3();
let camIniciada = false;

// ============================================================================
//  CARGA
// ============================================================================
// ¿Hay una versión publicada más nueva que la que está corriendo? (pestaña abierta desde antes,
// o archivos viejos guardados por el navegador). Si la hay, recarga UNA vez con ?v=nueva para
// traer todos los archivos nuevos juntos. Devuelve true si está recargando.
async function revisarVersion() {
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return false;
    const { version } = await r.json();
    if (!version || version === CONFIG.VERSION) return false;
    const clave = 'kh_recarga_' + version;
    if (sessionStorage.getItem(clave)) return false;      // ya se intentó: no entrar en un ciclo
    sessionStorage.setItem(clave, '1');
    const u = new URL(location.href); u.searchParams.set('v', version);
    const sub = document.querySelector('#p-cargando .sub');
    if (sub) sub.textContent = 'Hay una versión nueva del juego. Actualizando…';
    location.replace(u.toString());
    return true;
  } catch { return false; }
}

async function iniciar() {
  const barra = $('barra-carga');
  try {
    barra.style.width = '20%';
    if (await revisarVersion()) return;            // había una versión más nueva: se está recargando
    pista = await Pista.cargar('assets/', CONFIG.VERSION);
    barra.style.width = '60%';
    escena = new Escena($('lienzo'), pista);
    barra.style.width = '90%';
    hud = new HUD(pista);
    controles = new Controles();
    sonido = new Sonido();
    red = new Red();
    configurarUI();
    configurarRed();
    iniciarDemo();
    barra.style.width = '100%';
    mostrar('p-menu');
    J.estado = 'menu';
    // para depurar / probar desde la consola: KH.simular(segundos, fnEntrada)
    window.KH = {
      J, pista, escena, controles, sonido, red,
      simular(seg, fnEntrada = null) {
        const pasos = Math.round(seg / H);
        for (let i = 0; i < pasos; i++) {
          if (fnEntrada && i % 4 === 0) J.entrada = fnEntrada();
          pasoFisico(H);
          if (i % 4 === 0) visual(4 * H);
        }
        escena.renderer.render(escena.scene, escena.camara);
      },
    };
    requestAnimationFrame(bucle);
  } catch (err) {
    console.error(err);
    document.querySelector('#p-cargando .sub').textContent =
      'No se pudo cargar el juego: ' + err.message + '. Si abriste index.html con doble clic, usa un servidor (ver README).';
  }
}

// ============================================================================
//  PARTICIPANTES
// ============================================================================
function nuevoModelo(color, nombre, conEtiqueta) {
  const m = crearKart(new THREE.Color(color).getHex());
  if (conEtiqueta) {
    const et = etiquetaNombre(nombre);
    et.position.set(0, 1.35, 0.2);
    m.add(et);
  }
  escena.scene.add(m);
  return m;
}
const etiquetaDe = (m) => m.children.find(c => c.isSprite) || null;

function limpiarParticipantes() {
  for (const p of J.part) escena.scene.remove(p.modelo);
  J.part = []; J.yo = null;
}

function crearYo(slot, color = ROJO) {
  const g = pista.grilla(slot);
  const fis = new FisicaKart(pista);
  fis.reset(g.x, g.y, g.rumbo);
  const nombre = miNombre();
  const p = {
    id: red.miId, nombre, color, tipo: 'yo', obj: fis, foto: miFoto(),
    cron: new Cronometro(pista.L, J.vueltas), modelo: nuevoModelo(color, nombre, false),
  };
  const pr = pista.proyectar(g.x, g.y);
  p.idx = pr.i; p.sPrev = pr.s;
  p.cron.iniciar(difS(pr.s, 0, pista.L));
  return p;
}

function crearBot(slot, k, hab, color, pers) {
  const b = new Bot(pista, k, hab, pers);
  const g = pista.grilla(slot);
  const pr = pista.proyectar(g.x, g.y);
  b.colocar(g.s - pista.L, pr.lat);
  const p = { id: b.id, nombre: b.nombre, color, tipo: 'bot', obj: b,
    cron: new Cronometro(pista.L, J.vueltas), modelo: nuevoModelo(color, b.nombre, J.modo !== 'demo') };
  p.cron.iniciar(b.s);
  return p;
}

// pose común de cualquier participante (objeto reutilizado por participante: sin basura por cuadro)
function pose(p) {
  const o = p.obj;
  const q = p.q || (p.q = { x: 0, y: 0, psi: 0, v: 0, delta: 0, giroRuedas: 0, ay: 0, ax: 0, rpm: 0, levanta: 0, ref: o });
  q.x = o.x; q.y = o.y; q.psi = o.psi; q.v = p.tipo === 'yo' ? o.u : o.v;
  q.delta = o.delta; q.giroRuedas = o.giroRuedas; q.ay = o.ay || 0; q.ax = o.ax || 0;
  q.rpm = o.rpm; q.levanta = o.ruedaLevantada || 0; q.ref = o;
  return q;
}

// Pose para dibujar: interpola entre el paso de física anterior y el actual según cuánto
// tiempo "sobró" (alfa). Así el movimiento es parejo aunque la pantalla vaya a 60, 75 o 144 Hz.
function poseVisual(p, alfa) {
  const q = pose(p), a = p.ant;
  if (!a || p.tipo === 'remoto') return q;
  const qv = p.qv || (p.qv = {});
  Object.assign(qv, q);
  qv.x = a.x + (q.x - a.x) * alfa;
  qv.y = a.y + (q.y - a.y) * alfa;
  let dp = q.psi - a.psi;
  if (dp > Math.PI) dp -= 2 * Math.PI; else if (dp < -Math.PI) dp += 2 * Math.PI;
  qv.psi = a.psi + dp * alfa;
  return qv;
}

// personas en la carrera (tú + jugadores remotos, sin bots): define la frecuencia de envío
function personas() {
  let n = 0;
  for (const p of J.part) if (p.tipo === 'yo' || (p.tipo === 'remoto' && !p.esBot)) n++;
  return Math.max(1, n);
}

// (solo el anfitrión) posiciones de sus bots, compactas: [k, x, y, rumbo, v, giro, progreso, fin, total, mejor]
function estadoBots() {
  const out = [];
  for (const p of J.part) {
    if (p.tipo !== 'bot') continue;
    const o = p.obj, c = p.cron;
    out.push([+p.id.slice(3), +o.x.toFixed(2), +o.y.toFixed(2), +o.psi.toFixed(3), +o.v.toFixed(2), +o.delta.toFixed(3),
      +c.prog.toFixed(1), c.terminado ? 1 : 0, c.terminado ? c.total : 0, c.terminado ? c.mejor : 0]);
  }
  return out;
}

function guardarAnteriores() {
  for (const p of J.part) {
    const a = p.ant || (p.ant = { x: 0, y: 0, psi: 0 });
    a.x = p.obj.x; a.y = p.obj.y; a.psi = p.obj.psi;
  }
}
const progreso = (p) => p.tipo === 'remoto' ? p.obj.prog : p.cron.prog;
const terminado = (p) => p.tipo === 'remoto' ? p.obj.terminado : p.cron.terminado;
const totalDe = (p) => p.tipo === 'remoto' ? p.obj.total : p.cron.total;
const mejorDe = (p) => p.tipo === 'remoto' ? p.obj.mejor : p.cron.mejor;

function clasificacion() {
  return J.part.filter(p => !p.abandono).map(p => ({ p, t: terminado(p) && totalDe(p) != null, total: totalDe(p), prog: progreso(p) }))
    .sort((a, b) => (a.t && b.t) ? a.total - b.total : (a.t ? -1 : b.t ? 1 : b.prog - a.prog));
}

// Filas de la torre de tiempos: los karts más cercanos a ti en la clasificación y cuánto tiempo
// te sacan (−, en rojo) o les sacas (+, en verde).
function filasTorre(yo) {
  // en un celular acostado no caben 8 filas: se muestran 5 (tú y los 2 de cada lado)
  const cls = J.cls, [a, b] = ventana(cls.length, J.pos, esTactil && innerHeight < 520 ? 5 : 0), out = [];
  const corriendo = J.estado === 'carrera' || J.estado === 'resultados';
  const miProg = progreso(yo), t = J.tCarrera, L = pista.L, yoFin = yo.cron.terminado;
  for (let i = a; i < b; i++) {
    const p = cls[i].p;
    let txt = '', signo = 0;
    if (p !== yo && corriendo) {
      const fin = terminado(p);
      if (yoFin) {                                   // ya llegué: diferencia de tiempos finales
        if (fin && totalDe(p) != null) { const d = totalDe(p) - yo.cron.total; signo = d < 0 ? -1 : 1; txt = (d < 0 ? '−' : '+') + Math.abs(d).toFixed(1); }
      } else if (fin) { txt = 'FIN'; signo = -1; }
      else {
        const pr = progreso(p), d = pr - miProg, vueltas = Math.floor(Math.abs(d) / L);
        signo = d > 0 ? -1 : 1;
        if (vueltas >= 1) txt = (d > 0 ? '−' : '+') + vueltas + ' V';
        else {
          let s = d > 0 ? difs.ventaja(p.id, yo.id, miProg, t) : difs.ventaja(yo.id, p.id, pr, t);
          if (s == null) s = Math.abs(d) / Math.max(4, Math.abs(yo.obj.u));
          txt = (d > 0 ? '−' : '+') + (s < 100 ? s.toFixed(1) : Math.round(s));
        }
      }
    }
    out.push({ pos: i + 1, nombre: p.nombre, color: p.color, foto: p.foto || null,
      persona: p.tipo === 'yo' || (p.tipo === 'remoto' && !p.esBot), yo: p === yo, dif: txt, signo });
  }
  return out;
}

// ============================================================================
//  MODOS
// ============================================================================
function iniciarDemo() {
  limpiarParticipantes();
  J.modo = 'demo'; J.estado = 'menu'; J.vueltas = CONFIG.VUELTAS;
  const colores = coloresAlAzar(5), pers = personalidades(5);
  for (let k = 0; k < 5; k++) {
    const p = crearBot(k, k, 0.95, colores[k], pers[k]);
    p.obj.colocar(p.obj.s + k * 60);  // repartidos por la pista, cada uno en su trazada
    p.obj.reaccion = 0;
    J.part.push(p);
  }
  J.demoT = 0; J.demoIdx = 0;
  hud.mostrar(false);
  sonido.silenciarTodo();
  sonido.musica('menu');
}

function iniciarSolo(cfg) {
  J.config = cfg;
  limpiarParticipantes();
  J.modo = 'solo';
  J.vueltas = cfg.vueltas;
  J.anfitrionCarrera = null;
  const yo = crearYo(0, ROJO);                         // tú: siempre rojo
  J.part.push(yo); J.yo = yo;
  const colores = coloresAlAzar(cfg.bots, [ROJO]);       // bots: colores al azar, distintos al tuyo
  const pers = personalidades(cfg.bots);                  // la dificultad mueve el promedio; la dispersión es fija
  for (let k = 0; k < cfg.bots; k++) J.part.push(crearBot(k + 1, k, cfg.dificultad, colores[k], pers[k]));
  prepararCarrera(cfg);
}

function iniciarMulti(payload) {
  limpiarParticipantes();
  J.modo = 'multi';
  J.carreraId = payload.carreraId;
  J.vueltas = Math.max(1, Math.min(50, Math.round(+payload.vueltas || CONFIG.VUELTAS)));
  // cada jugador usa el color al azar que le asignó el anfitrión (el mismo en todas las pantallas)
  payload.grilla.forEach((id, slot) => {
    const raw = payload.perfiles[id] || {};
    if (id === red.miId) { const yo = crearYo(slot, colorSeguro(raw.color)); J.part.push(yo); J.yo = yo; }
    else {
      const pf = { nombre: String(raw.nombre || '?').slice(0, 20), color: colorSeguro(raw.color) };
      const r = new KartRemoto(id, pf.nombre, pf.color);
      const g = pista.grilla(slot);
      r.x = g.x; r.y = g.y; r.psi = g.rumbo; r.prog = g.s - pista.L;
      J.part.push({ id, nombre: pf.nombre, color: pf.color, tipo: 'remoto', obj: r, modelo: nuevoModelo(pf.color, pf.nombre, true),
        foto: fotoSegura(red.lista.find(j => j.id === id)?.foto) });   // la foto viene en los datos de la sala
    }
  });
  if (!J.yo) { mostrar('p-multi'); return; }   // no estaba en la grilla
  // bots: el anfitrión los simula (tipo 'bot'); en las demás pantallas son karts remotos que se
  // mueven con las posiciones que manda el anfitrión
  J.anfitrionCarrera = payload.anfitrion;
  const nb = Math.max(0, Math.min(MAX_KARTS - payload.grilla.length, Math.round(+payload.bots?.n || 0)));
  const hab = Math.max(0.7, Math.min(1.2, +payload.bots?.hab || 0.95));
  const persBots = payload.anfitrion === red.miId ? personalidades(nb) : [];
  for (let k = 0; k < nb; k++) {
    const slot = payload.grilla.length + k, color = colorSeguro(payload.bots.colores?.[k]);
    if (payload.anfitrion === red.miId) {
      J.part.push(crearBot(slot, k, hab, color, persBots[k]));
    } else {
      const g = pista.grilla(slot), nombre = `Bot ${k + 1}`;
      const r = new KartRemoto('bot' + k, nombre, color);
      r.x = g.x; r.y = g.y; r.psi = g.rumbo; r.prog = g.s - pista.L;
      J.part.push({ id: 'bot' + k, nombre, color, tipo: 'remoto', esBot: true, obj: r, modelo: nuevoModelo(color, nombre, true) });
    }
  }
  red.marcarEnCarrera(true);
  prepararCarrera();
}

// Antes del semáforo se elige la cámara. En un jugador la carrera espera a que elijas.
// En multijugador todos deben partir juntos: la elección dura máximo TIEMPO_ELECCION_MULTI
// segundos para todos (si no eliges, queda la última que usaste) y luego parte el semáforo.
const TIEMPO_ELECCION_MULTI = 6;

function prepararCarrera() {
  J.tCarrera = 0; J.tCuenta = 0; J.lucesEncendidas = 0;
  J.finCuenta = J.modo === 'multi' ? 4.6 : 4.0 + 0.3 + Math.random() * 0.9;
  J.estado = 'eleccion'; J.pausa = false; J.menuAbierto = false;
  J.eleccionT = J.modo === 'multi' ? TIEMPO_ELECCION_MULTI : Infinity;
  J.resultadoGuardado = null;
  J.contrarioT = 0;
  J.cls = null;
  difs.reiniciar();
  reiniciarCal();
  camIniciada = false;
  controles.limpiar();
  document.activeElement?.blur?.();     // que ningún campo o botón del menú se quede con el teclado
  hud.mostrar(true);
  hud.contrario(false);
  document.querySelectorAll('#semaforo .luz').forEach(l => l.className = 'luz');
  $('semaforo').classList.add('oculto');
  document.querySelectorAll('#p-camara [data-cam]').forEach(b => b.classList.toggle('primario', b.dataset.cam === J.camara));
  $('camara-cuenta').textContent = '';
  mostrar('p-camara');
  sonido.musica('carrera');
}

function elegirCamara(modo) {
  if (J.estado !== 'eleccion') return;
  J.camara = modo; localStorage.setItem('kh_camara', modo); camIniciada = false;
  if (J.modo === 'multi') {
    // se cierra la pantalla, pero el semáforo parte a la misma hora para todos
    mostrar(null);
  } else {
    iniciarCuenta();
  }
}

function iniciarCuenta() {
  J.estado = 'cuenta'; J.tCuenta = 0; J.lucesEncendidas = 0;
  mostrar(null);
  $('semaforo').classList.remove('oculto');
}

function arrancar() {
  J.estado = 'carrera';
  J.tArranque = performance.now();
  document.querySelectorAll('#semaforo .luz').forEach(l => l.className = 'luz verde');
  setTimeout(() => $('semaforo').classList.add('oculto'), 900);
  sonido.pitido(true);
  hud.mensaje('¡VAMOS!', 1.2, '#25ff6a');
}

// ============================================================================
//  SIMULACIÓN
// ============================================================================
// ---- calidad automática (siempre activa, no hay selector) ----
// Parte en el máximo. Mide los cuadros por segundo reales en ventanas de 2 s; si dos ventanas
// seguidas quedan bajo 48 fps, baja un nivel (resolución / sombras) y no vuelve a subir a un
// nivel que ya falló en esta sesión (para no oscilar).
const CAL = { t: 0, n: 0, malo: 0, bueno: 0, espera: 3, techo: 3 };
function reiniciarCal() { CAL.t = 0; CAL.n = 0; CAL.malo = 0; CAL.bueno = 0; CAL.espera = 3; }
function calidadAuto(bruto) {
  // cuadros de más de 100 ms = pestaña oculta o pausada por el navegador: no es culpa de la GPU
  if (document.hidden || J.pausa || bruto > 0.1) { reiniciarCal(); return; }
  if (CAL.espera > 0) { CAL.espera -= bruto; return; }   // dejar pasar la compilación de shaders
  CAL.t += bruto; CAL.n++;
  if (CAL.t < 2) return;
  const fps = CAL.n / CAL.t;
  CAL.t = 0; CAL.n = 0;
  if (fps < 48) { CAL.malo++; CAL.bueno = 0; } else if (fps > 57) { CAL.bueno++; CAL.malo = 0; } else { CAL.malo = 0; CAL.bueno = 0; }
  const nivel = escena.calidad;
  if (CAL.malo >= 2 && nivel > 0) {
    CAL.techo = nivel - 1;
    escena.fijarCalidad(nivel - 1);
    if (J.modo !== 'demo') hud.mensaje('Calidad ajustada: ' + ['mínima', 'baja', 'media', 'alta'][nivel - 1], 1.2, '#9fd3ff');
    reiniciarCal();
  } else if (CAL.bueno >= 8 && nivel < CAL.techo) {
    escena.fijarCalidad(nivel + 1);
    reiniciarCal();
  }
}

function bucle(t) {
  requestAnimationFrame(bucle);
  const bruto = (t - tUltimoCuadro) / 1000;
  const dt = Math.min(0.05, bruto);
  tUltimoCuadro = t;
  const bloqueado = J.pausa || J.menuAbierto || J.estado !== 'carrera' || (J.yo && J.yo.cron.terminado);
  J.entrada = controles.leer(dt);
  if (bloqueado && J.estado !== 'cuenta') J.entrada = ENTRADA_CERO;
  const t0 = performance.now();
  if (!J.pausa) {
    acumulado += dt;
    while (acumulado >= H) { guardarAnteriores(); pasoFisico(H); acumulado -= H; }
  }
  const t1 = performance.now();
  visual(dt, acumulado / H);
  const t2 = performance.now();
  escena.renderer.render(escena.scene, escena.camara);
  const t3 = performance.now();
  calidadAuto(bruto);
  diagnostico(bruto, t1 - t0, t2 - t1, t3 - t2);
}

// Tecla F3: muestra arriba al centro los cuadros por segundo y cuánto tarda cada parte del juego.
// Sirve para saber de dónde viene un "lag": del PC (cuadros bajos) o de la red (envíos).
const DIAG = { on: false, t: 0, n: 0, fis: 0, vis: 0, dib: 0, peor: 0, envios: 0, directos: 0 };
const IDS_RED = [];
function diagnostico(bruto, fis, vis, dib) {
  if (!DIAG.on) return;
  DIAG.t += bruto; DIAG.n++; DIAG.fis += fis; DIAG.vis += vis; DIAG.dib += dib; DIAG.peor = Math.max(DIAG.peor, bruto * 1000);
  if (DIAG.t < 1) return;
  const n = DIAG.n, r = escena.renderer;
  $('diag').textContent = `${Math.round(n / DIAG.t)} cuadros/s · peor cuadro ${DIAG.peor.toFixed(0)} ms · física ${(DIAG.fis / n).toFixed(1)} ms · pantalla ${(DIAG.vis / n).toFixed(1)} ms · dibujo ${(DIAG.dib / n).toFixed(1)} ms`
    + ` · ${r.domElement.width}×${r.domElement.height} · calidad ${escena.calidad}/3 · ${J.part.length} karts · envíos servidor ${DIAG.envios}/s · directos ${DIAG.directos}/s · conexión directa: ${red.diagPares()} · v${CONFIG.VERSION}`;
  DIAG.t = 0; DIAG.n = 0; DIAG.fis = 0; DIAG.vis = 0; DIAG.dib = 0; DIAG.peor = 0; DIAG.envios = 0; DIAG.directos = 0;
}

function pasoFisico(h) {
  if (J.estado === 'eleccion') {           // solo en multijugador corre este plazo (en un jugador es infinito)
    J.eleccionT -= h;
    if (J.eleccionT <= 0) iniciarCuenta();
  }
  const corriendo = J.estado === 'carrera' || J.estado === 'resultados';
  if (J.estado === 'cuenta') {
    J.tCuenta += h;
    const luces = Math.min(5, Math.floor(J.tCuenta / 0.8));
    if (luces > J.lucesEncendidas && J.tCuenta < 4.0 + 1e-6) {
      J.lucesEncendidas = luces;
      document.querySelectorAll('#semaforo .luz').forEach((l, i) => l.className = i < luces ? 'luz roja' : 'luz');
      sonido.pitido(false);
    }
    if (J.tCuenta >= J.finCuenta) arrancar();
  }
  if (corriendo) J.tCarrera += h;
  const t = J.tCarrera, L = pista.L;

  // ---- mi kart ----
  const yo = J.yo;
  if (yo) {
    const fis = yo.obj;
    if (J.estado === 'cuenta') {
      fis.rpm += ((J.entrada.acel > 0 ? 3700 : 1750) - fis.rpm) * Math.min(1, h * 6);
    } else {
      let e = J.entrada;
      if (yo.cron.terminado) { e = ENTRADA_FIN; e.freno = fis.u > 0.5 ? 0.35 : 0; }
      if (yo.penal > 0) {
        // retenido por la penalización: quieto, el motor en ralentí, el reloj corre
        yo.penal = Math.max(0, yo.penal - h);
        fis.u = fis.v = fis.r = 0;
        fis.rpm += (1750 - fis.rpm) * Math.min(1, h * 6);
      } else {
        fis.paso(h, e);
      }
      // choques con otros karts
      for (const p of J.part) {
        if (p === yo || p.abandono) continue;
        const q = pose(p);
        // un bot que lleva rato atascado sigue de largo "a través" por un momento: en ese rato no
        // empuja al jugador (si no, lo aplastaría contra el muro)
        if (p.tipo === 'bot' && p.obj.pasarT > 0) continue;
        const vRel = Math.hypot(fis.u * Math.cos(fis.psi) - Math.cos(q.psi) * q.v, fis.u * Math.sin(fis.psi) - Math.sin(q.psi) * q.v);
        const toco = fis.choqueKart(q.x, q.y, q.psi, Math.cos(q.psi) * q.v, Math.sin(q.psi) * q.v);
        // el bot también siente el golpe: se desplaza, pierde velocidad y puede perder el control
        if (toco && p.tipo === 'bot') p.obj.golpe(fis.x, fis.y, 0.3 + vRel / 4);
        // soy invitado y choqué a un bot (que maneja el anfitrión): le aviso para que lo mueva.
        // Máximo un aviso cada 0,4 s por bot, igual que el tiempo que el bot tarda en "sentir" otro golpe.
        else if (toco && p.esBot && corriendo && t - (p.golpeAviso ?? -9) > 0.4) {
          p.golpeAviso = t;
          const lado = (-(q.x - fis.x) * Math.sin(q.psi) + (q.y - fis.y) * Math.cos(q.psi)) >= 0 ? 1 : -1;
          red.enviarGolpe(J.anfitrionCarrera, { c: J.carreraId, nb: +p.id.slice(3), l: lado, f: +(0.3 + vRel / 4).toFixed(2) });
        }
      }
      const pr = pista.proyectar(fis.x, fis.y, yo.idx);
      yo.idx = pr.i;
      const d = difS(pr.s, yo.sPrev, L);
      yo.sPrev = pr.s;
      if (corriendo) for (const ev of yo.cron.avanzar(d, t - h, t)) eventoMio(ev);
      // sentido contrario: el kart apunta al revés Y su avance por la pista está retrocediendo
      // (velocidad de avance suavizada en ~0,4 s; con solo el ángulo daba falsos avisos en zonas abiertas)
      yo.vAvance = (yo.vAvance || 0) + (d / h - (yo.vAvance || 0)) * Math.min(1, h / 0.4);
      const dot = Math.cos(fis.psi) * pista.tx[pr.i] + Math.sin(fis.psi) * pista.ty[pr.i];
      const alReves = dot < -0.4 && fis.u > 1.5 && yo.vAvance < -1.0;
      J.contrarioT = alReves ? J.contrarioT + h : Math.max(0, J.contrarioT - h * 2);
    }
  }

  // ---- bots ----
  if (corriendo || J.modo === 'demo') {
    const obst = OBST; obst.length = 0;
    for (const p of J.part) if (!p.abandono) obst.push(pose(p));
    for (const p of J.part) {
      if (p.tipo !== 'bot') continue;
      const s0 = p.obj.s;
      p.obj.paso(h, obst);
      p.cron.avanzar(p.obj.s - s0, t - h, t);
    }
  }
}

function eventoMio(ev) {
  const yo = J.yo;
  if (ev.tipo === 'vuelta') {
    if (ev.esMejor && ev.n > 1) hud.mensaje(`VUELTA RÁPIDA  ${fmt(ev.tiempo)}`, 2.5, '#c77dff');
    else hud.mensaje(`Vuelta ${ev.n}  ${fmt(ev.tiempo)}`, 2.2);
    if (yo.cron.completas === J.vueltas - 1) {
      setTimeout(() => hud.mensaje('ÚLTIMA VUELTA', 2.2, '#ffcf33'), 2400);
      sonido.ultimaVuelta();       // la música pasa a su versión acelerada
    }
    sonido.pitido(ev.esMejor);
  } else if (ev.tipo === 'fin') {
    terminarLocal();
  }
}

async function terminarLocal() {
  const yo = J.yo, c = yo.cron;
  const pos = clasificacion().findIndex(x => x.p === yo) + 1;
  hud.mensaje('🏁 ¡CARRERA TERMINADA!', 3, '#ffcf33');
  sonido.fanfarria();
  if (J.modo === 'multi') red.enviarFin({ i: red.miId, total: c.total, mejor: c.mejor, carreraId: J.carreraId });
  const res = {
    jugador: miNombre(), modo: J.modo,
    tiempo_total_ms: c.total * 1000, mejor_vuelta_ms: c.mejor * 1000,
    vueltas_ms: c.vueltas.map(v => v * 1000),
    posicion: pos, participantes: J.part.length,
  };
  let previos = { vuelta: Infinity }, guardado = { online: false };
  try { previos = await mejoresPersonales(miNombre()); } catch { /* */ }
  try { guardado = await guardarResultado(res); } catch (e) { guardado = { online: false, error: e.message }; }
  J.resultadoGuardado = { res, previos, guardado };
  setTimeout(() => { if (J.yo === yo) mostrarResultados(); }, 2600);
}

// ============================================================================
//  VISUAL (cada cuadro)
// ============================================================================
const _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _v = new THREE.Vector3();

// pequeño "pool" de objetos para listas que se arman cada cuadro (minimapa, sonido)
function delPool(pool, i) { return pool[i] || (pool[i] = {}); }
const POOL_MAPA = [], LISTA_MAPA = [], POOL_SON = [], LISTA_SON = [], LISTA_VACIA = [];
const SONIDO_OFF = { enCarrera: false };
const SONIDO_YO = { rpm: 0, acel: 0, vel: 0, desliz: 0, enCarrera: true };
const porDistancia = (a, b) => a.dist - b.dist;

function visual(dt, alfa = 1) {
  const ahora = performance.now();
  hud.tick(dt);
  // remotos (predicción + corrección suave)
  if (J.modo === 'multi') {
    if (!J.pausa) for (const p of J.part) if (p.tipo === 'remoto') p.obj.actualizar(ahora, dt);
    // Un kart del que no llegan datos hace más de 4 s (se le cortó internet, cerró la pestaña, o el
    // anfitrión dejó la carrera y sus bots quedaron sin dueño) se saca de la pista: no debe quedar
    // como un obstáculo fantasma detenido. Si vuelven a llegar sus datos, reaparece solo.
    if (J.estado === 'carrera' || J.estado === 'resultados') {
      for (const p of J.part) {
        if (p.tipo !== 'remoto' || p.abandono || terminado(p)) continue;
        if (ahora - (p.obj.ultimo || J.tArranque || ahora) > 4000) p.abandono = true;
      }
    }
  }
  // modelos
  for (const p of J.part) {
    const q = poseVisual(p, alfa);
    p.modelo.position.set(q.x, 0, -q.y);
    p.modelo.rotation.y = q.psi - Math.PI / 2;
    const distCam = escena.camara.position.distanceTo(p.modelo.position);
    animarKart(p.modelo, q, distCam < 25 || p === J.yo);   // brazos solo en karts cercanos
    p.modelo.visible = !p.abandono;
    const et = p.etiqueta === undefined ? (p.etiqueta = etiquetaDe(p.modelo)) : p.etiqueta;
    if (et) et.visible = distCam > 6;
  }
  const yo = J.yo;
  if (yo) {
    const piloto = J.camara === 'piloto';
    const R = yo.modelo.userData.ref;
    R.casco.visible = !piloto; R.torso.visible = !piloto;
  }
  camara(dt, alfa);

  if (J.modo === 'demo' || !yo) { hud.mostrar(false); sonido.kart(SONIDO_OFF); sonido.rivalesCerca(LISTA_VACIA); return; }

  // ---- HUD ----
  const fis = yo.obj, c = yo.cron;
  const enCurso = J.estado === 'carrera' && !c.terminado;
  const tVuelta = J.estado === 'cuenta' ? 0 : (c.terminado ? c.vueltas[c.vueltas.length - 1] : J.tCarrera - c.tIniVuelta);
  // la posición en carrera no cambia 60 veces por segundo: se recalcula 5 veces por segundo
  // cada kart anota a qué hora pasa por cada punto de la pista (para las diferencias de tiempo)
  if (J.estado === 'carrera' || J.estado === 'resultados')
    for (const p of J.part) if (!p.abandono) difs.registrar(p.id, progreso(p), J.tCarrera);
  J.clsT = (J.clsT || 0) - dt;
  if (J.clsT <= 0 || !J.cls) {
    J.clsT = 0.2; J.cls = clasificacion(); J.pos = J.cls.findIndex(x => x.p === yo) + 1;
    torre.mostrar(J.cls.length > 1);
    if (J.cls.length > 1) torre.pintar(filasTorre(yo));
  }
  const D = J.hudDatos || (J.hudDatos = {});
  D.vuelta = c.vueltaActual; D.N = J.vueltas; D.pos = J.pos; D.nPart = J.cls.length;
  D.total = c.terminado ? c.total : J.tCarrera; D.actual = tVuelta;
  D.ultima = c.vueltas.length ? c.vueltas[c.vueltas.length - 1] : Infinity;
  D.mejor = c.mejor;
  hud.tiempos(D);
  if (yo.penal > 0) {
    const pen = CONFIG.PENALIZACION_R;
    hud.mensaje(`¡Reubicado! +${pen % 1 ? pen.toFixed(1) : pen} segundos  ·  ${yo.penal.toFixed(1)}`, 0.25, '#ffb347');
  }
  const kmh = Math.abs(fis.u) * 3.6;
  hud.dibujarVelocimetro(kmh, J.entrada.acel, J.entrada.freno, fis.rpm);
  hud.contrario(J.contrarioT > 0.8 && enCurso);
  // multijugador: cuenta regresiva común hasta que parte el semáforo
  if (J.estado === 'eleccion' && J.modo === 'multi') {
    const s = Math.max(1, Math.ceil(J.eleccionT));
    $('camara-cuenta').textContent = `El semáforo parte en ${s} s`;
    if (!$('p-camara').classList.contains('activa')) hud.mensaje(`El semáforo parte en ${s}…`, 0.3, '#ffcf33');
  }
  // minimapa (30 veces por segundo basta)
  J.mapaT = (J.mapaT || 0) + dt;
  if (J.mapaT >= 1 / 30) {
    J.mapaT = 0;
    LISTA_MAPA.length = 0;
    let k = 0;
    for (const p of J.part) {
      if (p.abandono) continue;
      const q = poseVisual(p, alfa), o = delPool(POOL_MAPA, k++);
      o.x = q.x; o.y = q.y; o.psi = q.psi; o.tipo = p === yo ? 'yo' : 'rival';
      LISTA_MAPA.push(o);
    }
    hud.dibujarMapa(LISTA_MAPA);
  }

  // ---- sonido ----
  const S = SONIDO_YO;
  S.rpm = fis.rpm; S.acel = J.estado === 'cuenta' ? J.entrada.acel : (c.terminado ? 0 : J.entrada.acel);
  S.vel = Math.abs(fis.u); S.desliz = Math.max(fis.deslizTras, fis.bloqueo * 0.25);
  sonido.kart(S);
  if (fis.impacto > 0) { sonido.choque(fis.impacto); J.sacudida = Math.min(1, J.sacudida + fis.impacto / 5); fis.impacto = 0; }
  LISTA_SON.length = 0;
  let ks = 0;
  for (const p of J.part) {
    if (p === yo || p.abandono) continue;
    const q = pose(p), dx = q.x - fis.x, dy = q.y - fis.y, o = delPool(POOL_SON, ks++);
    o.rpm = q.rpm; o.dist = Math.hypot(dx, dy); o.pan = -Math.sin(Math.atan2(dy, dx) - fis.psi);
    LISTA_SON.push(o);
  }
  LISTA_SON.sort(porDistancia);
  sonido.rivalesCerca(LISTA_SON);

  // ---- red ----
  if (J.modo === 'multi' && (J.estado === 'carrera' || J.estado === 'cuenta' || J.estado === 'resultados')) {
    J.envioT += dt; J.envioDirT = (J.envioDirT || 0) + dt;
    // Si TODOS los demás jugadores me reciben por conexión directa, por Supabase va solo 1 mensaje
    // por segundo (de resguardo); si alguno no, Supabase sigue al ritmo de siempre para él.
    IDS_RED.length = 0;
    for (const p of J.part) if (p.tipo === 'remoto' && !p.esBot && !p.abandono) IDS_RED.push(p.id);
    const hzServidor = red.todosDirectos(IDS_RED) ? 1 : hzEnvio(personas());
    const porDirecto = J.envioDirT >= 0.9 / HZ_DIRECTO, porServidor = J.envioT >= 1 / hzServidor;
    if (porDirecto || porServidor) {
      const msj = { i: red.miId, c: J.carreraId, t: Math.round(performance.now()), x: +fis.x.toFixed(2), y: +fis.y.toFixed(2), p: +fis.psi.toFixed(3),
        v: +fis.u.toFixed(2), d: +fis.delta.toFixed(3), pr: +c.prog.toFixed(1), f: c.terminado ? 1 : 0,
        ...(c.terminado ? { tt: c.total, mv: c.mejor } : {}),
        ...(J.anfitrionCarrera === red.miId ? { b: estadoBots() } : {}) };
      if (porDirecto) { J.envioDirT = 0; DIAG.directos++; red.enviarDirecto(msj); }
      if (porServidor) { J.envioT = 0; DIAG.envios++; red.enviarEstado(msj); }
    }
  }
  // resultados en vivo
  if (J.estado === 'resultados') { J.refrescoRes -= dt; if (J.refrescoRes <= 0) { J.refrescoRes = 1; tablaClasificacion(); } }
}

const _des = new THREE.Vector3(), _mira = new THREE.Vector3();
const CAM = { mira: 0, cabeceo: 0, balanceo: 0, t: 0 };   // estado suavizado de la cabeza del piloto

function camara(dt, alfa = 1) {
  const cam = escena.camara;
  let objetivo = J.yo, modo = J.camara;
  if (J.modo === 'demo' || !objetivo) {
    J.demoT += dt;
    if (J.demoT > 9) { J.demoT = 0; J.demoIdx = (J.demoIdx + 1) % J.part.length; camIniciada = false; }
    objetivo = J.part[J.demoIdx]; modo = 'demo';
  }
  if (!objetivo) return;
  const q = poseVisual(objetivo, alfa);
  const fx = Math.cos(q.psi), fy = Math.sin(q.psi);
  let fov;
  if (modo === 'piloto') {
    const R = objetivo.modelo;
    R.updateMatrixWorld(true);
    _v.set(0, 0.86, 0.3).applyMatrix4(R.matrixWorld);
    // La cabeza reacciona con suavidad (filtro de 1er orden, ~0,2 s): mira hacia el interior de la
    // curva, se inclina con la frenada y con la fuerza lateral. Nada de ruido aleatorio por cuadro.
    const k = 1 - Math.exp(-dt * 5);
    const r = objetivo.obj.r || 0;
    CAM.mira += (THREE.MathUtils.clamp(r * 0.13, -0.16, 0.16) - CAM.mira) * k;
    CAM.cabeceo += (THREE.MathUtils.clamp(q.ax * 0.004, -0.03, 0.03) - CAM.cabeceo) * k;
    CAM.balanceo += (THREE.MathUtils.clamp(q.ay * 0.004, -0.05, 0.05) - CAM.balanceo) * k;
    // vibración suave del asfalto y del motor (ondas lentas, no ruido) + golpe al chocar
    CAM.t += dt;
    J.sacudida *= Math.exp(-dt * 5);
    const vel = Math.min(1, Math.abs(q.v) / 10);
    const bache = 0.0012 * vel * (Math.sin(CAM.t * 17.3) + 0.6 * Math.sin(CAM.t * 29.1 + 1.3));
    const golpe = J.sacudida * 0.035 * Math.sin(CAM.t * 38);
    cam.position.set(_v.x, _v.y + bache + golpe, _v.z);
    _e.set(-0.055 - CAM.cabeceo + golpe * 0.5, q.psi - Math.PI / 2 + CAM.mira, CAM.balanceo, 'YXZ');
    cam.quaternion.setFromEuler(_e);
    fov = 74 + Math.abs(q.v) * 0.45;
    camIniciada = false;
  } else {
    const atras = modo === 'demo' ? 6.5 : 4.3, alto = modo === 'demo' ? 2.6 : 1.85;
    _des.set(q.x - fx * atras, alto, -(q.y - fy * atras));
    _mira.set(q.x + fx * 2.5, 0.5, -(q.y + fy * 2.5));
    if (!camIniciada) { camPos.copy(_des); camMira.copy(_mira); camIniciada = true; }
    const k = 1 - Math.exp(-dt * (modo === 'demo' ? 3 : 7));
    camPos.lerp(_des, k); camMira.lerp(_mira, Math.min(1, k * 1.5));
    cam.position.copy(camPos);
    cam.lookAt(camMira);
    fov = (modo === 'demo' ? 58 : 64) + Math.abs(q.v) * 0.4;
  }
  if (Math.abs(cam.fov - fov) > 0.05) { cam.fov += (fov - cam.fov) * Math.min(1, dt * 4); cam.updateProjectionMatrix(); }
  escena.seguirSol(q.x, q.y);
}

// ============================================================================
//  INTERFAZ
// ============================================================================
function mostrar(id) {
  document.querySelectorAll('.pantalla').forEach(p => p.classList.toggle('activa', p.id === id));
}
const miNombre = () => ($('in-nombre').value.trim() || 'Piloto').slice(0, 20);
// número entero dentro de [min, max]; corrige el campo y lo recuerda en el navegador
function leerEntero(id, min, max, clave) {
  const v = Math.max(min, Math.min(max, Math.round(+$(id).value || 0)));
  $(id).value = v;
  if (clave) localStorage.setItem(clave, String(v));
  return v;
}
// vueltas: número entero de 1 a 50, se recuerda en el navegador
function leerVueltas(id, guardar = true) {
  const v = Math.max(1, Math.min(50, Math.round(+$(id).value || CONFIG.VUELTAS)));
  $(id).value = v;
  if (guardar) localStorage.setItem('kh_vueltas', String(v));
  return v;
}
const ROJO = COLORES[0];   // en un jugador tu kart siempre es rojo
// colores al azar sin repetir (excluyendo los indicados)
function coloresAlAzar(n, excluir = []) {
  const libres = COLORES.filter(c => !excluir.includes(c));
  for (let i = libres.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [libres[i], libres[j]] = [libres[j], libres[i]]; }
  return Array.from({ length: n }, (_, i) => libres[i % libres.length]);
}

function exigirNombre() {
  if ($('in-nombre').value.trim()) return true;
  $('in-nombre').focus();
  $('in-nombre').style.borderColor = '#ff4a4a';
  return false;
}

// Foto del piloto: se toma con la cámara del computador, se guarda solo en este navegador y en
// multijugador se manda a los demás jugadores de la sala (no se guarda en ningún servidor).
function configurarFoto() {
  let flujo = null;
  const vista = $('foto-vista'), caja = $('foto-camara'), video = $('foto-video'), aviso = $('foto-aviso');
  const pintar = () => {
    const f = miFoto();
    vista.textContent = '';
    if (f) { const im = new Image(); im.src = f; im.alt = ''; vista.appendChild(im); } else vista.textContent = 'sin foto';
    $('b-foto').textContent = f ? 'CAMBIAR FOTO' : 'TOMAR FOTO';
    $('b-foto-quitar').classList.toggle('oculto', !f);
  };
  const cerrar = () => {
    if (flujo) for (const tr of flujo.getTracks()) tr.stop();      // apaga la cámara
    flujo = null; video.srcObject = null;
    caja.classList.add('oculto'); $('b-foto').disabled = false;
  };
  $('b-foto').onclick = async () => {
    aviso.textContent = '';
    caja.classList.remove('oculto'); $('b-foto').disabled = true;
    try {
      flujo = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 320, facingMode: 'user' }, audio: false });
      video.srcObject = flujo;
    } catch {
      aviso.textContent = 'No se pudo usar la cámara. Revisa el permiso del navegador.';
      $('b-foto').disabled = false;
    }
  };
  $('b-foto-capturar').onclick = () => {
    const f = capturarFoto(video);
    if (!f) { aviso.textContent = 'La cámara todavía no está lista.'; return; }
    guardarFoto(f); cerrar(); pintar();
  };
  $('b-foto-cancelar').onclick = cerrar;
  $('b-foto-quitar').onclick = () => { guardarFoto(null); pintar(); };
  // al salir del menú (o esconder la pestaña) la cámara no debe quedar encendida
  for (const id of ['b-solo', 'b-multi', 'b-records']) $(id).addEventListener('click', cerrar);
  document.addEventListener('visibilitychange', () => { if (document.hidden) cerrar(); });
  pintar();
}

// Celular: botones en pantalla y dirección inclinando el teléfono. En PC no hace nada.
let tactil = null;
function configurarTactil() {
  if (!esTactil) return;
  tactil = new Tactil(controles);
  const pintar = () => {
    const inclina = tactil.usaInclinacion();
    document.querySelectorAll('.b-t-modo').forEach(b => { b.textContent = inclina ? 'INCLINAR EL TELÉFONO' : 'FLECHAS EN PANTALLA'; });
    document.querySelectorAll('.t-aviso').forEach(d => { d.textContent = tactil.aviso; });
    document.querySelectorAll('.t-solo-inclinar').forEach(d => d.classList.toggle('oculto', !inclina));
    $('b-t-invertir').textContent = tactil.invertir ? 'GIRO INVERTIDO: SÍ' : 'INVERTIR GIRO';
  };
  tactil.alCambiar = pintar;
  document.querySelectorAll('.b-t-modo').forEach(b => b.addEventListener('click', (e) => { e.preventDefault(); tactil.cambiarModo(); }));
  $('in-t-sens').value = tactil.sens;
  $('in-t-sens').addEventListener('input', (e) => tactil.fijarSens(e.target.value));
  $('b-t-calibrar').onclick = () => {
    tactil.calibrar();
    $('b-t-calibrar').textContent = '¡CENTRO FIJADO!';
    setTimeout(() => { $('b-t-calibrar').textContent = 'CALIBRAR CENTRO'; }, 1200);
  };
  $('b-t-invertir').onclick = () => tactil.cambiarInvertir();
  // el iPhone solo deja pedir el permiso de movimiento desde un toque: se pide al entrar a jugar
  for (const id of ['b-solo', 'b-multi']) $(id).addEventListener('click', () => tactil.pedirPermiso());
  // un jugador: si el teléfono queda vertical en plena carrera, se pausa
  matchMedia('(orientation: portrait)').addEventListener?.('change', (e) => {
    if (e.matches && J.modo === 'solo' && (J.estado === 'carrera' || J.estado === 'cuenta') && !J.pausa) abrirPausa();
  });
  pintar();
}

function configurarUI() {
  const nom = $('in-nombre');
  nom.value = localStorage.getItem('kh_nombre') || '';
  nom.addEventListener('input', () => { localStorage.setItem('kh_nombre', nom.value.trim()); nom.style.borderColor = ''; });
  localStorage.removeItem('kh_color');   // ya no se elige color
  configurarFoto();
  const vGuardadas = localStorage.getItem('kh_vueltas') || String(CONFIG.VUELTAS);
  for (const id of ['in-vueltas', 'in-vueltas-m']) $(id).value = vGuardadas;
  $('in-bots').value = localStorage.getItem('kh_bots') || '3';
  $('in-bots-m').value = localStorage.getItem('kh_bots_m') || '0';
  // versión y modo, solo en la consola del navegador (F12) para revisar qué está cargado
  console.info(`Karting Ciudad Empresarial v${CONFIG.VERSION} · ${hayOnline() ? 'online (Supabase)' : 'modo local'}${redLocal ? ' · red de prueba entre pestañas' : ''}`);

  // primer clic/tecla: activar audio (los navegadores lo exigen)
  const activarAudio = () => { sonido.iniciar(); };
  window.addEventListener('pointerdown', activarAudio);
  window.addEventListener('keydown', activarAudio);
  if (esTactil) { window.addEventListener('touchend', activarAudio); window.addEventListener('click', activarAudio); }
  configurarTactil();

  $('b-solo').onclick = () => { if (exigirNombre()) mostrar('p-solo'); };
  $('b-solo-ir').onclick = () => iniciarSolo({
    bots: leerEntero('in-bots', 0, MAX_KARTS - 1, 'kh_bots'), dificultad: +$('in-dificultad').value,
    vueltas: leerVueltas('in-vueltas'),
  });
  $('b-multi').onclick = async () => {
    if (!exigirNombre()) return;
    if (await revisarVersion()) { mostrar('p-cargando'); return; }
    $('multi-sin-config').classList.toggle('oculto', multijugadorDisponible());
    $('multi-entrar').classList.toggle('oculto', !multijugadorDisponible() || !!red.codigo);
    $('multi-sala').classList.toggle('oculto', !red.codigo);
    mostrar('p-multi');
  };
  $('b-crear-sala').onclick = () => entrarSala(codigoSala(), true);
  $('b-unirse').onclick = () => { const c = $('in-codigo').value.trim().toUpperCase(); if (c.length === 4) entrarSala(c); };
  $('in-codigo').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('b-unirse').click(); });
  // pegar el código: se queda solo con las letras (aunque venga con espacios o dentro de una frase corta)
  $('in-codigo').addEventListener('paste', (e) => {
    const t = (e.clipboardData?.getData('text') || '').toUpperCase().replace(/[^A-Z]/g, '');
    if (!t) return;
    e.preventDefault(); $('in-codigo').value = t.slice(0, 4);
  });
  // copiar el código de la sala con un clic
  $('sala-codigo').onclick = async () => {
    const c = $('sala-codigo').textContent.trim(), nota = $('sala-codigo-nota');
    let ok = false;
    try { await navigator.clipboard.writeText(c); ok = true; } catch { /* */ }
    if (!ok) {     // respaldo: dejarlo seleccionado para copiar con Ctrl+C
      const r = document.createRange(); r.selectNodeContents($('sala-codigo'));
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    }
    nota.textContent = ok ? '¡copiado!' : '(seleccionado: copia con Ctrl+C)';
    clearTimeout(nota._t); nota._t = setTimeout(() => { nota.textContent = '(haz clic en el código para copiarlo)'; }, 2000);
  };
  $('b-iniciar-multi').onclick = () => {
    if (!red.esAnfitrion) return;
    // todos deben tener la misma versión: con versiones mezcladas, unos ven cosas que otros no
    // (por ejemplo, un jugador con una versión anterior a los bots no ve los bots)
    const otraVersion = red.lista.filter(j => !j.enCarrera && j.version !== CONFIG.VERSION);
    if (otraVersion.length) {
      $('sala-estado').textContent = `No se puede iniciar: ${otraVersion.map(j => j.nombre).join(', ')} tiene otra versión del juego. Debe recargar la página con Ctrl+F5 y volver a entrar.`;
      $('sala-estado').style.color = '#ffb347';
      return;
    }
    const maxBots = Math.max(0, MAX_KARTS - Math.min(red.lista.length, CONFIG.MAX_JUGADORES));
    red.iniciar(COLORES, leerVueltas('in-vueltas-m'), { n: leerEntero('in-bots-m', 0, maxBots, 'kh_bots_m'), hab: +$('in-dificultad-m').value }, MAX_KARTS);
  };
  $('b-records').onclick = () => mostrarRecords();
  document.querySelectorAll('.b-volver').forEach(b => b.onclick = async () => {
    if (b.id === 'b-salir-sala') await red.salir();
    mostrar('p-menu');
  });

  // pausa
  $('b-continuar').onclick = () => cerrarPausa();
  const salirPausaLocal = () => { clearTimeout(J.timerReanudar); J.reanudando = false; J.pausa = false; mostrar(null); };
  $('b-reiniciar').onclick = () => { salirPausaLocal(); if (J.modo === 'solo') iniciarSolo(J.config); };
  $('b-abandonar').onclick = async () => { salirPausaLocal(); if (J.modo === 'multi') { await red.salir(); } volverAlMenu(); };
  $('in-musica').oninput = (e) => { sonido.volMusica = e.target.value / 100; sonido.aplicarVolumen(); };
  $('in-efectos').oninput = (e) => { sonido.volEfectos = e.target.value / 100; sonido.aplicarVolumen(); };
  // calidad gráfica: siempre automática, parte en el máximo (se borran ajustes manuales antiguos)
  localStorage.removeItem('kh_calidad');
  localStorage.removeItem('kh_calidad_auto');
  escena.fijarCalidad(3);
  localStorage.removeItem('kh_ayuda');   // la ayuda de dirección ya no es opcional

  // resultados
  $('b-revancha').onclick = () => {
    if (J.modo === 'solo') iniciarSolo(J.config);
    else { red.marcarEnCarrera(false); volverAlMenu(); $('b-multi').click(); }
  };
  $('b-res-records').onclick = () => mostrarRecords();
  document.querySelectorAll('#p-camara [data-cam]').forEach(b => b.onclick = () => elegirCamara(b.dataset.cam));
  $('b-res-menu').onclick = async () => { if (J.modo === 'multi') await red.salir(); volverAlMenu(); };


  // teclas de una vez
  controles.alPresionar = {
    KeyC: () => { J.camara = J.camara === 'piloto' ? 'atras' : 'piloto'; localStorage.setItem('kh_camara', J.camara); camIniciada = false; },
    // elección de cámara antes del semáforo: 1 = primera persona, 2 = tercera persona, Enter = la marcada
    Digit1: () => elegirCamara('piloto'), Numpad1: () => elegirCamara('piloto'),
    Digit2: () => elegirCamara('atras'), Numpad2: () => elegirCamara('atras'),
    Enter: () => elegirCamara(J.camara), NumpadEnter: () => elegirCamara(J.camara),
    KeyM: () => { const on = sonido.alternarMusica(); if (J.modo !== 'demo') hud.mensaje(on ? 'Música ON' : 'Música OFF', 1); },
    KeyR: () => reubicar(),
    F3: () => { DIAG.on = !DIAG.on; $('diag').classList.toggle('oculto', !DIAG.on); $('diag').textContent = 'midiendo…'; },
    Escape: () => {
      if (J.estado !== 'cuenta' && J.estado !== 'carrera') return;
      if (J.reanudando || !J.pausa) abrirPausa();   // en la cuenta 3-2-1, Esc vuelve a pausar
      else cerrarPausa();
    },
  };
  document.addEventListener('visibilitychange', () => {
    // sin sonido mientras el juego no está a la vista (cambiaste de pestaña o minimizaste)
    if (document.hidden) sonido.suspender(); else sonido.reanudar();
    if (document.hidden && J.modo === 'solo' && (J.estado === 'carrera' || J.estado === 'cuenta') && !J.pausa) abrirPausa();
  });
}

// ---- pausa ----
// Un jugador: se congela todo. Multijugador: quien aprieta Esc pausa a TODOS (se congelan los karts
// y los relojes de todos); cualquiera puede continuar, y al continuar hay una cuenta 3-2-1 común.
const CUENTA_REANUDAR = 3;

function abrirPausa() {
  if (J.modo === 'multi') red.enviarPausa({ carreraId: J.carreraId, accion: 'pausar', nombre: miNombre() });
  pausarLocal(J.modo === 'multi' ? 'ti' : null);
}

function pausarLocal(quien) {
  clearTimeout(J.timerReanudar); J.reanudando = false;
  J.pausa = true;
  $('b-reiniciar').classList.toggle('oculto', J.modo !== 'solo');
  $('pausa-quien').textContent = quien ? `Pausado por ${quien} · la carrera está detenida para todos` : '';
  mostrar('p-pausa');
  sonido.silenciarTodo();
}

function cerrarPausa() {
  if (J.modo === 'multi') {
    red.enviarPausa({ carreraId: J.carreraId, accion: 'continuar', nombre: miNombre() });
    reanudarConCuenta();
  } else {
    J.pausa = false; mostrar(null); tUltimoCuadro = performance.now();
  }
}

function reanudarConCuenta(quien) {
  if (!J.pausa || J.reanudando) return;
  J.reanudando = true;
  mostrar(null);
  let n = CUENTA_REANUDAR;
  const paso = () => {
    if (!J.reanudando) return;                       // alguien volvió a pausar
    if (n > 0) {
      hud.mensaje((quien && n === CUENTA_REANUDAR ? `${quien} continuó · ` : '') + `Seguimos en ${n}…`, 1.05, '#ffcf33');
      sonido.pitido(false); n--;
      J.timerReanudar = setTimeout(paso, 1000);
      return;
    }
    J.reanudando = false; J.pausa = false;
    tUltimoCuadro = performance.now(); acumulado = 0;
    hud.mensaje('¡SEGUIMOS!', 0.8, '#25ff6a');
    sonido.pitido(true);
  };
  paso();
}

function volverAlMenu() {
  hud.mostrar(false);
  $('semaforo').classList.add('oculto');
  iniciarDemo();
  mostrar('p-menu');
}

// R: como un comisario de pista. Te deja sobre la línea central mirando hacia adelante,
// pero te retiene detenido CONFIG.PENALIZACION_R segundos mientras el reloj sigue corriendo.
function reubicar() {
  if (!J.yo || J.estado !== 'carrera' || J.pausa || J.yo.cron.terminado || J.yo.penal > 0) return;
  J.yo.penal = CONFIG.PENALIZACION_R;
  J.yo.reubicaciones = (J.yo.reubicaciones || 0) + 1;
  const fis = J.yo.obj;
  const pr = pista.proyectar(fis.x, fis.y, J.yo.idx);
  const p = pista.puntoEn(pr.s);
  fis.reset(p.x, p.y, Math.atan2(p.ty, p.tx));
  J.yo.idx = p.i;
  J.yo.ant = null;            // sin interpolar el "salto"
  sonido.pitido(false);
}

// ---------------- multijugador ----------------
function configurarRed() {
  red.alCambiarSala = (lista) => {
    const ul = $('sala-lista'); ul.innerHTML = '';
    lista.forEach((j, i) => {
      const li = document.createElement('li');
      li.textContent = '• ' + j.nombre + (i === 0 ? '  (anfitrión)' : '') + (j.id === red.miId ? '  ← tú' : '') + (j.enCarrera ? '  · en carrera' : '')
        + (j.id === red.miId ? '' : ({ directo: '  · conexión directa', conectando: '  · conectando…', servidor: '  · por servidor' })[red.estadoPar(j.id)] || '')
        + (j.version !== CONFIG.VERSION ? `  ⚠ otra versión (${j.version || 'antigua'}): debe recargar con Ctrl+F5` : '');
      if (j.version !== CONFIG.VERSION) li.style.color = '#ffb347';
      const foto = fotoSegura(j.foto);
      if (foto) { const im = new Image(); im.src = foto; im.alt = ''; im.className = 'sala-foto'; li.prepend(im); }
      ul.appendChild(li);
    });
    const anf = red.esAnfitrion;
    $('b-iniciar-multi').classList.toggle('oculto', !anf);
    $('opciones-anfitrion').classList.toggle('oculto', !anf);
    // con N personas caben hasta 14 - N bots
    const maxBots = Math.max(0, MAX_KARTS - Math.min(lista.length, CONFIG.MAX_JUGADORES));
    $('in-bots-m').max = maxBots;
    if (+$('in-bots-m').value > maxBots) $('in-bots-m').value = maxBots;
    const enCarrera = lista.some(j => j.enCarrera && j.id !== red.miId);
    const otraVersion = lista.filter(j => !j.enCarrera && j.version !== CONFIG.VERSION);
    $('sala-estado').style.color = otraVersion.length ? '#ffb347' : '';
    $('sala-estado').textContent = otraVersion.length
      ? `${otraVersion.map(j => j.nombre).join(', ')} tiene otra versión del juego: debe recargar la página con Ctrl+F5 y volver a entrar. No se puede iniciar hasta entonces.`
      : anf
      ? (enCarrera ? 'Hay jugadores terminando una carrera…' : `${lista.length} jugador(es). Cuando estén todos, presiona INICIAR.`)
      : `Esperando a que ${lista[0]?.nombre ?? 'el anfitrión'} inicie la carrera…`;
  };
  red.alIniciar = (payload) => {
    if (payload.carreraId === J.carreraId) return;                          // repetido
    if (!Array.isArray(payload.grilla) || !payload.grilla.includes(red.miId)) return;   // no estoy en esa carrera
    if (J.estado === 'eleccion' || J.estado === 'cuenta' || J.estado === 'carrera') return;
    iniciarMulti(payload);
  };
  red.alEstado = (e) => {
    if (J.modo !== 'multi' || e.c !== J.carreraId) return;
    const p = J.part.find(x => x.id === e.i);
    if (p && p.tipo === 'remoto') {
      p.abandono = false;          // si llegan sus datos, está en carrera (aunque se haya dado por ido)
      p.obj.recibir(e, performance.now());
    }
    if (Array.isArray(e.b) && e.i === J.anfitrionCarrera) {
      const ahora = performance.now();
      for (const b of e.b) {
        const pb = J.part.find(x => x.id === 'bot' + b[0]);
        if (!pb || pb.tipo !== 'remoto') continue;
        pb.abandono = false;
        pb.obj.recibir({ t: e.t, x: b[1], y: b[2], p: b[3], v: b[4], d: b[5], pr: b[6], f: b[7], ...(b[7] ? { tt: b[8], mv: b[9] } : {}) }, ahora);
      }
    }
  };
  red.alFin = (r) => {
    if (J.modo !== 'multi' || r.carreraId !== J.carreraId) return;
    const p = J.part.find(x => x.id === r.i);
    if (p && p.tipo === 'remoto') { p.obj.terminado = true; p.obj.total = r.total; p.obj.mejor = r.mejor; }
  };
  // pausa compartida (solo afecta a quienes están corriendo esta misma carrera)
  red.alPausa = (m) => {
    if (J.modo !== 'multi' || m.carreraId !== J.carreraId) return;
    if (J.estado !== 'cuenta' && J.estado !== 'carrera') return;
    J.pausasVistas = J.pausasVistas || new Set();
    if (m.id && J.pausasVistas.has(m.id)) return;                            // repetido
    if (m.id) J.pausasVistas.add(m.id);
    const quien = String(m.nombre || '?').slice(0, 20);
    if (m.accion === 'pausar') pausarLocal(quien);
    else if (m.accion === 'continuar') reanudarConCuenta(quien);
  };
  // (solo anfitrión) un invitado chocó a uno de mis bots: el bot lo siente igual que si lo chocara yo
  red.alGolpe = (m) => {
    if (J.modo !== 'multi' || !m || m.c !== J.carreraId || J.anfitrionCarrera !== red.miId) return;
    if (J.estado !== 'carrera' && J.estado !== 'resultados') return;
    J.golpesVistos = J.golpesVistos || new Set();
    if (!m.id || J.golpesVistos.has(m.id)) return;                            // repetido
    J.golpesVistos.add(m.id);
    const bot = J.part.find(x => x.tipo === 'bot' && x.id === 'bot' + m.nb);
    const quien = J.part.find(x => x.tipo === 'remoto' && !x.esBot && x.id === m.de);
    if (!bot || !quien || terminado(bot)) return;
    // solo vale si ese jugador está de verdad cerca del bot. Se usa su ÚLTIMA posición recibida
    // (no la que se dibuja, que va un poco atrasada) y un margen amplio por el desfase de la red.
    const u = quien.obj.base || quien.obj;
    if (Math.hypot(u.x - bot.obj.x, u.y - bot.obj.y) > 8) return;
    const f = Math.max(0.3, Math.min(1.5, +m.f || 0.6));
    bot.obj.golpe(u.x, u.y, f, m.l === 1 || m.l === -1 ? m.l : 0);
  };
  red.alSalir = (id) => {
    const p = J.part.find(x => x.id === id);
    if (p && p.tipo === 'remoto' && !terminado(p)) p.abandono = true;
    if (id === J.anfitrionCarrera) for (const q of J.part) if (q.esBot && !terminado(q)) q.abandono = true;
  };
}

async function entrarSala(codigo, creador = false) {
  $('sala-estado').textContent = 'Conectando…';
  $('multi-entrar').classList.add('oculto');
  $('multi-sala').classList.remove('oculto');
  $('sala-codigo').textContent = codigo;
  try {
    await red.entrar(codigo, { nombre: miNombre(), version: CONFIG.VERSION, creador, foto: miFoto() });
  } catch (e) {
    $('sala-estado').textContent = 'No se pudo conectar: ' + e.message;
    $('multi-entrar').classList.remove('oculto');
    $('multi-sala').classList.add('oculto');
    await red.salir();
  }
}

// ---------------- resultados ----------------
function mostrarResultados() {
  J.estado = 'resultados';
  hud.mostrar(false);
  const G = J.resultadoGuardado;
  const c = J.yo.cron;
  const pos = clasificacion().findIndex(x => x.p === J.yo) + 1;
  $('res-titulo').textContent = J.part.length > 1 ? `Llegaste ${pos}º de ${J.part.length}` : 'Carrera terminada';
  let badge = '';
  if (G) {
    if (G.res.mejor_vuelta_ms < G.previos.vuelta) badge = '¡Nuevo récord personal de vuelta rápida!';
    $('res-guardado').textContent = G.guardado.online ? 'Resultado guardado en los récords de la oficina.'
      : G.guardado.prueba ? 'Modo de prueba: este resultado no se guarda.'
      : (G.guardado.error ? 'No se pudo guardar online (' + G.guardado.error + '); quedó guardado en este navegador.' : 'Resultado guardado en este navegador (Supabase no configurado).');
  }
  $('res-badge').textContent = badge;
  // mis vueltas
  const filas = c.vueltas.map((v, i) => `<tr><td>${i + 1}</td><td class="${v === c.mejor ? 'mejor' : ''}">${fmt(v)}</td><td>${v === c.mejor ? '—' : fmt(v - c.mejor, true)}</td></tr>`);
  filas.push(`<tr><td><b>Total</b></td><td><b>${fmt(c.total)}</b></td><td></td></tr>`);
  const nR = J.yo.reubicaciones || 0;
  if (nR) filas.push(`<tr><td colspan="3" class="sub">Reubicaciones con R: ${nR} (${(nR * CONFIG.PENALIZACION_R).toFixed(0)} s detenido, incluidos en el total)</td></tr>`);
  $('res-vueltas').innerHTML = '<thead><tr><th>Vuelta</th><th>Tiempo</th><th>Δ mejor</th></tr></thead><tbody>' + filas.join('') + '</tbody>';
  tablaClasificacion();
  mostrar('p-resultados');
}

const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const colorSeguro = (c) => (/^#[0-9a-fA-F]{6}$/.test(c) ? c : '#888888');

function tablaClasificacion() {
  const filas = clasificacion().map((x, i) => {
    const p = x.p;
    const vueltasHechas = Math.max(0, Math.floor(x.prog / pista.L));
    const tot = x.t ? fmt(x.total) : `en carrera (v${Math.min(J.vueltas, vueltasHechas + 1)})`;
    const mj = mejorDe(p);
    return `<tr class="${p === J.yo ? 'yo' : ''}"><td>${i + 1}</td><td>${esc(p.nombre)}</td><td>${tot}</td><td>${mj != null && isFinite(mj) ? fmt(mj) : '—'}</td></tr>`;
  });
  $('res-clasif').innerHTML = '<thead><tr><th>#</th><th>Piloto</th><th>Total</th><th>Mejor vuelta</th></tr></thead><tbody>' + filas.join('') + '</tbody>';
}

// ---------------- récords ----------------
function mostrarRecords() { mostrar('p-records'); cargarRecords(); }

// Una fila por persona: su mejor vuelta de todos los tiempos y la fecha en que la hizo.
async function cargarRecords() {
  const tb = $('tabla-records');
  tb.innerHTML = '<tr><td>Cargando…</td></tr>';
  const [admin, { filas, fuente }] = await Promise.all([revisarAdmin(miNombre()),
    obtenerRecords('mejor_vuelta_ms', null, 500)]);   // ya vienen de la más rápida a la más lenta
  const conX = admin && fuente === 'online';
  const vistos = new Set(), mejores = [];
  for (const f of filas) {
    const k = String(f.jugador).trim().toLowerCase();
    if (vistos.has(k)) continue;
    vistos.add(k); mejores.push(f);
  }
  const yo = miNombre().toLowerCase();
  const html = mejores.map((f) => {
    const fecha = new Date(f.creado_en).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' });
    return `<tr class="${String(f.jugador).trim().toLowerCase() === yo ? 'yo' : ''}"><td>${esc(f.jugador)}</td>
      <td class="mejor">${fmtMs(f.mejor_vuelta_ms)}</td><td>${esc(fecha)}</td>
      ${conX ? `<td><button class="quitar-record" data-id="${+f.id}" data-quien="${esc(f.jugador)}" title="Quitar este récord">✕</button></td>` : ''}</tr>`;
  });
  if (!mejores.length) html.push('<tr><td colspan="3">Todavía no hay carreras registradas. ¡Sé el primero!</td></tr>');
  tb.innerHTML = '<thead><tr><th>Nombre</th><th>Vuelta rápida</th><th>Fecha</th>' + (conX ? '<th></th>' : '') + '</tr></thead><tbody>' + html.join('') + '</tbody>';
  // (solo administrador) quitar un récord
  tb.querySelectorAll('.quitar-record').forEach(b => b.onclick = async () => {
    if (!confirm(`¿Quitar el récord de ${b.dataset.quien}? Dejará de aparecer para todos.`)) return;
    b.disabled = true;
    if (await ocultarRecord(+b.dataset.id)) cargarRecords();
    else { b.disabled = false; alert('No se pudo quitar el récord.'); }
  });
}

iniciar();
