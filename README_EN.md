<p align="center">
  <img src="./web/public/favicon.svg" alt="Cloudflare Analytics" width="96" />
  <img src="https://github.com/Geekertao/Geekertao/blob/main/imgs/Geekertao_logo.png?raw=true" alt="Geekertao" width="96" />
</p>

<h1 align="center">Cloudflare Analytics Dashboard</h1>

<p align="center">Multi-account, multi-zone Cloudflare traffic analytics dashboard · ships both v1 and v2 implementations</p>

<p align="center">
  <a href="https://analytics.geekertao.top">Demo</a> ·
  <a href="https://blog.geekertao.top/posts/cloudflare-analytics">Deployment Guide</a> ·
  <a href="./README.md">中文</a> | English
</p>

## Overview

One Docker image ships two implementations, switched by the `VERSION` (or lowercase `version`) environment variable:

| | v1 (default) | v2 (`VERSION=new`) |
| --- | --- | --- |
| Positioning | Classic, stable | Ported from [tiouoo/cloudflare-analytics](https://github.com/tiouoo/cloudflare-analytics) |
| Frontend | React 18 + Recharts | Vue 3 + vue-router + Chart.js + Ant Design Vue |
| Backend | Express + node-cron | Hono (`@hono/node-server`) |
| Data | Collects on start and every 2 hours into `data/analytics.json`; the frontend reads the static JSON | Queries Cloudflare GraphQL/REST live → writes disk cache and scheduled snapshots → pages read snapshots/cache |
| Time ranges | 1 / 3 / 7 / 30 days | 8 ranges from 15 minutes to 30 days |
| Content | Traffic, cache, geo distribution, subdomain visits | Account overview + one full-metric group per zone (HTTP/TLS/cache/errors/status codes/rankings/security/DNS/performance/API Gateway/Workers/Pages/D1/R2/Turnstile…) |
| Accounts | Multiple accounts (`CF_TOKENS_1..N`) | Default account + `/{accountId}/{token}` path for other accounts |
| Config | `CF_TOKENS` / `CF_ZONES` / `CF_DOMAINS` / `CF_CONFIG` / `zones.yml` | Recommended `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_VISIBLE_DOMAINS`, compatible with all v1 settings |

## Quick Start

### Docker Compose (recommended)

```bash
git clone https://github.com/Geekertao/cloudflare-monitor.git
cd cloudflare-monitor
```

Edit the Cloudflare settings in `docker-compose.yml` (single account `CF_TOKENS` / `CF_ZONES` / `CF_DOMAINS` / `CF_ACCOUNT_NAME`, or multi-account / `CF_CONFIG`), then:

```bash
docker compose up -d --build
```

- `docker-compose.yml` already contains `- version=new`, so v2 is enabled by default; comment out or remove that line to go back to v1.
- Under v2 the v1 `CF_*` settings can be reused as-is: the first account is used, the Account ID is looked up from the first Zone in `CF_ZONES` (the token needs Zone → Zone → Read), and `CF_DOMAINS` / `CF_ZONES` define the visible zones.
- Data is persisted on the host under `./server/data` by default (v1's `analytics.json` and v2's `data/v2/*.json`).

### Docker Run

```bash
docker run -d --name cloudflare-analytics -p 8800:80 \
  -e version=new \
  -e CLOUDFLARE_ACCOUNT_ID=your-account-id \
  -e CLOUDFLARE_API_TOKEN=your-api-token \
  -e CLOUDFLARE_VISIBLE_DOMAINS=example.com,cdn.example.com \
  -v ./data:/api/data \
  geekertao/cloudflare-analytics:latest
```

The v1 settings work too: pass `-e version=new` together with `-e CF_TOKENS=... -e CF_ZONES=... -e CF_DOMAINS=...`; without `version` the container runs v1.

### Config file (zones.yml)

`server/zones.yml`:

```yaml
accounts:
  - name: "Main account"
    token: "Your Cloudflare API token"
    zones:
      - zone_id: "Your Zone ID"
        domain: "example.com"
```

Both versions support it: v1 reads `server/zones.yml` directly; v2 reads it when no `CF_*` environment variables are set (inside the container it is `/api/zones.yml`; use `CF_ZONES_FILE` for a custom path or mount `./server/zones.yml:/api/zones.yml:ro`).

### Local development

v2 (Vue 3 + Hono):

```bash
cd v2
cp .env.example .env    # fill in CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN (or reuse CF_* variables)
npm ci
npm run dev             # vite serves the frontend and mounts the Hono backend at /api
# or: npm start         # backend only (including the snapshot scheduler), 127.0.0.1:4001
```

v1 (React + Express):

```bash
cd server && npm ci && npm start        # backend, :4000
cd web && npm ci && npm start           # frontend dev server
```

## Environment Variables

### Version and general

| Variable | Default | Description |
| --- | --- | --- |
| `VERSION` / `version` | unset | `new` (or `v2`) enables v2; any other value or unset runs v1; case-insensitive |
| `NGINX_PORT` | `80` | Nginx listen port inside the container (publish with `-p` / `ports`) |
| `PORT` | `4000` | v1 backend port; not used in v2 mode |
| `V2_PORT` | `4001` | v2 backend port (internal reverse proxy only) |
| `V2_HOST` | `127.0.0.1` | v2 backend bind address |
| `EN` | `false` | v1 UI language, `true` for English |

### v1 settings

| Variable | Description |
| --- | --- |
| `CF_TOKENS` | API token of the single account |
| `CF_ZONES` | Zone IDs of that account, comma-separated |
| `CF_DOMAINS` | Domains matching `CF_ZONES` one-to-one |
| `CF_ACCOUNT_NAME` | Account display name |
| `CF_TOKENS_1` / `CF_ZONES_1` / `CF_DOMAINS_1` / `CF_ACCOUNT_NAME_1` … | Multi-account form, numbered from 1 |
| `CF_CONFIG` | JSON: `{"accounts":[{"name":"Main","token":"...","zones":[{"zone_id":"...","domain":"example.com"}]}]}`; highest priority |
| `CF_DATA_DIR` | v1 data directory, default `./data` (`/api/data` in the container); mount `./server/data:/api/data` to persist it on the host |

### v2 settings

| Variable | Description |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Account ID of the default account; when unset it is derived from the first Zone in `CF_ZONES` |
| `CLOUDFLARE_API_TOKEN` | API token of the default account; when unset it falls back to the first account in `CF_TOKENS` / `CF_CONFIG` / `zones.yml` |
| `CLOUDFLARE_VISIBLE_DOMAINS` | Zones to display (comma-separated, case-insensitive, trailing dot ignored); explicitly empty shows all zones; when unset it falls back to `CF_DOMAINS` / `CF_ZONES` |
| `CLOUDFLARE_VISIBLE_ACCOUNTS` | Optional multi-account allowlist: only poll the listed accounts (account ID or account name, comma-separated, case-insensitive); unset polls every account visible to the token |
| `CLOUDFLARE_EXCLUDED_ACCOUNTS` | Optional multi-account denylist: never read or show these accounts (account ID or account name, comma-separated); takes priority over the allowlist, e.g. `CLOUDFLARE_EXCLUDED_ACCOUNTS=Friend Account A,Friend Account B` |

### v2 cache and persistence

| Variable | Default | Description |
| --- | --- | --- |
| `V2_DATA_DIR` | `<cwd>/data/v2` (`/api/data/v2` in the container) | Persistence directory holding `cache.json` and `snapshots.json` |
| `V2_REFRESH_INTERVAL` | `1800` | Snapshot refresh interval in seconds; `0` disables the scheduler; minimum `300` |
| `V2_SNAPSHOT_RANGES` | `24h` | Managed time ranges (comma-separated); the scheduler refreshes them into `snapshots.json` and pages read them first |
| `V2_REFRESH_BUDGET` | `250` | GraphQL query budget per refresh round; when exceeded the remaining zones rotate to the next round |
| `V2_CACHE_TTL` | per-range tiers | Overrides the on-demand response cache TTL in seconds; `0` disables caching |
| `V2_META_CACHE_TTL` | `300` | Cache seconds for the zone list and zone ownership checks; `0` disables |
| `V2_CACHE_MAX_ENTRIES` | `300` | Maximum on-demand cache entries (LRU) |
| `V2_QUOTA_TTL` | `600` | Cache seconds for Free plan quota status (passive 10-minute refresh); `0` disables caching |

## v1 Data Persistence

- The v1 backend collects once on start and every 2 hours afterwards, writing the result to `analytics.json` under `CF_DATA_DIR` (default `./data`, `/api/data` in the container). The frontend reads this static file and never calls Cloudflare.
- Writes are atomic (`analytics.json.tmp` + rename); when collection fails the previous data file is kept.
- [docker-compose.yml](./docker-compose.yml) mounts `./server/data:/api/data` by default, so v1's `analytics.json` and v2's `data/v2/*.json` are both stored on the host under `./server/data` and survive container rebuilds or upgrades; with a standalone `docker run`, add `-v ./data:/api/data`.

## v2 Data Persistence

Following the v1 pattern ("collect on start + every 2 hours into `data/analytics.json`, frontend reads the file"), v2 adds disk persistence on top of live queries:

| File (default `/api/data/v2/`) | Content | Lifecycle |
| --- | --- | --- |
| `snapshots.json` | Account overview + per-zone full-page data for the managed ranges (default `24h`) | Overwritten by the `V2_REFRESH_INTERVAL` scheduler; requests for managed ranges read it directly (response headers `X-V2-Data-Source: snapshot`, `X-V2-Snapshot-Age` in seconds) without calling Cloudflare |
| `cache.json` | On-demand query results for other ranges/metrics | Reused within TTL across requests and restarts; expired entries are ignored on load |

- Writes are atomic (temp file + rename), debounced to merge updates, and flushed synchronously on process exit.
- The scheduler runs only in the standalone backend process (`server.js` / `node /v2/server.js` in the container). `npm run dev` still uses the on-demand cache but does not run scheduled refreshes.
- If a refresh returns a panel-level Cloudflare rate-limit (429) error, the old snapshot is kept instead of being overwritten. Zones skipped because of the budget rotate to the next round so every zone is eventually refreshed.
- Cache and snapshots are isolated by `account + token hash + range + zone`, so accounts/tokens never read each other's data.
- Mounting `./server/data:/api/data` in the container persists both v1's `analytics.json` and v2's `data/v2/*.json` on the host.

### Multi-account polling and account exclusion

v2 calls `GET /accounts` with the default `CLOUDFLARE_API_TOKEN` and polls every visible account, rendering one section per account (its overview titled with the account name plus that account's zones). `CLOUDFLARE_VISIBLE_ACCOUNTS` limits polling to an allowlist; `CLOUDFLARE_EXCLUDED_ACCOUNTS` removes accounts entirely (ID or name, comma-separated, case-insensitive) and wins over the allowlist. Requesting an excluded account through `X-Cloudflare-Account-Id` returns 403. Snapshot tasks are built as `range × account × (overview + zones)` and executed within the per-round `V2_REFRESH_BUDGET`; a cursor rotates the rest to later rounds.

### Free plan quota status

The overview's Cloudflare products section shows a "Free plan quota" block titled with the account name: Workers daily requests (UTC) vs 100,000/day, D1 daily rows read vs 5,000,000/day and rows written vs 100,000/day, each marked exceeded or not (red when exceeded). Rows for products the account does not actually have (no Workers scripts / no D1 databases) are omitted; if neither exists the whole block is hidden. Status is cached for 10 minutes by default (`V2_QUOTA_TTL`, `0` disables caching) and the page refreshes it every 10 minutes. Limits are informational only — refer to the Cloudflare dashboard.

## Cloudflare Rate Limits and Protection

- Official limits: [GraphQL Analytics allows 300 queries per user per 5-minute window by default](https://developers.cloudflare.com/analytics/graphql-api/limits/) (every query node in a request counts), plus the [global API limit of 1,200 requests per 5 minutes](https://developers.cloudflare.com/fundamentals/api/reference/limits/).
- Measured against the v2 code: one `overview` costs about 45 queries (24 HTTP calls) and each zone about 40 queries (19 HTTP calls); a full page with 3 zones is about 165 queries, with 10 zones about 445 queries (a single visitor exceeds the default quota in one pass).
- Protections in this repo: in-memory + disk TTL cache, single-flight request coalescing, zone list/ownership cache, a budget-controlled snapshot scheduler that rotates zones, and keeping the previous snapshot on 429.
- Managed ranges (`V2_SNAPSHOT_RANGES`, default `24h`) are served from local snapshots, so growing traffic no longer consumes Cloudflare quota; non-managed ranges and the first live query on a cold cache still cost the amounts above. For high traffic: add your commonly used ranges to `V2_SNAPSHOT_RANGES` (multiple ranges multiply the refresh cost — mind the per-round budget), monitor fewer zones or raise `V2_REFRESH_INTERVAL`, or use a Cloudflare account with a higher quota.

## Cloudflare API Token Permissions

Create a custom token at <https://dash.cloudflare.com/profile/api-tokens>, scoped to the account and zones you need.

| Permission | Purpose |
| --- | --- |
| Account → Account Analytics → Read | v2 account overview (optional on v1) |
| Zone → Analytics → Read | Zone traffic/security/DNS analytics |
| Zone → Zone → Read | v2 zone list, ownership check, Account ID lookup and plan name; v1 token validation |
| Account → Account Settings → Read (or the "Read all resources" template) | v2 multi-account: list token-visible accounts (`GET /accounts`) and apply allowlist/denylist |
| Account → Workers Scripts → Read, Account → D1 → Read | Free quota block decides whether the account really has Workers / D1 projects (falls back to today's usage when unavailable) |

Token permission scope and monitoring scope are separate: a token may access all zones in the account, while the zones actually shown are limited by `CF_ZONES` / `CF_DOMAINS` (v1) or `CLOUDFLARE_VISIBLE_DOMAINS` (v2).

## Multiple Accounts

- v1: supports multiple accounts (`CF_CONFIG` / `CF_TOKENS_1..N`) and lists all zones of every account on one page.
- v2: polls every account visible to the token by default (filter with `CLOUDFLARE_VISIBLE_ACCOUNTS` / `CLOUDFLARE_EXCLUDED_ACCOUNTS`), rendering one section per account. A single account can also be opened with explicit credentials at `/{accountId}/{token}` (e.g. `/{accountId}/{token}#overview-cache`); the path contains the token and may end up in browser history and access logs.

## v2 Endpoints

Requires `version=new`:

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/health` | Health check |
| GET | `/api/cloudflare/accounts` | Filtered accounts (allowlist/denylist applied) with their visible zones |
| GET | `/api/cloudflare/quotas` | Free plan quota usage and exceeded flags for an account (10-minute cache) |
| GET | `/api/cloudflare/zones` | Visible zones of the default / URL-credential account |
| GET | `/api/cloudflare/overview?range=24h` | Account overview (managed ranges read the snapshot first) |
| GET | `/api/cloudflare/site?zone=<zoneId>&range=24h` | Full-page data for one zone |
| GET | `/api/cloudflare/<metric>?zone=<zoneId>&range=24h` | Single metric (`requests`, `visits`, `cache`, `countries`, `status-codes`, `security`, `dns`, `workers`, `performance`, `infrastructure`…) |

`range`: `15m`, `30m`, `1h`, `12h`, `24h`, `7d`, `15d`, `30d`. Requests may override the default account with `X-Cloudflare-Account-Id` and `Authorization: Bearer <token>`.

## Project Structure

```
├── web/                    # v1 frontend: React + Recharts
├── server/                 # v1 backend: Express + node-cron, writes server/data/
│   └── data/               #   analytics.json (v1 data)
├── v2/                     # v2: Vue 3 + Hono (enabled by VERSION=new)
│   ├── src/analytics/      #   shared constants (credential validation, time ranges)
│   ├── src/backend/        #   Hono routes, Cloudflare queries, cache/persistence/snapshot scheduler
│   ├── src/frontend/       #   Vue components and charts
│   └── server.js           #   standalone backend entry (with snapshot scheduler)
├── dockerfile              # multi-stage build: v1 frontend/backend + v2 frontend/backend → one image
├── docker-compose.yml      # defaults to version=new
├── nginx.conf.template     # injects WEB_ROOT / API_PORT based on VERSION
├── start.sh                # reads VERSION and starts the matching backend
└── .github/workflows/      # GitHub Actions build and push
```

## CI/CD

Pushing to `main`, opening a Pull Request, manual dispatch, or publishing a GitHub Release (`published`) triggers GitHub Actions to build and push the image to GitHub Container Registry and Docker Hub. A tag build pushes the `vX.Y.Z` and `latest` image tags and creates/updates the matching Release, so clicking Publish on the draft release builds the `v2.0.0` and `latest` images automatically.

To push to your own Docker repository after forking, add these GitHub Secrets:

- `DOCKERHUB_USERNAME`: Docker Hub username
- `DOCKERHUB_TOKEN`: Docker Hub access token

## Credits and License

- [tiouoo/cloudflare-analytics](https://github.com/tiouoo/cloudflare-analytics): source of the v2 implementation (Vue 3 + Chart.js + Hono).
- Ported and extended from [Geekertao/cloudflare-monitor](https://github.com/Geekertao/cloudflare-monitor).
- License: [MIT](./LICENSE).

---

This project was completed with the assistance of [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
