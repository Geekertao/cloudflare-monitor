import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { identifierPattern } from "../../analytics/credentials.js";
import { bucketForDuration, timeRanges } from "../../analytics/ranges.js";
import { accountCredentials, configuredAccounts, createCloudflareClient } from "../cloudflare/client.js";
import { loadDashboard } from "../cloudflare/dashboard.js";
import { metrics } from "../cloudflare/metrics.js";
import { loadQuotas } from "../cloudflare/quotas.js";
import { zoneFilter } from "../config.js";
import { cached, cacheKeys, credentialKey, dashboardTtl, metadataTtl, tokenHash } from "../cache.js";
import { getSnapshot } from "../snapshot-store.js";
import { isManagedRange } from "../snapshots.js";

const routes = new Hono();

routes.use("*", async (context, next) => {
  context.header("Cache-Control", "private, no-store");
  const { accountId, token } = await accountCredentials(context);
  context.set("accountId", accountId);
  context.set("credential", credentialKey(accountId, token));
  context.set("token", token);
  context.set("explicitAccount", context.req.header("Authorization") !== undefined);
  // 不绑定请求的 AbortSignal：共享缓存的查询不应因某个访客断开而中断（仍受 18s 超时约束）
  context.set("cloudflare", createCloudflareClient(token));
  await next();
});

async function assertZoneAccess(context, zone) {
  const key = cacheKeys.access(context.get("credential"), zone);
  await cached(key, metadataTtl(), async () => {
    await context.get("cloudflare").assertZoneAccess(zone, context.get("accountId"));
    return true;
  });
}

// 读取受管范围的持久化快照（命中时不访问 Cloudflare，数据可能比实时查询旧）
function snapshotResponse(context, range, key) {
  if (!isManagedRange(range)) return null;
  const snapshot = getSnapshot(key);
  if (!snapshot) return null;
  context.header("X-V2-Data-Source", "snapshot");
  context.header("X-V2-Snapshot-Age", String(Math.max(0, Math.round((Date.now() - snapshot.savedAt) / 1000))));
  return context.json(snapshot.value);
}

// 账户列表（多账户轮询）：经过 CLOUDFLARE_VISIBLE_ACCOUNTS / CLOUDFLARE_EXCLUDED_ACCOUNTS 过滤，
// 每个账户附带该账户下可见的站点列表。URL 凭据模式只返回该账户。
routes.get("/accounts", async (context) => {
  const cloudflare = context.get("cloudflare");
  const token = context.get("token");
  const accountId = context.get("accountId");
  const explicit = context.get("explicitAccount");

  let accounts;
  if (explicit) {
    let name = "";
    try {
      const listed = await cached(cacheKeys.accounts(tokenHash(token)), metadataTtl(), () => cloudflare.listAccounts());
      name = listed.find((account) => account.id.toLowerCase() === accountId.toLowerCase())?.name ?? "";
    } catch {
      // 没有账户列表权限时只显示 ID 前缀
    }
    accounts = [{ id: accountId, name }];
  } else {
    try {
      accounts = await configuredAccounts(cloudflare, token);
    } catch (error) {
      // 旧 Token 无账户列表权限：回退到默认账户，保持单账户兼容
      if (!(error instanceof HTTPException) || ![403, 404].includes(error.status)) throw error;
      accounts = [{ id: accountId, name: "" }];
    }
  }

  const withZones = await Promise.all(
    accounts.map(async (account) => {
      const name = account.name || account.id.slice(0, 8);
      try {
        const zones = await cached(
          cacheKeys.zones(credentialKey(account.id, token)),
          metadataTtl(),
          () => cloudflare.listZones(account.id),
        );
        return { id: account.id, name, zones: zones.filter(zoneFilter()) };
      } catch (error) {
        return { id: account.id, name, zones: [], error: error?.message || "无法读取该账户。" };
      }
    }),
  );
  return context.json({ accounts: withZones });
});

routes.get("/zones", async (context) => {
  const accountId = context.get("accountId");
  const zones = await cached(
    cacheKeys.zones(context.get("credential")),
    metadataTtl(),
    () => context.get("cloudflare").listZones(accountId),
  );
  return context.json({ zones: zones.filter(zoneFilter()) });
});

