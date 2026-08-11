const baseUrl = (process.env.BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const routes = ["/", "/history", "/series", "/rules", "/rules/new", "/account"];

for (const route of routes) {
  const response = await fetch(`${baseUrl}${route}`, { redirect: "manual" });
  if (!response.ok) throw new Error(`${route} 返回 HTTP ${response.status}`);

  const policy = response.headers.get("content-security-policy") || "";
  const headerNonce = policy.match(/(?:^|;)\s*script-src[^;]*'nonce-([^']+)'/)?.[1];
  const html = await response.text();
  const scriptNonces = [...html.matchAll(/<script\b[^>]*\bnonce="([^"]+)"[^>]*>/gi)]
    .map((match) => match[1]);

  if (!headerNonce) throw new Error(`${route} 的 CSP 缺少 script-src nonce`);
  if (scriptNonces.length === 0) throw new Error(`${route} 的 HTML 脚本缺少 nonce`);
  if (scriptNonces.some((nonce) => nonce !== headerNonce)) {
    throw new Error(`${route} 的脚本 nonce 与 CSP 响应头不一致`);
  }

  console.log(`[csp] ${route} 通过（${scriptNonces.length} 个脚本）`);
}
