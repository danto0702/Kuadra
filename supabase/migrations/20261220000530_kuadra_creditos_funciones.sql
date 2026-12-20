-- Kuadra de PascalIA - Etapa 2B / migracion 8: crear_credito y renovar_credito.
-- El plan de cuotas lo calcula el cliente (motor TypeScript, tambien offline); el servidor VALIDA
-- invariantes y lo guarda, sin recalcular. Idempotente por id (UUID generado en el cliente).

-- Compara un credito existente con los datos recibidos (reintentos idempotentes).
create or replace function kuadra.credito_coincide(
  p_id uuid, p_org uuid, p_cliente uuid, p_ruta uuid, p_plantilla uuid, p_condiciones jsonb,
  p_capital bigint, p_interes bigint, p_fecha date, p_refinanciado uuid, p_cuotas jsonb)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from kuadra.creditos c
     where c.id = p_id and c.org_id = p_org and c.cliente_id = p_cliente and c.ruta_id = p_ruta
       and c.plantilla_id is not distinct from p_plantilla
       and c.condiciones = p_condiciones
       and c.capital = p_capital and c.interes_total = p_interes and c.fecha_inicio = p_fecha
       and c.refinanciado_desde_id is not distinct from p_refinanciado
       and c.num_cuotas = jsonb_array_length(p_cuotas)
       and (select coalesce(jsonb_agg(jsonb_build_object('numero', q.numero, 'vencimiento', q.vencimiento,
                                                         'valor', q.valor) order by q.numero), '[]'::jsonb)
              from kuadra.cuotas q where q.credito_id = c.id) = p_cuotas)
$$;

