-- Kuadra de PascalIA - preguntar si cerraron las sesiones de una persona.
--
-- Cuando la sesion de un telefono muere (cambio de PIN, token vencido...), la app necesita saber si
-- la cerraron a proposito (celular perdido: borra) o no (conserva lo no enviado y pide reconectar).
-- Se pregunta sin sesion, con la clave publicable: solo devuelve un booleano y hay que conocer el
-- UUID del perfil. Idempotente; solo agrega.

create or replace function kuadra.sesion_revocada(p_perfil_id uuid, p_inicio timestamptz)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
      from kuadra.perfiles p
     where p.id = p_perfil_id
       and p.sesiones_revocadas_en > p_inicio
  )
$$;

revoke all on function kuadra.sesion_revocada(uuid, timestamptz) from public;
grant execute on function kuadra.sesion_revocada(uuid, timestamptz) to anon, authenticated;

-- Sin USAGE, anon no puede llamar ni esta funcion. Todo lo demas del schema tiene revocado el acceso
-- de public y anon (supabase/tests/kuadra_test_sesion.sql lo comprueba).
grant usage on schema kuadra to anon;
