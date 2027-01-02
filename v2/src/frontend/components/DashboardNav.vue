<script setup>
import { nextTick, reactive, useTemplateRef, watch } from "vue";
import {
  AppstoreOutlined,
  DownOutlined,
  GlobalOutlined,
} from "@ant-design/icons-vue";

const props = defineProps({
  accountGroups: { type: Array, required: true },
  active: String,
  activeGroup: String,
});
const emit = defineEmits(["navigate"]);
const nav = useTemplateRef("nav");

// 点击账户行展开/收起；滚动只负责高亮，不覆盖用户的收起操作
const expanded = reactive(new Set());
const collapsedByUser = reactive(new Set());
// 二级条目（账户概览 / 各域名）自己的指标目录展开状态
const expandedItems = reactive(new Set());
const collapsedItems = reactive(new Set());

function ownerOfGroup(groupId) {
  return props.accountGroups.find(
    (entry) =>
      entry.overview.id === groupId ||
      entry.zoneGroups.some((group) => group.id === groupId),
  )?.account.id;
}

function ownsActive(entry) {
  return (
    entry.overview.id === props.activeGroup ||
    entry.zoneGroups.some((group) => group.id === props.activeGroup)
  );
}

function toggleAccount(accountId) {
  if (expanded.has(accountId)) {
    expanded.delete(accountId);
    collapsedByUser.add(accountId);
  } else {
    collapsedByUser.delete(accountId);
    expanded.add(accountId);
  }
}

function toggleItem(groupId) {
  if (expandedItems.has(groupId)) {
    expandedItems.delete(groupId);
    collapsedItems.add(groupId);
  } else {
    collapsedItems.delete(groupId);
    expandedItems.add(groupId);
  }
}

function navigateItem(groupId) {
  if (!expandedItems.has(groupId)) {
    expandedItems.add(groupId);
    collapsedItems.delete(groupId);
  }
  emit("navigate");
}

function syncExpanded() {
  const owner = ownerOfGroup(props.activeGroup);
  if (props.activeGroup && owner) {
    // 滚动切换到新的分组时自动收拢：只展开当前激活的账户和该分组（二级）目录；
    // 用户点击展开/收起的状态在离开当前分组前保持。
    expanded.clear();
    expandedItems.clear();
    collapsedByUser.clear();
    collapsedItems.clear();
    expanded.add(owner);
    expandedItems.add(props.activeGroup);
    return;
  }
  if (!props.activeGroup && props.accountGroups.length && !expanded.size && !collapsedByUser.size) {
    expanded.add(props.accountGroups[0].account.id);
  }
}

watch(() => props.activeGroup, syncExpanded, { immediate: true });
watch(() => props.accountGroups, syncExpanded, { immediate: true });

watch(
  () => props.active,
  async () => {
    await nextTick();
    const link = nav.value?.querySelector("[aria-current]");
    if (!link || !nav.value.clientHeight) return;
    const container = nav.value.getBoundingClientRect();
    const item = link.getBoundingClientRect();
    if (item.bottom > container.bottom)
      nav.value.scrollTop += item.bottom - container.bottom + 8;
    if (item.top < container.top)
      nav.value.scrollTop -= container.top - item.top + 8;
  },
);
</script>

<template>
  <nav ref="nav" class="dashboard-nav" aria-label="本页目录">
    <ul class="anchor-groups">
      <li v-for="entry in accountGroups" :key="entry.account.id">
        <button
          type="button"
          class="account-toggle"
          :class="{ 'active-group': ownsActive(entry) }"
          :aria-expanded="expanded.has(entry.account.id)"
          :aria-controls="'nav-account-' + entry.account.id"
          @click="toggleAccount(entry.account.id)"
        >
          <AppstoreOutlined aria-hidden="true" />
          <span class="account-name">{{
            entry.account.name || entry.account.id.slice(0, 8)
          }}</span>
          <DownOutlined
            class="account-chevron"
            :class="{ open: expanded.has(entry.account.id) }"
            aria-hidden="true"
          />
        </button>
        <ul
          v-if="expanded.has(entry.account.id)"
          :id="'nav-account-' + entry.account.id"
          class="anchor-children account-items"
        >
          <li
            v-for="item in [entry.overview, ...entry.zoneGroups]"
            :key="item.id"
          >
            <div class="nav-item-row">
              <a
                class="group-link"
                :class="{ 'active-group': activeGroup === item.id }"
                :href="'#' + item.id"
                :aria-current="active === item.id ? 'location' : undefined"
                @click="navigateItem(item.id)"
              >
                <AppstoreOutlined
                  v-if="item === entry.overview"
                  aria-hidden="true"
                />
                <GlobalOutlined v-else aria-hidden="true" />
                <span>{{
                  item === entry.overview ? "账户概览" : item.title
                }}</span>
              </a>
              <button
                type="button"
                class="nav-item-toggle"
                :aria-expanded="expandedItems.has(item.id)"
                :aria-label="
                  (expandedItems.has(item.id) ? '收起 ' : '展开 ') +
                  (item === entry.overview ? '账户概览' : item.title) +
                  ' 的指标目录'
                "
                @click="toggleItem(item.id)"
              >
                <DownOutlined
                  class="item-chevron"
                  :class="{ open: expandedItems.has(item.id) }"
                  aria-hidden="true"
                />
              </button>
            </div>
            <ul
              v-if="expandedItems.has(item.id)"
              class="anchor-children section-children"
            >
              <li v-for="section in item.sections" :key="section.id">
                <a
                  :href="'#' + section.id"
                  :aria-current="active === section.id ? 'location' : undefined"
                  @click="emit('navigate')"
                >
                  <component :is="section.icon" aria-hidden="true" />
                  {{ section.title }}
                </a>
              </li>
            </ul>
          </li>
        </ul>
      </li>
    </ul>
  </nav>
</template>
