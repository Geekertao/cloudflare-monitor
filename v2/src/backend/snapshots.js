import { cached, credentialKey, cacheKeys, metadataTtl } from "./cache.js";
import { setSnapshot, snapshotInfo } from "./snapshot-store.js";
import { resolveDefaultAccount } from "./cloudflare/account.js";
import { configuredAccounts, createCloudflareClient } from "./cloudflare/client.js";
import { loadDashboard } from "./cloudflare/dashboard.js";
import { timeRanges } from "../analytics/ranges.js";
import { zoneFilter } from "./config.js";

// 整页查询的 GraphQL query 数（按节点计，含 settings 与环比）。用于刷新预算，取保守值。
const OVERVIEW_QUERIES = 45;
const SITE_QUERIES = 40;

// 暂时性错误（限流、连接超时/失败、Cloudflare 暂时无法返回）——这类面板结果不能写进快照，
// 否则会把可用的旧快照覆盖成错误页。套餐/权限类稳定错误（如 Free 套餐不支持某数据集）照常保存。
const TRANSIENT_ERROR = /请求频率已达上限|rate limit|连接 Cloudflare 超时或失败|Cloudflare 暂时无法返回此指标/i;

function envNumber(name) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

// 受管时间范围：这些范围的整页数据来自持久化快照（由定时任务刷新）；
// 其它范围仍走按需实时查询 + TTL 缓存。
export function managedRanges() {
  return (process.env.V2_SNAPSHOT_RANGES || "24h")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => timeRanges.some((range) => range.value === value));
}

export function isManagedRange(value) {
  return managedRanges().includes(value);
}

export function snapshotConfig() {
  const rawInterval = envNumber("V2_REFRESH_INTERVAL") ?? 1800;
  // 有定时刷新时最小 300 秒：刷新节奏不能快于 Cloudflare 的 5 分钟统计窗口，否则预算失去意义
  const interval = rawInterval > 0 ? Math.max(rawInterval, 300) : 0;
  return {
    interval,
    budget: envNumber("V2_REFRESH_BUDGET") ?? 250,
    ranges: managedRanges(),
  };
}

// dashboard 的 panelResult 会把单个面板的失败变成面板级 { error }，这里整体识别
function containsTransientErrors(value) {
  const panels = value?.panels;
  if (!panels || typeof panels !== "object") return false;
  for (const panel of Object.values(panels)) {
    if (typeof panel?.error === "string" && TRANSIENT_ERROR.test(panel.error)) return true;
  }
  return false;
}

let running = false;
let taskCursor = 0;

