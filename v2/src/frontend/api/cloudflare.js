import { request } from "./request.js";

export function queryCloudflare(endpoint, { account, accountId, zone, range, signal } = {}) {
  const params = new URLSearchParams();
  if (zone) params.set("zone", zone);
  if (range) params.set("range", range);

  const query = params.size ? "?" + params : "";
  // account（URL 凭据模式）同时带账号与 Token；多账户模式下只带账户 ID，Token 由服务端默认凭据提供
  const headers = account
    ? {
        "X-Cloudflare-Account-Id": account.id,
        Authorization: "Bearer " + account.token,
      }
    : accountId
      ? { "X-Cloudflare-Account-Id": accountId }
      : undefined;
  return request("/cloudflare/" + endpoint + query, {
    signal,
    headers,
  });
}
