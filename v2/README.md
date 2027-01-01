# Cloudflare Analytics

> 本目录是 `cloudflare-monitor` 仓库的 **v2 版本**实现，移植自 [tiouoo/cloudflare-analytics](https://github.com/tiouoo/cloudflare-analytics)（Vue 3 + Chart.js + Hono）。
> 根目录 Docker 镜像同时内置 v1 与 v2：设置环境变量 `VERSION=new`（或小写 `version=new`）启用本目录的版本，不设置则保持 v1。
> 除了上游的 `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_VISIBLE_DOMAINS`，v2 后端还兼容 v1 的 `CF_TOKENS` / `CF_ZONES` / `CF_DOMAINS` / `CF_CONFIG` / `zones.yml`：自动读取第一个账户，Account ID 通过 `CF_ZONES` 中第一个 Zone 的详情反查，`CF_DOMAINS` / `CF_ZONES` 作为可见站点范围。
> 本仓库的 v2 后端额外加了进程内响应缓存与并发合并（single-flight），避免重复访问打满 Cloudflare GraphQL 的 300 queries/5min 默认配额；`V2_CACHE_TTL` / `V2_META_CACHE_TTL` / `V2_CACHE_MAX_ENTRIES` 可调，详见根目录 README 的「缓存与 Cloudflare 限流」。
> 数据持久化：受管时间范围（`V2_SNAPSHOT_RANGES`，默认 `24h`）的概览与站点整页数据由定时任务（`V2_REFRESH_INTERVAL`，默认 1800 秒）刷新并写入 `data/v2/snapshots.json`，页面优先读快照；其余范围的查询结果落盘 `data/v2/cache.json` 并在 TTL 内复用。容器内数据目录为 `/api/data/v2`，挂载 `/api/data` 即持久化到宿主机。
> 多账户：默认用同一个 Token 轮询可见的所有账户并在同一页面按账户分区展示；`CLOUDFLARE_VISIBLE_ACCOUNTS`（白名单）与 `CLOUDFLARE_EXCLUDED_ACCOUNTS`（排除名单，优先级更高）可筛选账户（账户 ID 或账户名，逗号分隔）。快照按预算游标轮转，每轮最多 `V2_REFRESH_BUDGET` 个 query。
> Free 套餐额度：账户概览的「Cloudflare 产品」下显示 Workers / D1 今日用量是否超过 Free 额度（总额度见 `src/backend/cloudflare/quotas.js`），默认每 10 分钟被动更新一次（`V2_QUOTA_TTL=600` 秒）；没有对应项目（Workers 脚本 / D1 数据库）的产品行不显示，全无则整块隐藏。

使用 Vue 3、Chart.js 和 Hono 搭建的单页 Cloudflare 分析仪表盘。首页展示账户级 HTTP 请求、响应流量、错误率、状态码、HTTP 版本、缓存命中率、DNS、安全事件、访问与地区、网络性能和产品统计。各个站点按域名单独列在账户概览下方。左侧目录随页面滚动高亮，链接可直接定位到相应指标。

账户概览通过 Cloudflare GraphQL 的 `accounts` 作用域查询。站点列表来自 Cloudflare REST API，站点数据通过 GraphQL 的 `zones` 作用域查询，并在相应站点进入视野附近时加载。打开页面或切换时间范围时按需向 Cloudflare 查询，分析响应使用 `Cache-Control: private, no-store`。

## 部署到 Vercel

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Ftiouoo%2Fcloudflare-analytics&env=CLOUDFLARE_ACCOUNT_ID%2CCLOUDFLARE_API_TOKEN%2CCLOUDFLARE_VISIBLE_DOMAINS&envLink=https%3A%2F%2Fgithub.com%2Ftiouoo%2Fcloudflare-analytics%23cloudflare-api-%E6%9D%83%E9%99%90)

部署表单会列出以下三个环境变量。

- `CLOUDFLARE_ACCOUNT_ID` 填写 Cloudflare 账户 ID。
- `CLOUDFLARE_API_TOKEN` 填写具有下方所列权限的 Cloudflare API Token。
- `CLOUDFLARE_VISIBLE_DOMAINS` 填写用逗号分隔的域名。应用在此变量为空时显示账户下所有可访问的站点。

## 本地运行

将 `.env.example` 复制为项目根目录的 `.env`，填写默认账户的 Account ID 和 API Token。

~~~dotenv
CLOUDFLARE_ACCOUNT_ID=
CLOUDFLARE_API_TOKEN=
CLOUDFLARE_VISIBLE_DOMAINS=
~~~

~~~sh
npm ci
npm run dev
~~~

部署到 Vercel 时，在项目设置中配置同名的服务端环境变量。修改本地 `.env` 后重启开发服务器。`.env` 已被 Git 忽略。

填写 `CLOUDFLARE_VISIBLE_DOMAINS=example.com,example.net` 可在目录和正文中仅显示列出的 Cloudflare 站点。域名完整匹配，忽略大小写和逗号两边的空格。留空时显示当前账户下所有可访问的站点。概览统计始终涵盖整个账户。

## Cloudflare API 权限

1. 打开 Cloudflare 控制台的 **My Profile → API Tokens**，选择 **Create Token → Create Custom Token**。[API Tokens](https://dash.cloudflare.com/profile/api-tokens)
2. 添加 **Account → Account Analytics → Read**、**Zone → Zone → Read**、**Zone → Analytics → Read**，并将资源范围设为所需的账户和站点。[Cloudflare 权限说明](https://developers.cloudflare.com/fundamentals/api/reference/permissions/)
3. 将 Token 和账户 ID 分别填入服务端环境变量。[查找 Account ID](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/)

各数据集的访问权限和历史窗口取决于 Cloudflare 套餐及 Token。超过可查询范围时，模块会注明实际统计区间。环比对照紧邻当前区间、长度相同的上一段时间，历史范围不足时页面会注明。

## 通过 URL 访问其他账户

首页使用默认账户。直接访问 `/{accountId}/{token}` 可进入其他账户的同一仪表盘，例如使用 `/{accountId}/{token}#overview-cache` 定位到账户缓存命中率。该路径包含 Token，浏览器历史和部署端访问日志可能记录它。
