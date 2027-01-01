import { HTTPException } from "hono/http-exception";
import { identifierPattern } from "../../analytics/credentials.js";
import { legacyAccounts } from "../config.js";

const TIMEOUT_MS = 18_000;
let cachedLookup = null; // { key, accountId }

// 服务端默认 Token：CLOUDFLARE_API_TOKEN 优先，回退 v1 配置的第一个账户
export function defaultToken() {
  const envToken = (process.env.CLOUDFLARE_API_TOKEN ?? "").trim();
  if (envToken) return envToken;
  return (legacyAccounts()[0]?.token ?? "").trim();
}

// 旧配置（CF_TOKENS / CF_ZONES）没有 Account ID，需要通过 Zone 详情反查 account.id。
async function lookupAccountId(token, zones) {
  const zoneIds = zones
    .map((zone) => String(zone?.zone_id ?? zone?.id ?? "").trim())
    .filter((id) => identifierPattern.test(id));

  let lastError;
  for (const zoneId of zoneIds) {
    try {
      const response = await fetch(
        `https://api.cloudflare.com/client/v4/zones/${zoneId}`,
        {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
      const payload = await response.json().catch(() => null);
      const accountId = payload?.result?.account?.id;
      if (accountId && identifierPattern.test(accountId)) return accountId;
      lastError = payload?.errors?.[0]?.message || `HTTP ${response.status}`;
    } catch (error) {
      lastError = error?.name === "TimeoutError" ? "请求超时" : error?.message;
    }
  }

  throw new HTTPException(502, {
    message: `无法通过 CF_ZONES 自动获取 Account ID（${lastError ?? "未知原因"}）。请直接设置 CLOUDFLARE_ACCOUNT_ID。`,
  });
}

// 解析默认账户：CLOUDFLARE_ACCOUNT_ID 优先；否则回退旧配置 CF_ZONES 反查；
// 都没有时返回 accountId: null（多账户模式，由调用方取允许账户列表中的第一个）。
export async function resolveDefaultAccount() {
  const token = defaultToken();
  if (!token) {
    throw new HTTPException(503, {
      message:
        "请在服务端配置默认账户的 Account ID 和 API Token（CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN，或沿用 CF_TOKENS / CF_ZONES）。",
    });
  }

  const envAccountId = (process.env.CLOUDFLARE_ACCOUNT_ID ?? "").trim();
  if (envAccountId) {
    if (!identifierPattern.test(envAccountId)) {
      throw new HTTPException(503, {
        message: "CLOUDFLARE_ACCOUNT_ID 格式无效，应为 32 位十六进制字符串。",
      });
    }
    return { accountId: envAccountId, token };
  }

  const legacy = legacyAccounts()[0];
  const zones = Array.isArray(legacy?.zones) ? legacy.zones : [];
  const hasLegacyZone = zones.some((zone) =>
    identifierPattern.test(String(zone?.zone_id ?? zone?.id ?? "").trim()),
  );
  if (!hasLegacyZone) return { accountId: null, token };

  const key = `${token}|${zones.map((zone) => zone?.zone_id ?? zone?.id ?? "").join(",")}`;
  if (cachedLookup?.key === key) return { accountId: cachedLookup.accountId, token };

  const accountId = await lookupAccountId(token, zones);
  cachedLookup = { key, accountId };
  return { accountId, token };
}
