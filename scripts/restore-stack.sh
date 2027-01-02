#!/usr/bin/env bash
# Restore a backup into a separate stack behind a TLS proxy, and check it.
# It never writes to an installation that is running. Needs Docker and curl.
#
#   restore-stack.sh up <backup directory>   restore, start and check
#   restore-stack.sh check                   check again
#   restore-stack.sh certificate             print the certificate authority of its proxy
#   restore-stack.sh down                    remove the copy and its data
#
# REHEARSAL_IMAGE  the application image, at the revision of the backup
# REHEARSAL_NAME   name of the stack (commons-console-rehearsal)
# REHEARSAL_PORT   port on 127.0.0.1 (3443)
# REHEARSAL_SUBNET, REHEARSAL_PROXY_SUBNET   its two networks, if the defaults are taken
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
name=${REHEARSAL_NAME:-commons-console-rehearsal}
fail() { echo "$*" >&2; exit 1; }
[[ $name =~ ^[a-z0-9][a-z0-9-]*rehearsal[a-z0-9-]*$ ]] || fail 'REHEARSAL_NAME must contain "rehearsal".'

# The values only matter when something is created. "up" sets the real ones.
export REHEARSAL_DB_PASSWORD=unset REHEARSAL_ENV=/dev/null REHEARSAL_IMAGE=${REHEARSAL_IMAGE:-unset}
compose() { docker compose -p "$name" --env-file /dev/null -f compose.rehearsal.yaml "$@"; }
inside() { compose exec -T "$@"; }
query() { inside postgres psql -XAtq -v ON_ERROR_STOP=1 -U rehearsal -d rehearsal "$@"; }
mail_state() {
 query -F ' ' <<'SQL'
select case when coalesce((select limited from mail_restriction), true) then 'limited' else 'open' end,
 coalesce((select revision from mail_restriction), 0);
SQL
}
certificate() { inside proxy cat /data/caddy/pki/authorities/local/root.crt; }
# Names of containers, volumes and networks that carry this project name.
existing() {
 docker ps -aq --filter "label=com.docker.compose.project=$name"
 docker volume ls -q --filter "label=com.docker.compose.project=$name"
 docker network ls -q --filter "label=com.docker.compose.project=$name"
}

up() {
 local backup saved actual
 [[ -d ${1:-} ]] || fail 'Give the backup directory.'
 backup=$(cd "$1" && pwd)
 for saved in .env.local database.dump files.tar revision SHA256SUMS; do
  [[ -f $backup/$saved ]] || fail "The backup has no $saved."
 done
 (cd "$backup" && sha256sum --strict -c SHA256SUMS >/dev/null) || fail 'The backup does not match its checksums.'
 for saved in .env.local database.dump files.tar revision; do
  grep -qE "^[0-9a-f]{64} [ *]$saved\$" "$backup/SHA256SUMS" || fail "SHA256SUMS does not cover $saved."
 done
 [[ $REHEARSAL_IMAGE != unset ]] || fail "Set REHEARSAL_IMAGE to the image built from revision $(cat "$backup/revision")."
 docker image inspect "$REHEARSAL_IMAGE" >/dev/null 2>&1 || fail 'REHEARSAL_IMAGE is not on this host.'
 [[ -z $(existing) ]] || fail "$name already exists. Remove it first: scripts/restore-stack.sh down"
 REHEARSAL_DB_PASSWORD=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
 REHEARSAL_ENV=$backup/.env.local

 echo "Backup of revision $(cat "$backup/revision")"
 compose up -d --wait --quiet-pull postgres
 inside postgres pg_restore --exit-on-error --single-transaction --no-owner --no-acl \
  -U rehearsal -d rehearsal < "$backup/database.dump"
 compose run --rm --no-deps -T app tar -C /app/private -xf - < "$backup/files.tar"
 # Pending jobs run as soon as the app starts. Look for a way out before that.
 if compose run --rm --no-deps -T app ip route </dev/null | grep -q '^default'; then
  fail 'The copy could reach other networks. The app was not started.'
 fi
 saved=$(mail_state)
 compose up -d --wait --wait-timeout 360 --quiet-pull
 actual=$(mail_state)
 [[ $saved == "$actual" ]] || fail "The mail limit changed from '$saved' to '$actual' on start."
 check
 echo "Left to do by hand at https://127.0.0.1:${REHEARSAL_PORT:-3443}: sign in, download a document, compare the trial balance."
}

