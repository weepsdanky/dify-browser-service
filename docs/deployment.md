# Single-host deployment

Run the service from the repository root. The host and Docker engine must have access to the same project files. Each scheduler needs a unique deployment ID. At startup the scheduler removes previous containers with that ID. A restart discards open tabs and in-memory screenshots.

## Prepare and start

1. Install Node.js 24, npm, Docker, OpenSSL and Python 3.12. Run `sh deploy/manage.sh prepare` to install locked dependencies, build the React portal and worker image, and generate a local development certificate and demo code under `.local/`.
2. Run `npm run package` to build the plugin, Skill and source kit. The script uses the Dify CLI on your PATH or the executable specified by `DIFY_CLI`. If neither is available, it tries the packaging tool in the plugin daemon image. Set `DIFY_PLUGIN_DAEMON_IMAGE` to select a compatible image. When installing from the source kit, extract it and run the prepare step before starting the service.
3. Configure [plugin grants](plugin.md). Copy `.env.example` to `.env` and adjust the values for this host.
4. Run `node --env-file=.env service.mjs` in the foreground. If a process manager supplies the environment variables, use `sh deploy/manage.sh serve`. Set the working directory to the repository root and send SIGTERM for shutdown.

## Check readiness

```sh
curl -fsS http://127.0.0.1:17842/readyz
curl --cacert .local/cert.pem -fsS https://localhost:17840/dashboard.js -o /dev/null
```

These checks cover scheduler startup and local portal assets. To verify Dify, the model and the worker image, create a browser and complete a handoff.

## Configuration

| Variable | Purpose |
| --- | --- |
| DIFY_API_URL | Dify API origin, including the scheme and excluding /api. Use HTTPS between hosts. |
| PLUGIN_GRANTS | Grant file, defaulting to .local/plugin-grants.json |
| DEPLOYMENT_ID | Unique scheduler name on this Docker engine |
| PUBLIC_ORIGIN | User-facing HTTPS origin without a path or trailing slash |
| PORTAL_BIND / PORTAL_PORT | Portal listener address and port |
| SERVICE_BIND / SERVICE_PORT | Private API listener address and port. Restrict access to plugin infrastructure. |
| CAPACITY / IDLE_SECONDS / LEASE_SECONDS | Defaults of 8 browsers, 1800 seconds idle and a 900-second human control lease |
| BROWSER_IMAGE | Worker image name. Use the same value during preparation and startup. |

## Deployment checklist

- Use a dedicated host and a restricted service account. Docker access carries extensive privileges. Keep the Docker socket out of the plugin and worker containers. Replace the development certificate and private key with a trusted pair. Protect the local state directory and backups.
- Preserve Host, Origin and WebSocket Upgrade at the portal proxy. Disable caching for desktops and screenshots. The tool API uses HTTP. Terminate TLS at a private proxy for cross-host access. Keep CDP and VNC ports private.
- Test ownership, exclusive control, explicit handoff and idle cleanup with two accounts. Define allowed destinations, fields and submission rights for each new site. The demo code only simulates a handoff.
- Before upgrading, stop accepting new tasks and wait for users to return control and finish. Retain the previous release, lockfile and image for rollback. Repeat readiness and integration checks after switching versions.
