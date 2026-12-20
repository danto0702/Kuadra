-- Kuadra de PascalIA - Etapa 1 / migracion 1: modelo base.
-- Todo vive en el schema "kuadra". No se toca public, auth ni otros schemas
-- (solo se referencia auth.users y se lee auth.uid()/auth.jwt()).
-- Migracion idempotente: se puede volver a ejecutar sin efectos adicionales.
-- Dinero: bigint en pesos (nunca numeric con decimales ni float).

create schema if not exists kuadra;
comment on schema kuadra is 'Kuadra de PascalIA: SaaS de cobranzas multi-empresa.';

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
do $$ begin create type kuadra.rol_miembro as enum ('admin', 'supervisor', 'cobrador', 'bodeguero');
exception when duplicate_object then null; end $$;
do $$ begin create type kuadra.metodo_pago as enum ('efectivo', 'digital');
exception when duplicate_object then null; end $$;
do $$ begin create type kuadra.cuenta_destino as enum ('negocio', 'cobrador');
exception when duplicate_object then null; end $$;
do $$ begin create type kuadra.estado_verificacion as enum ('no_aplica', 'por_verificar', 'verificado', 'rechazado');
exception when duplicate_object then null; end $$;
do $$ begin create type kuadra.estado_credito as enum ('activo', 'pagado', 'refinanciado', 'castigado', 'anulado');
exception when duplicate_object then null; end $$;
do $$ begin create type kuadra.estado_sesion_caja as enum ('abierta', 'precerrada', 'cerrada');
exception when duplicate_object then null; end $$;
do $$ begin create type kuadra.tipo_mov_caja as enum ('base_inicial', 'inyeccion', 'entrega_parcial', 'desembolso_credito');
exception when duplicate_object then null; end $$;
do $$ begin create type kuadra.origen_pago as enum ('campo', 'oficina');
exception when duplicate_object then null; end $$;
do $$ begin create type kuadra.tipo_novedad as enum ('no_encontrado', 'local_cerrado', 'promesa_pago', 'viajo', 'otro');
exception when duplicate_object then null; end $$;
do $$ begin create type kuadra.frecuencia_pago as enum ('diaria', 'semanal', 'quincenal', 'mensual', 'cada_k_dias');
exception when duplicate_object then null; end $$;
do $$ begin create type kuadra.modalidad_credito as enum ('tasa_fija_capital', 'saldo_insoluto', 'cuota_fija', 'abono_libre');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- Capa organizacional
-- ---------------------------------------------------------------------------
create table if not exists kuadra.organizaciones (
  id            uuid primary key default gen_random_uuid(),
  nombre        text not null check (length(btrim(nombre)) > 0),
  moneda        text not null default 'COP' check (moneda ~ '^[A-Z]{3}$'),
  pais          text not null default 'CO'  check (pais ~ '^[A-Z]{2}$'),
  zona_horaria  text not null default 'America/Bogota',
  -- Configuracion libre por organizacion (p. ej. ventana_anulacion_min, default 10).
  config        jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object'),
  activa        boolean not null default true,
  creada_en     timestamptz not null default now()
);

create table if not exists kuadra.perfiles (
  id                      uuid primary key references auth.users (id),
  usuario                 text not null,
  nombre                  text not null check (length(btrim(nombre)) > 0),
  telefono                text,
  pin_intentos_fallidos   integer not null default 0 check (pin_intentos_fallidos >= 0),
  bloqueado_hasta         timestamptz,
  creado_en               timestamptz not null default now(),
  constraint perfiles_usuario_formato check (usuario = lower(usuario) and usuario ~ '^[a-z0-9._-]{3,32}$'),
  constraint perfiles_usuario_uq unique (usuario)
);

create table if not exists kuadra.membresias (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid not null references kuadra.organizaciones (id),
  perfil_id          uuid not null references kuadra.perfiles (id),
  rol                kuadra.rol_miembro not null,
  activo             boolean not null default true,
  tope_gasto_diario  bigint check (tope_gasto_diario >= 0),
  tope_credito       bigint check (tope_credito >= 0),
  creada_en          timestamptz not null default now(),
  constraint membresias_org_id_uq unique (org_id, id),
  constraint membresias_org_perfil_uq unique (org_id, perfil_id)
);
create index if not exists membresias_perfil_idx on kuadra.membresias (perfil_id);

