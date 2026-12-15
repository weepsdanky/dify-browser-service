"""Build the release kit from named inputs only. Never traverse the working directory."""

import hashlib
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

version = sys.argv[1]
plugin = Path(f"dist/browser_control-{version}.difypkg")
skill = Path("dist/browser-plugin.zip")
kit = Path(f"dist/dify-browser-service-{version}.zip")
plugin_files = {
    "README.md",
    "PRIVACY.md",
    "manifest.yaml",
    "main.py",
    "requirements.txt",
    "_assets/icon.svg",
    "browser_client.py",
    "provider/browser_control.py",
    "provider/browser_control.yaml",
    "tools/browser_control.py",
    "tools/browser_control.yaml",
}
with ZipFile(plugin) as archive:
    names = archive.namelist()
    if (
        archive.testzip()
        or len(names) != len(set(names))
        or set(names) - {".difyignore"} != plugin_files
    ):
        raise SystemExit("Unexpected plugin contents. Check the release file list.")

with ZipFile(skill, "w", ZIP_DEFLATED) as archive:
    archive.write("skill/browser-plugin/SKILL.md", "SKILL.md")

files = """
LICENSE README.md THIRD_PARTY_NOTICES.md SECURITY.md CONTRIBUTING.md
licenses/Apache-2.0.txt licenses/Playwright-NOTICE.txt licenses/React-MIT.txt
docs/cloud.md docs/agent-prompt.md docs/plugin.md docs/architecture.md docs/deployment.md
.dockerignore .gitignore .prettierrc.json .env.example ruff.toml
service.mjs package.json package-lock.json
deploy/cloud.mjs src/cloud.mjs src/auth.mjs src/control.mjs src/plugin-api.mjs src/portal.mjs src/worker.mjs
deploy/manage.sh deploy/openssl.cnf deploy/package-plugin.sh deploy/bundle.py
worker/Dockerfile worker/run.sh worker/seccomp.json
fixture/server.py fixture/portal.html fixture/sample-request.txt
portal/dashboard.jsx portal/index.html portal/shared.jsx portal/style.css portal/viewer.jsx
skill/browser-plugin/SKILL.md
tests/cloud.test.mjs tests/auth.test.mjs tests/lifecycle.mjs tests/plugin_smoke.py tests/directory.mjs
tests/isolation.mjs tests/operator.mjs tests/published-tabs.mjs tests/readonly.mjs
tests/verify.mjs tests/view.mjs tests/web.mjs
""".split()
files.extend("plugins/browser_control/" + f for f in sorted(plugin_files | {".difyignore"}))
with ZipFile(kit, "w", ZIP_DEFLATED) as archive:
    for path in map(Path, [*files, plugin, skill]):
        if path.resolve() != path.absolute() or not path.is_file():
            raise SystemExit(f"Missing or linked release input: {path}")
        archive.write(path)

with Path("dist/SHA256SUMS").open("w") as checksums:
    for path in (plugin, skill, kit):
        print(
            hashlib.sha256(path.read_bytes()).hexdigest(),
            path.name,
            sep="  ",
            file=checksums,
        )
