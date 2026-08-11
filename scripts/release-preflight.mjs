const failures = [];
const notes = [];

function required(name, minimum = 1) {
  const value = process.env[name]?.trim() ?? "";
  if (value.length < minimum || /replace-with|example\.com/i.test(value)) failures.push(`${name} 未配置或仍是示例值`);
  return value;
}

const domain = required("PUBLIC_DOMAIN", 4);
const ownerPassword = required("POSTGRES_PASSWORD", 24);
const appPassword = required("POSTGRES_APP_PASSWORD", 24);
const credentialKey = required("MODEL_CREDENTIALS_KEY", 40);
const backupKey = required("BACKUP_ENCRYPTION_KEY", 40);
required("OPS_METRICS_TOKEN", 32);

const appImage = required("AI_ARENA_IMAGE", 8);
const nodeImage = required("NODE_IMAGE", 80);
const postgresImage = required("POSTGRES_IMAGE", 80);
const caddyImage = required("CADDY_IMAGE", 80);
if (appImage && /(?:^|:)latest(?:$|@)/.test(appImage)) failures.push("AI_ARENA_IMAGE 不得使用 latest 标签");
for (const [name, value] of [["NODE_IMAGE", nodeImage], ["POSTGRES_IMAGE", postgresImage], ["CADDY_IMAGE", caddyImage]]) {
  if (value && !/@sha256:[a-f0-9]{64}$/.test(value)) failures.push(`${name} 必须固定到 sha256 digest`);
  if (/@sha256:0{64}$/.test(value)) failures.push(`${name} 不得使用占位 digest`);
}

if (ownerPassword && ownerPassword === appPassword) failures.push("PostgreSQL 所有者与应用角色不得复用密码");
try {
  if (Buffer.from(credentialKey, "base64url").length !== 32) failures.push("MODEL_CREDENTIALS_KEY 必须解码为 32 字节");
} catch {
  failures.push("MODEL_CREDENTIALS_KEY 不是有效 Base64URL");
}
try {
  if (Buffer.from(backupKey, "base64url").length !== 32) failures.push("BACKUP_ENCRYPTION_KEY 必须解码为 32 字节");
} catch {
  failures.push("BACKUP_ENCRYPTION_KEY 不是有效 Base64URL");
}
if (credentialKey && backupKey && credentialKey === backupKey) failures.push("模型凭据主密钥与备份加密密钥不得复用");

const platformValues = ["PLATFORM_LLM_PROVIDER", "PLATFORM_LLM_MODEL", "PLATFORM_LLM_API_KEY"].map((name) => process.env[name]?.trim() ?? "");
if (platformValues.some(Boolean) && !platformValues.every(Boolean)) failures.push("平台托管模型的 provider/model/apiKey 必须同时配置");
if (platformValues.every(Boolean)) {
  if (process.env.PLATFORM_LLM_REQUIRE_VERIFIED_ACCOUNT !== "true") failures.push("平台托管模型必须只对已验证账号开放");
  if (process.env.PLATFORM_LLM_BILLING_MODE !== "sponsored") failures.push("当前版本仅支持 sponsored 平台模型费用模式");
  required("PLATFORM_LLM_BILLING_NOTICE", 12);
  for (const name of ["PLATFORM_LLM_MAX_TURNS_PER_USER_DAY", "PLATFORM_LLM_MAX_TOKENS_PER_USER_DAY"]) {
    const value = Number(process.env[name]);
    if (!Number.isSafeInteger(value) || value <= 0) failures.push(`${name} 必须为正整数`);
  }
}

const ruleAuthorValues = ["RULE_AUTHOR_LLM_MODEL", "RULE_AUTHOR_LLM_BASE_URL", "RULE_AUTHOR_LLM_API_KEY"].map((name) => process.env[name]?.trim() ?? "");
if (ruleAuthorValues.some(Boolean) && !ruleAuthorValues.every(Boolean)) failures.push("规则编译模型的 model/baseUrl/apiKey 必须同时配置");
if (ruleAuthorValues.every(Boolean)) {
  try {
    const url = new URL(ruleAuthorValues[1]);
    if (url.protocol !== "https:" || url.username || url.password) failures.push("RULE_AUTHOR_LLM_BASE_URL 必须是无用户信息的 HTTPS 地址");
  } catch {
    failures.push("RULE_AUTHOR_LLM_BASE_URL 不是有效 URL");
  }
}

if (process.env.ACCOUNT_REGISTRATION_ENABLED !== "false") {
  if (process.env.EMAIL_DELIVERY_MODE !== "resend") failures.push("开放账号注册时 EMAIL_DELIVERY_MODE 必须为 resend");
  required("EMAIL_FROM", 6);
  required("RESEND_API_KEY", 20);
}

if (domain && (domain.includes("://") || domain.includes("/") || domain === "localhost")) failures.push("PUBLIC_DOMAIN 只能填写公网域名，不带协议或路径");

if (process.env.SKIP_REMOTE_CHECKS !== "1" && domain) {
  const baseUrl = (process.env.BASE_URL || `https://${domain}`).replace(/\/$/, "");
  for (const route of ["/api/health", "/api/ready"]) {
    try {
      const response = await fetch(`${baseUrl}${route}`, { redirect: "error", signal: AbortSignal.timeout(8_000) });
      if (!response.ok) failures.push(`${route} 返回 HTTP ${response.status}`);
      if (route === "/api/health") {
        if (!response.headers.get("strict-transport-security")) failures.push("公网入口缺少 HSTS 响应头");
        if (response.headers.get("x-content-type-options") !== "nosniff") failures.push("公网入口缺少 nosniff 响应头");
        if (!response.headers.get("permissions-policy")) failures.push("公网入口缺少 Permissions-Policy 响应头");
      }
    } catch (error) {
      failures.push(`${route} 不可达：${error instanceof Error ? error.name : "unknown"}`);
    }
  }
} else {
  notes.push("已跳过公网 health/ready/HSTS 检查");
}

if (failures.length) {
  console.error("[release-preflight] FAILED");
  failures.forEach((failure) => console.error(`- ${failure}`));
  process.exitCode = 1;
} else {
  console.log("[release-preflight] PASS");
  notes.forEach((note) => console.log(`- ${note}`));
}
