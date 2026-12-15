# Third-party notices

- [worker/seccomp.json](worker/seccomp.json) adapts the [Playwright Docker profile](https://github.com/microsoft/playwright/blob/main/utils/docker/seccomp_profile.json). Local changes include formatting and three Landlock system calls. See the [Apache 2.0 license](licenses/Apache-2.0.txt) and [Playwright notice](licenses/Playwright-NOTICE.txt).
- The compiled dashboard bundles React, React DOM and Scheduler. See [React MIT terms](licenses/React-MIT.txt).
- The service serves unmodified noVNC modules from the installed @novnc/novnc package. Keep its notices and licenses with any redistribution. The source kit excludes node_modules and the worker image. Review each dependency and OS package before distributing a built image.
