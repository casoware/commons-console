# Deploy and recover Commons Console

Use Docker Compose v2 from a source checkout. The only services are `app` and `postgres`. The reverse proxy terminates HTTPS and forwards the original host and protocol to the loopback app port. Set `TRUSTED_PROXY_HOPS` to the number of proxies in front of the application, usually `1`. [Before you open it to the internet](guide/open-to-internet.md) explains this and what else the proxy has to do. Keep the PostgreSQL port local. Never serve the private directory through the proxy.

For disposable local development only, run `POSTGRES_PASSWORD=starter docker compose -p commons-console-dev up -d --wait postgres` to match the host development URL. Keep this project separate from production. The production app rejects that password.

## First start

Create a mode-600 `.env.local` outside version control using `.env.example` as a guide. Before creating the database volume, set `POSTGRES_PASSWORD` to a new random 64-character hexadecimal value. Set `BETTER_AUTH_SECRET` to a different random value of at least 32 characters, and [keep it](#the-authentication-secret). Set `APP_BASE_URL` to the exact public HTTPS origin. Configure SMTP for account mail. Compose builds the database URL from its PostgreSQL settings. The development `DATABASE_URL` entry is only for commands run directly on the host. Changing a password in Compose does not change a database role in an existing volume.

Use this shell function for all commands below, from the checkout containing the matching Compose file.

```sh
console_compose() {
  docker compose --env-file .env.local "$@"
}
console_compose up --build -d --wait
console_compose ps
```

Check `/api/health` through the proxy. Behind a trusted proxy it answers without version details. Ask the loopback port for those. To invite a named user, prepare a private JSON file outside the checkout containing `name` and `email` strings. For the first administrator only, confirm the address and add `"administrator":true` to this object. A single nomination is allowed. Omit that field on retries and for ordinary accounts. Pass the file via standard input. The command fails if the mail server does not accept the message. The recipient follows the emailed link to set a password. The administrator also enrolls an authenticator. Store recovery codes privately. If every administrator is locked out later, [restore one](ACCOUNT-RECOVERY.md#restore-an-administrator). The named administrator signs in, selects **Accept administration**, confirms their identity and opens **Settings**.

```sh
console_compose exec -T app node .output/provision-account.mjs < "${ACCOUNT_FILE:?Set ACCOUNT_FILE to the private JSON file}"
```

### The authentication secret

`BETTER_AUTH_SECRET` signs sessions, and the keys that encrypt stored provider access are derived from it. Keep it for the life of the installation and in the backup. Changing it has these effects:

- Everybody is signed out, and authenticators and recovery codes no longer work. Plan [account recovery](ACCOUNT-RECOVERY.md) first.
- The bank feed cannot open its stored access. Accounting and Operations show **Reconnect needed**, and the daily refresh waits without failing. Use a new SimpleFIN setup token and confirm the accounts again. Imported lines and matches stay.
- Shared mailboxes need their [credentials installed again](SHARED-MAIL.md#connect-the-provider).
- Encrypted vendor details have to be entered again.

Putting the former secret back restores all of this, except what was entered again meanwhile.

### More than one address

People can open the same installation at more than one address, for example a public name and an address on the local network. Keep the main one in `APP_BASE_URL` and list the others in `APP_ADDITIONAL_ORIGINS`, separated by commas:

```sh
APP_BASE_URL=https://console.example.test
APP_ADDITIONAL_ORIGINS=https://192.0.2.10:3240
```

- Give each complete origin: `https://`, the name or number, and the port if it is not 443. The app does not start with a path, a wildcard or plain HTTP in this list. Every address needs its own certificate, and the proxy has to pass the original `Host` header.
- Sign-in and all changes work at each listed address and are refused from any other.
- A browser signs in to each address separately.
- Links in email always use `APP_BASE_URL`, and so do the pages that return from a payment provider. Google and Facebook return there too, so the other addresses do not offer them.

### Mail limits

A new installation starts restricted. It delivers mail only to its administrators and to the addresses, domains or current office holders that an administrator allows in **Settings**. All other mail is held and listed in **Operations**. This covers the account mail server and every shared mailbox, including scheduled jobs. Commands follow it too. `provision-account.mjs` creates an ordinary account, then reports that its setup email was held until the address is allowed. The `email-smoke` check is the exception. It sends one fixed test message to the address in `EMAIL_SMOKE_TO`.

An administrator turns the restriction off in **Settings** to go live. Held messages are not sent by this step. See [Settings](guide/settings.md#go-live).

An upgrade from a version without this prompt decides from the delivery history. Mail stays unrestricted only after confirmed deliveries to at least 5 different addresses with more than a day between the first and the last. Addresses of administrators, past ones included, do not count. Neither do failed, returned or uncertain deliveries, or an account that confirmed its address. Otherwise the installation becomes restricted. An upgrade never lifts a restriction, and it leaves one alone that an administrator has saved in **Settings**.

Whatever the result, every administrator then sees whether mail is limited, with a request to confirm it, until one of them does. If the restriction cannot be read, nothing is sent.

## Startup and updates

At startup the app acquires a PostgreSQL session advisory lock, applies committed Drizzle migrations, upgrades pg-boss and checks its schema. It releases the lock, starts the job handlers, then listens for HTTP requests. The health endpoint checks database connectivity. Inspect `console_compose logs app` if startup fails. Repair schema drift before restarting. The Node process drains the worker alongside HTTP requests during shutdown.

Before upgrading, take a complete backup. Stop the app, deploy the new source revision and repeat the build and health checks. Keep both named volumes. Never use `down --volumes` on a system with records to keep.

All pending schema migrations run in one transaction. If one refuses, none of them is applied, the app does not start and the log says why. The earlier version still runs on the unchanged database.

### What to know about single upgrades

| Migration | What changes |
|---|---|
| `0061_standing_access` | End dates still to come on office terms, grants and relationships to homes become expected ends, and nobody loses access on them. Ends that have passed, revocations and delegations stay. Rights that had an end date are listed in **Offices and access** for [review](guide/offices.md#after-an-upgrade-from-an-earlier-version). |
| `0062_drop_template_tables` | Drops 17 tables of integrations that were removed earlier and that nothing used: `apikey`, `organization`, `member`, `invitation`, `organization_note`, `feature_flag`, `feature_flag_override`, `file_ui_files`, five `invoice_ninja_*` and four `medusa_*` tables, and the column `session.active_organization_id`. If one of the tables holds rows, the upgrade stops, names it and changes nothing. |

## Back up

Use an encrypted location outside the checkout, accessible only to the recovery custodians. Set `BACKUP` to a new directory path there. Include the exact application revision, Compose configuration, secret file, proxy configuration, recovery keys, provider recovery information and custodian instructions with the database and private files. Protect the keys needed to open the backup separately. Keep an encrypted off-host copy.

Run with the app stopped so no upload or background job can change the files between the two snapshots. Run in a shell with the function above defined.

```sh
set -eu
umask 077
mkdir "${BACKUP:?Set BACKUP to a new encrypted backup directory}"
cp .env.local compose.yaml "$BACKUP/"
git rev-parse HEAD > "$BACKUP/revision"
console_compose stop app
console_compose exec -T postgres sh -ec 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$BACKUP/database.dump"
console_compose run --rm --no-deps -T app tar -C /app/private -cf - . > "$BACKUP/files.tar"
console_compose up -d --wait app
console_compose exec -T postgres pg_restore --list < "$BACKUP/database.dump" > /dev/null
tar -tf "$BACKUP/files.tar" > /dev/null
(cd "$BACKUP" && sha256sum .env.local compose.yaml revision database.dump files.tar > SHA256SUMS)
```

A failed command leaves an incomplete backup. Check the app status, restart it if necessary and repeat the backup into a new directory.

## Restore

Use the saved revision in a clean checkout with **empty volumes**. Set `BACKUP` to the directory containing the matching backup. Keep ingress closed and isolate outbound traffic before starting the restored app. Pending jobs can run immediately, including during a recovery drill. Restore the saved proxy configuration and recovery material under the same access restrictions.

```sh
set -eu
(cd "${BACKUP:?Set BACKUP to the backup directory}" && sha256sum -c SHA256SUMS)
test "$(git rev-parse HEAD)" = "$(cat "$BACKUP/revision")"
cmp compose.yaml "$BACKUP/compose.yaml"
install -m 600 "$BACKUP/.env.local" .env.local
console_compose build app
console_compose up -d --wait postgres
console_compose exec -T postgres sh -ec 'pg_restore --exit-on-error --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "$BACKUP/database.dump"
console_compose run --rm --no-deps -T app tar -C /app/private -xf - < "$BACKUP/files.tar"
console_compose up -d --wait app
console_compose exec -T app node .output/jobs-doctor.mjs
```

Verify health, account access, record counts and downloads of known attachments, including a denial check with an unauthorized account. Review pending deliveries and compare file hashes with the original records. Reopen access and outbound traffic only after verification. Repeat the drill periodically in isolation.

## Rehearse a restore behind a proxy

`scripts/restore-stack.sh` restores a real backup into a second stack and checks it. The installation can keep running. The copy has its own name, volumes and networks, and the script refuses to touch a stack that exists. The app and the database sit on a network without a way out, so pending jobs cannot send mail or reach a provider. A Caddy proxy with its own certificate authority answers over HTTPS on `127.0.0.1` only. The script needs Docker and curl, not Bun or Node.

The backup directory holds `.env.local`, `database.dump`, `files.tar`, `revision` and `SHA256SUMS`, as [above](#back-up). An installation with its own Compose file needs the same five files. Its `.env.local` contains the application settings by the names in `.env.example`, at least `BETTER_AUTH_SECRET` and `APP_BASE_URL`. Without the original secret nobody can sign in with an authenticator. Use the database and the files of one backup, never of two.

Run it from a checkout, with the image the installation uses or one built from the saved revision:

```sh
export REHEARSAL_IMAGE=commons-console:local
scripts/restore-stack.sh up "$BACKUP"
```

It compares the checksums, restores both parts, starts the app and the proxy, and prints one line for each check. It stops with an error if one fails.

| Check | What the script does | What you do |
|---|---|---|
| Sign-in | Health over HTTPS | Sign in with your password and authenticator |
| Files | Compares each stored file with the record and the hash in the database | Download one document you know |
| Access | A visitor is refused a document | Open one that your account may not see |
| Trial balance | Debits equal credits in every entry and fund, with the totals | Compare **Accounting → Reports** with the installation on the day of the backup |
| Jobs | The queue schema is right, and nothing is due or running | Look at **Operations** |
| Mail limit | The limit is the same after the start as in the backup | See that the notice about limited mail is still there, and the held messages in **Operations** |

If the installation already sends mail without the limit, the copy is not limited either, and the script says so. Only its closed network holds the mail back. Never connect the copy to another network.

Open `https://127.0.0.1:3443` in a browser on the same host, or from your computer through `ssh -L 3443:127.0.0.1:3443` to the host. The browser warns about the certificate. To avoid that, save the output of `scripts/restore-stack.sh certificate` and trust it in a separate browser profile. Links in the copy that use `APP_BASE_URL` lead to the real installation, so stay on the address of the copy.

Remove the copy and its data when you are done. It holds the same private records as the installation.

```sh
scripts/restore-stack.sh down
```

`scripts/restore-stack.sh check` repeats the checks. Set `REHEARSAL_PORT` if 3443 is taken, and `REHEARSAL_SUBNET` and `REHEARSAL_PROXY_SUBNET` if Docker reports that `172.31.250.0/28` or `172.31.250.16/28` overlaps another network. `REHEARSAL_NAME` names the stack.

## Operations and recovery ownership

Grant `operations.view` to a named administrator or board member to inspect **Operations**. Without it an administrator sees only **Held mail** there. Grant `operations.manage` for reporting and assigning responsibility. A recovery contact assignment records who owns the process. To authorize another account's recovery, the custodian separately needs the personal `account.recover` grant, verified sign-in and access to the evidence file.

The application records the latest completion and failure of each background handler and its cumulative failures. A completed handler can skip an unconfigured provider. Integration status uses actual stored sync observations or configuration state, without contacting providers. Scheduled mail sync becomes stale after 15 minutes. The bank feed becomes stale if the last successful sync or covered data is older than 48 hours, and shows whether it needs attention, a new connection or only another try. No connection or disabled scheduling remains visible.

After checking a complete backup, obtain its manifest digest with `sha256sum "$BACKUP/SHA256SUMS"`. Record only the digest, completion time, outcome and next due date in Operations. Record a separate restore check against the same digest after testing recovery. These are manual attestations. Missing, failed and overdue reports require review. Keep encrypted material and recovery instructions outside the application.

For an automated check of this procedure with synthetic records, on a development host with Bun, Node and Docker, run `bash scripts/rehearse-restore.sh` from the checkout. It creates two disposable PostgreSQL instances, copies synthetic configuration and recovery material, archives restricted files and restores a full database dump. It checks configuration and file integrity, access denial, job and queue health, backup reporting and actual account recovery using a local callback. It starts no application worker and sends no external messages. Set `REHEARSAL_IMAGE` to an application image as well, and it also starts that image from the same synthetic backup behind a TLS proxy, runs the checks above, signs in with a password and an authenticator through the proxy and downloads the saved document. This exercise does not verify a production backup. [Rehearse the restore](#rehearse-a-restore-behind-a-proxy) of that backup separately.