create table if not exists kuadra.plataforma_admins (
  user_id    uuid primary key references auth.users (id),
  creado_en  timestamptz not null default now()
);

create table if not exists kuadra.concesiones_soporte (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references kuadra.organizaciones (id),
  admin_id    uuid not null references kuadra.plataforma_admins (user_id),
  motivo      text not null check (length(btrim(motivo)) > 0),
  creada_por  uuid default auth.uid() references kuadra.perfiles (id),
  creada_en   timestamptz not null default now(),
  hasta       timestamptz not null,
  constraint concesiones_hasta_chk check (hasta > creada_en)
);
create index if not exists concesiones_org_idx on kuadra.concesiones_soporte (org_id, admin_id, hasta);

create table if not exists kuadra.rutas (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references kuadra.organizaciones (id),
  nombre       text not null check (length(btrim(nombre)) > 0),
  cobrador_id  uuid,
  activa       boolean not null default true,
  creada_en    timestamptz not null default now(),
  constraint rutas_org_id_uq unique (org_id, id),
  constraint rutas_cobrador_fk foreign key (org_id, cobrador_id)
    references kuadra.membresias (org_id, perfil_id)
);
create index if not exists rutas_cobrador_idx on kuadra.rutas (org_id, cobrador_id);

create table if not exists kuadra.ruta_supervisores (
  org_id     uuid not null references kuadra.organizaciones (id),
  ruta_id    uuid not null,
  perfil_id  uuid not null,
  creada_en  timestamptz not null default now(),
  primary key (ruta_id, perfil_id),
  constraint ruta_sup_ruta_fk foreign key (org_id, ruta_id) references kuadra.rutas (org_id, id),
  constraint ruta_sup_perfil_fk foreign key (org_id, perfil_id) references kuadra.membresias (org_id, perfil_id)
);
create index if not exists ruta_sup_perfil_idx on kuadra.ruta_supervisores (org_id, perfil_id);

create table if not exists kuadra.clientes (
  id                              uuid primary key default gen_random_uuid(),
  org_id                          uuid not null references kuadra.organizaciones (id),
  ruta_id                         uuid not null,
  nombre                          text not null check (length(btrim(nombre)) > 0),
  apodo                           text,   -- apodo o nombre del negocio (busqueda rapida en calle)
  documento                       text,
  telefono                        text,
  telefono_2                      text,
  direccion                       text,
  lat                             double precision check (lat between -90 and 90),
  lng                             double precision check (lng between -180 and 180),
  calificacion                    text not null default 'B' check (calificacion in ('A', 'B', 'C', 'D')),
  cupo                            bigint not null default 0 check (cupo >= 0),
  bloqueado                       boolean not null default false,
  motivo_bloqueo                  text,
  consentimiento_datos_en         timestamptz,
  consentimiento_canal            text,
  consentimiento_version_politica text,
  foto_fachada_path               text,
  foto_documento_path             text,
  creado_por                      uuid default auth.uid() references kuadra.perfiles (id),
  -- sincronizacion
  client_created_at               timestamptz,
  synced_at                       timestamptz default now(),
  dispositivo_id                  text,
  creada_en                       timestamptz not null default now(),
  constraint clientes_org_id_uq unique (org_id, id),
  constraint clientes_ruta_fk foreign key (org_id, ruta_id) references kuadra.rutas (org_id, id),
  constraint clientes_bloqueo_motivo_chk check (not bloqueado or length(btrim(coalesce(motivo_bloqueo, ''))) > 0),
  constraint clientes_consentimiento_chk check (
    consentimiento_datos_en is null
    or (consentimiento_canal is not null and consentimiento_version_politica is not null))
);
create index if not exists clientes_ruta_idx on kuadra.clientes (org_id, ruta_id);
create index if not exists clientes_apodo_idx on kuadra.clientes (org_id, lower(apodo) text_pattern_ops);
create index if not exists clientes_nombre_idx on kuadra.clientes (org_id, lower(nombre) text_pattern_ops);
create index if not exists clientes_documento_idx on kuadra.clientes (org_id, documento) where documento is not null;
create index if not exists clientes_creado_por_idx on kuadra.clientes (creado_por);

