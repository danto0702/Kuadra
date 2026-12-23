-- Pruebas del acceso de soporte (migracion 20261223001400): autorizacion, ingreso registrado y solo
-- lectura. Mismo mini framework que las otras pruebas; corre en su propia base (ver correr.sh).
\set ON_ERROR_STOP off
\set VERBOSITY terse
set client_min_messages = notice;

drop schema if exists kt cascade;
create schema kt;
create table kt.log (nombre text not null);
grant usage on schema kt to public;

create function kt.ok(p_nombre text) returns void language plpgsql security definer as $$
begin
  insert into kt.log values (p_nombre);
  raise notice 'ok - %', p_nombre;
end $$;
create function kt.afirma(p_cond boolean, p_nombre text) returns void language plpgsql as $$
begin
  if p_cond is not true then
    raise exception 'FAIL - %', p_nombre;
  end if;
  perform kt.ok(p_nombre);
end $$;
create function kt.falla(p_sql text, p_patron text, p_nombre text) returns void language plpgsql as $$
declare v_msg text; v_ok boolean := false;
begin
  begin
    execute p_sql;
    v_ok := true;
  exception when others then
    v_msg := sqlerrm;
  end;
  if v_ok then
    raise exception 'FAIL - % (se esperaba un error y no ocurrio)', p_nombre;
  end if;
  if v_msg not ilike '%' || p_patron || '%' then
    raise exception 'FAIL - % (error inesperado: %)', p_nombre, v_msg;
  end if;
  perform kt.ok(p_nombre || ' [' || p_patron || ']');
end $$;
create function kt.n(p_sql text) returns bigint language plpgsql as $$
declare v bigint;
begin execute p_sql into v; return v; end $$;
create function kt.id(p_tipo text, p_n int) returns uuid language sql immutable as $$
  select (case p_tipo when 'user' then '11' when 'org' then '22' when 'ruta' then '33' when 'cli' then '44'
                      when 'cred' then '55' when 'ses' then '77' when 'pago' then '88' when 'gasto' then 'aa' when 'mov' then 'bb' when 'ref' then 'cc' when 'psus' then 'dd' when 'abono' then 'ef' when 'grupo' then 'f1' else 'ee' end
          || '000000-0000-0000-0000-' || lpad(p_n::text, 12, '0'))::uuid
