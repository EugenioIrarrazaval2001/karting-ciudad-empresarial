-- ============================================================================
--  Karting Ciudad Empresarial — administrador de récords
--  Pegar completo en Supabase → SQL Editor → New query.
--  ANTES de apretar Run, cambia  PON-AQUI-TU-CLAVE  (más abajo) por tu clave secreta,
--  en minúsculas. Cámbiala SOLO en el editor de Supabase: este archivo es público.
--
--  Qué hace:
--    · agrega la columna "oculto" a los récords; los ocultos dejan de verse en el juego
--    · guarda la clave (cifrada) en un lugar que el juego no puede leer
--    · crea dos funciones: una comprueba la clave y otra oculta un récord si la clave es correcta
--  Para volver a mostrar un récord: Table Editor → carreras → poner "oculto" en false.
--  Para cambiar la clave: volver a correr este archivo con la clave nueva.
-- ============================================================================

alter table public.carreras add column if not exists oculto boolean not null default false;

-- el juego solo puede leer los récords que no están ocultos
drop policy if exists "leer records" on public.carreras;
create policy "leer records" on public.carreras
  for select to anon, authenticated using (not oculto);

-- la clave vive en un esquema aparte, sin acceso desde el juego
create schema if not exists privado;
revoke all on schema privado from anon, authenticated, public;
create table if not exists privado.clave_admin (
  unica boolean primary key default true check (unica),
  hash  text not null
);
alter table privado.clave_admin enable row level security;   -- sin políticas: nadie la lee desde el juego

insert into privado.clave_admin (unica, hash)
values (true, encode(sha256(convert_to(lower(trim('PON-AQUI-TU-CLAVE')), 'UTF8')), 'hex'))
on conflict (unica) do update set hash = excluded.hash;

-- ¿es esta la clave de administrador?
create or replace function public.kh_admin(clave text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare ok boolean;
begin
  select exists (
    select 1 from privado.clave_admin
    where hash = encode(sha256(convert_to(lower(trim(coalesce(clave, ''))), 'UTF8')), 'hex')
  ) into ok;
  if not ok then perform pg_sleep(0.3); end if;   -- frena a quien intente adivinar la clave
  return ok;
end $$;

-- oculta un récord (solo con la clave correcta)
create or replace function public.kh_ocultar(clave text, p_id bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not public.kh_admin(clave) then return false; end if;
  update public.carreras set oculto = true where id = p_id;
  return found;
end $$;

revoke all on function public.kh_admin(text) from public;
revoke all on function public.kh_ocultar(text, bigint) from public;
grant execute on function public.kh_admin(text) to anon, authenticated;
grant execute on function public.kh_ocultar(text, bigint) to anon, authenticated;
