<script setup>
import { computed, onMounted, onUnmounted, ref } from "vue";
import { formatNumber } from "../analytics/panels.js";
import { queryCloudflare } from "../api/cloudflare.js";

const props = defineProps({ account: Object, accountId: String });
const data = ref(null);
const error = ref("");
let timer;
let controller;

async function load() {
  controller?.abort();
  controller = new AbortController();
  try {
    data.value = await queryCloudflare("quotas", {
      account: props.account,
      accountId: props.accountId,
      signal: controller.signal,
    });
    error.value = "";
  } catch (failure) {
    if (!controller.signal.aborted) error.value = failure.message || "读取 Free 套餐额度失败";
  }
}

onMounted(() => {
  load();
  // 每 10 分钟被动刷新一次（后端额度缓存 TTL 同样是 10 分钟，命中时不再请求 Cloudflare）
  timer = setInterval(load, 10 * 60 * 1000);
});
onUnmounted(() => {
  clearInterval(timer);
  controller?.abort();
});

// 账户没有任何对应项目（Workers 脚本 / D1 数据库）时后端会返回空 metrics，此时整块不显示
const visible = computed(() => {
  if (error.value) return true;
  if (data.value) return (data.value.metrics?.length ?? 0) > 0;
  return true;
});
const title = computed(() => `${data.value?.accountName || "账户"} · Free 套餐额度`);
const timeText = (iso) =>
  iso
    ? new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso))
    : "—";
</script>

<template>
  <section v-if="visible" class="free-quota" aria-label="Free 套餐额度">
    <header class="free-quota-header">
      <h4>{{ title }}</h4>
      <span v-if="data" class="free-quota-meta">
        {{
          data.isFree === false
            ? `当前套餐：${data.plan || "非 Free"}`
            : `每 10 分钟更新 · 更新于 ${timeText(data.checkedAt)}`
        }}
      </span>
    </header>
    <p v-if="error" class="panel-message" role="status">{{ error }}</p>
    <template v-else-if="data">
      <ul class="free-quota-list">
        <li v-for="m in data.metrics" :key="m.key" :class="{ 'is-exceeded': m.exceeded }">
          <span class="free-quota-product">{{ m.product }}</span>
          <span class="free-quota-label">{{ m.label }}</span>
          <span class="free-quota-value">{{ formatNumber(m.used) }} / {{ formatNumber(m.limit) }}</span>
          <span class="free-quota-state">{{ m.exceeded == null ? "—" : m.exceeded ? "已超限" : "未超限" }}</span>
        </li>
      </ul>
      <p v-if="data.isFree === false" class="panel-message">当前套餐不是 Free，以上仅列出用量，不套用 Free 额度。</p>
      <p v-if="data.warnings?.length" class="panel-message">{{ data.warnings.join("；") }}</p>
    </template>
    <div v-else class="panel-loading" aria-label="正在读取 Free 套餐额度"><span /><span /></div>
  </section>
</template>

<style scoped>
.free-quota {
  margin: 12px 0 18px;
  padding: 12px 16px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
}
.free-quota-header {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}
.free-quota-header h4 {
  margin: 0;
  font-size: 14px;
}
.free-quota-meta {
  color: var(--muted);
  font-size: 12px;
}
.free-quota-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 6px;
}
.free-quota-list li {
  display: grid;
  grid-template-columns: 72px 150px 1fr auto;
  align-items: center;
  gap: 10px;
  font-size: 13px;
}
.free-quota-product {
  font-weight: 600;
}
.free-quota-label {
  color: var(--muted);
}
.free-quota-value {
  font-variant-numeric: tabular-nums;
}
.free-quota-state {
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 12px;
  color: var(--positive);
  background: color-mix(in srgb, var(--positive) 12%, transparent);
}
.is-exceeded .free-quota-state {
  color: var(--danger);
  background: var(--danger-background);
}
.is-exceeded .free-quota-value {
  color: var(--danger);
  font-weight: 600;
}
@media (max-width: 640px) {
  .free-quota-list li {
    grid-template-columns: 64px 1fr auto;
  }
  .free-quota-label {
    display: none;
  }
}
</style>
