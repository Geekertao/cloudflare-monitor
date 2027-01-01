import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";

// v2（Hono）后端配置层。
// 新变量 CLOUDFLARE_* 优先；未配置时回退到 v1（Express 后端）的 CF_* / CF_CONFIG / zones.yml，
// 这样原有的 docker-compose 配置在 version=new 下可以继续使用。

const clean = (value) => String(value ?? "").trim();
const isPlaceholder = (account) => /^YOUR_CF_TOKEN/i.test(account.token);

export function splitList(value) {
  return String(value ?? "")
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeAccount(account) {
  return {
    name: clean(account?.name),
    token: clean(account?.token),
    zones: Array.isArray(account?.zones) ? account.zones : [],
  };
}

// 对应 v1 server/index.js 中 loadConfig() 的环境变量部分，优先级保持一致。
function envAccounts() {
  if (clean(process.env.CF_CONFIG)) {
    try {
      const parsed = JSON.parse(process.env.CF_CONFIG);
      if (Array.isArray(parsed?.accounts) && parsed.accounts.length) {
        return parsed.accounts.map(normalizeAccount);
      }
    } catch {
      // 格式错误与 v1 一致：忽略并继续尝试其它配置方式
    }
  }

  const accounts = [];
  const collect = (tokenVar, zoneVar, domainVar, nameVar, fallbackName) => {
    const tokens = splitList(process.env[tokenVar]);
    const zoneIds = splitList(process.env[zoneVar]);
    if (!tokens.length || !zoneIds.length) return;
    const domains = splitList(process.env[domainVar]);
    accounts.push({
      name: clean(process.env[nameVar]) || fallbackName,
      token: tokens[0],
      zones: zoneIds.map((zoneId, index) => ({
        zone_id: zoneId,
        domain: domains[index] || "",
      })),
    });
  };

  collect("CF_TOKENS", "CF_ZONES", "CF_DOMAINS", "CF_ACCOUNT_NAME", "默认账户");
  for (let index = 1; process.env[`CF_TOKENS_${index}`]; index += 1) {
    collect(
      `CF_TOKENS_${index}`,
      `CF_ZONES_${index}`,
      `CF_DOMAINS_${index}`,
      `CF_ACCOUNT_NAME_${index}`,
      `账户${index}`,
    );
  }
  return accounts;
}

let fileCache;
function fileAccounts() {
  if (fileCache) return fileCache;
  const candidates = [
    process.env.CF_ZONES_FILE,
    "/api/zones.yml", // 容器内 v1 后端目录（dockerfile 把 server/ 拷到 /api）
    path.resolve(process.cwd(), "server/zones.yml"),
    path.resolve(process.cwd(), "../server/zones.yml"), // cwd 为 v2/ 时
  ].filter(Boolean);

  for (const file of candidates) {
    try {
      const parsed = yaml.load(fs.readFileSync(file, "utf8"));
      if (Array.isArray(parsed?.accounts) && parsed.accounts.length) {
        // 忽略仓库自带的占位示例（YOUR_CF_TOKEN_1 等），避免把它当成真实配置
        fileCache = parsed.accounts.map(normalizeAccount).filter((account) => account.token && !isPlaceholder(account));
        return fileCache;
      }
    } catch {
      // 文件不存在或不是合法 YAML，继续探测下一个位置
    }
  }
  fileCache = [];
  return fileCache;
}

export function legacyAccounts() {
  const accounts = envAccounts();
  return accounts.length ? accounts : fileAccounts();
}

const ZONE_ID_PATTERN = /^[a-f0-9]{32}$/i;
const normalizeDomain = (value) => clean(value).toLowerCase().replace(/\.$/, "");

// 返回一个 zone 过滤函数（listZones 的 { id, name, status }）。
// CLOUDFLARE_VISIBLE_DOMAINS 已设置时完全按它过滤（空 = 全部站点，与上游语义一致）；
// 未设置时回退到 v1 第一个账户的 CF_DOMAINS / CF_ZONES。
export function zoneFilter() {
  const domains = new Set();
  const ids = new Set();

  if (Object.hasOwn(process.env, "CLOUDFLARE_VISIBLE_DOMAINS")) {
    for (const domain of splitList(process.env.CLOUDFLARE_VISIBLE_DOMAINS)) {
      domains.add(normalizeDomain(domain));
    }
  } else {
    const legacyFromEnv = envAccounts().length > 0;
    const usingNewCredentials =
      clean(process.env.CLOUDFLARE_ACCOUNT_ID) !== "" || clean(process.env.CLOUDFLARE_API_TOKEN) !== "";
    // 只有确实在用 v1 旧配置（环境变量，或未配新凭据时读取 zones.yml）才回退旧域名/Zone 过滤；
    // 全新 CLOUDFLARE_* 配置下不应被仓库自带的 zones.yml 影响。
    if (legacyFromEnv || !usingNewCredentials) {
      const zones = Array.isArray(legacyAccounts()[0]?.zones) ? legacyAccounts()[0].zones : [];
      for (const zone of zones) {
        const domain = normalizeDomain(zone?.domain);
        if (domain && !ZONE_ID_PATTERN.test(domain)) domains.add(domain);
        const id = clean(zone?.zone_id ?? zone?.id).toLowerCase();
        if (ZONE_ID_PATTERN.test(id)) ids.add(id);
      }
    }
  }

  if (!domains.size && !ids.size) return () => true;
  return (zone) => {
    const name = normalizeDomain(zone?.name);
    const id = clean(zone?.id).toLowerCase();
    return (name !== "" && domains.has(name)) || (id !== "" && ids.has(id));
  };
}

// 账户过滤：
// - CLOUDFLARE_VISIBLE_ACCOUNTS 非空时作为白名单，只保留匹配的账户（账户 ID 或账户名）；
// - CLOUDFLARE_EXCLUDED_ACCOUNTS 中的账户一律剔除（黑名单优先）。
// 两个变量的值都用逗号分隔，账户 ID 或账户名均可，忽略大小写与首尾空格。
export function filterAccounts(accounts) {
  const visible = new Set(splitList(process.env.CLOUDFLARE_VISIBLE_ACCOUNTS).map((value) => value.toLowerCase()));
  const excluded = new Set(splitList(process.env.CLOUDFLARE_EXCLUDED_ACCOUNTS).map((value) => value.toLowerCase()));
  const keys = (account) => [String(account?.id ?? "").toLowerCase(), String(account?.name ?? "").toLowerCase()];
  return accounts.filter((account) => {
    const [id, name] = keys(account);
    if (visible.size && !visible.has(id) && !visible.has(name)) return false;
    if (excluded.has(id) || excluded.has(name)) return false;
    return true;
  });
}