check() {
 local work port proxied code file version failed=0 waiting tries
 [[ -n $(docker ps -q --filter "label=com.docker.compose.project=$name") ]] || fail "$name is not running."
 work=$(mktemp -d)
 # shellcheck disable=SC2064
 trap "rm -rf -- '$work'" EXIT
 port=$(compose port proxy 443); port=${port##*:}
 certificate > "$work/root.crt"
 proxied() { curl -sS --noproxy '*' --max-time 20 --cacert "$work/root.crt" -o "$work/body" -w '%{http_code}' "https://127.0.0.1:$port$1"; }
 say() { printf '%-16s %s\n' "$1" "$2"; }
 bad() { printf '%-16s FAILED: %s\n' "$1" "$2"; failed=1; }

 code=$(proxied /api/health)
 if [[ $code == 200 ]]; then say Proxy 'answers over HTTPS, database connected'; else bad Proxy "health answered $code"; fi

 # Every stored file in the restored database, with its hash where one is kept.
 query -F ' ' > "$work/files" <<'SQL'
select format('select %L, storage_key, %s from %I where storage_key is not null', k.table_name,
 coalesce((select quote_ident(h.column_name) from information_schema.columns h where h.table_schema = 'public'
  and h.table_name = k.table_name and h.column_name in ('sha256', 'digest')), 'null'), k.table_name)
from information_schema.columns k where k.table_schema = 'public' and k.column_name = 'storage_key' order by 1 \gexec
SQL
 inside app sh -c 'while read -r table key hash; do
   if [ ! -f "/app/private/$key" ]; then echo "$table $key is missing"
   elif [ -n "$hash" ] && [ "$(sha256sum < "/app/private/$key" | cut -d" " -f1)" != "$hash" ]; then echo "$table $key has changed"
   fi; done' < "$work/files" > "$work/wrong"
 if [[ -s $work/wrong ]]; then bad Files "$(wc -l < "$work/wrong") of $(wc -l < "$work/files"):"; cat "$work/wrong"
 else say Files "$(wc -l < "$work/files") recorded in the database, all present and unchanged"; fi

 file=$(query -c 'select reference from record_reference join document_version v on record_id = v.id::text limit 1')
 if [[ -z $file ]]; then say Documents 'none in this backup'
 else
  code=$(proxied "/api/documents?ref=$file")
  if [[ $code == 401 && ! -s $work/body ]]; then say Documents 'refused without a sign-in'; else bad Documents "a visitor got $code"; fi
 fi

 query -F '|' > "$work/balance" <<'SQL'
select fund_code, count(distinct entry_id), to_char(coalesce(sum(cents) filter (where side = 'debit'), 0) / 100.0, 'FM999,999,999,990.00'),
 to_char(coalesce(sum(cents) filter (where side = 'credit'), 0) / 100.0, 'FM999,999,999,990.00') from journal_line group by 1 order by 1;
SQL
 waiting=$(query -c "select count(*) from (select 1 from journal_line group by entry_id, fund_id having sum(case side when 'debit' then cents else -cents end) <> 0) x")
 if [[ $waiting != 0 ]]; then bad 'Trial balance' "$waiting entries do not balance within a fund"
 elif [[ ! -s $work/balance ]]; then say 'Trial balance' 'no entries in this backup'
 else
  while IFS='|' read -r fund entries debit credit; do
   say 'Trial balance' "fund $fund: $entries entries, debits \$$debit, credits \$$credit"
  done < "$work/balance"
 fi

 if inside app node .output/jobs-doctor.mjs >/dev/null; then :; else bad Jobs 'the queue schema differs'; fi
 for ((tries = 0; tries < 60; tries++)); do
  waiting=$(query -c "select string_agg(distinct name || ' ' || state, ', ') from pgboss.job where state = 'active' or (state in ('created','retry') and start_after <= now())")
  [[ -z $waiting ]] && break
  sleep 1
 done
 if [[ -z $waiting ]]; then
  say Jobs "idle, $(query -c "select count(*) from pgboss.job where state in ('created','retry')") planned for later"
 else bad Jobs "still due or running after a minute: $waiting"; fi

 read -r code version < <(mail_state)
 if [[ $code == limited ]]; then say Mail "limited; $(query -c "select count(*) from held_mail where state = 'held'") held"
 else say Mail 'NOT limited in this backup. The copy has no way out; do not give it one.'; fi
 return "$failed"
}

down() {
 local files
 while read -r files; do
  [[ -z $files || $files == */compose.rehearsal.yaml ]] || fail "$name was not started by this script."
 done < <(docker ps -a --filter "label=com.docker.compose.project=$name" --format '{{.Label "com.docker.compose.project.config_files"}}')
 compose down --volumes --remove-orphans
 [[ -z $(existing) ]] || fail "Parts of $name are left."
}

case ${1:-} in
 up) up "${2:-}" ;;
 check) check ;;
 down) down ;;
 certificate) certificate ;;
 *) fail 'Use: restore-stack.sh up <backup directory> | check | certificate | down' ;;
esac
