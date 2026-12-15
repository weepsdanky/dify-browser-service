# Browser Control on Dify Cloud

Use this guide for the fictional repair demo. Dify Cloud runs the Agent and Tool plugin. A Docker host you control runs the browser service, React directory and noVNC. Each Chromium worker has networking disabled and can only reach its built-in example site. No Dify source changes are required.

## 1. Prepare a host

Use the current main branch or the Cloud kit linked below. The original v0.0.1 source snapshot predates Cloud registration. Install Node.js 24, npm, Docker, Python 3.12 and OpenSSL. Run these commands from the repository root on a dedicated host.

```sh
umask 077
sh deploy/manage.sh prepare
node deploy/cloud.mjs init
cp .env.example .env
```

Add the following settings to .env, replacing the existing lines for any duplicate keys. Use a unique deployment ID per scheduler. Keep the access directory private and persistent. Initialization refuses to overwrite its signing key.

```dotenv
CLOUD_ACCESS_DIR=.local/cloud-access
DEPLOYMENT_ID=cloud-demo
PUBLIC_ORIGIN=https://browser.example.org
CAPACITY=2
```

Cloud mode replaces PLUGIN_GRANTS and DIFY_API_URL with a local operator registry. Use the same CLOUD_ACCESS_DIR for the CLI and the server. The commands below assume the default path.

```sh
node --env-file=.env service.mjs
```

Configure two reverse proxy hosts with trusted TLS certificates. Leave both service listeners on loopback. Use a process manager for the server. See [host operations](deployment.md) for restart and cleanup behavior.

| Address | Upstream | Access |
| --- | --- | --- |
| https://browser-api.example.org | http://127.0.0.1:17842 | Forward POST /plugin/tool from Cloud. Keep /readyz local. Disable caching and body logging. |
| https://browser.example.org | https://localhost:17840 | Reachable by operators. Trust the upstream certificate, preserve Host and Origin, and forward WebSocket upgrades. |

Check readiness with `curl -fsS http://127.0.0.1:17842/readyz`. For a one-machine demo the portal can stay at https://localhost:17840 with a locally trusted certificate. Only the tool endpoint needs external HTTPS. A localhost link works only on that machine. Temporary tunnels can expire and expose traffic to their operators. Use synthetic data only. Keep Docker, VNC and CDP private.

## 2. Install and authorize

1. Download the [Agent package](https://github.com/weepsdanky/dify-browser-service/releases/download/v0.0.1/browser-control.ifpkg) and [Cloud kit](https://github.com/weepsdanky/dify-browser-service/releases/download/v0.0.1/dify-browser-service-cloud.zip). Import the IFPKG in a workspace with New Agent enabled.
2. Install the requested dependencies. If GitHub discovery reports “No releases found”, download [browser_control-0.0.1.difypkg](https://github.com/weepsdanky/dify-browser-service/releases/download/v0.0.1/browser_control-0.0.1.difypkg) and install from a local file under Plugins if your workspace permits it. The IFPKG imports an Agent. The DIFYPKG installs the Tool provider.
3. Check that the Agent has the [system prompt](agent-prompt.md), browser-plugin Skill, browser_control tool and document uploads enabled. Select an available tool-capable model with file support and authorize its provider. The export references gpt-5.6-luna. If building manually, upload [the Skill ZIP](https://github.com/weepsdanky/dify-browser-service/releases/download/v0.0.1/browser-plugin.zip) in the Skill section and add the tool.
4. In the tool's API key configuration enter the **Browser Service origin** as https://browser-api.example.org with no path. In a private terminal run `node deploy/cloud.mjs signing-key` and paste its output into **App signing key**. Limit credential use to trusted app builders. Keep this key out of prompts, logs, Git, and chat. Exports omit authorizations. Use a separate deployment and key per trust boundary.
5. Save and publish. Open the Web App in the intended user session. Start a new conversation after changing credentials.

## 3. Pair each operator

Ask the Agent to “Call browser_control list once and show the exact pending_ reference.” An unregistered UUID cannot create or use a worker. Verify the requester and match the reference to their actual tool output through a trusted channel. Never approve an arbitrary pending file. The reference expires after 15 minutes. Run approvals one at a time on the host.

```sh
node deploy/cloud.mjs approve pending_REPLACE_WITH_REFERENCE operator@example.org
```

Give the generated password to that operator through a private channel. Use it with the assigned email on the Browser Service portal. Never enter a Dify password there. The service binds the signed runtime user ID to a local operator. Preview and Web App identities can differ and require separate emails and approvals. Anonymous app sessions may change identity when cookies are cleared. Restrict app access and use authenticated users for shared deployments. A workspace authorization alone does not register an operator.

## 4. Run the demo

1. Attach [sample-request.txt](../fixture/sample-request.txt). Ask the Agent to read it, list browsers, open the repair form and wait for verification.
2. Follow the returned viewer link. Check the browser and page numbers, sign in, click **Take control**, enter the synthetic code from the host's .local/code file in the form and confirm. Return control and send “continue” in the same chat.
3. Check all seven prefilled values. Take control again, change the requested date, add review notes, confirm and submit once. Return control and send “continue”. Compare the receipt ID, changed values and protected screenshot to the browser.
4. In another conversation as the same user, list browsers and request a new tab in the existing browser. A different operator should see an independent directory. Control applies to the entire browser. Return explicitly before resuming.

If a generated link fails, ask for the exact viewer_url and screenshot strings from the tool in a code block. Check the browser in the directory before continuing.

If a call reports outcome_unknown, check service health and list the current state before requesting any further changes. Never repeat a submission based on a timeout. Check clock synchronization for signature failures. If links fail, verify PUBLIC_ORIGIN, certificate trust and WebSocket proxying. Stop the service before changing the registry or revoking operators to clear active sessions. Restarting discards open workers and in-memory screenshots.