// 刷新一轮受管快照：遍历允许轮询的所有账户（白名单/排除名单已生效），
// 任务为「范围 × 账户 × (账户概览 + 该账户的可见站点)」。
// 每轮只执行 V2_REFRESH_BUDGET 预算内的任务，剩余任务由游标轮转到下一轮，
// 这样多账户场景下每个账户/站点最终都会刷新到，且不会瞬间打满 Cloudflare 配额。
export async function refreshSnapshots() {
  if (running) return { skipped: true };
  running = true;
  const { budget } = snapshotConfig();
  const summary = { overview: 0, sites: 0, skipped: 0, failed: 0 };
  try {
    const ranges = managedRanges();
    if (!ranges.length) return summary;

    const { accountId: defaultId, token } = await resolveDefaultAccount();
    const cloudflare = createCloudflareClient(token);

    let accounts;
    try {
      accounts = await configuredAccounts(cloudflare, token);
    } catch (error) {
      // 旧 Token 无账户列表权限：只轮询默认账户，保持单账户兼容
      if (!defaultId) throw error;
      accounts = [{ id: defaultId, name: "" }];
    }
    // 稳定排序，保证跨轮次的游标一致
    accounts = [...accounts].sort((a, b) => a.id.localeCompare(b.id));
    if (!accounts.length) {
      console.warn(
        "[v2 snapshot] 没有可轮询的账户（请检查 CLOUDFLARE_VISIBLE_ACCOUNTS / CLOUDFLARE_EXCLUDED_ACCOUNTS）",
      );
      return summary;
    }

    // 任务列表：受管范围 × 允许账户 × (账户概览 + 该账户的可见站点)
    const tasks = [];
    for (const rangeValue of ranges) {
      for (const account of accounts) {
        const credential = credentialKey(account.id, token);
        let zones;
        try {
          const listed = await cached(cacheKeys.zones(credential), metadataTtl(), () =>
            cloudflare.listZones(account.id),
          );
          zones = listed.filter(zoneFilter());
        } catch (error) {
          summary.failed += 1;
          console.warn(
            `[v2 snapshot] 账户 ${account.name || account.id.slice(0, 8)} 站点列表读取失败:`,
            error?.message || error,
          );
          continue;
        }
        tasks.push({ type: "overview", accountId: account.id, accountName: account.name, range: rangeValue });
        for (const zone of zones) {
          tasks.push({
            type: "site",
            accountId: account.id,
            accountName: account.name,
            zoneId: zone.id,
            zoneName: zone.name,
            range: rangeValue,
          });
        }
      }
    }
    if (!tasks.length) return summary;

    let spent = 0;
    let attempted = 0;
    for (let index = 0; index < tasks.length; index += 1) {
      const task = tasks[(taskCursor + index) % tasks.length];
      const cost = task.type === "overview" ? OVERVIEW_QUERIES : SITE_QUERIES;
      if (spent + cost > budget) break;
      spent += cost;
      attempted += 1;
      const range = timeRanges.find((item) => item.value === task.range);
      const credential = credentialKey(task.accountId, token);
      const label = `${task.accountName || task.accountId.slice(0, 8)}/${task.range}`;
      try {
        const data =
          task.type === "overview"
            ? await loadDashboard(cloudflare, "accounts", task.accountId, range)
            : await loadDashboard(cloudflare, "zones", task.zoneId, range);
        if (containsTransientErrors(data)) {
          summary.failed += 1;
          console.warn(`[v2 snapshot] ${label} ${task.type === "site" ? task.zoneName : "overview"} 含暂时性错误（限流/超时），保留旧快照`);
        } else if (task.type === "overview") {
          setSnapshot(cacheKeys.overview(credential, task.range), data);
          summary.overview += 1;
        } else {
          setSnapshot(cacheKeys.site(credential, task.zoneId, task.range), data);
          summary.sites += 1;
        }
      } catch (error) {
        summary.failed += 1;
        console.warn(
          `[v2 snapshot] ${label} ${task.type === "site" ? task.zoneName : "overview"} 刷新失败:`,
          error?.message || error,
        );
      }
    }
    summary.skipped = tasks.length - attempted;
    taskCursor = (taskCursor + attempted) % tasks.length;
    if (summary.overview + summary.sites > 0 || summary.failed > 0 || summary.skipped > 0) {
      console.log(
        `[v2 snapshot] 刷新完成: 账户 ${accounts.length}，overview ${summary.overview}，站点 ${summary.sites}，跳过 ${summary.skipped}，失败 ${summary.failed}`,
      );
    }
    return summary;
  } catch (error) {
    console.error("[v2 snapshot] 刷新中止:", error?.message || error);
    return { ...summary, error: error?.message };
  } finally {
    running = false;
  }
}

// 启动定时快照：像 v1 的 node-cron 一样，启动/重启后按刷新间隔周期性重抓数据并落盘。
// 返回停止函数（主要供测试/优雅退出用）。
export function startSnapshotScheduler() {
  const { interval, ranges, budget } = snapshotConfig();
  if (!(interval > 0)) {
    console.log("[v2 snapshot] 定时快照已关闭（V2_REFRESH_INTERVAL=0）");
    return () => {};
  }
  let stopped = false;
  const run = () => {
    if (!stopped) refreshSnapshots();
  };

  // 上次刷新距今多久：未超过刷新间隔则等它到期，否则启动后尽快刷新（容器刚启动、快照缺失或过期）
  const now = Date.now();
  const newest = snapshotInfo().reduce((latest, item) => Math.max(latest, item.savedAt), 0);
  const elapsed = newest ? now - newest : Infinity;
  const firstDelay = elapsed >= interval * 1000 ? 1_500 : Math.max(5_000, interval * 1000 - elapsed);

  const initial = setTimeout(run, firstDelay);
  const timer = setInterval(run, interval * 1000);
  initial.unref?.();
  timer.unref?.();
  console.log(
    `[v2 snapshot] 定时快照已启动：每 ${interval} 秒刷新，范围 ${ranges.join(",") || "-"}，单轮预算 ${budget} queries，${Math.round(firstDelay / 1000)} 秒后首次刷新`,
  );
  return () => {
    stopped = true;
    clearTimeout(initial);
    clearInterval(timer);
  };
}
