<p align="center">
  <img src="./web/public/favicon.svg" alt="Cloudflare Analytics" width="96" />
  <img src="https://github.com/Geekertao/Geekertao/blob/main/imgs/Geekertao_logo.png?raw=true" alt="Geekertao" width="96" />
</p>

<h1 align="center">Cloudflare Analytics Dashboard</h1>

<p align="center">多账户、多 Zone 的 Cloudflare 流量分析仪表盘 · 内置 v1 与 v2 两套实现</p>

<p align="center">
  <a href="https://analytics.geekertao.top">Demo</a> ·
  <a href="https://blog.geekertao.top/posts/cloudflare-analytics">部署教程</a> ·
  中文 | <a href="./README_EN.md">English</a>
</p>

## 简介

同一个 Docker 镜像内置两套实现，通过环境变量 `VERSION`（或小写 `version`）切换：

| | v1（默认） | v2（`VERSION=new`） |
| --- | --- | --- |
| 定位 | 经典稳定版 | 移植自 [tiouoo/cloudflare-analytics](https://github.com/tiouoo/cloudflare-analytics) 的新版 |
| 前端 | React 18 + Recharts | Vue 3 + vue-router + Chart.js + Ant Design Vue |
| 后端 | Express + node-cron | Hono（`@hono/node-server`） |
| 数据方式 | 启动即采集 + 每 2 小时采集，写入 `data/analytics.json`，前端读静态 JSON | 实时查询 Cloudflare GraphQL/REST → 写入磁盘缓存与定时快照 → 页面读快照/缓存 |
| 时间范围 | 1 天 / 3 天 / 7 天 / 30 天 | 15 分钟 ~ 30 天共 8 档 |
| 内容 | 流量、缓存、地理分布、子域名访问 | 账户概览 + 每站点一组全指标（HTTP/TLS/缓存/错误/状态码/排行/安全/DNS/性能/API Gateway/Workers/Pages/D1/R2/Turnstile…） |
| 账户 | 多账户（`CF_TOKENS_1..N`） | 默认账户 + 路径 `/{accountId}/{token}` 访问其他账户 |
| 配置 | `CF_TOKENS` / `CF_ZONES` / `CF_DOMAINS` / `CF_CONFIG` / `zones.yml` | 推荐 `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_VISIBLE_DOMAINS`，并兼容全部 v1 配置 |

## 快速开始

### Docker Compose（推荐）

```bash
git clone https://github.com/Geekertao/cloudflare-monitor.git
cd cloudflare-monitor
```

编辑 `docker-compose.yml` 的 Cloudflare 配置（单账户 `CF_TOKENS` / `CF_ZONES` / `CF_DOMAINS` / `CF_ACCOUNT_NAME`，或多账户 / `CF_CONFIG`），然后：

```bash
docker compose up -d --build
```

- `docker-compose.yml` 已写入 `- version=new`，默认启用 v2；注释或删除该行即回退 v1。
- v2 下可直接沿用 v1 的 `CF_*` 配置：自动取第一个账户，Account ID 通过 `CF_ZONES` 中第一个 Zone 的详情反查（Token 需有 Zone → Zone → Read 权限），`CF_DOMAINS` / `CF_ZONES` 作为可见站点范围。
- 数据默认持久化到宿主机 `./server/data`（v1 的 `analytics.json` 与 v2 的 `data/v2/*.json`）。

### Docker Run

```bash
docker run -d --name cloudflare-analytics -p 8800:80 \
  -e version=new \
  -e CLOUDFLARE_ACCOUNT_ID=你的AccountID \
  -e CLOUDFLARE_API_TOKEN=你的APIToken \
  -e CLOUDFLARE_VISIBLE_DOMAINS=example.com,cdn.example.com \
  -v ./data:/api/data \
  geekertao/cloudflare-analytics:latest
```

沿用 v1 配置也可以：把 `-e version=new` 与 `-e CF_TOKENS=... -e CF_ZONES=... -e CF_DOMAINS=...` 一起使用；不设 `version` 则运行 v1。

### 配置文件（zones.yml）

`server/zones.yml`：

```yaml
accounts:
  - name: "主账号"
    token: "你的 Cloudflare API Token"
    zones:
      - zone_id: "你的 Zone ID"
        domain: "example.com"
```

v1 与 v2 都支持：v1 直接读 `server/zones.yml`；v2 在未配置 `CF_*` 环境变量时读取 `zones.yml`（容器内为 `/api/zones.yml`，可用 `CF_ZONES_FILE` 指定路径，或挂载 `./server/zones.yml:/api/zones.yml:ro`）。

### 本地开发

v2（Vue 3 + Hono）：

```bash
cd v2
cp .env.example .env    # 填 CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN（或沿用 CF_* 变量）
npm ci
npm run dev             # vite 同时挂载前端与 Hono 后端（/api）
# 或：npm start         # 只启动 v2 后端（含定时快照调度器），默认 127.0.0.1:4001
```

v1（React + Express）：

```bash
cd server && npm ci && npm start        # 后端，默认 :4000
cd web && npm ci && npm start           # 前端开发服务器
```

## 环境变量

### 版本与通用

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `VERSION` / `version` | 空 | `new`（或 `v2`）启用 v2；其它值或未设置运行 v1；大小写不敏感 |
| `NGINX_PORT` | `80` | 容器内 Nginx 监听端口（映射到宿主机用 `-p` / `ports`） |
| `PORT` | `4000` | v1 后端端口；v2 模式下不监听该端口 |
| `V2_PORT` | `4001` | v2 后端端口（仅容器内部反代使用） |
| `V2_HOST` | `127.0.0.1` | v2 后端监听地址 |
| `EN` | `false` | v1 界面语言，`true` 为英文 |

### v1 配置

| 变量 | 说明 |
| --- | --- |
| `CF_TOKENS` | 单账户 API Token |
| `CF_ZONES` | 该账户下的 Zone ID，英文逗号分隔 |
| `CF_DOMAINS` | 与 `CF_ZONES` 一一对应的域名 |
| `CF_ACCOUNT_NAME` | 账户显示名 |
| `CF_TOKENS_1` / `CF_ZONES_1` / `CF_DOMAINS_1` / `CF_ACCOUNT_NAME_1` … | 多账户写法，序号从 1 递增 |
| `CF_CONFIG` | JSON：`{"accounts":[{"name":"主账号","token":"...","zones":[{"zone_id":"...","domain":"example.com"}]}]}`，优先级最高 |
| `CF_DATA_DIR` | v1 数据目录，默认 `./data`（容器内 `/api/data`）；挂载 `./server/data:/api/data` 即持久化到宿主机 |

### v2 配置

| 变量 | 说明 |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | 默认账户 Account ID；未设置时由旧配置 `CF_ZONES` 中第一个 Zone 反查 |
| `CLOUDFLARE_API_TOKEN` | 默认账户 API Token；未设置时回退 `CF_TOKENS` / `CF_CONFIG` / `zones.yml` 第一个账户 |
| `CLOUDFLARE_VISIBLE_DOMAINS` | 显示的站点域名（逗号分隔，忽略大小写与尾点）；显式设为空显示全部站点；未设置时回退 `CF_DOMAINS` / `CF_ZONES` |
| `CLOUDFLARE_VISIBLE_ACCOUNTS` | 多账户白名单（可选）：只轮询列出的账户，值为账户 ID 或账户名，逗号分隔，忽略大小写；未设置时轮询 Token 可见的所有账户 |
| `CLOUDFLARE_EXCLUDED_ACCOUNTS` | 多账户排除名单（可选）：不读取也不显示这些账户（账户 ID 或账户名，逗号分隔），优先级高于白名单；例如 `CLOUDFLARE_EXCLUDED_ACCOUNTS=朋友账户A,朋友账户B` |

### v2 缓存与数据持久化

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `V2_DATA_DIR` | `<cwd>/data/v2`（容器内 `/api/data/v2`） | 持久化目录，存放 `cache.json` 与 `snapshots.json` |
| `V2_REFRESH_INTERVAL` | `1800` | 定时快照刷新间隔（秒）；`0` 关闭定时刷新；最小 `300` |
| `V2_SNAPSHOT_RANGES` | `24h` | 受管时间范围（逗号分隔），这些范围由定时任务刷新并写入 `snapshots.json`，页面优先读取 |
| `V2_REFRESH_BUDGET` | `250` | 每轮刷新的 GraphQL query 预算，超出时暂停并轮转站点到下轮 |
| `V2_CACHE_TTL` | 按范围分档 | 覆盖整页/指标的按需缓存 TTL（秒）；`0` 关闭按需缓存 |
| `V2_META_CACHE_TTL` | `300` | 站点列表与站点归属校验的缓存秒数；`0` 关闭 |
| `V2_CACHE_MAX_ENTRIES` | `300` | 按需缓存条目上限（LRU） |
| `V2_QUOTA_TTL` | `600` | Free 套餐额度状态缓存秒数（默认 10 分钟被动更新）；`0` 关闭缓存 |

## v1 数据持久化

- v1 后端启动时采集一次，之后每 2 小时重抓，结果写入 `CF_DATA_DIR`（默认 `./data`，容器内为 `/api/data`）下的 `analytics.json`；前端直接读取该静态文件，不访问 Cloudflare。
- 写入为原子写（`analytics.json.tmp` + rename），采集失败时保留上一份数据文件。
- [docker-compose.yml](./docker-compose.yml) 默认挂载 `./server/data:/api/data`，因此 v1 的 `analytics.json` 与 v2 的 `data/v2/*.json` 都会保存到宿主机 `./server/data`，重建或升级容器不丢数据；单独 `docker run` 时加 `-v ./data:/api/data` 即可。

## v2 数据持久化

参考 v1「启动即采集 + 定时采集写 `data/analytics.json`、前端读文件」的做法，v2 在实时查询之外加了磁盘持久化：

| 文件（默认 `/api/data/v2/`） | 内容 | 生命周期 |
| --- | --- | --- |
| `snapshots.json` | 受管范围（默认 `24h`）的账户概览 + 各站点整页数据 | 由 `V2_REFRESH_INTERVAL` 定时任务刷新覆盖；页面访问受管范围时直接读取（响应头 `X-V2-Data-Source: snapshot`、`X-V2-Snapshot-Age` 为快照秒龄），不访问 Cloudflare |
| `cache.json` | 其余范围/指标的按需查询结果 | TTL 内跨请求、跨重启复用；过期条目加载时忽略 |

- 写入为原子写（临时文件 + rename），防抖合并多次更新，进程退出前同步 flush。
- 定时任务只在独立后端进程（`server.js` / 容器内的 `node /v2/server.js`）中启动；`npm run dev` 下按需缓存仍工作，但不跑定时刷新。
- 刷新时如果面板级结果里出现 Cloudflare 限流错误（429），该条不覆盖旧快照，保留上一份有效数据；预算不足的站点由游标轮转到下一轮，保证最终覆盖。
- 缓存与快照按 `账号 + Token 哈希 + 时间范围 + 站点` 隔离，不同账户/Token 不会互相读到对方数据。
- 容器里挂载 `./server/data:/api/data` 即可把 v1 的 `analytics.json` 与 v2 的 `data/v2/*.json` 一起持久化到宿主机。

### 多账户轮询与账户排除

v2 用默认 `CLOUDFLARE_API_TOKEN` 调 `GET /accounts` 列出该 Token 可见的全部账户，逐个账户轮询：每个账户在页面中独立一节（左侧目录显示「账户名 · 账户概览」+ 该账户下的站点），账户概览带账户标题，站点请求沿用服务端默认 Token 并带 `X-Cloudflare-Account-Id`。

- `CLOUDFLARE_VISIBLE_ACCOUNTS`：白名单，只轮询列出的账户（账户 ID 或账户名，逗号分隔）；未设置时轮询全部可见账户。
- `CLOUDFLARE_EXCLUDED_ACCOUNTS`：排除名单，不读取也不显示这些账户（账户 ID 或账户名，逗号分隔），优先级高于白名单。朋友共享给你的账户放进这里即可，例如 `CLOUDFLARE_EXCLUDED_ACCOUNTS=朋友账户A,朋友账户B`。直接以 `X-Cloudflare-Account-Id` 请求被排除的账户会返回 403「此账户未启用或已被排除」。
- `/api/cloudflare/accounts` 返回过滤后的账户及各自可见站点；`CLOUDFLARE_VISIBLE_DOMAINS` / `CF_DOMAINS` 仍按域名过滤各账户下的站点。
- 多账户下的查询成本成倍增加（每个账户概览 45 query + 每个站点 40 query）。定时快照按「范围 × 账户 × (概览 + 站点)」生成任务列表，每轮只执行 `V2_REFRESH_BUDGET` 预算内的任务，游标把剩余任务轮转到下一轮。把 `V2_REFRESH_INTERVAL` 设为 `300`（最小 300 秒）可加速覆盖；账户多时建议只用白名单保留需要的账户，或结合预算调整。

### Free 套餐额度状态

v2 在账户概览的「Cloudflare 产品」区块顶部显示该账户的 Free 套餐额度状态（标题带账户名，如 `极客桃felicity · Free 套餐额度`）：

- `Workers` 今日请求（UTC）：`100,000` / 天；`D1` 今日读取行数 `5,000,000` / 天、写入行数 `100,000` / 天。
- 每个指标显示 `已用 / 额度` 与「已超限」/「未超限」标签，超出额度时标红。额度与用量仅作提示，以 Cloudflare 控制台为准。
- 只显示账户里实际存在的项目：没有 Workers 脚本或 D1 数据库时对应行不显示；两者都没有时整个额度块不显示。
- 用量按 UTC 自然日统计，默认每 10 分钟被动更新一次（后端缓存 `V2_QUOTA_TTL=600` 秒，前端每 10 分钟重新拉取）；`V2_QUOTA_TTL=0` 可关闭缓存。
- 数据来自 `GET /api/cloudflare/quotas`（需要 `X-Cloudflare-Account-Id` 或 URL 凭据）。

## Cloudflare 限流与防护

- 官方限额：[GraphQL Analytics 默认 300 queries / 5 分钟 / 用户](https://developers.cloudflare.com/analytics/graphql-api/limits/)（一次 HTTP 请求内的每个查询节点都计数），加上 [全局 API 1200 次请求 / 5 分钟](https://developers.cloudflare.com/fundamentals/api/reference/limits/)。
- 按 v2 代码统计的消耗：一次 `overview` 约 45 个 query（24 次 HTTP），每个站点约 40 个 query（19 次 HTTP）；3 站点全览约 165 个 query，10 站点全览约 445 个 query（单访客一次全览即超默认配额）。
- 本仓库的防护：内存 + 磁盘 TTL 缓存、并发 single-flight 合并、站点列表/权限校验缓存、`V2_REFRESH_BUDGET` 预算控制的定时快照轮转，以及 429 不覆盖旧快照。
- 受管范围（`V2_SNAPSHOT_RANGES`，默认 `24h`）的数据来自本地快照，访问量增大不再消耗 Cloudflare 配额；非受管范围与冷启动首次实时查询仍按上述成本消耗配额。高访问量建议：把常用范围加入 `V2_SNAPSHOT_RANGES`（多范围会成倍增加刷新成本，注意每轮预算）、站点多时减少监控站点或调大 `V2_REFRESH_INTERVAL`，或使用更高配额的 Cloudflare 账户。

## Cloudflare API Token 权限

创建自定义 Token：<https://dash.cloudflare.com/profile/api-tokens>，资源范围选所需账户与站点。

| 权限 | 用途 |
| --- | --- |
| Account → Account Analytics → Read | v2 账户级概览（v1 可选） |
| Zone → Analytics → Read | 站点流量/安全/DNS 等分析数据 |
| Zone → Zone → Read | v2 站点列表、站点归属校验、Account ID 反查与套餐名；v1 的 Token 权限校验 |
| Account → Account Settings → Read（或「读取所有资源」模板） | v2 多账户：列出 Token 可见账户（`GET /accounts`）并应用白名单/排除名单 |
| Account → Workers Scripts → Read、Account → D1 → Read | Free 额度块判断账户是否实际拥有 Workers / D1 项目（无权限时退回按今日用量判断） |

Token 权限范围与监控范围是两件事：Token 可以访问账户下所有 Zone，而实际显示的站点由 `CF_ZONES` / `CF_DOMAINS`（v1）或 `CLOUDFLARE_VISIBLE_DOMAINS`（v2）限定。

## 多账户说明

- v1：支持多账户（`CF_CONFIG` / `CF_TOKENS_1..N`），同一页面列出所有账户的所有 Zone。
- v2：默认轮询 Token 可见的所有账户（可用 `CLOUDFLARE_VISIBLE_ACCOUNTS` 白名单 / `CLOUDFLARE_EXCLUDED_ACCOUNTS` 排除名单筛选），同一页面按账户分区展示「账户名 · 账户概览」与该账户的站点；也可通过 `/{accountId}/{token}` 路径以指定凭据访问单账户仪表盘（如 `/{accountId}/{token}#overview-cache`）。该路径包含 Token，浏览器历史与部署端访问日志可能记录它。

## v2 接口

需要先设置 `version=new`：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查 |
| GET | `/api/cloudflare/accounts` | 多账户列表（经白名单/排除名单过滤）及各自可见站点 |
| GET | `/api/cloudflare/quotas` | 指定账户的 Free 套餐额度与是否超限（默认 10 分钟缓存） |
| GET | `/api/cloudflare/zones` | 默认账户 / URL 凭据账户的可见站点列表 |
| GET | `/api/cloudflare/overview?range=24h` | 账户级概览（受管范围优先读持久化快照） |
| GET | `/api/cloudflare/site?zone=<zoneId>&range=24h` | 单站点整页数据 |
| GET | `/api/cloudflare/<metric>?zone=<zoneId>&range=24h` | 单项指标（`requests`、`visits`、`cache`、`countries`、`status-codes`、`security`、`dns`、`workers`、`performance`、`infrastructure`…） |

`range` 取值：`15m`、`30m`、`1h`、`12h`、`24h`、`7d`、`15d`、`30d`。请求可带 `X-Cloudflare-Account-Id` 与 `Authorization: Bearer <token>` 覆盖默认账户。

## 项目结构

```
├── web/                    # v1 前端：React + Recharts
├── server/                 # v1 后端：Express + node-cron，数据落盘 server/data/
│   └── data/               #   analytics.json（v1 数据）
├── v2/                     # v2 实现：Vue 3 + Hono（VERSION=new 启用）
│   ├── src/analytics/      #   共享常量（凭据校验、时间范围）
│   ├── src/backend/        #   Hono 路由、Cloudflare 查询、缓存/持久化/快照调度
│   ├── src/frontend/       #   Vue 组件与图表
│   └── server.js           #   独立后端入口（含定时快照）
├── dockerfile              # 多阶段构建：v1 前端/后端 + v2 前端/后端 → 单镜像
├── docker-compose.yml      # 默认 version=new
├── nginx.conf.template     # 按 VERSION 注入 WEB_ROOT / API_PORT
├── start.sh                # 读取 VERSION 启动对应后端
└── .github/workflows/      # GitHub Actions 构建并推送镜像
```

## CI/CD

推送到 `main`、创建 Pull Request、手动触发，或发布 GitHub Release（`published`）时，GitHub Actions 自动构建并推送镜像到 GitHub Container Registry 与 Docker Hub。tag 构建会推送 `vX.Y.Z` 与 `latest` 标签并创建/更新对应 Release；在网页上把 draft Release 点 Publish 后即会自动构建 `v2.0.0` 与 `latest` 镜像。

Fork 后若要推送到自己的 Docker 仓库，在 GitHub Secrets 中添加：

- `DOCKERHUB_USERNAME`：Docker Hub 用户名
- `DOCKERHUB_TOKEN`：Docker Hub 访问令牌

## 致谢与许可

- [tiouoo/cloudflare-analytics](https://github.com/tiouoo/cloudflare-analytics)：v2 实现来源（Vue 3 + Chart.js + Hono）。
- 基于 [Geekertao/cloudflare-monitor](https://github.com/Geekertao/cloudflare-monitor) 移植与扩展。
- 许可：[MIT](./LICENSE)。

---

本项目在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 辅助下完成。

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
