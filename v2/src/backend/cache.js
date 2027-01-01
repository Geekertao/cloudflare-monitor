import { createHash } from "node:crypto";
import path from "node:path";
import { dataDir, readJsonFile, createDebouncedWriter } from "./storage.js";

// 进程内 TTL 缓存 + 磁盘持久化（cache.json）+ 并发合并（single-flight）。
// - 内存命中直接返回；内存未命中时读磁盘（重启后未过期的数据仍可复用）；
// - 同一 key 的并发未命中只执行一次 load，多个访客共享结果；
// - 过期时间按条目记录，过期即重查；Cloudflare 报错不写入缓存。

function envNumber(name) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

const MAX_ENTRIES = envNumber("V2_CACHE_MAX_ENTRIES") ?? 300;
const store = new Map(); // key -> { value, expiresAt }
const inflight = new Map(); // key -> Promise
let loaded = false;
let writer;

function ensureLoaded() {
  if (loaded) return;
  loaded = true;
  const parsed = readJsonFile(path.join(dataDir(), "cache.json"));
  const now = Date.now();
  for (const [key, entry] of Object.entries(parsed?.entries ?? {})) {
    if (entry && entry.value !== undefined && entry.expiresAt > now) {
      store.set(key, { value: entry.value, expiresAt: entry.expiresAt });
    }
  }
  writer = createDebouncedWriter(path.join(dataDir(), "cache.json"), () => {
    const nowMs = Date.now();
    const entries = {};
    for (const [key, entry] of store) {
      if (entry.expiresAt > nowMs) entries[key] = entry; // 只落盘未过期的条目
    }
    return { version: 1, savedAt: nowMs, entries };
  });
}

function writeEntry(key, value, ttlMs) {
  const now = Date.now();
  store.delete(key);
  store.set(key, { value, expiresAt: now + ttlMs });
  while (store.size > MAX_ENTRIES) store.delete(store.keys().next().value);
  writer?.schedule();
}

export function tokenHash(token) {
  return createHash("sha256").update(String(token)).digest("hex").slice(0, 16);
}

// 凭据指纹：缓存按 账号 + Token 隔离，不同账户/Token 不串数据
export function credentialKey(accountId, token) {
  return `${accountId}|${tokenHash(token)}`;
}

// 统一的缓存键构造（路由与快照刷新共用，避免键不一致）
export const cacheKeys = {
  accounts: (tokenHashValue) => `accounts|${tokenHashValue}`,
  zones: (credential) => `zones|${credential}`,
  quota: (credential) => `quota|${credential}`,
  access: (credential, zone) => `access|${credential}|${zone}`,
  overview: (credential, range) => `overview|${credential}|${range}`,
  site: (credential, zone, range) => `site|${credential}|${zone}|${range}`,
  metric: (credential, name, id, range) => `metric|${credential}|${name}|${id}|${range}`,
};

const RANGE_TTL_SECONDS = {
  "15m": 30,
  "30m": 30,
  "1h": 30,
  "12h": 60,
  "24h": 60,
  "7d": 300,
  "15d": 300,
  "30d": 300,
};

// 整页（overview / site / 单项指标）响应的缓存秒数：
// V2_CACHE_TTL 优先（0 = 关闭缓存），否则按时间范围分档。
export function dashboardTtl(rangeValue) {
  const override = envNumber("V2_CACHE_TTL");
  if (override !== undefined) return override * 1000;
  return (RANGE_TTL_SECONDS[rangeValue] ?? 60) * 1000;
}

// 站点列表与站点归属校验的缓存秒数：默认 5 分钟，V2_META_CACHE_TTL 优先（0 = 关闭）。
export function metadataTtl() {
  const override = envNumber("V2_META_CACHE_TTL");
  if (override !== undefined) return override * 1000;
  return 300_000;
}

export async function cached(key, ttlMs, load) {
  if (!(ttlMs > 0)) return load();
  ensureLoaded();

  const hit = store.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    store.delete(key);
    store.set(key, hit); // 刷新 LRU 位置
    return hit.value;
  }
  if (hit) store.delete(key);

  const pending = inflight.get(key);
  if (pending) return pending;

  const promise = (async () => {
    try {
      const value = await load();
      writeEntry(key, value, ttlMs);
      return value;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, promise);
  return promise;
}
