# Security policy

Report security issues privately through [GitHub Security Advisories](https://github.com/weepsdanky/dify-browser-service/security/advisories/new). Include the affected version, expected behavior and a minimal example using synthetic data. Do not post real user data or access credentials.

The service controls a local Docker engine. Restrict the management API to trusted plugin infrastructure. Keep signing keys separate per application and rotate them together with the plugin credentials. Treat the portal as a trusted application because it handles Dify login state. Screenshots and extracted data may be copied to Dify chat and retained there after a worker closes.

The bundled form runs offline. Use an isolated environment for evaluation, review the [deployment checklist](docs/deployment.md) and test your own access policy before connecting a real site.
