# Install and update

Commons Console runs as two Docker Compose services: the application and PostgreSQL. You build the application image from a copy of the source. [Deployment and recovery](DEPLOYMENT.md) has the full procedure.

## What you need

- A server with Docker Compose v2 and Git.
- A reverse proxy that serves HTTPS and forwards the original host and protocol.
- A mail account that can send through SMTP. Accounts are set up by email, so sign-in needs it.

## Configure

Get the source and create the settings file:

```sh
git clone https://github.com/casoware/commons-console.git
cd commons-console
cp .env.example .env.local
chmod 600 .env.local
```

Set these in `.env.local`:

| Setting | Value |
|---|---|
| `POSTGRES_PASSWORD` | A new random value of 64 hexadecimal characters. Set it before the first start. |
| `BETTER_AUTH_SECRET` | A different random value of at least 32 characters. Keep it safe and do not change it. It protects authenticator data and stored provider credentials. |
| `APP_BASE_URL` | The exact public HTTPS address, for example `https://console.example.test` |
| `APP_ADDITIONAL_ORIGINS` | Optional. [Other addresses](DEPLOYMENT.md#more-than-one-address) people open the same installation at |
| `TRUSTED_PROXY_HOPS` | `1` behind one reverse proxy. [Other setups](guide/open-to-internet.md#tell-it-about-your-proxy) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY`, `SMTP_USER`, `SMTP_PASSWORD` | Your outgoing mail server. `SMTP_SECURITY` is `tls`, `starttls` or `opportunistic`. |
| `EMAIL_FROM_ADDRESS` | The sender of account mail |

Never commit this file. Changing `POSTGRES_PASSWORD` later does not change the password inside an existing database volume.

## Start

```sh
docker compose --env-file .env.local up --build -d --wait
docker compose --env-file .env.local ps
```

The application migrates the database before it accepts requests. It listens on `127.0.0.1:3000`; set `APP_PORT` to use another port. Point your proxy at it and check `/api/health`.

If it does not start, read `docker compose --env-file .env.local logs app`. It refuses to start with the sample database password, a sample secret or a `localhost` address.

Then continue with [First setup](first-setup.md). Read [Before you open it to the internet](guide/open-to-internet.md) before you publish the address.

## Update

1. [Take a complete backup](DEPLOYMENT.md#back-up).
2. Stop the application: `docker compose --env-file .env.local stop app`.
3. Get the new source revision.
4. Run `docker compose --env-file .env.local up --build -d --wait`, then check `/api/health`.

Keep both named volumes. Never run `down --volumes` on an installation with records you want to keep. If your installation is older and you are unsure where PostgreSQL keeps its data, read [PostgreSQL volume upgrades](POSTGRES-VOLUME-MIGRATION.md) first.

## Back up and restore

The database and the private files belong together. Back up both, with the settings file, while the application is stopped, and keep an encrypted copy off the server. Follow [Back up](DEPLOYMENT.md#back-up) and [Restore](DEPLOYMENT.md#restore), and test a restore before you rely on it. A records export covers only the scope you select; it is not a backup.

## Try it without your own data

The [container preview](CONTAINER-PREVIEW.md) runs with a local mail inbox. Use made-up data only.
