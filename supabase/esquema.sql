-- ============================================================================
--  Karting Ciudad Empresarial — esquema de Supabase
--  Pegar completo en Supabase → SQL Editor → New query → Run.
--  Crea la tabla de récords y las reglas de seguridad (RLS):
--    · cualquiera con el link del juego puede LEER los récords y AGREGAR su carrera
--    · nadie puede EDITAR ni BORRAR carreras desde el juego
--  El multijugador (Realtime broadcast/presence) no necesita tablas.
-- ============================================================================

create table if not exists public.carreras (
  id                 bigint generated always as identity primary key,
  creado_en          timestamptz not null default now(),
  jugador            text not null check (char_length(jugador) between 1 and 24),
  modo               text not null check (modo in ('solo', 'multi')),
  vueltas            int  not null check (vueltas between 1 and 50),
  tiempo_total_ms    int  not null check (tiempo_total_ms >= vueltas * 30000),   -- nadie da una vuelta en < 30 s
  mejor_vuelta_ms    int  not null check (mejor_vuelta_ms >= 30000),
  tiempos_vuelta_ms  int[],
  posicion           int,
  participantes      int,
  version            text
);

create index if not exists carreras_vuelta_rapida on public.carreras (mejor_vuelta_ms);
create index if not exists carreras_jugador on public.carreras (lower(jugador));

-- Permisos explícitos para el juego (funciona aunque el proyecto NO tenga marcado
-- "Grant API access to new tables automatically"): solo leer y agregar.
grant usage on schema public to anon, authenticated;
grant select, insert on public.carreras to anon, authenticated;
revoke update, delete, truncate on public.carreras from anon, authenticated;

alter table public.carreras enable row level security;

drop policy if exists "leer records" on public.carreras;
create policy "leer records" on public.carreras
  for select to anon, authenticated using (true);

drop policy if exists "agregar carrera" on public.carreras;
create policy "agregar carrera" on public.carreras
  for insert to anon, authenticated with check (true);

-- (sin políticas de update/delete: quedan bloqueados para el juego.
--  Para borrar una carrera de prueba, hazlo desde Table Editor en Supabase,
--  o instala el administrador de récords: ver admin_records.sql.)
