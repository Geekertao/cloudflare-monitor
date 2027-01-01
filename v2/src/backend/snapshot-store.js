import path from "node:path";
import { dataDir, readJsonFile, createDebouncedWriter } from "./storage.js";

// 受管快照（数据持久化）：默认账户在「受管时间范围」（V2_SNAPSHOT_RANGES，默认 24h）下的
// overview 与各站点整页数据，由定时任务刷新后写入 snapshots.json 并长期保留。
// 页面访问这些范围时优先读取这里的快照（即使已隔了几个刷新周期，也像 v1 的 analytics.json 一样可用），
// 因此访问量增大不会打到 Cloudflare；非受管范围仍走按需查询 + TTL 缓存。

const file = () => path.join(dataDir(), "snapshots.json");

let entries; // Map<key, { value, savedAt }>
let writer;

function ensureLoaded() {
  if (entries) return;
  entries = new Map();
  const parsed = readJsonFile(file());
  for (const [key, entry] of Object.entries(parsed?.entries ?? {})) {
    if (entry && entry.value !== undefined && entry.value !== null) {
      entries.set(key, { value: entry.value, savedAt: Number(entry.savedAt) || 0 });
    }
  }
  writer = createDebouncedWriter(file(), () => ({
    version: 1,
    savedAt: Date.now(),
    entries: Object.fromEntries(entries),
  }));
}

export function getSnapshot(key) {
  ensureLoaded();
  return entries.get(key) ?? null;
}

export function setSnapshot(key, value) {
  ensureLoaded();
  entries.set(key, { value, savedAt: Date.now() });
  writer.schedule();
}

export function snapshotInfo() {
  ensureLoaded();
  return [...entries.entries()].map(([key, entry]) => ({ key, savedAt: entry.savedAt }));
}
