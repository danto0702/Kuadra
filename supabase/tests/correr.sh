#!/usr/bin/env bash
# Pruebas de base de datos de Kuadra: crea un cluster PostgreSQL temporal, carga el stub de
# Supabase, aplica las migraciones (dos veces, para comprobar idempotencia) y ejecuta las pruebas.
# Variables opcionales:
#   PGBIN            carpeta con initdb/pg_ctl/psql (por defecto, la version mas reciente en /usr/lib/postgresql)
#   KUADRA_PG_DIR    directorio de datos del cluster temporal (se recrea en cada corrida)
#   KUADRA_PG_PUERTO puerto (por defecto 54329)
set -euo pipefail

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIGRACIONES="$AQUI/../migrations"
PUERTO="${KUADRA_PG_PUERTO:-54329}"

if [ -z "${PGBIN:-}" ]; then
  if command -v initdb >/dev/null 2>&1; then
    PGBIN="$(dirname "$(command -v initdb)")"
  else
    PGBIN="$(dirname "$(ls -d /usr/lib/postgresql/*/bin/initdb 2>/dev/null | sort -V | tail -n 1)")"
  fi
fi
[ -x "$PGBIN/initdb" ] || { echo "No se encontro initdb (defina PGBIN)" >&2; exit 2; }

DIR="${KUADRA_PG_DIR:-$(mktemp -d)}"
# Seguridad: solo se recrea un directorio vacio o que ya sea un cluster nuestro.
if [ -e "$DIR" ] && [ -n "$(ls -A "$DIR" 2>/dev/null)" ] && [ ! -f "$DIR/PG_VERSION" ]; then
  echo "KUADRA_PG_DIR ($DIR) existe y no es un cluster PostgreSQL: no se toca." >&2
  exit 2
fi

# initdb no corre como root: se delega en el usuario postgres.
como_pg() { if [ "$(id -u)" = "0" ]; then runuser -u postgres -- "$@"; else "$@"; fi; }

if [ -f "$DIR/postmaster.pid" ]; then como_pg "$PGBIN/pg_ctl" -D "$DIR" -m immediate stop >/dev/null 2>&1 || true; fi
rm -rf "$DIR"
mkdir -p "$DIR"
if [ "$(id -u)" = "0" ]; then chown postgres "$DIR"; fi
chmod 700 "$DIR"

SALIDA="$(mktemp)"
SALIDA2="$(mktemp)"
SALIDA3="$(mktemp)"
SALIDA4="$(mktemp)"
SALIDA5="$(mktemp)"
SALIDA6="$(mktemp)"
SALIDA7="$(mktemp)"
SALIDA8="$(mktemp)"
SALIDA9="$(mktemp)"
SALIDA10="$(mktemp)"
detener() {
  como_pg "$PGBIN/pg_ctl" -D "$DIR" -m fast stop >/dev/null 2>&1 || true
  rm -f "$SALIDA" "$SALIDA2" "$SALIDA3" "$SALIDA4" "$SALIDA5" "$SALIDA6" "$SALIDA7" "$SALIDA8" "$SALIDA9" "$SALIDA10"
}
trap detener EXIT

como_pg "$PGBIN/initdb" -D "$DIR" -U postgres -A trust -E UTF8 --no-locale >/dev/null
como_pg "$PGBIN/pg_ctl" -D "$DIR" -o "-p $PUERTO -k $DIR -c listen_addresses=''" -l "$DIR/servidor.log" -w start >/dev/null

psql_() { "$PGBIN/psql" -X -q -h "$DIR" -p "$PUERTO" "$@"; }
BASES="kuadra_test kuadra_test2 kuadra_test3 kuadra_test4 kuadra_test5 kuadra_test6 kuadra_test7 kuadra_test8 kuadra_test9 kuadra_test10"
for BD in $BASES; do
  psql_ -U postgres -d postgres -v ON_ERROR_STOP=1 -c "create database $BD" >/dev/null
done
echo "PostgreSQL $("$PGBIN/postgres" --version | awk '{print $3}') en el puerto $PUERTO"

# Las migraciones se aplican con un rol sin superusuario ni BYPASSRLS (propietario del schema).
# Diez bases: kuadra_test (etapa 1), _test2 (2B), _test3 (3A), _test4 (etapa 4), _test5 (etapa 5),
# _test6 (etapa 6), _test7 (etapa 7), _test8 (etapa 8) _test9 (soporte) y _test10 (sesion revocada), cada una con dos pasadas (idempotencia).
for BD in $BASES; do
  echo "== Stub de Supabase ($BD)"
  psql_ -U postgres -d "$BD" -v ON_ERROR_STOP=1 -f "$AQUI/stub_supabase.sql" >/dev/null
  for pasada in 1 2; do
    for f in $(ls "$MIGRACIONES"/*.sql | sort); do
      echo "== Migracion $BD (pasada $pasada): $(basename "$f")"
      # Organizacion anterior a la etapa 8: comprueba el relleno de suscripciones.
      if [ "$BD" = kuadra_test8 ] && [ "$pasada" = 1 ] && [[ "$f" == *001100_* ]]; then
        psql_ -U postgres -d "$BD" -v ON_ERROR_STOP=1 -c \
          "insert into kuadra.organizaciones (id, nombre) values ('22000000-0000-0000-0000-000000000099', 'Anterior')" >/dev/null
      fi
      psql_ -U kuadra_migrador -d "$BD" -v ON_ERROR_STOP=1 -f "$f" >/dev/null
    done
  done
done

# La etapa 1 inserta pagos y asigna a mano (kt.asignar): se desactiva SOLO el trigger de asignacion
# automatica (etapa 2B) en esa base. La etapa 2B corre con todos los triggers activos.
echo "== Pruebas etapa 1 (asignacion automatica desactivada: estas pruebas asignan a mano)"
psql_ -U postgres -d kuadra_test -v ON_ERROR_STOP=1 -c "alter table kuadra.pagos disable trigger zzz_pagos_asignar" >/dev/null
psql_ -U postgres -d kuadra_test -f "$AQUI/kuadra_test.sql" >"$SALIDA" 2>&1 || true
cat "$SALIDA"
echo "== Pruebas etapa 2B"
psql_ -U postgres -d kuadra_test2 -f "$AQUI/kuadra_test_etapa2.sql" >"$SALIDA2" 2>&1 || true
cat "$SALIDA2"
echo "== Pruebas etapa 3A"
psql_ -U postgres -d kuadra_test3 -f "$AQUI/kuadra_test_etapa3.sql" >"$SALIDA3" 2>&1 || true
cat "$SALIDA3"
echo "== Pruebas etapa 4"
psql_ -U postgres -d kuadra_test4 -f "$AQUI/kuadra_test_etapa4.sql" >"$SALIDA4" 2>&1 || true
cat "$SALIDA4"
echo "== Pruebas etapa 5"
psql_ -U postgres -d kuadra_test5 -v casos="$(cat "$AQUI/casos_caja.json")" -f "$AQUI/kuadra_test_etapa5.sql" >"$SALIDA5" 2>&1 || true
cat "$SALIDA5"
echo "== Pruebas etapa 6"
psql_ -U postgres -d kuadra_test6 -f "$AQUI/kuadra_test_etapa6.sql" >"$SALIDA6" 2>&1 || true
cat "$SALIDA6"
echo "== Pruebas etapa 7"
psql_ -U postgres -d kuadra_test7 -f "$AQUI/kuadra_test_etapa7.sql" >"$SALIDA7" 2>&1 || true
cat "$SALIDA7"
echo "== Pruebas etapa 8"
psql_ -U postgres -d kuadra_test8 -f "$AQUI/kuadra_test_etapa8.sql" >"$SALIDA8" 2>&1 || true

# Concurrencia (dos sesiones reales): la primera deja la transaccion abierta; la segunda espera el
# candado de la organizacion y debe fallar. Usa los datos que dejo kuadra_test_etapa8.sql.
echo "== Concurrencia etapa 8" >>"$SALIDA8"
carrera() { # $1 = sentencia de la sesion A; $2 = sentencia de la sesion B
  psql_ -U postgres -d kuadra_test8 -v ON_ERROR_STOP=1 -c "begin; $1; select pg_sleep(1.5); commit;" >/dev/null 2>&1 &
  local a=$!
  sleep 0.5
  psql_ -U postgres -d kuadra_test8 -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -c "$2" 2>&1 || true
  wait "$a" || echo "FAIL - la sesion A de la carrera fallo"
}
comprobar() { # $1 = salida de la sesion B; $2 = SQLSTATE esperado; $3 = consulta que debe dar t; $4 = nombre
  if grep -q "$2" <<<"$1" && [ "$(psql_ -U postgres -d kuadra_test8 -At -c "$3")" = "t" ]; then
    echo "ok - $4" >>"$SALIDA8"
  else
    echo "FAIL - $4: $1" >>"$SALIDA8"
  fi
}
R="$(carrera "insert into kuadra.rutas (org_id, nombre) values ('22000000-0000-0000-0000-000000000009', 'A')" \
             "insert into kuadra.rutas (org_id, nombre) values ('22000000-0000-0000-0000-000000000009', 'B')")"
comprobar "$R" KU403 "select count(*) = 3 from kuadra.rutas where org_id = '22000000-0000-0000-0000-000000000009' and activa" \
  "(concurrencia) dos altas de ruta a la vez no superan el limite"
R="$(carrera "select kuadra.registro_activar(repeat('c', 64), '11000000-0000-0000-0000-000000000030', 'carrera.uno', 'Carrera', 'v1')" \
             "select kuadra.registro_activar(repeat('c', 64), '11000000-0000-0000-0000-000000000030', 'carrera.uno', 'Carrera', 'v1')")"
comprobar "$R" P0002 "select count(*) = 1 from kuadra.organizaciones where nombre = 'Empresa Carrera'" \
  "(concurrencia) dos activaciones a la vez crean una sola empresa"
# Dos administradores que se desactivan mutuamente a la vez (como la app: authenticated y RLS).
desactivar() { # $1 = quien llama; $2 = a quien desactiva
  echo "set local role authenticated; select set_config('request.jwt.claims', '{\"sub\":\"11000000-0000-0000-0000-0000000000$1\"}', true); update kuadra.membresias set activo = false where org_id = '22000000-0000-0000-0000-000000000014' and perfil_id = '11000000-0000-0000-0000-0000000000$2'"
}
R="$(carrera "$(desactivar 31 32)" "$(desactivar 32 31)")"
comprobar "$R" 55000 "select count(*) = 1 from kuadra.membresias where org_id = '22000000-0000-0000-0000-000000000014' and activo" \
  "(concurrencia) dos administradores no se desactivan mutuamente"
# La misma referencia en dos cobros distintos a la vez: el segundo espera y falla.
cobro() { # $1 = id del pago; $2 = credito
  echo "insert into kuadra.pagos (id, org_id, credito_id, cliente_id, ruta_id, metodo, cuenta_destino, monto, banco, referencia, origen, estado_verificacion, client_created_at) select '$1', c.org_id, c.id, c.cliente_id, c.ruta_id, 'digital', 'negocio', 1000, 'Nequi', 'CARRERA-1', 'oficina', 'por_verificar', now() from kuadra.creditos c where c.id = '$2'"
}
R="$(carrera "$(cobro 88000000-0000-0000-0000-000000000901 55000000-0000-0000-0000-000000000161)" \
             "$(cobro 88000000-0000-0000-0000-000000000902 55000000-0000-0000-0000-000000000162)")"
comprobar "$R" 23505 "select count(*) = 1 from kuadra.pagos where referencia = 'CARRERA-1'" \
  "(concurrencia) la misma referencia en dos cobros a la vez entra una sola vez"
# La misma transaccion confirmada dos veces a la vez (aviso y vuelta del pago): un pago, un periodo.
confirmar() { # $1 = org; $2 = id de la transaccion
  echo "set local role service_role; select kuadra.confirmar_pago_en_linea(referencia, '$2', 'APPROVED', monto * 100, 'COP', 'CARD', false) from kuadra.pagos_en_linea where org_id = '22000000-0000-0000-0000-000000000$1'"
}
un_periodo() { # $1 = org; $2 = estado del intento
  echo "select (select count(*) from kuadra.pagos_suscripcion where org_id = o.id and estado = 'confirmado') = 1
          and (select vigente_hasta = kuadra.fin_periodo(vigente_desde, 'mensual') from kuadra.suscripciones where org_id = o.id)
          and (select estado = '$2' from kuadra.pagos_en_linea where org_id = o.id)
     from kuadra.organizaciones o where o.id = '22000000-0000-0000-0000-000000000$1'"
}
# (la sesion B usa begin/commit para que "set local role" tenga efecto)
R="$(carrera "$(confirmar 210 t1)" "begin; $(confirmar 210 t1); commit;")"
comprobar "$R" '"estado": "aprobado"' "$(un_periodo 210 aprobado)" \
  "(concurrencia) dos confirmaciones de la misma transaccion: un pago y un periodo"
R="$(carrera "$(confirmar 211 t2)" "begin; $(confirmar 211 t3); commit;")"
comprobar "$R" '"motivo": "duplicado"' "$(un_periodo 211 por_revisar)" \
  "(concurrencia) dos transacciones aprobadas a la vez: un periodo y duplicado"
cat "$SALIDA8"

echo "== Pruebas de soporte"
psql_ -U postgres -d kuadra_test9 -f "$AQUI/kuadra_test_soporte.sql" >"$SALIDA9" 2>&1 || true
# Carrera: dos autorizaciones a la vez para la misma empresa; la segunda espera y falla.
autorizar() {
  echo "begin; set local role authenticated; select set_config('request.jwt.claims', '{\"sub\":\"11000000-0000-0000-0000-000000000001\"}', true); select kuadra.autorizar_soporte('22000000-0000-0000-0000-000000000003', 'Carrera de soporte', 24); select pg_sleep($1); commit;"
}
psql_ -U postgres -d kuadra_test9 -v ON_ERROR_STOP=1 -c "$(autorizar 1.5)" >/dev/null 2>&1 &
A=$!
sleep 0.5
R="$(psql_ -U postgres -d kuadra_test9 -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -c "$(autorizar 0)" 2>&1 || true)"
wait "$A" || echo "FAIL - la sesion A de la carrera de soporte fallo" >>"$SALIDA9"
if grep -q 55000 <<<"$R" && [ "$(psql_ -U postgres -d kuadra_test9 -At -c "select count(*) = 1 from kuadra.concesiones_soporte where org_id = '22000000-0000-0000-0000-000000000003'")" = "t" ]; then
  echo "ok - (concurrencia) dos autorizaciones a la vez: una sola concesion" >>"$SALIDA9"
else
  echo "FAIL - carrera de autorizar_soporte: $R" >>"$SALIDA9"
fi
cat "$SALIDA9"

echo "== Pruebas de sesion revocada"
psql_ -U postgres -d kuadra_test10 -f "$AQUI/kuadra_test_sesion.sql" >"$SALIDA10" 2>&1 || true
cat "$SALIDA10"

for S in "$SALIDA" "$SALIDA2" "$SALIDA3" "$SALIDA4" "$SALIDA5" "$SALIDA6" "$SALIDA7" "$SALIDA8" "$SALIDA9" "$SALIDA10"; do
  if grep -Eq 'ERROR|FAIL' "$S"; then
    echo "RESULTADO: FALLO" >&2
    exit 1
  fi
  if ! grep -q 'RESUMEN:' "$S"; then
    echo "RESULTADO: FALLO (no se llego al resumen)" >&2
    exit 1
  fi
done
echo "RESULTADO: OK"
