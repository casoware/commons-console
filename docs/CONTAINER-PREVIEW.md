# Container preview

Use this pull-only Compose file for a private preview with synthetic data. For a source build, backup or restore, see [Deployment](DEPLOYMENT.md).

Download `compose.preview.yaml`, `compose.email.yaml` and `.env.preview.example` from the same revision. Use Docker Compose v2 on an amd64 host. Copy the example to `.env.preview.local` and set `PREVIEW_AUTH_SECRET` and `PREVIEW_DB_PASSWORD` to two different random 64-character hexadecimal values. Keep the file private and out of Git.

```sh
preview_compose() {
  docker compose --env-file .env.preview.local -f compose.preview.yaml -f compose.email.yaml "$@"
}
preview_compose pull
preview_compose up -d --wait
printf '%s' '{"name":"Test account","email":"preview@example.test"}' |
  preview_compose exec -T app node .output/provision-account.mjs
```

The optional email overlay captures setup mail in a local Mailpit inbox. Keep it private. Anyone who reads it can use the setup links. Open [the inbox](http://127.0.0.1:8025) and follow the setup link. Set a password, sign in at [the preview](http://127.0.0.1:3000) and, as the administrator, enroll an authenticator. Keep both ports on loopback or use a private tunnel.

The app and PostgreSQL keep data in separate named volumes. The app migrates both schemas and processes jobs in the same Node process. The preview has no seeded login. To run without email capture, omit `-f compose.email.yaml` and skip the provisioning command.

The manual CI workflow on the default branch publishes the preview image after checks pass. Until an image is published and accessible, build the application from source. Set `PREVIEW_IMAGE` to a published digest to use a specific build.

Before updating, stop the app with `preview_compose stop app`, then repeat the pull and start commands. Inspect `preview_compose logs app` for migration failures. Use `preview_compose down` to stop the preview and retain both volumes. Add `--volumes` only to discard all preview data.

The automated preview runs against a new disposable database with mail capture. After sign-in it submits a form through the running app, stops the app and requires a clean process exit. It then restarts the same image with the retained volumes and checks that the queued form receipt reached the local mailbox.