-- Nucleo compartido. p_renovacion = true exige refinanciado_desde_id y liquida el credito anterior.
create or replace function kuadra.crear_credito_interno(p jsonb, p_renovacion boolean)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid        uuid := auth.uid();
  v_id         uuid;
  v_org        uuid;
  v_cliente    uuid;
  v_ruta       uuid;
  v_plantilla  uuid;
  v_cond       jsonb;
  v_capital    bigint;
  v_interes    bigint;
  v_fecha      date;
  v_refin      uuid;
  v_des        jsonb;
  v_des_metodo text;
  v_ses_id     uuid;
  v_cuotas_in  jsonb;
  v_cuotas     jsonb;
  v_n          integer;
  v_rol        kuadra.rol_miembro;
  v_cli        kuadra.clientes%rowtype;
  v_org_cfg    jsonb;
  v_tope       bigint;
  v_ant        kuadra.creditos%rowtype;
  v_valor_ant  bigint;
  v_pagado_ant bigint;
  v_saldo_ant  bigint := 0;
  v_efectivo   bigint;
  v_ses        kuadra.sesiones_caja%rowtype;
  v_filas      integer;
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'La solicitud debe ser un objeto JSON' using errcode = '22023';
  end if;

  -- 1. Parseo (los errores de tipo salen como 22P02: dinero y fechas deben venir bien formados)
  v_id := (p ->> 'id')::uuid;
  v_org := (p ->> 'org_id')::uuid;
  v_cliente := (p ->> 'cliente_id')::uuid;
  v_ruta := (p ->> 'ruta_id')::uuid;
  v_plantilla := nullif(p ->> 'plantilla_id', '')::uuid;
  v_cond := p -> 'condiciones';
  v_capital := (p ->> 'capital')::bigint;
  v_interes := (p ->> 'interes_total')::bigint;
  v_fecha := (p ->> 'fecha_inicio')::date;
  v_refin := nullif(p ->> 'refinanciado_desde_id', '')::uuid;
  v_cuotas_in := p -> 'cuotas';
  v_des := coalesce(p -> 'desembolso', '{}'::jsonb);
  v_des_metodo := coalesce(v_des ->> 'metodo', 'ninguno');
  v_ses_id := nullif(v_des ->> 'sesion_caja_id', '')::uuid;
  if v_id is null or v_org is null or v_cliente is null or v_ruta is null
     or v_capital is null or v_interes is null or v_fecha is null then
    raise exception 'Faltan campos obligatorios (id, org_id, cliente_id, ruta_id, capital, interes_total, fecha_inicio)'
      using errcode = '22023';
  end if;
  if p_renovacion and v_refin is null then
    raise exception 'La renovacion exige refinanciado_desde_id' using errcode = '22023';
  end if;
  if v_cond is null or jsonb_typeof(v_cond) <> 'object' then
    raise exception 'condiciones debe ser un objeto JSON' using errcode = '22023';
  end if;
  if jsonb_typeof(v_cuotas_in) is distinct from 'array' or jsonb_array_length(v_cuotas_in) = 0 then
    raise exception 'cuotas debe ser una lista no vacia' using errcode = '22023';
  end if;
  if v_des_metodo not in ('efectivo', 'transferencia', 'ninguno') then
    raise exception 'desembolso.metodo invalido: %', v_des_metodo using errcode = '22023';
  end if;

  -- 2. Permisos por rol (antes de revelar nada sobre la existencia del credito)
  v_rol := kuadra.rol_en(v_org);
  if v_rol is null or v_rol not in ('admin', 'supervisor', 'cobrador') or not kuadra.ruta_visible(v_org, v_ruta) then
    raise exception 'Sin permiso para crear creditos en esta ruta' using errcode = '42501';
  end if;
  select o.config into v_org_cfg from kuadra.organizaciones o where o.id = v_org;
  if v_rol = 'cobrador' and coalesce(v_org_cfg ->> 'cobrador_crea_creditos', 'false') <> 'true' then
    raise exception 'La organizacion no permite que el cobrador cree creditos' using errcode = '42501';
  end if;

  -- 3. Cuotas normalizadas (numero, vencimiento, valor) ordenadas por numero
  select jsonb_agg(jsonb_build_object('numero', x.numero, 'vencimiento', x.vencimiento, 'valor', x.valor)
                   order by x.numero)
    into v_cuotas
    from (select (e ->> 'numero')::integer as numero, (e ->> 'vencimiento')::date as vencimiento,
                 (e ->> 'valor')::bigint as valor
            from jsonb_array_elements(v_cuotas_in) e) x;
  v_n := jsonb_array_length(v_cuotas);

  -- 4. Idempotencia: mismo id y mismos datos devuelve el existente; datos distintos es un error.
  if exists (select 1 from kuadra.creditos c where c.id = v_id) then
    if kuadra.credito_coincide(v_id, v_org, v_cliente, v_ruta, v_plantilla, v_cond, v_capital, v_interes,
                               v_fecha, v_refin, v_cuotas) then
      return v_id;
    end if;
    raise exception 'Ya existe un credito con ese id y datos distintos' using errcode = '23505';
  end if;

  -- 5. Validaciones de negocio
  if v_capital <= 0 or v_interes < 0 then
    raise exception 'capital debe ser > 0 e interes_total >= 0' using errcode = '22023';
  end if;
  if coalesce(v_cond ->> 'modalidad', '') not in ('tasa_fija_capital', 'saldo_insoluto', 'cuota_fija', 'abono_libre')
     or coalesce(v_cond ->> 'frecuencia', '') not in ('diaria', 'semanal', 'quincenal', 'mensual', 'cada_k_dias') then
    raise exception 'condiciones.modalidad y condiciones.frecuencia son obligatorias y validas' using errcode = '22023';
  end if;
  if (v_cond ->> 'frecuencia') = 'cada_k_dias' and coalesce(v_cond ->> 'cada_k_dias', '') !~ '^[1-9][0-9]{0,3}$' then
    raise exception 'condiciones.cada_k_dias debe ser un entero > 0' using errcode = '22023';
  end if;
  if v_cond ? 'dias_gracia' and coalesce(v_cond ->> 'dias_gracia', '') !~ '^[0-9]{1,4}$' then
    raise exception 'condiciones.dias_gracia debe ser un entero >= 0' using errcode = '22023';
  end if;
  if v_cond ? 'tasa_bp' and coalesce(v_cond ->> 'tasa_bp', '') !~ '^[0-9]{1,9}$' then
    raise exception 'condiciones.tasa_bp debe ser un entero >= 0 (puntos basicos)' using errcode = '22023';
  end if;

  if exists (
    select 1 from (
      select (e ->> 'numero')::integer as numero, (e ->> 'vencimiento')::date as venc, (e ->> 'valor')::bigint as valor,
             row_number() over (order by (e ->> 'numero')::integer) as pos,
             lag((e ->> 'vencimiento')::date) over (order by (e ->> 'numero')::integer) as venc_prev
        from jsonb_array_elements(v_cuotas_in) e) q
     where q.numero is distinct from q.pos::integer) then
    raise exception 'Los numeros de cuota deben ser 1..% consecutivos y sin repetir', v_n using errcode = '22023';
  end if;
  if exists (
    select 1 from (
      select (e ->> 'vencimiento')::date as venc, (e ->> 'valor')::bigint as valor,
             lag((e ->> 'vencimiento')::date) over (order by (e ->> 'numero')::integer) as venc_prev
        from jsonb_array_elements(v_cuotas_in) e) q
     where q.venc is null or q.venc <= v_fecha or (q.venc_prev is not null and q.venc <= q.venc_prev)) then
    raise exception 'Los vencimientos deben ser estrictamente crecientes y posteriores a fecha_inicio'
      using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(v_cuotas) e where (e ->> 'valor')::bigint is null
                                                                or (e ->> 'valor')::bigint <= 0) then
    raise exception 'Todas las cuotas deben tener valor > 0' using errcode = '22023';
  end if;
  if (select sum((e ->> 'valor')::bigint) from jsonb_array_elements(v_cuotas) e) <> v_capital + v_interes then
    raise exception 'La suma de las cuotas debe ser igual a capital + interes_total' using errcode = '22023';
  end if;

  select * into v_cli from kuadra.clientes c where c.org_id = v_org and c.id = v_cliente;
  if not found or v_cli.ruta_id <> v_ruta then
    raise exception 'El cliente no existe en esa ruta' using errcode = '22023';
  end if;
  if v_cli.bloqueado and v_rol <> 'admin' then
    raise exception 'Cliente bloqueado: solo un administrador puede otorgarle credito' using errcode = '42501';
  end if;
  if v_plantilla is not null
     and not exists (select 1 from kuadra.plantillas_credito t where t.org_id = v_org and t.id = v_plantilla) then
    raise exception 'La plantilla no existe en la organizacion' using errcode = '22023';
  end if;
  if v_rol = 'cobrador' then
    select m.tope_credito into v_tope from kuadra.membresias m where m.org_id = v_org and m.perfil_id = v_uid;
    if v_tope is not null and v_capital > v_tope then
      raise exception 'El capital supera el tope de credito del cobrador (%)', v_tope using errcode = '42501';
    end if;
    -- cupo = 0 significa "sin cupo definido" (sin limite); cupo > 0 limita el capital. Solo aplica al cobrador:
    -- admin y supervisor pueden superar el cupo conscientemente.
    if v_cli.cupo > 0 and v_capital > v_cli.cupo then
      raise exception 'El capital supera el cupo del cliente (%)', v_cli.cupo using errcode = '42501';
    end if;
  end if;

  -- 6. Renovacion: se bloquean primero las cuotas del anterior (mismo orden que asignar_pago).
  if v_refin is not null then
    perform 1 from kuadra.cuotas c where c.credito_id = v_refin order by c.vencimiento, c.numero for update;
    select * into v_ant from kuadra.creditos c where c.org_id = v_org and c.id = v_refin;
    if not found then
      raise exception 'El credito a refinanciar no existe en la organizacion' using errcode = '22023';
    end if;
    if v_ant.cliente_id <> v_cliente then
      raise exception 'El credito a refinanciar es de otro cliente' using errcode = '22023';
    end if;
    if p_renovacion and v_ant.estado <> 'activo' then
      raise exception 'Solo se renueva un credito activo (estado actual: %)', v_ant.estado using errcode = '55000';
    end if;
    if not p_renovacion and v_ant.estado not in ('activo', 'pagado', 'refinanciado') then
      raise exception 'El credito referenciado no admite refinanciacion (estado: %)', v_ant.estado using errcode = '55000';
    end if;
    if p_renovacion then
      select coalesce(sum(c.valor), 0) into v_valor_ant from kuadra.cuotas c where c.credito_id = v_ant.id;
      select coalesce(sum(a.monto), 0) into v_pagado_ant
        from kuadra.asignaciones_pago a join kuadra.pagos pg on pg.id = a.pago_id
       where a.credito_id = v_ant.id and a.revertida_en is null
         and pg.anulado_en is null and pg.estado_verificacion <> 'rechazado';
      v_saldo_ant := v_valor_ant - v_pagado_ant;
    end if;
  end if;

  -- 7. Desembolso en efectivo = capital - saldo descontado (la compensacion no mueve caja)
  v_efectivo := v_capital - v_saldo_ant;
  if v_efectivo < 0 then
    raise exception 'El saldo del credito anterior (%) supera el nuevo capital (%)', v_saldo_ant, v_capital
      using errcode = '22023';
  end if;
  if v_des_metodo = 'efectivo' then
    if v_ses_id is null then
      raise exception 'El desembolso en efectivo exige sesion_caja_id' using errcode = '22023';
    end if;
    select * into v_ses from kuadra.sesiones_caja s where s.org_id = v_org and s.id = v_ses_id;
    if not found or v_ses.ruta_id <> v_ruta then
      raise exception 'La sesion de caja no existe en esa ruta' using errcode = '22023';
    end if;
    if not kuadra.sesion_acepta_registro(v_org, v_ses_id) then
      raise exception 'La sesion de caja no admite registros (cerrada o en precierre)' using errcode = '55000';
    end if;
  end if;

  -- 8. Escritura (una sola transaccion: la de la llamada)
  insert into kuadra.creditos (id, org_id, cliente_id, ruta_id, plantilla_id, condiciones, capital, interes_total,
                               total, num_cuotas, fecha_inicio, refinanciado_desde_id)
  values (v_id, v_org, v_cliente, v_ruta, v_plantilla, v_cond, v_capital, v_interes, v_capital + v_interes, v_n,
          v_fecha, v_refin)
  on conflict (id) do nothing;
  get diagnostics v_filas = row_count;
  if v_filas = 0 then
    -- Carrera con otra llamada del mismo id: se vuelve a comparar.
    if kuadra.credito_coincide(v_id, v_org, v_cliente, v_ruta, v_plantilla, v_cond, v_capital, v_interes,
                               v_fecha, v_refin, v_cuotas) then
      return v_id;
    end if;
    raise exception 'Ya existe un credito con ese id y datos distintos' using errcode = '23505';
  end if;

  insert into kuadra.cuotas (org_id, credito_id, numero, vencimiento, valor)
  select v_org, v_id, (e ->> 'numero')::integer, (e ->> 'vencimiento')::date, (e ->> 'valor')::bigint
    from jsonb_array_elements(v_cuotas) e;

  if p_renovacion then
    if v_saldo_ant > 0 then
      insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo,
                                cuenta_destino, monto, referencia, estado_verificacion, origen)
      values (v_org, v_ant.id, v_ant.cliente_id, v_ant.ruta_id, null, null, 'compensacion', null, v_saldo_ant,
              null, 'no_aplica', 'oficina');
    end if;
    update kuadra.creditos set estado = 'refinanciado' where id = v_ant.id;
    insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
    values (v_org, v_uid, 'renovar_credito', 'creditos', v_ant.id,
            jsonb_build_object('credito_nuevo_id', v_id, 'saldo_compensado', v_saldo_ant, 'capital_nuevo', v_capital,
                               'efectivo_entregado', v_efectivo));
  end if;

  if v_des_metodo = 'efectivo' and v_efectivo > 0 then
    insert into kuadra.movimientos_caja (org_id, sesion_caja_id, ruta_id, tipo, monto, nota, credito_id, creado_por)
    values (v_org, v_ses_id, v_ruta, 'desembolso_credito', v_efectivo,
            case when p_renovacion then 'Desembolso de renovacion (capital menos saldo descontado)'
                 else 'Desembolso de credito' end,
            v_id, v_uid);
  end if;

  return v_id;
end
$$;

create or replace function kuadra.crear_credito(p jsonb)
returns uuid
language sql security definer set search_path = ''
as $$ select kuadra.crear_credito_interno(p, false) $$;

create or replace function kuadra.renovar_credito(p jsonb)
returns uuid
language sql security definer set search_path = ''
as $$ select kuadra.crear_credito_interno(p, true) $$;

revoke all on function
  kuadra.credito_coincide(uuid, uuid, uuid, uuid, uuid, jsonb, bigint, bigint, date, uuid, jsonb),
  kuadra.crear_credito_interno(jsonb, boolean), kuadra.crear_credito(jsonb), kuadra.renovar_credito(jsonb)
  from public, anon, authenticated;
grant execute on function kuadra.crear_credito(jsonb), kuadra.renovar_credito(jsonb) to authenticated, service_role;
