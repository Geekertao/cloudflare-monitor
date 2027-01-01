import { HTTPException } from "hono/http-exception";
import { identifierPattern, tokenPattern } from "../../analytics/credentials.js";
import { cached, cacheKeys, metadataTtl, tokenHash } from "../cache.js";
import { filterAccounts } from "../config.js";
import { defaultToken, resolveDefaultAccount } from "./account.js";

// 服务端默认 Token 下允许轮询的账户列表：CLOUDFLARE_VISIBLE_ACCOUNTS（白名单）→
// CLOUDFLARE_EXCLUDED_ACCOUNTS（排除名单），结果按 metadataTtl 缓存。
export async function configuredAccounts(cloudflare, token) {
  return cached(cacheKeys.accounts(tokenHash(token)), metadataTtl(), () =>
    cloudflare.listAccounts().then(filterAccounts),
  );
}

export async function accountCredentials(context) {
  const accountId = context.req.header("X-Cloudflare-Account-Id");
  const authorization = context.req.header("Authorization");

  // URL 路径 /{accountId}/{token} 传入的显式凭据（前端同时带两个头）
  if (accountId !== undefined && authorization !== undefined) {
    const token = authorization.match(/^Bearer (.+)$/i)?.[1];
    if (!accountId || !token || !identifierPattern.test(accountId) || !tokenPattern.test(token)) {
      throw new HTTPException(400, { message: "请输入有效的 Account ID 和 API Token。" });
    }
    return { accountId, token };
  }
  if (accountId === undefined && authorization !== undefined) {
    throw new HTTPException(400, { message: "请输入有效的 Account ID 和 API Token。" });
  }

  // 以下为服务端默认 Token 模式（多账户轮询）
  const token = defaultToken();
  if (!token) {
    throw new HTTPException(503, {
      message:
        "请在服务端配置默认账户的 Account ID 和 API Token（CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN，或沿用 CF_TOKENS / CF_ZONES）。",
    });
  }

  // 只带账户 ID：沿用服务端默认 Token，但账户必须在允许列表内（排除名单/白名单生效）
  if (accountId !== undefined) {
    if (!accountId || !identifierPattern.test(accountId)) {
      throw new HTTPException(400, { message: "请输入有效的 Account ID 和 API Token。" });
    }
    const allowed = await configuredAccounts(createCloudflareClient(token), token);
    if (!allowed.some((account) => account.id.toLowerCase() === accountId.toLowerCase())) {
      throw new HTTPException(403, { message: "此账户未启用或已被排除。" });
    }
    return { accountId, token };
  }

  // 未指定账户：显式配置的默认账户优先；否则取允许账户列表中的第一个
  const resolved = await resolveDefaultAccount();
  if (resolved.accountId) return resolved;

  const allowed = await configuredAccounts(createCloudflareClient(token), token);
  const first = allowed[0];
  if (!first) {
    throw new HTTPException(503, {
      message:
        "当前 API Token 没有可用的账户（可能全部被 CLOUDFLARE_VISIBLE_ACCOUNTS / CLOUDFLARE_EXCLUDED_ACCOUNTS 过滤）。",
    });
  }
  return { accountId: first.id, token };
}