function requestRange(context) {
  const range = timeRanges.find(({ value }) => value === context.req.query("range"));
  if (!range) throw new HTTPException(400, { message: "请选择有效的时间范围。" });
  return range;
}

routes.get("/quotas", async (context) => {
  const data = await loadQuotas(context.get("cloudflare"), context.get("accountId"), context.get("token"));
  return context.json(data);
});

routes.get("/overview", async (context) => {
  const range = requestRange(context);
  const credential = context.get("credential");
  const snapshot = snapshotResponse(context, range.value, cacheKeys.overview(credential, range.value));
  if (snapshot) return snapshot;

  const accountId = context.get("accountId");
  const body = await cached(
    cacheKeys.overview(credential, range.value),
    dashboardTtl(range.value),
    () => loadDashboard(context.get("cloudflare"), "accounts", accountId, range),
  );
  return context.json(body);
});

routes.get("/site", async (context) => {
  const range = requestRange(context);
  const zone = context.req.query("zone");
  if (!zone || !identifierPattern.test(zone)) {
    throw new HTTPException(400, { message: "请选择有效的站点。" });
  }
  const credential = context.get("credential");
  const snapshot = snapshotResponse(context, range.value, cacheKeys.site(credential, zone, range.value));
  if (snapshot) return snapshot;

  await assertZoneAccess(context, zone);
  const body = await cached(
    cacheKeys.site(credential, zone, range.value),
    dashboardTtl(range.value),
    () => loadDashboard(context.get("cloudflare"), "zones", zone, range),
  );
  return context.json(body);
});

routes.get("/:metric", async (context) => {
  const name = context.req.param("metric");
  if (!Object.hasOwn(metrics, name)) {
    throw new HTTPException(404, { message: "此指标不存在。" });
  }

  const {
    dataset,
    scope = "zones",
    limit = 1,
    order: defaultOrder,
    filter,
    series,
    format,
    fields,
  } = metrics[name];
  const selectedRange = requestRange(context);

  const cloudflare = context.get("cloudflare");
  const accountId = context.get("accountId");
  const id = scope === "accounts" ? accountId : context.req.query("zone");
  if (scope === "zones") {
    if (!id || !identifierPattern.test(id)) {
      throw new HTTPException(400, { message: "请选择有效的站点。" });
    }
    await assertZoneAccess(context, id);
  }

  // 整个指标结果（含 from/to 时间窗口）一起缓存，命中时不再查 Cloudflare
  const result = await cached(
    cacheKeys.metric(context.get("credential"), name, id, selectedRange.value),
    dashboardTtl(selectedRange.value),
    async () => {
      let { duration, bucket } = selectedRange;
      let pageSize = series ? 400 : limit;
      if (!duration) {
        const { settings } = await cloudflare.queryScope(
          scope,
          id,
          `settings { ${dataset} { enabled maxDuration notOlderThan maxPageSize } }`,
        );
        const availability = settings?.[dataset];
        if (!availability?.enabled) {
          throw new HTTPException(403, { message: "当前账户的套餐或权限未提供此指标。" });
        }
        const seconds = Math.min(availability.maxDuration, availability.notOlderThan);
        if (!(seconds > 0)) {
          throw new HTTPException(422, { message: "Cloudflare 未提供此指标的可查询历史范围。" });
        }
        duration = Math.max(1, seconds - 5) * 1000;
        bucket = bucketForDuration(duration);
        pageSize = Math.min(pageSize, availability.maxPageSize || pageSize);
      }

      const now = Date.now();
      const from = new Date(now - duration).toISOString();
      const to = new Date(now).toISOString();
      const order = series ? [bucket + "_ASC"] : defaultOrder;
      const orderArg = order ? `, orderBy: [${order.join(", ")}]` : "";
      const extraFilter = filter ? ", " + filter : "";
      const data = await cloudflare.queryScope(
        scope,
        id,
        `rows: ${dataset}(
          limit: ${pageSize}${orderArg},
          filter: { datetime_geq: $from, datetime_leq: $to${extraFilter} }
        ) { ${series ? fields(bucket) : fields} }`,
        { from, to },
      );

      return {
        data: format(data.rows, bucket),
        from,
        to,
        ...(series ? { bucket } : {}),
      };
    },
  );

  return context.json(result);
});

export default routes;
