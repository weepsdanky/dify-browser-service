FROM python:3.13-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends chromium chromium-sandbox socat fonts-noto-cjk curl xvfb x11vnc && rm -rf /var/lib/apt/lists/* && useradd --create-home --uid 1000 browser
USER browser
ENTRYPOINT ["sh","/opt/run.sh"]
