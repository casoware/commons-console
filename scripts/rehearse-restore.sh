#!/usr/bin/env bash
# Exercise both sides using only new, isolated synthetic records.
# With REHEARSAL_IMAGE set, also start that image from the same backup behind a
# TLS proxy, check it and sign in.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
mkdir -p private
scratch=$(mktemp -d "$PWD/private/.restore-XXXXXXXX")
source_db=''
target_db=''
stack=''
cleanup() {
 if [[ -n $stack ]]; then REHEARSAL_NAME=$stack scripts/restore-stack.sh down >/dev/null 2>&1 || echo "Remove $stack by hand" >&2; fi
 for instance in "$source_db" "$target_db"; do
  if [[ -n $instance ]]; then docker stop -t 1 "$instance" >/dev/null || true; fi
 done
 rm -rf -- "$scratch"
}
trap cleanup EXIT
database=drill_$(node -e 'process.stdout.write(crypto.randomUUID().replaceAll("-",""))')
start_postgres() {
 docker run -d --rm -e POSTGRES_HOST_AUTH_METHOD=trust -e "POSTGRES_DB=$database" -p 127.0.0.1::5432 postgres:18.7-alpine
}
wait_postgres() {
 for _ in {1..100}; do
  if docker exec "$1" pg_isready -h 127.0.0.1 -U postgres -d "$database" >/dev/null; then return; fi
  sleep 0.25
 done
 echo "Disposable PostgreSQL did not start" >&2
 exit 1
}
fixture() {
 local port
 port=$(docker port "$1" 5432/tcp | cut -d: -f2)
 env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test DATABASE_URL="postgresql://postgres@127.0.0.1:$port/$database" \
  bun --env-file="$2/.env.local" scripts/restore-fixture.ts "$3" "$2"
}
origin=$scratch/source
restored=$scratch/restored
archive=$scratch/archive
mkdir "$origin" "$restored" "$archive"
cp compose.yaml "$origin/"
node -e 'process.stdout.write("BETTER_AUTH_SECRET="+crypto.randomUUID()+"\nAPP_BASE_URL=https://restore.example.test\n")' > "$origin/.env.local"
node -e 'process.stdout.write(crypto.randomUUID())' > "$origin/recovery"
source_db=$(start_postgres)
wait_postgres "$source_db"
fixture "$source_db" "$origin" seed
# All writers have exited. No workers or network integrations are started.
docker exec "$source_db" pg_dump -U postgres -d "$database" -Fc > "$archive/database.dump"
docker exec -i "$source_db" pg_restore --list < "$archive/database.dump" >/dev/null
tar -C "$origin/private" -cf "$archive/files.tar" .
cp "$origin"/{.env.local,compose.yaml,recovery} "$archive/"
git rev-parse HEAD > "$archive/revision"
(cd "$archive" && sha256sum .env.local compose.yaml recovery revision database.dump files.tar > SHA256SUMS)
target_db=$(start_postgres)
wait_postgres "$target_db"
(cd "$archive" && sha256sum -c SHA256SUMS >/dev/null)
cmp compose.yaml "$archive/compose.yaml"
test "$(git rev-parse HEAD)" = "$(cat "$archive/revision")"
cp "$archive"/{.env.local,compose.yaml,recovery} "$restored/"
docker exec -i "$target_db" pg_restore --exit-on-error --single-transaction -U postgres -d "$database" < "$archive/database.dump"
mkdir "$restored/private"
tar -C "$restored/private" -xf "$archive/files.tar"
fixture "$target_db" "$restored" verify
if [[ -n ${REHEARSAL_IMAGE:-} ]]; then
 stack=${database//_/-}-rehearsal
 REHEARSAL_NAME=$stack scripts/restore-stack.sh up "$archive"
 REHEARSAL_NAME=$stack scripts/restore-stack.sh certificate > "$scratch/root.crt"
 bun scripts/restore-sign-in.ts "https://127.0.0.1:${REHEARSAL_PORT:-3443}" "$scratch/root.crt" "$origin/sign-in.json"
fi