create table if not exists kuadra.referencias_cliente (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references kuadra.organizaciones (id),
  cliente_id  uuid not null,
  nombre      text not null check (length(btrim(nombre)) > 0),
  telefono    text,
  parentesco  text,
  es_codeudor boolean not null default false,
  creada_en   timestamptz not null default now(),
  constraint referencias_cliente_fk foreign key (org_id, cliente_id) references kuadra.clientes (org_id, id)
);
create index if not exists referencias_cliente_idx on kuadra.referencias_cliente (org_id, cliente_id);

create table if not exists kuadra.novedades_cliente (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid not null references kuadra.organizaciones (id),
  cliente_id         uuid not null,
  ruta_id            uuid not null,
  cobrador_id        uuid default auth.uid() references kuadra.perfiles (id),
  tipo               kuadra.tipo_novedad not null,
  fecha_promesa      date,
  nota               text,
  lat                double precision check (lat between -90 and 90),
  lng                double precision check (lng between -180 and 180),
  client_created_at  timestamptz,
  synced_at          timestamptz default now(),
  dispositivo_id     text,
  creada_en          timestamptz not null default now(),
  constraint novedades_cliente_fk foreign key (org_id, cliente_id) references kuadra.clientes (org_id, id),
  constraint novedades_ruta_fk foreign key (org_id, ruta_id) references kuadra.rutas (org_id, id),
  constraint novedades_promesa_chk check (tipo <> 'promesa_pago' or fecha_promesa is not null)
);
create index if not exists novedades_cliente_idx on kuadra.novedades_cliente (org_id, cliente_id, creada_en desc);
create index if not exists novedades_ruta_idx on kuadra.novedades_cliente (org_id, ruta_id);
create index if not exists novedades_cobrador_idx on kuadra.novedades_cliente (cobrador_id);

-- ---------------------------------------------------------------------------
-- Capa contractual
-- ---------------------------------------------------------------------------
-- Condiciones 100 % configurables por organizacion. Las tasas son enteros en puntos
-- basicos (100 pb = 1 %). Segun la modalidad: tasa_fija_capital = tasa total sobre el
-- capital; saldo_insoluto/cuota_fija = tasa por periodo de la frecuencia elegida.
create table if not exists kuadra.plantillas_credito (
  id                  uuid primary key default gen_random_uuid(),
  org_id              uuid not null references kuadra.organizaciones (id),
  nombre              text not null check (length(btrim(nombre)) > 0),
  activa              boolean not null default true,
  modalidad           kuadra.modalidad_credito not null,
  frecuencia          kuadra.frecuencia_pago not null,
  cada_k_dias         integer check (cada_k_dias > 0),
  num_cuotas          integer not null check (num_cuotas > 0),
  tasa_bp             integer not null default 0 check (tasa_bp >= 0),
  dias_gracia         integer not null default 0 check (dias_gracia >= 0),
  mora_activa         boolean not null default false,
  mora_tasa_bp        integer check (mora_tasa_bp >= 0),
  excluir_domingos    boolean not null default false,
  excluir_festivos    boolean not null default false,
  creada_en           timestamptz not null default now(),
  constraint plantillas_org_id_uq unique (org_id, id),
  constraint plantillas_org_nombre_uq unique (org_id, nombre),
  constraint plantillas_k_dias_chk check ((frecuencia = 'cada_k_dias') = (cada_k_dias is not null)),
  constraint plantillas_mora_chk check (not mora_activa or mora_tasa_bp is not null)
);

