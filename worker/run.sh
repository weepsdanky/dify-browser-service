#!/bin/sh
set -eu
export DISPLAY=:99
Xvfb :99 -screen 0 1360x1050x24 -nolisten tcp &
python3 /opt/site/server.py &
sleep 0.5
x11vnc -display :99 -forever -shared -viewonly -noclipboard -nopw -localhost -rfbport 5900 >/tmp/view.log 2>&1 &
exec chromium --no-first-run --no-default-browser-check --disable-translate --disable-features=Translate --disable-session-crashed-bubble --disable-background-networking --disable-sync --disable-extensions --disable-password-manager-reauthentication --user-data-dir=/home/browser/profile --remote-debugging-port=9222 --window-size=1360,1050 --window-position=0,0 --kiosk about:blank
