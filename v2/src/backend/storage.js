import fs from "node:fs";
import path from "node:path";

// 数据持久化目录：默认 <cwd>/data/v2。
// 容器内 cwd 为 /api，即 /api/data/v2（与 v1 的 /api/data/analytics.json 同目录下的 v2/ 子目录），
// 挂载 ./server/data:/api/data 即同时持久化 v1 与 v2 的数据。
export function dataDir() {
  return process.env.V2_DATA_DIR || path.resolve(process.cwd(), "data", "v2");
}

export function readJsonFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error?.code !== "ENOENT") {
      console.error(`[v2 storage] 读取 ${file} 失败:`, error?.message || error);
    }
    return null;
  }
}

export function writeJsonAtomic(file, payload) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload));
    fs.renameSync(tmp, file);
  } catch (error) {
    console.error(`[v2 storage] 写入 ${file} 失败:`, error?.message || error);
  }
}

const activeWriters = new Set();
let signalsInstalled = false;

function flushAllWriters() {
  for (const writer of activeWriters) writer.flush();
}

// 进程退出（正常退出、SIGTERM、SIGINT）前同步 flush，避免防抖窗口内的最新数据丢失；
// 容器 stop 默认发送 SIGTERM，不注册处理器时 exit 事件不会触发。
function installSignalFlush() {
  if (signalsInstalled) return;
  signalsInstalled = true;
  process.once("exit", flushAllWriters);
  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.once(signal, () => {
      flushAllWriters();
      process.exit(0);
    });
  }
}

// 防抖写盘：多次更新合并为一次原子写；进程退出前同步 flush，避免丢最新数据。
export function createDebouncedWriter(file, getPayload, delayMs = 500) {
  let timer;
  const flush = () => {
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    writeJsonAtomic(file, getPayload());
  };
  const schedule = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      writeJsonAtomic(file, getPayload());
    }, delayMs);
    timer.unref?.();
  };
  const writer = { schedule, flush };
  activeWriters.add(writer);
  installSignalFlush();
  return writer;
}