create table if not exists kuadra.creditos (
  id                     uuid primary key default gen_random_uuid(),
  org_id                 uuid not null references kuadra.organizaciones (id),
  cliente_id             uuid not null,
  ruta_id                uuid not null,
  plantilla_id           uuid,
  condiciones            jsonb not null check (jsonb_typeof(condiciones) = 'object'),
  capital                bigint not null check (capital > 0),
  interes_total          bigint not null check (interes_total >= 0),
  total                  bigint not null check (total > 0),
  num_cuotas             integer not null check (num_cuotas > 0),
  fecha_inicio           date not null,
  estado                 kuadra.estado_credito not null default 'activo',
  refinanciado_desde_id  uuid,
  creado_por             uuid default auth.uid() references kuadra.perfiles (id),
  creada_en              timestamptz not null default now(),
  constraint creditos_org_id_uq unique (org_id, id),
  constraint creditos_org_id_cliente_uq unique (org_id, id, cliente_id),
  constraint creditos_cliente_fk foreign key (org_id, cliente_id) references kuadra.clientes (org_id, id),
  constraint creditos_ruta_fk foreign key (org_id, ruta_id) references kuadra.rutas (org_id, id),
  constraint creditos_plantilla_fk foreign key (org_id, plantilla_id) references kuadra.plantillas_credito (org_id, id),
  constraint creditos_refinanciado_fk foreign key (org_id, refinanciado_desde_id) references kuadra.creditos (org_id, id),
  constraint creditos_total_chk check (total = capital + interes_total),
  constraint creditos_refinanciado_distinto_chk check (refinanciado_desde_id is null or refinanciado_desde_id <> id)
);
create index if not exists creditos_cliente_idx on kuadra.creditos (org_id, cliente_id);
create index if not exists creditos_ruta_idx on kuadra.creditos (org_id, ruta_id, estado);
create index if not exists creditos_refinanciado_idx on kuadra.creditos (org_id, refinanciado_desde_id) where refinanciado_desde_id is not null;
create index if not exists creditos_plantilla_idx on kuadra.creditos (org_id, plantilla_id) where plantilla_id is not null;
create index if not exists creditos_creado_por_idx on kuadra.creditos (creado_por);

create table if not exists kuadra.cuotas (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references kuadra.organizaciones (id),
  credito_id   uuid not null,
  numero       integer not null check (numero > 0),
  vencimiento  date not null,
  valor        bigint not null check (valor > 0),
  constraint cuotas_org_id_uq unique (org_id, id),
  constraint cuotas_org_id_credito_uq unique (org_id, id, credito_id),
  constraint cuotas_credito_numero_uq unique (credito_id, numero),
  constraint cuotas_credito_fk foreign key (org_id, credito_id) references kuadra.creditos (org_id, id)
);
create index if not exists cuotas_vencimiento_idx on kuadra.cuotas (org_id, vencimiento);

-- ---------------------------------------------------------------------------
-- Capa de caja
-- ---------------------------------------------------------------------------
create table if not exists kuadra.sesiones_caja (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid not null references kuadra.organizaciones (id),
  ruta_id            uuid not null,
  cobrador_id        uuid not null,
  fecha              date not null,
  estado             kuadra.estado_sesion_caja not null default 'abierta',
  base_inicial       bigint not null default 0 check (base_inicial >= 0),
  efectivo_contado   bigint check (efectivo_contado >= 0),
  efectivo_esperado  bigint,
  diferencia         bigint,
  arqueo_ciego       boolean not null default false,
  cerrada_por        uuid references kuadra.perfiles (id),
  cerrada_en         timestamptz,
  creada_en          timestamptz not null default now(),
  constraint sesiones_org_id_uq unique (org_id, id),
  constraint sesiones_org_id_ruta_uq unique (org_id, id, ruta_id),
  constraint sesiones_ruta_fecha_uq unique (ruta_id, fecha),
  constraint sesiones_ruta_fk foreign key (org_id, ruta_id) references kuadra.rutas (org_id, id),
  constraint sesiones_cobrador_fk foreign key (org_id, cobrador_id) references kuadra.membresias (org_id, perfil_id),
  constraint sesiones_cierre_chk check (
    estado <> 'cerrada'
    or (efectivo_contado is not null and efectivo_esperado is not null and diferencia is not null
        and cerrada_por is not null and cerrada_en is not null))
);
create index if not exists sesiones_fecha_idx on kuadra.sesiones_caja (org_id, fecha);
create index if not exists sesiones_cobrador_idx on kuadra.sesiones_caja (org_id, cobrador_id);
create index if not exists sesiones_cerrada_por_idx on kuadra.sesiones_caja (cerrada_por) where cerrada_por is not null;

