import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';
import { getRequestListener } from '@hono/node-server';
import app from './src/backend/api.js';

function apiMiddleware(loadApp) {
  return async (request, response, next) => {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    if (pathname !== '/api' && !pathname.startsWith('/api/')) return next();

    try {
      const backend = await loadApp();
      await getRequestListener(backend.fetch)(request, response);
    } catch (error) {
      next(error);
    }
  };
}

function loadBackendEnv({ mode, envDir }) {
  // 同时读取 v2 新变量与 v1 兼容变量，方便本地 .env 沿用旧配置
  const localEnv = loadEnv(mode, envDir, ['CLOUDFLARE_', 'CF_']);
  for (const [key, value] of Object.entries(localEnv)) {
    if (value) process.env[key] ??= value;
  }
}

function backendPlugin() {
  return {
    name: 'hono-backend',
    configureServer(server) {
      loadBackendEnv(server.config);

      server.middlewares.use(apiMiddleware(async () => {
        const module = await server.ssrLoadModule('/src/backend/api.js');
        return module.default;
      }));
    },
    configurePreviewServer(server) {
      loadBackendEnv(server.config);
      server.middlewares.use(apiMiddleware(async () => app));
    },
  };
}

export default defineConfig({
  resolve: { dedupe: ['vue', 'vue-router'] },
  plugins: [vue(), backendPlugin()],
});
