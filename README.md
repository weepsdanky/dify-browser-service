# Dify Browser Service

[![CI](https://github.com/weepsdanky/dify-browser-service/actions/workflows/ci.yml/badge.svg)](https://github.com/weepsdanky/dify-browser-service/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Give a Dify agent an isolated Chromium browser and let a signed-in user take control through noVNC. The included example runs entirely inside the worker and uses a fictional equipment repair form.

**Status** · Single-host reference deployment. The worker has no external network access. The tool supports a fixed set of form actions. Connecting another site requires a site adapter, an explicit network policy and separate testing.

## How it works

1. Ask a published Dify New Agent to open a browser or a tab. The Browser Control plugin signs the request using the platform user ID.
2. Open the HTTPS link from the conversation. Choose the browser and tab, then take control to enter the demo code privately.
3. Return control and reply “continue” in Dify. The agent reads the current page and prefills the form from the attachment.
4. Review, edit and submit in the browser. Return control and ask the agent to read the receipt.

Conversations belonging to the same app user can reuse a browser. Separate browsers have separate profiles. Tabs within one browser share cookies and control. Human control pauses agent access to the whole browser.

## Dify Cloud

[Import the Agent package](https://github.com/weepsdanky/dify-browser-service/releases/download/v0.0.1/browser-control.ifpkg) and follow the [Cloud setup and demo guide](docs/cloud.md). The package includes the Skill, system prompt and tool reference. Supply your own service and credentials.

## Self-hosted quick start

Use Node.js 24, npm, Python 3.12, OpenSSL, a local Linux Docker engine or Docker Desktop, and the Dify plugin CLI. A published Dify app with authenticated Web App users is needed for the chat flow.

```sh
sh deploy/manage.sh prepare
npm run check
npm run package
```

Follow the [plugin setup](docs/plugin.md) to create `.local/plugin-grants.json` before starting the service.

```sh
node --env-file=.env.example service.mjs
```

The local portal listens at https://localhost:17840 with a self-signed development certificate. The private tool API listens on 127.0.0.1:17842. See [deployment](docs/deployment.md) before changing either address.

## Project map

| Area | Files |
| --- | --- |
| Request handling, identity, ownership and worker lifecycle | [service.mjs](service.mjs), [src](src/) |
| React directory and noVNC viewer | [portal](portal/) |
| Container and isolated example site | [worker](worker/), [fixture](fixture/) |
| Dify integration | [Browser Control](plugins/browser_control/), [Skill](skill/browser-plugin/SKILL.md) |
| Design and testing | [Architecture](docs/architecture.md), [Contributing and testing](CONTRIBUTING.md) |

See the [security policy](SECURITY.md), [MIT license](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md).