-- ---------------------------------------------------------------------------
-- Capa transaccional (libro mayor)
-- ---------------------------------------------------------------------------
create table if not exists kuadra.pagos (
  id                     uuid primary key default gen_random_uuid(),
  org_id                 uuid not null references kuadra.organizaciones (id),
  grupo_pago_id          uuid not null default gen_random_uuid(),
  credito_id             uuid not null,
  cliente_id             uuid not null,
  ruta_id                uuid not null,
  cobrador_id            uuid,
  sesion_caja_id         uuid,
  metodo                 kuadra.metodo_pago not null,
  cuenta_destino         kuadra.cuenta_destino,
  monto                  bigint not null check (monto > 0),
  banco                  text,
  referencia             text,
  referencia_normalizada text generated always as
                           (nullif(upper(regexp_replace(referencia, '[\s-]', '', 'g')), '')) stored,
  estado_verificacion    kuadra.estado_verificacion not null,
  verificado_por         uuid references kuadra.perfiles (id),
  verificado_en          timestamptz,
  motivo_rechazo         text,
  anulado_en             timestamptz,
  anulado_por            uuid references kuadra.perfiles (id),
  motivo_anulacion       text,
  comprobante_path       text,
  origen                 kuadra.origen_pago not null default 'campo',
  -- sincronizacion
  client_created_at      timestamptz,
  synced_at              timestamptz default now(),
  dispositivo_id         text,
  lat                    double precision check (lat between -90 and 90),
  lng                    double precision check (lng between -180 and 180),
  constraint pagos_org_id_uq unique (org_id, id),
  constraint pagos_org_id_credito_uq unique (org_id, id, credito_id),
  constraint pagos_credito_fk foreign key (org_id, credito_id, cliente_id)
    references kuadra.creditos (org_id, id, cliente_id),
  constraint pagos_ruta_fk foreign key (org_id, ruta_id) references kuadra.rutas (org_id, id),
  constraint pagos_sesion_fk foreign key (org_id, sesion_caja_id, ruta_id)
    references kuadra.sesiones_caja (org_id, id, ruta_id),
  constraint pagos_cobrador_fk foreign key (org_id, cobrador_id)
    references kuadra.membresias (org_id, perfil_id),
  constraint pagos_cuenta_destino_chk check (
    (metodo = 'digital' and cuenta_destino is not null)
    or (metodo = 'efectivo' and cuenta_destino is null)),
  constraint pagos_estado_metodo_chk check (
    (metodo = 'efectivo' and estado_verificacion = 'no_aplica')
    or (metodo = 'digital' and estado_verificacion <> 'no_aplica')),
  constraint pagos_rechazo_chk check (
    (estado_verificacion = 'rechazado') = (length(btrim(coalesce(motivo_rechazo, ''))) > 0)),
  constraint pagos_verificacion_chk check (
    estado_verificacion not in ('verificado', 'rechazado')
    or (verificado_por is not null and verificado_en is not null)),
  constraint pagos_anulacion_chk check (
    (anulado_en is null) = (anulado_por is null)
    and (anulado_en is null) = (length(btrim(coalesce(motivo_anulacion, ''))) = 0)),
  constraint pagos_campo_chk check (
    origen <> 'campo' or (cobrador_id is not null and sesion_caja_id is not null))
);
create index if not exists pagos_credito_idx on kuadra.pagos (org_id, credito_id);
create index if not exists pagos_cliente_idx on kuadra.pagos (org_id, cliente_id);
create index if not exists pagos_ruta_idx on kuadra.pagos (org_id, ruta_id, synced_at desc);
create index if not exists pagos_sesion_idx on kuadra.pagos (org_id, sesion_caja_id);
create index if not exists pagos_grupo_idx on kuadra.pagos (org_id, grupo_pago_id);
create index if not exists pagos_cobrador_idx on kuadra.pagos (org_id, cobrador_id);
create index if not exists pagos_por_verificar_idx on kuadra.pagos (org_id, synced_at)
  where estado_verificacion = 'por_verificar';
