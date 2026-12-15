#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")/.."
image=${BROWSER_IMAGE:-dify-browser-worker:0.0.1}
case "${1:-}" in
  prepare)
    mkdir -p .local
    chmod 700 .local
    if [ ! -f .local/key.pem ]; then
      openssl req -x509 -newkey rsa:2048 -nodes -days 30 -config deploy/openssl.cnf -keyout .local/key.pem -out .local/cert.pem
    fi
    if [ ! -s .local/code ]; then
      python3 -c 'import secrets; print(secrets.randbelow(900000) + 100000)' >.local/code
    fi
    npm ci --ignore-scripts --no-audit --no-fund
    npm run build
    docker build -t "$image" -f worker/Dockerfile .

    ;;
  up|serve)
    if [ "$1" = serve ]; then exec node service.mjs; fi
    test -s portal/build/dashboard.js
    test -s .local/key.pem
    if ! (test -s .local/service.pid && kill -0 "$(cat .local/service.pid)" 2>/dev/null); then
      nohup node service.mjs >>.local/service.log 2>&1 </dev/null &
      echo $! >.local/service.pid
    fi
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      if curl -fsS --cacert .local/cert.pem "${PUBLIC_ORIGIN:-https://localhost:17840}/dashboard.js" >/dev/null 2>&1; then
        break
      fi
      sleep 0.5
    done
    kill -0 "$(cat .local/service.pid)"
    curl -fsS --cacert .local/cert.pem "${PUBLIC_ORIGIN:-https://localhost:17840}/dashboard.js" >/dev/null
    ;;
  down)
    if test -s .local/service.pid; then
      pid=$(cat .local/service.pid)
      if ps -p "$pid" -o command= | grep -Fq "node service.mjs"; then
        kill -TERM "$pid" || true
        for _ in 1 2 3 4 5 6 7 8 9 10; do
          kill -0 "$pid" 2>/dev/null || break
          sleep 0.3
        done
      fi
      rm -f .local/service.pid
    fi
    ;;
  *) echo 'Usage: deploy/manage.sh prepare|up|serve|down'; exit 2;;
esac
