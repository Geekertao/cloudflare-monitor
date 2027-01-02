# ---------- 阶段 1：v1 前端（React） ----------
FROM --platform=$BUILDPLATFORM node:20-alpine AS web-build
WORKDIR /web
COPY web/package*.json ./
# 安装所有依赖（包括devDependencies）以支持构建
RUN npm ci
COPY web/ ./
# 接收构建参数并作为环境变量注入
ARG REACT_APP_VERSION
ENV REACT_APP_VERSION=$REACT_APP_VERSION
RUN npm run build

# ---------- 阶段 2：v1 后端（Express） ----------
FROM --platform=$BUILDPLATFORM node:20-alpine AS api-build
WORKDIR /api
COPY server/package*.json ./
# 确保lock文件与package.json同步，使用npm ci进行干净安装
RUN npm ci --only=production
COPY server/ ./

# ---------- 阶段 3：v2 前端 + 后端（Vue 3 + Hono，实时查询 Cloudflare） ----------
FROM --platform=$BUILDPLATFORM node:22-alpine AS v2-build
WORKDIR /v2
COPY v2/package*.json ./
RUN npm ci
COPY v2/ ./
RUN npm run build

# ---------- 阶段 4：运行（同时内置 v1 与 v2，由 VERSION 环境变量切换） ----------
FROM node:22-alpine
RUN apk add --no-cache nginx gettext   # gettext 提供 envsubst；nginx 提供静态文件与反代
COPY --from=web-build /web/build /usr/share/nginx/html
COPY --from=api-build /api /api
COPY --from=v2-build /v2 /v2
COPY --from=v2-build /v2/dist /usr/share/nginx/html/v2
COPY nginx.conf.template /etc/nginx/nginx.conf.template
COPY start.sh /start.sh
RUN chmod +x /start.sh
WORKDIR /api
EXPOSE 80
CMD ["/start.sh"]
