FROM node:24-bookworm-slim
LABEL org.yuantuan.browser.protocol="1"
RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium fonts-wqy-zenhei fonts-liberation ca-certificates coreutils \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/worker
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY worker.cjs ./
ENV HOME=/tmp/browser
USER 1000:1000
CMD ["node", "worker.cjs"]
