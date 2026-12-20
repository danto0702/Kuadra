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
detener() {
  como_pg "$PGBIN/pg_ctl" -D "$DIR" -m fast stop >/dev/null 2>&1 || true
  rm -f "$SALIDA"
}
trap detener EXIT

como_pg "$PGBIN/initdb" -D "$DIR" -U postgres -A trust -E UTF8 --no-locale >/dev/null
como_pg "$PGBIN/pg_ctl" -D "$DIR" -o "-p $PUERTO -k $DIR -c listen_addresses=''" -l "$DIR/servidor.log" -w start >/dev/null

psql_() { "$PGBIN/psql" -X -q -h "$DIR" -p "$PUERTO" "$@"; }
psql_ -U postgres -d postgres -v ON_ERROR_STOP=1 -c "create database kuadra_test" >/dev/null
echo "PostgreSQL $("$PGBIN/postgres" --version | awk '{print $3}') en el puerto $PUERTO"

echo "== Stub de Supabase"
psql_ -U postgres -d kuadra_test -v ON_ERROR_STOP=1 -f "$AQUI/stub_supabase.sql" >/dev/null

# Las migraciones se aplican con un rol sin superusuario ni BYPASSRLS (propietario del schema).
for pasada in 1 2; do
  for f in $(ls "$MIGRACIONES"/*.sql | sort); do
    echo "== Migracion (pasada $pasada): $(basename "$f")"
    psql_ -U kuadra_migrador -d kuadra_test -v ON_ERROR_STOP=1 -f "$f" >/dev/null
  done
done

echo "== Pruebas"
psql_ -U postgres -d kuadra_test -f "$AQUI/kuadra_test.sql" >"$SALIDA" 2>&1 || true
cat "$SALIDA"

if grep -Eq 'ERROR|FAIL' "$SALIDA"; then
  echo "RESULTADO: FALLO" >&2
  exit 1
fi
if ! grep -q 'RESUMEN:' "$SALIDA"; then
  echo "RESULTADO: FALLO (no se llego al resumen)" >&2
  exit 1
fi
echo "RESULTADO: OK"
