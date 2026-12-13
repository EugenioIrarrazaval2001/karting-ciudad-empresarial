// Cliente Supabase compartido (se carga solo si está configurado en config.js).
import { CONFIG, hayOnline } from './config.js';
import { clienteLocal } from './red_local.js';

let cliente = null, cargando = null;

// ?red=local en la URL: multijugador de prueba entre pestañas del mismo PC (sin Supabase)
export const redLocal = new URLSearchParams(location.search).get('red') === 'local';

export async function supabase() {
  if (!hayOnline()) return null;
  if (cliente) return cliente;
  if (!cargando) {
    cargando = import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm').then(({ createClient }) => {
      cliente = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
        auth: { persistSession: false },
        realtime: { params: { eventsPerSecond: 40 } },
      });
      return cliente;
    });
  }
  return cargando;
}

// cliente para los canales en tiempo real del multijugador
export async function clienteRealtime() {
  if (redLocal) return clienteLocal();
  return supabase();
}

export const multijugadorDisponible = () => redLocal || hayOnline();
