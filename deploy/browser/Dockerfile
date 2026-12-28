FROM node:24-bookworm-slim
LABEL org.yuantuan.browser.protocol="1"
RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium fontconfig fonts-wqy-zenhei fonts-liberation fonts-dejavu-core ca-certificates coreutils \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/worker
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY worker.cjs ./
ENV HOME=/tmp/browser
USER 1000:1000
# Check fallback glyphs as the worker user, including scripts absent in Liberation and WenQuanYi.
RUN for code in 0041 4e91 0627 0645 05d0; do \
      fc-list ":charset=$code" file | grep -q . || { echo "Missing browser glyph U+$code" >&2; exit 1; }; \
    done
CMD ["node", "worker.cjs"]
