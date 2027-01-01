import { cached, cacheKeys, credentialKey } from "../cache.js";
import { configuredAccounts } from "./client.js";

// Cloudflare Free 套餐公开额度（仅作提示，以 Cloudflare 控制台为准）
export const FREE_LIMITS = {
  workersDailyRequests: 100_000, // Workers Free：100,000 requests / day（UTC）
  d1DailyRowsRead: 5_000_000, // D1 Free：5,000,000 rows read / day
  d1DailyRowsWritten: 100_000, // D1 Free：100,000 rows written / day
};

// 额度状态缓存：默认 10 分钟被动更新一次，V2_QUOTA_TTL（秒）可覆盖，0 = 每次实时查询
function quotaTtlMs() {
  const raw = process.env.V2_QUOTA_TTL;
  if (raw !== undefined && raw !== "") {
    const value = Number(raw);
    if (Number.isFinite(value) && value >= 0) return value * 1000;
  }
  return 600_000;
}

const WORKERS_QUERY = `query WorkersQuota($account: string!, $from: Time!, $to: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      rows: workersInvocationsAdaptive(limit: 1000, filter: { datetime_geq: $from, datetime_leq: $to }) {
        sum { requests }
      }
    }
  }
}`;

const D1_QUERY = `query D1Quota($account: string!, $from: Date!, $to: Date!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      rows: d1AnalyticsAdaptiveGroups(limit: 1000, filter: { date_geq: $from, date_leq: $to }) {
        sum { rowsRead rowsWritten }
      }
    }
  }
}`;

function sumRows(rows, key) {
  return (rows ?? []).reduce((total, row) => total + (row?.sum?.[key] ?? 0), 0);
}

// 查询一个账户的 Free 套餐是否超限：用量取今日（UTC 自然日），结果按账户 + Token 缓存
export async function loadQuotas(cloudflare, accountId, token) {
  return cached(cacheKeys.quota(credentialKey(accountId, token)), quotaTtlMs(), async () => {
    const now = new Date();
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const nextReset = new Date(dayStart.getTime() + 24 * 3600 * 1000);
    const fromTime = dayStart.toISOString();
    const toTime = now.toISOString();
    const fromDate = fromTime.slice(0, 10);
    const toDate = toTime.slice(0, 10);

    const warnings = [];
    let accountName = "";
    try {
      const accounts = await configuredAccounts(cloudflare, token);
      accountName = accounts.find((account) => account.id.toLowerCase() === accountId.toLowerCase())?.name ?? "";
    } catch {
      // 没有账户列表权限时只用账户 ID
    }
    let plan = null;
    try {
      plan = await cloudflare.getAccountPlan(accountId);
    } catch (error) {
      warnings.push(`套餐信息读取失败：${error?.message || error}`);
    }

    let workersUsed = null;
    try {
      const data = await cloudflare.rawQuery(WORKERS_QUERY, { account: accountId, from: fromTime, to: toTime });
      workersUsed = sumRows(data?.viewer?.accounts?.[0]?.rows, "requests");
    } catch (error) {
      warnings.push(`Workers 用量读取失败：${error?.message || error}`);
    }

    let d1Read = null;
    let d1Written = null;
    try {
      const data = await cloudflare.rawQuery(D1_QUERY, { account: accountId, from: fromDate, to: toDate });
      const rows = data?.viewer?.accounts?.[0]?.rows;
      d1Read = sumRows(rows, "rowsRead");
      d1Written = sumRows(rows, "rowsWritten");
    } catch (error) {
      warnings.push(`D1 用量读取失败：${error?.message || error}`);
    }

    const isFree = plan ? /free/i.test(plan) : null;
    const metric = (key, product, label, used, limit) => ({
      key,
      product,
      label,
      used,
      limit,
      // 非 Free 套餐不套用 Free 额度；用量读取失败时为未知（null）
      exceeded: used == null || isFree === false ? null : used > limit,
    });

    // 只在账户实际拥有该项目时才显示对应额度行：
    // 优先通过 REST 列出 Workers 脚本 / D1 数据库；没有权限列取时退回按今日用量判断。
    let workersExists = null;
    try {
      workersExists = (await cloudflare.listWorkersScripts(accountId)).length > 0;
    } catch {
      workersExists = null;
    }
    if (workersExists === null) workersExists = (workersUsed ?? 0) > 0;

    let d1Exists = null;
    try {
      d1Exists = (await cloudflare.listD1Databases(accountId)).length > 0;
    } catch {
      d1Exists = null;
    }
    if (d1Exists === null) d1Exists = (d1Read ?? 0) > 0 || (d1Written ?? 0) > 0;

    const metrics = [];
    if (workersExists) {
      metrics.push(metric("workers.dailyRequests", "Workers", "今日请求（UTC）", workersUsed, FREE_LIMITS.workersDailyRequests));
    }
    if (d1Exists) {
      metrics.push(metric("d1.dailyRowsRead", "D1", "今日读取行数（UTC）", d1Read, FREE_LIMITS.d1DailyRowsRead));
      metrics.push(metric("d1.dailyRowsWritten", "D1", "今日写入行数（UTC）", d1Written, FREE_LIMITS.d1DailyRowsWritten));
    }

    return {
      accountId,
      accountName,
      plan,
      isFree,
      checkedAt: new Date().toISOString(),
      dayStart: fromTime,
      resetAt: nextReset.toISOString(),
      metrics,
      warnings,
    };
  });
}
