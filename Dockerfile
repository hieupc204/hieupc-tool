# syntax=docker/dockerfile:1

# ---- Build: cài dependency (biên dịch node-pty cho Linux) và build giao diện ----
FROM node:24-bookworm AS build
WORKDIR /app
# node-pty không có bản dựng sẵn cho Linux nên cần công cụ biên dịch
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- Runtime ----
FROM node:24-bookworm-slim
# Những thứ shell trong terminal cần dùng hằng ngày
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
     git zsh bash ca-certificates openssh-client procps less curl vim-tiny ripgrep \
  && rm -rf /var/lib/apt/lists/*

# Claude Code CLI (lệnh `claude`). Cài toàn cục nên không tự cập nhật được:
# muốn bản mới thì build lại image (docker compose build --no-cache).
RUN npm install -g @anthropic-ai/claude-code && npm cache clean --force

WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3001 \
    SHELL=/bin/zsh \
    DISABLE_AUTOUPDATER=1 \
    CLAUDE_CONFIG_DIR=/home/node/.claude \
    LANG=C.UTF-8

# Giữ cả node_modules của bước build: node-pty đã biên dịch và tsx để chạy server TypeScript
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY server ./server
COPY shared ./shared

COPY --chown=node:node docker/zshrc /home/node/.zshrc
COPY docker/entrypoint.sh /usr/local/bin/web-tool-entrypoint
RUN mkdir -p /app/data /home/node/.claude && chown -R node:node /app/data /home/node/.claude
USER node

EXPOSE 3001
ENTRYPOINT ["web-tool-entrypoint"]
CMD ["node_modules/.bin/tsx", "server/index.ts"]