create index if not exists pagos_verificado_por_idx on kuadra.pagos (verificado_por) where verificado_por is not null;
create index if not exists pagos_anulado_por_idx on kuadra.pagos (anulado_por) where anulado_por is not null;
-- Anti-duplicados: una referencia (normalizada) por banco y organizacion mientras el pago
-- siga vigente. Un pago rechazado o anulado libera la referencia.
create unique index if not exists pagos_referencia_uq
  on kuadra.pagos (org_id, lower(btrim(coalesce(banco, ''))), referencia_normalizada)
  where referencia_normalizada is not null and anulado_en is null and estado_verificacion <> 'rechazado';

create table if not exists kuadra.asignaciones_pago (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references kuadra.organizaciones (id),
  pago_id       uuid not null,
  cuota_id      uuid not null,
  credito_id    uuid not null,
  monto         bigint not null check (monto > 0),
  creada_en     timestamptz not null default now(),
  revertida_en  timestamptz,
  revertida_por uuid references kuadra.perfiles (id),
  constraint asignaciones_pago_fk foreign key (org_id, pago_id, credito_id)
    references kuadra.pagos (org_id, id, credito_id),
  constraint asignaciones_cuota_fk foreign key (org_id, cuota_id, credito_id)
    references kuadra.cuotas (org_id, id, credito_id),
  constraint asignaciones_reversion_chk check ((revertida_en is null) = (revertida_por is null))
);
create index if not exists asignaciones_pago_idx on kuadra.asignaciones_pago (org_id, pago_id);
create index if not exists asignaciones_cuota_idx on kuadra.asignaciones_pago (org_id, cuota_id) where revertida_en is null;
create index if not exists asignaciones_revertida_por_idx on kuadra.asignaciones_pago (revertida_por) where revertida_por is not null;

create table if not exists kuadra.gastos (
  id                  uuid primary key default gen_random_uuid(),
  org_id              uuid not null references kuadra.organizaciones (id),
  sesion_caja_id      uuid not null,
  ruta_id             uuid not null,
  cobrador_id         uuid not null,
  categoria           text not null check (length(btrim(categoria)) > 0),
  monto               bigint not null check (monto > 0),
  nota                text,
  foto_recibo_path    text,
  requiere_aprobacion boolean not null default false,
  aprobado_por        uuid references kuadra.perfiles (id),
  aprobado_en         timestamptz,
  rechazado           boolean not null default false,
  client_created_at   timestamptz,
  synced_at           timestamptz default now(),
  dispositivo_id      text,
  lat                 double precision check (lat between -90 and 90),
  lng                 double precision check (lng between -180 and 180),
  constraint gastos_sesion_fk foreign key (org_id, sesion_caja_id, ruta_id)
    references kuadra.sesiones_caja (org_id, id, ruta_id),
  constraint gastos_cobrador_fk foreign key (org_id, cobrador_id)
    references kuadra.membresias (org_id, perfil_id),
  constraint gastos_aprobacion_chk check ((aprobado_en is null) = (aprobado_por is null)),
  constraint gastos_rechazo_chk check (not rechazado or aprobado_en is null),
  constraint gastos_foto_chk check (not requiere_aprobacion or foto_recibo_path is not null)
);
create index if not exists gastos_sesion_idx on kuadra.gastos (org_id, sesion_caja_id);
create index if not exists gastos_cobrador_idx on kuadra.gastos (org_id, cobrador_id);
create index if not exists gastos_ruta_idx on kuadra.gastos (org_id, ruta_id);
create index if not exists gastos_aprobado_por_idx on kuadra.gastos (aprobado_por) where aprobado_por is not null;

