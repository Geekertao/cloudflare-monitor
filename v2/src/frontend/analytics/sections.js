import {
  ApiOutlined,
  BarChartOutlined,
  CheckCircleOutlined,
  CloudServerOutlined,
  DashboardOutlined,
  DatabaseOutlined,
  GlobalOutlined,
  RetweetOutlined,
  SafetyCertificateOutlined,
  ThunderboltOutlined,
  WarningOutlined,
} from "@ant-design/icons-vue";

const traffic = [
  ["requests", "HTTP 请求", GlobalOutlined],
  ["encryption", "加密流量", SafetyCertificateOutlined],
  ["cache", "缓存", DatabaseOutlined],
  ["errors", "HTTP 错误", WarningOutlined],
  ["audience", "设备与地区", GlobalOutlined],
  ["2xx", "2xx 成功", CheckCircleOutlined],
  ["3xx", "3xx 重定向", RetweetOutlined],
  ["versions", "协议与内容", CloudServerOutlined],
  ["rankings", "HTTP 请求排行", BarChartOutlined],
];
const services = [
  ["security", "安全事件", SafetyCertificateOutlined],
  ["dns", "DNS 查询", ApiOutlined],
  ["network", "性能与网络", DashboardOutlined],
  ["endpoints", "API Gateway", ApiOutlined],
];

export function dashboardSections(zone, account) {
  // 多账户：第一个账户的概览沿用 overview 锚点（兼容旧深链接），其余账户用 overview-<id 前 8 位>
  const id = zone
    ? "site-" + zone.name.toLowerCase()
    : account?.first
      ? "overview"
      : "overview-" + String(account?.id ?? "").slice(0, 8).toLowerCase();
  const sections = zone
    ? [...traffic, ...services]
    : [...traffic, ...services, ["products", "Cloudflare 产品", ThunderboltOutlined]];
  return {
    id,
    title: zone?.name ?? account?.title ?? "概览",
    sections: sections.map(([key, title, icon]) => ({ id: id + "-" + key, title, icon })),
  };
}
