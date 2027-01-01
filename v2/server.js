import { serve } from "@hono/node-server";
import app from "./src/backend/api.js";
import { startSnapshotScheduler } from "./src/backend/snapshots.js";

// 独立的后端进程入口（Docker / 本机直接运行）。
// 开发时也可以继续用 `npm run dev`，由 vite 插件挂载同一个 Hono app。
const port = Number(process.env.V2_PORT || 4001);
const hostname = process.env.V2_HOST || "127.0.0.1";

serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.log(`[v2] Cloudflare Analytics 后端已启动: http://${hostname}:${info.port}`);
  // 数据持久化：定时刷新受管范围的整页快照并写入 data/v2/snapshots.json
  startSnapshotScheduler();
});
