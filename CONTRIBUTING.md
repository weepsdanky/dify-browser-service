# Contributing

Use English for documentation, interface text, examples and test prompts. Keep changes focused and describe the behavior, tests and any configuration changes in your pull request. Use synthetic data. Do not include credentials, browser profiles, private links, screenshots of live sessions or raw logs.

## Local checks

Run from the repository root with Node.js 24 and Python 3.12.

```sh
npm ci --ignore-scripts
npm run check
python3 -m compileall -q deploy fixture plugins tests
```

## Integration tests

With Docker, the Dify CLI and uv installed, run these in a disposable environment. The smoke test starts its own service and uses generated identities.

```sh
sh deploy/manage.sh prepare
npm run package
node tests/lifecycle.mjs
uv run --python 3.12 --with-requirements plugins/browser_control/requirements.txt tests/plugin_smoke.py
(cd dist && shasum -a 256 -c SHA256SUMS)
```

For optional live tests use Chrome and a dedicated Dify deployment on the local development ports. These tests create sessions and may incur model charges. Put application metadata (`app_id`, `app_code`, `web_url`) in `.local/agent.json` and two test accounts under `alice` and `bob` in `.local/test-accounts.json`, each with `email`, `password` and `account_id`. Run `TEST_PORTAL=1 uv run --python 3.12 --with-requirements plugins/browser_control/requirements.txt tests/plugin_smoke.py` to exercise the English form through noVNC using these accounts. Set SERVICE_LOG to the service stdout file. Run `node tests/published-tabs.mjs` for the sample flow and `node tests/isolation.mjs` for ownership and recovery. Never use shared production accounts.

The release kit uses a file list in deploy/bundle.py. Update it when adding runtime files. Test from a clean extraction before release.
