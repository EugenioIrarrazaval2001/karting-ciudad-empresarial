// Récords históricos: tabla "carreras" en Supabase (compartida por toda la oficina)
// y siempre una copia local en el navegador (sirve también sin internet / sin Supabase).
import { supabase } from './supa.js';
import { CONFIG } from './config.js';

const LOCAL = 'kh_historial';

function leerLocal() {
  try { return JSON.parse(localStorage.getItem(LOCAL) || '[]'); } catch { return []; }
}

// ---- Administrador ----
// Si el nombre escrito es la clave de administrador, en RÉCORDS aparece una ✕ para quitar filas.
// La clave NO está en este código (que es público): la comprueba Supabase con una función propia
// (ver supabase/admin_records.sql). Sin esa función instalada, nadie es administrador.
let claveAdmin = null;
export async function revisarAdmin(nombre) {
  claveAdmin = null;
  const c = String(nombre).trim().toLowerCase();
  if (!c) return false;
  const sb = await supabase().catch(() => null);
  if (!sb) return false;
  try {
    const { data, error } = await sb.rpc('kh_admin', { clave: c });
    if (!error && data === true) claveAdmin = c;
  } catch { /* */ }
  return !!claveAdmin;
}

// quita un récord de la tabla (queda oculto en la base de datos, no se destruye)
export async function ocultarRecord(id) {
  if (!claveAdmin) return false;
  const sb = await supabase().catch(() => null);
  if (!sb) return false;
  const { data, error } = await sb.rpc('kh_ocultar', { clave: claveAdmin, p_id: id });
  return !error && data === true;
}

export async function guardarResultado(r) {
  const fila = {
    jugador: r.jugador.slice(0, 24),
    modo: r.modo,
    vueltas: r.vueltas_ms.length,
    tiempo_total_ms: Math.round(r.tiempo_total_ms),
    mejor_vuelta_ms: Math.round(r.mejor_vuelta_ms),
    tiempos_vuelta_ms: r.vueltas_ms.map(Math.round),
    posicion: r.posicion,
    participantes: r.participantes,
    version: CONFIG.VERSION,
  };
  // modo de prueba (?prueba en la dirección, o multijugador de prueba entre pestañas): no se
  // guarda nada, ni local ni online, para no ensuciar los récords reales con carreras de prueba
  const q = new URLSearchParams(location.search);
  if (q.has('prueba') || q.get('red') === 'local') return { online: false, prueba: true };
  // con la clave de administrador como nombre no se guarda nada (no es un piloto)
  if (await revisarAdmin(r.jugador)) return { online: false, prueba: true };
  const local = leerLocal();
  local.push({ ...fila, creado_en: new Date().toISOString() });
  try { localStorage.setItem(LOCAL, JSON.stringify(local.slice(-500))); } catch { /* */ }
  const sb = await supabase().catch(() => null);
  if (!sb) return { online: false };
  const { error } = await sb.from('carreras').insert(fila);
  if (error) { console.warn('Supabase insert', error); return { online: false, error: error.message }; }
  return { online: true };
}

// orden: 'mejor_vuelta_ms' | 'tiempo_total_ms'
// vueltas: null = todas las carreras (sirve para la mejor vuelta); un número = solo carreras de
// esa cantidad de vueltas (el tiempo total solo se compara entre carreras del mismo largo)
export async function obtenerRecords(orden, jugador = null, limite = 50, vueltas = null) {
  const sb = await supabase().catch(() => null);
  if (sb) {
    let q = sb.from('carreras').select('id,jugador,modo,vueltas,tiempo_total_ms,mejor_vuelta_ms,posicion,participantes,creado_en')
      .order(orden, { ascending: true }).limit(limite);
    if (vueltas) q = q.eq('vueltas', vueltas);
    if (jugador) q = q.ilike('jugador', jugador);
    const { data, error } = await q;
    if (!error) return { filas: data, fuente: 'online' };
    console.warn('Supabase select', error);
  }
  let filas = leerLocal();
  if (vueltas) filas = filas.filter(f => f.vueltas === vueltas);
  if (jugador) filas = filas.filter(f => f.jugador.toLowerCase() === jugador.toLowerCase());
  filas.sort((a, b) => a[orden] - b[orden]);
  return { filas: filas.slice(0, limite), fuente: 'local' };
}

// mejor vuelta personal previa (para avisar "¡nuevo récord personal!")
export async function mejoresPersonales(jugador) {
  const a = await obtenerRecords('mejor_vuelta_ms', jugador, 1);
  return { vuelta: a.filas[0]?.mejor_vuelta_ms ?? Infinity };
}