export function createCloudflareClient(token, requestSignal) {
  async function send(path, body) {
    // 每次 Cloudflare 请求独立 18 秒超时：client 会被快照刷新等顺序执行的多批查询复用，
    // 超时不能绑定在 client 创建时刻（否则整批任务超过 18 秒后所有后续请求都会立即失败）。
    const timeout = AbortSignal.timeout(18_000);
    // 不传 requestSignal 时只受超时约束：共享缓存的查询不应因某个访客断开而中止
    const signal = requestSignal ? AbortSignal.any([requestSignal, timeout]) : timeout;
    let response;
    try {
      response = await fetch("https://api.cloudflare.com/client/v4" + path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          Authorization: "Bearer " + token,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: "no-store",
        signal,
      });
    } catch {
      throw new HTTPException(504, { message: "连接 Cloudflare 超时或失败，请重试。" });
    }

    const payload = await response.json().catch(() => null);
    if (response.ok && payload && payload.success !== false && !payload.errors?.length) {
      return payload;
    }

    const details = payload?.errors?.[0]?.message ?? "";
    const code = payload?.errors?.[0]?.code;
    if (response.status === 429 || /rate limit/i.test(details)) {
      throw new HTTPException(429, { message: "Cloudflare 请求频率已达上限，请稍后再试。" });
    }
    if (/time range|notOlderThan|too old|maxDuration|date range|older than|query time limit|query duration/i.test(details)) {
      throw new HTTPException(422, { message: "所选范围超出 Cloudflare 对此指标提供的历史范围。" });
    }
    if (response.status === 401 || response.status === 403 || code === 10000 ||
        /authenticat|access denied|does not have access|permission|not entitled|not enabled|not available/i.test(details)) {
      throw new HTTPException(403, { message: "读取权限不足，或当前 Cloudflare 套餐未提供此数据。" });
    }
    if (response.status === 404) {
      throw new HTTPException(404, { message: "Cloudflare 资源不存在或不可访问。" });
    }
    throw new HTTPException(502, { message: "Cloudflare 暂时无法返回此指标，请重试。" });
  }

  return {
    async listAccounts() {
      const accounts = [];
      let page = 1;
      let totalPages;
      do {
        const result = await send(`/accounts?per_page=50&page=${page}`);
        for (const { id, name } of result.result ?? []) {
          if (id) accounts.push({ id, name: name ?? "" });
        }
        totalPages = result.result_info?.total_pages ?? 1;
        page += 1;
      } while (page <= totalPages);
      return accounts;
    },

    // 账户套餐名（取账户下第一个站点的 plan.name，用于判断是否 Free 套餐）
    async getAccountPlan(accountId) {
      const result = await send(`/zones?account.id=${encodeURIComponent(accountId)}&per_page=1`);
      return result.result?.[0]?.plan?.name ?? null;
    },

    // 通用 GraphQL 查询（配额统计用：Workers / D1 的日维度聚合）
    async rawQuery(query, variables) {
      const { data } = await send("/graphql", { query, variables });
      return data;
    },

    // 账户下是否存在 Workers 脚本 / D1 数据库（没有项目的产品不显示 Free 额度行）
    async listWorkersScripts(accountId) {
      const result = await send(`/accounts/${encodeURIComponent(accountId)}/workers/scripts`);
      return result.result ?? [];
    },
    async listD1Databases(accountId) {
      const result = await send(`/accounts/${encodeURIComponent(accountId)}/d1/database`);
      return result.result ?? [];
    },

    async listZones(accountId) {
      const zones = [];
      let page = 1;
      let totalPages;
      do {
        const params = new URLSearchParams({
          "account.id": accountId,
          per_page: "50",
          page: String(page),
          order: "name",
        });
        const result = await send("/zones?" + params);
        for (const { id, name, status, account } of result.result) {
          if (account?.id?.toLowerCase() === accountId.toLowerCase()) {
            zones.push({ id, name, status });
          }
        }
        totalPages = result.result_info?.total_pages ?? 1;
        page += 1;
      } while (page <= totalPages);
      return zones;
    },

    async assertZoneAccess(zoneId, accountId) {
      const { result } = await send("/zones/" + zoneId);
      if (result?.account?.id?.toLowerCase() !== accountId.toLowerCase()) {
        throw new HTTPException(404, { message: "当前账户无法访问此站点。" });
      }
    },

    async queryScope(scope, id, fields, bounds) {
      const tag = scope === "zones" ? "zoneTag" : "accountTag";
      const timeVariables = bounds ? ", $from: Time!, $to: Time!" : "";
      const query = `query Analytics($id: string!${timeVariables}) {
        viewer {
          ${scope}(filter: { ${tag}: $id }) {
            ${fields}
          }
        }
      }`;
      const { data } = await send("/graphql", {
        query,
        variables: { id, ...bounds },
      });
      const result = data?.viewer?.[scope]?.[0];
      if (!result) {
        throw new HTTPException(403, { message: "此账户或站点的 Analytics 数据不可用。" });
      }
      return result;
    },
  };
}
