// ============================================================================
//  CONFIGURACIÓN — lo único que tienes que editar para activar el modo online.
//  Copia aquí la "Project URL" y la "anon public key" de tu proyecto Supabase
//  (Supabase → Project Settings → API). Ver GUIA_DEPLOY.md, paso 2.
//  La anon key es pública por diseño: la seguridad la dan las políticas RLS
//  definidas en supabase/esquema.sql.
// ============================================================================
export const CONFIG = {
  SUPABASE_URL: 'https://obakrjuzrmoeaiafoedt.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_ZDU7-tzi7tFGrDJyHn6DMg_oAtDCZVm',   // llave pública (publishable)

  VUELTAS: 10,               // vueltas por defecto (se cambian en el menú, de 1 a 50)
  MAX_JUGADORES: 8,          // personas por sala (límite de mensajes de Supabase gratis); con bots, máximo 14 karts
  PENALIZACION_R: 2.0,       // segundos detenido al reubicarse con R (el reloj sigue corriendo)
  VERSION: '1.13.0',
};

export const hayOnline = () => !!(CONFIG.SUPABASE_URL && CONFIG.SUPABASE_ANON_KEY);