$$;
create function kt.como(p_user int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', kt.id('user', p_user), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function kt.anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'anon', true);
end $$;
create function kt.servicio() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'service_role', true);
end $$;
create function kt.root() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'none', true);
end $$;
create function kt.estado(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end $$;
create function kt.u(p int) returns uuid language sql immutable as $$ select kt.id('user', p) $$;
create function kt.o(p int) returns uuid language sql immutable as $$ select kt.id('org', p) $$;
create function kt.ver(p_vista text, p_id uuid default null, p_q text default null, p_org int default 1)
returns jsonb language sql as $$ select kuadra.soporte_ver(kt.o(p_org), p_vista, p_id, p_q) $$;
-- Filas de la empresa A que ve quien llama, sumando las tablas principales.
create function kt.visibles() returns bigint language sql as $$
  select (select count(*) from kuadra.clientes where org_id = kt.o(1))
       + (select count(*) from kuadra.creditos where org_id = kt.o(1))
       + (select count(*) from kuadra.cuotas where org_id = kt.o(1))
       + (select count(*) from kuadra.pagos where org_id = kt.o(1))
       + (select count(*) from kuadra.sesiones_caja where org_id = kt.o(1))
       + (select count(*) from kuadra.rutas where org_id = kt.o(1))
       + (select count(*) from kuadra.membresias where org_id = kt.o(1))
       + (select count(*) from kuadra.auditoria where org_id = kt.o(1))
$$;
create function kt.ingresos() returns bigint language sql security definer as $$
  select count(*) from kuadra.auditoria where org_id = kt.o(1) and accion = 'soporte_ingreso'
$$;

-- Usuarios: 1 admin A, 2 admin B, 3 cobrador A, 4 supervisor A, 6 y 7 administran la plataforma.
do $$
declare i int;
begin
  foreach i in array array[1, 2, 3, 4, 6, 7] loop
    insert into auth.users (id, email, email_confirmed_at) values (kt.u(i), 'persona' || i || '@ejemplo.co', now());
  end loop;
  insert into kuadra.organizaciones (id, nombre) values (kt.o(1), 'Org A'), (kt.o(2), 'Org B');
  insert into kuadra.perfiles (id, usuario, nombre, telefono) values
    (kt.u(1), 'admin.a', 'Admin A', '3111111111'), (kt.u(2), 'admin.b', 'Admin B', null),
    (kt.u(3), 'cobra.a', 'Cobrador A', '3222222222'), (kt.u(4), 'super.a', 'Supervisora A', null);
  insert into kuadra.plataforma_admins (user_id) values (kt.u(6)), (kt.u(7));
  insert into kuadra.membresias (org_id, perfil_id, rol) values
    (kt.o(1), kt.u(1), 'admin'), (kt.o(2), kt.u(2), 'admin'),
    (kt.o(1), kt.u(3), 'cobrador'), (kt.o(1), kt.u(4), 'supervisor');
  insert into kuadra.rutas (id, org_id, nombre, cobrador_id) values
    (kt.id('ruta', 1), kt.o(1), 'Ruta A', kt.u(3)), (kt.id('ruta', 2), kt.o(2), 'Ruta B', null);
  insert into kuadra.ruta_supervisores (org_id, ruta_id, perfil_id) values (kt.o(1), kt.id('ruta', 1), kt.u(4));
  insert into kuadra.clientes (id, org_id, ruta_id, nombre, apodo, documento, telefono, telefono_2, direccion, lat, lng) values
    (kt.id('cli', 1), kt.o(1), kt.id('ruta', 1), 'Rosa Gómez', 'La Esquina', 'DOC-SECRETO', 'TEL-SECRETO',
     'TEL2-SECRETO', 'DIR-SECRETA', 8.0801, -73.2201),
    (kt.id('cli', 2), kt.o(2), kt.id('ruta', 2), 'Cliente de B', null, null, null, null, null, null, null);
  insert into kuadra.referencias_cliente (org_id, cliente_id, nombre, telefono)
    values (kt.o(1), kt.id('cli', 1), 'REFERENCIA-SECRETA', 'TELREF-SECRETO');
  insert into kuadra.creditos (id, org_id, cliente_id, ruta_id, condiciones, capital, interes_total, total,
                               num_cuotas, fecha_inicio) values
    (kt.id('cred', 1), kt.o(1), kt.id('cli', 1), kt.id('ruta', 1), '{}', 30000, 0, 30000, 1, current_date);
  insert into kuadra.cuotas (org_id, credito_id, numero, vencimiento, valor)
    values (kt.o(1), kt.id('cred', 1), 1, current_date + 7, 30000);
  insert into kuadra.sesiones_caja (id, org_id, ruta_id, cobrador_id, fecha, base_inicial)
    values (kt.id('ses', 1), kt.o(1), kt.id('ruta', 1), kt.u(3), current_date, 50000);
  insert into kuadra.pagos (id, org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo,
                            cuenta_destino, monto, banco, referencia, estado_verificacion, comprobante_path)
    values (kt.id('pago', 1), kt.o(1), kt.id('cred', 1), kt.id('cli', 1), kt.id('ruta', 1), kt.u(3), kt.id('ses', 1),
            'digital', 'negocio', 4000, 'Nequi', 'REF-SECRETA', 'por_verificar', 'FOTO-SECRETA');
end $$;

-- (A) quien puede autorizar y con que datos
do $$
declare v_f text := 'select kuadra.autorizar_soporte(%L, %L, %s)';
begin
  perform kt.como(3);
  perform kt.afirma(kt.estado(format(v_f, kt.o(1), 'Motivo válido', 24)) = '42501', '(A) el cobrador no autoriza');
  perform kt.como(4);
  perform kt.afirma(kt.estado(format(v_f, kt.o(1), 'Motivo válido', 24)) = '42501', '(A) el supervisor no autoriza');
  perform kt.como(2);
  perform kt.afirma(kt.estado(format(v_f, kt.o(1), 'Motivo válido', 24)) = '42501', '(A) el admin de otra empresa no autoriza');
  perform kt.como(6);
  perform kt.afirma(kt.estado(format(v_f, kt.o(1), 'Motivo válido', 24)) = '42501', '(A) la plataforma no se autoriza a si misma');
  perform kt.anon();
  perform kt.afirma(kt.estado(format(v_f, kt.o(1), 'Motivo válido', 24)) = '42501', '(A) anon no autoriza');
  perform kt.como(1);
  perform kt.afirma(kt.estado(format(v_f, kt.o(1), '  abcd   ', 24)) = '22023', '(A) motivo corto (tras recortar)');
  perform kt.afirma(kt.estado(format(v_f, kt.o(1), repeat('x', 301), 24)) = '22023', '(A) motivo largo');
  perform kt.afirma(kt.estado(format(v_f, kt.o(1), 'Motivo válido', 48)) = '22023'
                    and kt.estado(format(v_f, kt.o(1), 'Motivo válido', 0)) = '22023'
                    and kt.estado(format(v_f, kt.o(1), 'Motivo válido', 720)) = '22023'
                    and kt.estado(format(v_f, kt.o(1), 'Motivo válido', 'null')) = '22023', '(A) solo 24, 72 o 168 horas');
  perform kt.afirma(kt.estado(format('insert into kuadra.concesiones_soporte (org_id, motivo, hasta) values (%L, ''directo'', now() + interval ''1 day'')', kt.o(1))) = '42501',
                    '(A) el admin no inserta concesiones directamente');
  perform kt.como(6);
  perform kt.afirma(kt.estado(format('insert into kuadra.concesiones_soporte (org_id, admin_id, motivo, hasta) values (%L, %L, ''directo'', now() + interval ''1 day'')', kt.o(1), kt.u(6))) = '42501',
                    '(A) la plataforma no inserta concesiones');
end $$;

-- (B) con la suscripcion en solo lectura tambien se autoriza
do $$
declare v jsonb;
begin
  update kuadra.suscripciones set vigente_hasta = current_date - 30, vigente_desde = current_date - 60 where org_id = kt.o(1);
  perform kt.como(1);
  perform kt.afirma(kt.estado(format('insert into kuadra.clientes (org_id, ruta_id, nombre) values (%L, %L, ''x'')', kt.o(1), kt.id('ruta', 1))) = 'KU402',
                    '(B) la empresa esta en solo lectura');
  v := kuadra.autorizar_soporte(kt.o(1), '  Revisar un saldo  ', 72);
  perform kt.afirma(v ->> 'motivo' = 'Revisar un saldo' and v ->> 'creada_por_nombre' = 'Admin A'
                    and v -> 'revocada' = 'false' and v -> 'ingresos' = '[]'
                    and (v ->> 'hasta')::timestamptz = (v ->> 'creada_en')::timestamptz + interval '72 hours',
                    '(B) autoriza por 3 dias en solo lectura');
  perform kt.afirma(kt.estado(format('select kuadra.autorizar_soporte(%L, ''Otro motivo'', 24)', kt.o(1))) = '55000',
                    '(B) no hay dos concesiones vigentes');
end $$;

-- (C) con permiso pero sin ingreso no se lee nada
do $$
begin
  perform kt.como(6);
  perform kt.afirma(kt.visibles() = 0, '(C) sin ingreso no lee ninguna tabla');
  perform kt.afirma(kt.n('select count(*) from kuadra.perfiles') = 0, '(C) sin ingreso no lee perfiles');
  perform kt.afirma(kt.estado('select kt.ver(''resumen'')') = '42501' and kt.estado('select kt.ver(''historial'')') = '42501'
                    and kt.estado('select kt.ver(''cliente'', kt.id(''cli'', 1))') = '42501', '(C) sin ingreso no lee por RPC');
  perform kt.falla(format('select kuadra.verificar_cadena_auditoria(%L)', kt.o(1)), 'Sin permiso', '(C) sin ingreso no recorre la auditoria');
  perform kt.afirma(jsonb_array_length(kuadra.plataforma_soporte()) = 1
                    and kuadra.plataforma_soporte(kt.o(1)) -> 0 ->> 'org_nombre' = 'Org A'
                    and kuadra.plataforma_soporte(kt.o(1)) -> 0 ->> 'motivo' = 'Revisar un saldo'
                    and kuadra.plataforma_soporte(kt.o(2)) = '[]', '(C) la plataforma ve que hay permiso');
  perform kt.como(1);
  perform kt.afirma(kt.estado(format('select kuadra.soporte_entrar(%L)', kt.o(1))) = '42501'
                    and kt.estado('select kuadra.plataforma_soporte()') = '42501'
                    and kt.estado('select kt.ver(''resumen'')') = '42501', '(C) la empresa no usa las funciones de plataforma');
  perform kt.como(3);
  perform kt.afirma(kt.estado(format('select kuadra.soporte_entrar(%L)', kt.o(1))) = '42501'
                    and kt.estado(format('select kuadra.soporte_estado(%L)', kt.o(1))) = '42501', '(C) el cobrador no entra ni consulta');
  perform kt.como(4);
  perform kt.afirma(kt.estado(format('select kuadra.soporte_estado(%L)', kt.o(1))) = '42501', '(C) el supervisor no consulta');
  perform kt.como(2);
  perform kt.afirma(kt.estado(format('select kuadra.soporte_estado(%L)', kt.o(1))) = '42501'
                    and kt.n('select count(*) from kuadra.concesiones_soporte') = 0, '(C) otra empresa no ve el permiso');
  perform kt.anon();
  perform kt.afirma(kt.estado(format('select kuadra.soporte_entrar(%L)', kt.o(1))) = '42501'
                    and kt.estado(format('select kuadra.soporte_estado(%L)', kt.o(1))) = '42501'
                    and kt.estado('select kuadra.plataforma_soporte()') = '42501'
                    and kt.estado('select kt.ver(''resumen'')') = '42501', '(C) anon no usa ninguna funcion');
end $$;

-- (D) ingreso: queda registrado una vez; con el se lee y no se escribe
do $$
declare v jsonb; w jsonb; v_todo text := '';
begin
  perform kt.como(6);
  v := kuadra.soporte_entrar(kt.o(1));
  w := kuadra.soporte_entrar(kt.o(1));
  perform kt.afirma(v = w and (v ->> 'ingreso_vence')::timestamptz = now() + interval '1 hour'
                    and (v ->> 'hasta')::timestamptz > (v ->> 'ingreso_vence')::timestamptz, '(D) ingreso por una hora');
  perform kt.afirma(kt.ingresos() = 1, '(D) repetir la llamada no duplica el registro');
  perform kt.afirma(kt.visibles() = 0 and kt.n('select count(*) from kuadra.clientes') = 0
                    and kt.n('select count(*) from kuadra.perfiles') = 0 and kt.estado('select kt.ver(''resumen'')') = 'ok',
                    '(D) con ingreso consulta por soporte_ver, pero las tablas siguen cerradas');
  perform kt.afirma(kt.estado('select kt.ver(''resumen'', null, null, 2)') = '42501', '(D) el permiso de A no sirve para B');

  v := kt.ver('resumen'); v_todo := v_todo || v::text;
  perform kt.afirma(v -> 'rutas' -> 0 ->> 'cobrador' = 'Cobrador A' and (v -> 'rutas' -> 0 ->> 'clientes')::int = 1
                    and jsonb_array_length(v -> 'personas') = 3 and jsonb_array_length(v -> 'cajas_abiertas') = 1
                    and v -> 'por_verificar' = '{"monto": 4000, "cantidad": 1}', '(D) vista resumen');
  v := kt.ver('clientes', null, 'gomez'); v_todo := v_todo || v::text;
  perform kt.afirma(jsonb_array_length(v) = 1 and (v -> 0 ->> 'creditos_vigentes')::int = 1
                    and jsonb_array_length(kt.ver('clientes', null, 'esquina')) = 1
                    and kt.ver('clientes', null, 'cliente de') = '[]', '(D) busqueda por nombre o apodo, solo de A');
  perform kt.afirma(kt.estado('select kt.ver(''clientes'', null, '' r '')') = '22023', '(D) la busqueda exige 2 letras');
  v := kt.ver('cliente', kt.id('cli', 1)); v_todo := v_todo || v::text;
  perform kt.afirma((v -> 'creditos' -> 0 ->> 'total')::int = 30000 and (v -> 'creditos' -> 0 ->> 'saldo')::int = 26000
                    and (v -> 'creditos' -> 0 -> 'cuotas' -> 0 ->> 'saldo')::int = 26000
                    and v -> 'creditos' -> 0 -> 'pagos' -> 0 ->> 'estado' = 'por_verificar', '(D) ficha del cliente');
  perform kt.afirma(kt.estado('select kt.ver(''cliente'', kt.id(''cli'', 2))') = '22023', '(D) no abre fichas de otra empresa');
  v := kt.ver('cajas'); v_todo := v_todo || v::text;
  perform kt.afirma(jsonb_array_length(v) = 1 and (v -> 0 ->> 'base_inicial')::int = 50000, '(D) vista cajas');
  v := kt.ver('historial'); v_todo := v_todo || v::text;
  perform kt.afirma(v -> 0 ->> 'accion' = 'soporte_ingreso' and v -> 0 ->> 'actor' = 'PascalIA'
                    and not (v -> 0) ? 'datos', '(D) el historial no trae datos');
  perform kt.afirma(v_todo !~ 'SECRET' and v_todo !~ '3111111111|3222222222' and v_todo !~ '8\.0801',
                    '(D) sin documento, telefonos, direccion, coordenadas, referencias ni fotos');
  perform kt.afirma(kt.estado('select kt.ver(''otra'')') = '22023', '(D) vista desconocida');

  perform kt.afirma(kt.estado(format('insert into kuadra.clientes (org_id, ruta_id, nombre) values (%L, %L, ''x'')', kt.o(1), kt.id('ruta', 1))) = '42501'
                    and kt.estado('update kuadra.pagos set monto = 1') = '42501'
                    and kt.estado('update kuadra.concesiones_soporte set hasta = now() + interval ''9 days''') = '42501'
                    and kt.estado(format('select kuadra.anular_pago(%L, ''soporte'')', kt.id('pago', 1))) = '42501'
                    and kt.estado(format('select kuadra.verificar_pago(%L, true, null)', kt.id('pago', 1))) = '42501'
                    and kt.estado(format('select * from kuadra.cerrar_sesion_caja(%L, 0)', kt.id('ses', 1))) = '42501'
                    and kt.estado(format('select kuadra.revocar_soporte(c.id) from kuadra.concesiones_soporte c')) = '42501'
                    and kt.estado(format('select kuadra.estado_cuenta(%L)', kt.id('cli', 1))) = '42501',
                    '(D) el permiso es de solo lectura');
  perform kt.como(1);
  perform kt.afirma((select nombre = 'Org A' from kuadra.organizaciones where id = kt.o(1)), '(D) la empresa sigue igual');
end $$;

-- (E) la empresa ve el ingreso, sin identidad de quien entro
do $$
declare v jsonb;
begin
  perform kt.como(1);
  v := kuadra.soporte_estado(kt.o(1));
  perform kt.afirma(v -> 'vigente' ->> 'motivo' = 'Revisar un saldo' and jsonb_array_length(v -> 'vigente' -> 'ingresos') = 1
                    and jsonb_array_length(v -> 'historial') = 1, '(E) la empresa ve el permiso y el ingreso');
  perform kt.afirma(v::text !~ (kt.u(6)::text) and v::text !~ 'persona6@', '(E) sin identidad ni correo de la plataforma');
  perform kt.root();
  perform kt.afirma((select count(*) = 1 from kuadra.plataforma_eventos where accion = 'soporte_ingreso' and org_id = kt.o(1) and actor = kt.u(6)),
                    '(E) queda el evento de plataforma');
  perform kt.afirma(kuadra.verificar_cadena_auditoria(kt.o(1)), '(E) la cadena de auditoria sigue integra');
end $$;

-- (F) otro administrador de plataforma no aprovecha el ingreso
do $$
begin
  perform kt.como(7);
  perform kt.afirma(kt.visibles() = 0 and kt.estado('select kt.ver(''resumen'')') = '42501', '(F) el ingreso de otro no sirve');
  perform kuadra.soporte_entrar(kt.o(1));
  perform kt.afirma(kt.visibles() = 0 and kt.estado('select kt.ver(''resumen'')') = 'ok' and kt.ingresos() = 2, '(F) su ingreso se registra aparte');
end $$;

-- (G) un ingreso de hace mas de una hora ya no lee; entrar de nuevo queda registrado
do $$
begin
  update kuadra.concesiones_soporte set ultimo_ingreso_en = now() - interval '61 minutes' where org_id = kt.o(1);
  perform kt.como(7);
  perform kt.afirma(kt.visibles() = 0 and kt.estado('select kt.ver(''resumen'')') = '42501', '(G) pasada la hora no lee');
  perform kuadra.soporte_entrar(kt.o(1));
  perform kt.afirma(kt.visibles() = 0 and kt.estado('select kt.ver(''resumen'')') = 'ok' and kt.ingresos() = 3, '(G) renovar es otro ingreso registrado');
end $$;

-- (H) revocada
do $$
begin
  perform kt.como(1);
  perform kuadra.revocar_soporte(c.id) from kuadra.concesiones_soporte c where c.org_id = kt.o(1);
  perform kt.ok('(H) la empresa quita el acceso (aun en solo lectura)');
end $$;
do $$
declare v jsonb;
begin
  perform kt.como(7);
  perform kt.afirma(kt.visibles() = 0 and kt.estado('select kt.ver(''resumen'')') = '42501', '(H) revocada: el siguiente llamado falla');
  perform kt.falla(format('select kuadra.soporte_entrar(%L)', kt.o(1)), 'ya venció', '(H) revocada: no se entra');
  perform kt.como(1);
  v := kuadra.soporte_estado(kt.o(1));
  perform kt.afirma(v -> 'vigente' = 'null' and v -> 'historial' -> 0 -> 'revocada' = 'true'
                    and jsonb_array_length(v -> 'historial' -> 0 -> 'ingresos') = 3, '(H) el historial conserva todo');
  perform kuadra.autorizar_soporte(kt.o(1), 'Segundo permiso', 24);
end $$;

-- (I) vencida
do $$
begin
  perform kt.como(6);
  perform kuadra.soporte_entrar(kt.o(1));
  perform kt.afirma(kt.estado('select kt.ver(''resumen'')') = 'ok', '(I) entra con el segundo permiso');
  perform kt.root();
  update kuadra.concesiones_soporte set hasta = creada_en + interval '1 millisecond' where motivo = 'Segundo permiso';
end $$;
do $$
declare v jsonb;
begin
  perform kt.como(6);
  perform kt.afirma(kt.visibles() = 0 and kt.estado('select kt.ver(''resumen'')') = '42501'
                    and kt.estado(format('select kuadra.soporte_entrar(%L)', kt.o(1))) = '42501'
                    and kuadra.plataforma_soporte() = '[]', '(I) vencida: no lee ni entra');
  perform kt.como(1);
  v := kuadra.soporte_estado(kt.o(1));
  perform kt.afirma(v -> 'vigente' = 'null' and jsonb_array_length(v -> 'historial') = 2
                    and v -> 'historial' -> 0 -> 'revocada' = 'false', '(I) vencida no es revocada');
  -- permiso dirigido a una sola persona de la plataforma (creado por el servidor)
  perform kt.root();
  insert into kuadra.concesiones_soporte (org_id, admin_id, motivo, creada_por, hasta)
    values (kt.o(2), kt.u(6), 'Solo para una persona', kt.u(2), now() + interval '1 day');
  perform kt.como(7);
  perform kt.afirma(kt.estado(format('select kuadra.soporte_entrar(%L)', kt.o(2))) = '42501'
                    and kuadra.plataforma_soporte() = '[]'
                    and kt.n('select count(*) from kuadra.concesiones_soporte where admin_id = kt.id(''user'', 6)') = 0,
                    '(I) un permiso dirigido no lo usa otro administrador');
  perform kt.como(6);
  perform kuadra.soporte_entrar(kt.o(2));
  perform kt.afirma(kt.ver('resumen', null, null, 2) -> 'rutas' -> 0 ->> 'nombre' = 'Ruta B', '(I) el destinatario si entra');
  perform kt.root();
  perform kt.afirma(kuadra.verificar_cadena_auditoria(kt.o(1)) and kuadra.verificar_cadena_auditoria(kt.o(2)),
                    '(I) cadenas de auditoria integras');
  insert into kuadra.organizaciones (id, nombre) values (kt.o(3), 'Org Carrera');
  insert into kuadra.membresias (org_id, perfil_id, rol) values (kt.o(3), kt.u(1), 'admin');
end $$;

do $$
declare v_faltan text;
begin
  select string_agg(l, ',') into v_faltan
    from unnest(array['A','B','C','D','E','F','G','H','I']) l
   where not exists (select 1 from kt.log where nombre like '(' || l || ')%');
  if v_faltan is not null then
    raise exception 'FAIL - casos sin ningun ok: %', v_faltan;
  end if;
  raise notice 'RESUMEN: % comprobaciones ok en 9 casos (soporte)', (select count(*) from kt.log);
end $$;