create table if not exists kuadra.movimientos_caja (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references kuadra.organizaciones (id),
  sesion_caja_id    uuid not null,
  ruta_id           uuid not null,
  tipo              kuadra.tipo_mov_caja not null,
  monto             bigint not null check (monto > 0),
  nota              text,
  credito_id        uuid,
  autorizado_por    uuid references kuadra.perfiles (id),
  creado_por        uuid default auth.uid() references kuadra.perfiles (id),
  creada_en         timestamptz not null default now(),
  client_created_at timestamptz,
  synced_at         timestamptz default now(),
  dispositivo_id    text,
  lat               double precision check (lat between -90 and 90),
  lng               double precision check (lng between -180 and 180),
  constraint movimientos_sesion_fk foreign key (org_id, sesion_caja_id, ruta_id)
    references kuadra.sesiones_caja (org_id, id, ruta_id),
  constraint movimientos_credito_fk foreign key (org_id, credito_id) references kuadra.creditos (org_id, id)
);
create index if not exists movimientos_sesion_idx on kuadra.movimientos_caja (org_id, sesion_caja_id);
create index if not exists movimientos_ruta_idx on kuadra.movimientos_caja (org_id, ruta_id);
create index if not exists movimientos_credito_idx on kuadra.movimientos_caja (org_id, credito_id) where credito_id is not null;
create index if not exists movimientos_autorizado_idx on kuadra.movimientos_caja (autorizado_por) where autorizado_por is not null;
create index if not exists movimientos_creado_por_idx on kuadra.movimientos_caja (creado_por);

-- ---------------------------------------------------------------------------
-- Auditoria (la cadena de hashes y los triggers llegan en la migracion 4)
-- ---------------------------------------------------------------------------
create table if not exists kuadra.auditoria (
  id             bigint generated always as identity primary key,
  org_id         uuid not null references kuadra.organizaciones (id),
  secuencia      bigint not null,
  actor          uuid,
  accion         text not null,
  tabla          text not null,
  fila_id        uuid,
  datos          jsonb not null default '{}'::jsonb,
  creado_en      timestamptz not null default clock_timestamp(),
  hash_anterior  bytea,
  hash           bytea not null,
  constraint auditoria_org_secuencia_uq unique (org_id, secuencia)
);
create index if not exists auditoria_fila_idx on kuadra.auditoria (org_id, tabla, fila_id);
create index if not exists auditoria_actor_idx on kuadra.auditoria (actor) where actor is not null;

-- ---------------------------------------------------------------------------
-- Defaults de pagos: efectivo => no_aplica; digital => por_verificar si no se indica.
-- (El WITH CHECK de RLS se evalua despues de este trigger BEFORE.)
-- ---------------------------------------------------------------------------
create or replace function kuadra.pagos_defaults()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.metodo = 'efectivo' then
    new.estado_verificacion := 'no_aplica';
  elsif new.estado_verificacion is null then
    new.estado_verificacion := 'por_verificar';
  end if;
  return new;
end
$$;

drop trigger if exists pagos_defaults on kuadra.pagos;
create trigger pagos_defaults before insert on kuadra.pagos
  for each row execute function kuadra.pagos_defaults();

-- ---------------------------------------------------------------------------
-- Saldos por cuota derivados del libro mayor
-- ---------------------------------------------------------------------------
create or replace view kuadra.saldos_cuota
with (security_invoker = true) as
select
  c.id          as cuota_id,
  c.org_id,
  c.credito_id,
  c.numero,
  c.vencimiento,
  c.valor,
  s.pagado,
  (c.valor - s.pagado)::bigint as saldo,
  case
    when s.pagado >= c.valor then 'pagada'
    when s.pagado > 0 then 'parcial'
    else 'pendiente'
  end as estado
from kuadra.cuotas c
cross join lateral (
  select coalesce(sum(a.monto), 0)::bigint as pagado
  from kuadra.asignaciones_pago a
  join kuadra.pagos p on p.id = a.pago_id
  where a.cuota_id = c.id
    and a.revertida_en is null
    and p.anulado_en is null
    and p.estado_verificacion <> 'rechazado'
) s;
