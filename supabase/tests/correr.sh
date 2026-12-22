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
detener() {
  como_pg "$PGBIN/pg_ctl" -D "$DIR" -m fast stop >/dev/null 2>&1 || true
  rm -f "$SALIDA" "$SALIDA2" "$SALIDA3" "$SALIDA4" "$SALIDA5" "$SALIDA6" "$SALIDA7"
}
trap detener EXIT

como_pg "$PGBIN/initdb" -D "$DIR" -U postgres -A trust -E UTF8 --no-locale >/dev/null
como_pg "$PGBIN/pg_ctl" -D "$DIR" -o "-p $PUERTO -k $DIR -c listen_addresses=''" -l "$DIR/servidor.log" -w start >/dev/null

psql_() { "$PGBIN/psql" -X -q -h "$DIR" -p "$PUERTO" "$@"; }
BASES="kuadra_test kuadra_test2 kuadra_test3 kuadra_test4 kuadra_test5 kuadra_test6 kuadra_test7"
for BD in $BASES; do
  psql_ -U postgres -d postgres -v ON_ERROR_STOP=1 -c "create database $BD" >/dev/null
done
echo "PostgreSQL $("$PGBIN/postgres" --version | awk '{print $3}') en el puerto $PUERTO"

# Las migraciones se aplican con un rol sin superusuario ni BYPASSRLS (propietario del schema).
# Siete bases: kuadra_test (etapa 1), _test2 (2B), _test3 (3A), _test4 (etapa 4), _test5 (etapa 5),
# _test6 (etapa 6) y _test7 (etapa 7), cada una con dos pasadas (idempotencia).
for BD in $BASES; do
  echo "== Stub de Supabase ($BD)"
  psql_ -U postgres -d "$BD" -v ON_ERROR_STOP=1 -f "$AQUI/stub_supabase.sql" >/dev/null
  for pasada in 1 2; do
    for f in $(ls "$MIGRACIONES"/*.sql | sort); do
      echo "== Migracion $BD (pasada $pasada): $(basename "$f")"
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

for S in "$SALIDA" "$SALIDA2" "$SALIDA3" "$SALIDA4" "$SALIDA5" "$SALIDA6" "$SALIDA7"; do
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
