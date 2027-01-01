#!/bin/sh
# 设置默认值
export PORT=${PORT:-4000}
export NGINX_PORT=${NGINX_PORT:-80}
export EN=${EN:-false}

# 版本开关：VERSION=new（或小写 version=new / 值 v2）启用 v2（Vue 3 + Hono 实时查询），
# 否则保持 v1（React + Express 定时采集）。两套前端与后端都打进同一个镜像，改环境变量重启即可切换。
APP_VERSION=$(printf '%s' "${version:-${VERSION:-}}" | tr '[:upper:]' '[:lower:]')
case "$APP_VERSION" in
  new|v2)
    APP_VERSION="new"
    WEB_ROOT=/usr/share/nginx/html/v2
    API_PORT=${V2_PORT:-4001}
    ;;
  *)
    APP_VERSION="classic"
    WEB_ROOT=/usr/share/nginx/html
    API_PORT=$PORT
    ;;
esac
export WEB_ROOT API_PORT

# 生成前端运行时配置 (支持运行时环境变量注入到前端，v1 使用)
mkdir -p /usr/share/nginx/html
echo "window._env_ = {" > /usr/share/nginx/html/env-config.js
echo "  EN: \"${EN}\"" >> /usr/share/nginx/html/env-config.js
echo "};" >> /usr/share/nginx/html/env-config.js

# 用环境变量替换模板
envsubst '${PORT} ${NGINX_PORT} ${WEB_ROOT} ${API_PORT}' < /etc/nginx/nginx.conf.template > /etc/nginx/nginx.conf

# 启动对应版本的后端 + nginx（同一容器内，nginx 反代到对应后端端口）
if [ "$APP_VERSION" = "new" ]; then
  echo "[start] version=new -> v2 后端 (Vue 3 + Hono)，端口 ${API_PORT}"
  node /v2/server.js &
else
  echo "[start] v1 后端 (React + Express)，端口 ${API_PORT}，定时采集 Cloudflare 数据"
  node /api/index.js &
fi
exec nginx -g 'daemon off;'
