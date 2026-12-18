import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";
import { argon2id, argon2Verify } from "npm:hash-wasm@4.13.0";
const SUPABASE_URL = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const R18_RENDER_APP_ORIGIN = "https://dastyar-r18-shared-app.onrender.com";
const R18_LEGACY_APP_ORIGIN = "https://reza-2202.github.io";
const R18_GITHUB_PAGES_APP_ORIGIN = "https://reza-falahatkar55.github.io";
const R18_GITHUB_PAGES_BASE_PATH = "/r18-school-app/";
const APP_ORIGIN = R18_GITHUB_PAGES_APP_ORIGIN;
const CONTROL_PLANE_URL = "https://drxvglbpcfdyunowhkkw.supabase.co";
const CONTROL_PLANE_PUBLISHABLE_KEY = "sb_publishable_rMAh-Cwf19kld4GYg8PIcQ_MyRC0v_4";
const PROVIDER_ID = "custom:r18-school";
const PROVIDER_NAME = "R18 School Username Login";
const ARGON_PROFILE = { parallelism: 1, iterations: 3, memorySize: 65_536, hashLength: 32 };
const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
});
type Json = Record<string, unknown>;
type Account = {
  account_id: string;
  tenant_id: string;
  tenant_key: string;
  tenant_status: string;
  legacy_user_id: string;
  username: string;
  full_name: string;
  role: "admin" | "teacher";
  class_ids: string[];
  password_hash: string | null;
  legacy_password?: string | null;
  status: string;
  auth_user_id?: string | null;
};
const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store, max-age=0",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};
function json(status: number, body: Json, cors = false, origin = APP_ORIGIN) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...HEADERS, ...(cors ? corsHeaders(origin) : {}) },
  });
}
function corsHeaders(origin = APP_ORIGIN) {
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
    "access-control-max-age": "600",
    "vary": "Origin",
  };
}
async function registeredSchoolOriginAllowed(origin: string, path: string | null): Promise<boolean> {
  try {
    const response = await fetch(CONTROL_PLANE_URL + "/rest/v1/rpc/r18_school_app_origin_allowed", {
      method: "POST",
      headers: {
        apikey: CONTROL_PLANE_PUBLISHABLE_KEY,
        authorization: "Bearer " + CONTROL_PLANE_PUBLISHABLE_KEY,
        "content-type": "application/json",
      },
      body: JSON.stringify({ p_origin: origin, p_path: path }),
    });
    if (!response.ok) return false;
    return (await response.json()) === true;
  } catch {
    return false;
  }
}
function builtInAppOriginAllowed(origin: string): boolean {
  return origin === APP_ORIGIN ||
    origin === R18_RENDER_APP_ORIGIN ||
    origin === R18_LEGACY_APP_ORIGIN ||
    origin === R18_GITHUB_PAGES_APP_ORIGIN;
}
async function originAllowed(req: Request): Promise<boolean> {
  const origin = req.headers.get("origin");
  if (!origin || builtInAppOriginAllowed(origin)) return true;
  return await registeredSchoolOriginAllowed(origin, null);
}
function normalizeUsername(value: unknown): string {
  return String(value ?? "")
    .normalize("NFC")
    .trim()
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("und");
}
function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function randomToken(bytes = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}
async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return base64url(new Uint8Array(digest));
}
function constantTimeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  let diff = left.length ^ right.length;
  const size = Math.max(left.length, right.length);
  for (let i = 0; i < size; i++) diff |= (left[i] || 0) ^ (right[i] || 0);
  return diff === 0;
}
async function cleanAppRedirect(value: string, expectedOrigin: string | null = null): Promise<string | null> {
  try {
    const url = new URL(value);
    // The shared Render app is intentionally suspended. Never use it as an
    // authentication return destination, even if it remains a known legacy origin.
    if (url.origin === R18_RENDER_APP_ORIGIN) return null;
    if (url.username || url.password || url.hash || url.protocol !== "https:" || url.pathname.includes("..")) return null;
    if (expectedOrigin && expectedOrigin !== url.origin) return null;
    const allowed = builtInAppOriginAllowed(url.origin) || await registeredSchoolOriginAllowed(url.origin, url.pathname);
    if (!allowed) return null;
    const safe = new URL(url.origin + url.pathname);
    copyR18TenantContext(url, safe);
    return safe.href;
  } catch {
    return null;
  }
}
function copyR18TenantContext(source: URL, target: URL) {
  if (source.searchParams.get("r18_auth_return") !== "1") return;
  const tenantId = source.searchParams.get("r18_tenant_id") || "";
  const tenantKey = source.searchParams.get("r18_tenant_key") || "";
  const tenantName = source.searchParams.get("r18_tenant_name") || "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenantId) ||
      !/^[a-z0-9][a-z0-9-]{2,62}$/.test(tenantKey) ||
      tenantName.length < 2 || tenantName.length > 120) return;
  target.searchParams.set("r18_auth_return", "1");
  target.searchParams.set("r18_tenant_id", tenantId);
  target.searchParams.set("r18_tenant_key", tenantKey);
  target.searchParams.set("r18_tenant_name", tenantName);
  for (const key of ["r18_principal_name", "r18_academic_year"]) {
    const value = source.searchParams.get(key) || "";
    if (value.length > 120) continue;
    target.searchParams.set(key, value);
  }
  if (source.searchParams.get("r18_login_page") === "school-link-v2") {
    target.searchParams.set("r18_login_page", "school-link-v2");
  }
}
async function getConfig(): Promise<Json | null> {
  const result = await admin.rpc("r18_auth_config_get");
  if (result.error) throw new Error("auth_configuration_unavailable");
  return result.data && typeof result.data === "object" ? result.data as Json : null;
}
async function saveConfig(config: Json): Promise<void> {
  const result = await admin.rpc("r18_auth_config_save", { p_config: config });
  if (result.error || result.data !== true) throw new Error("auth_configuration_save_failed");
}
async function createProvider(config: Json): Promise<void> {
  const response = await fetch(SUPABASE_URL + "/auth/v1/admin/custom-providers", {
    method: "POST",
    headers: {
      apikey: SERVICE_ROLE_KEY,
      authorization: "Bearer " + SERVICE_ROLE_KEY,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      provider_type: "oidc",
      identifier: PROVIDER_ID,
      name: PROVIDER_NAME,
      client_id: config.client_id,
      client_secret: config.client_secret,
      issuer: config.issuer,
      scopes: ["openid", "profile"],
      email_optional: true,
      pkce_enabled: true,
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error("custom_oidc_provider_setup_failed:" + response.status + ":" + detail.slice(0, 300));
  }
}
async function bootstrap(): Promise<Json> {
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) throw new Error("server_configuration_missing");
  let config = await getConfig();
  if (!config) {
    const pair = await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    );
    const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey) as JsonWebKey & { kid?: string };
    const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey) as JsonWebKey & { kid?: string };
    const kid = randomToken(12);
    privateJwk.kid = kid;
    publicJwk.kid = kid;
    config = {
      id: true,
      issuer: SUPABASE_URL + "/functions/v1/r18-username-auth",
      client_id: "r18-" + randomToken(12),
      client_secret: randomToken(48),
      signing_private_jwk: privateJwk,
      signing_public_jwk: publicJwk,
      provider_registered: false,
    };
    await saveConfig(config);
    config = await getConfig();
    if (!config) throw new Error("auth_configuration_unavailable");
  }
  if (config.provider_registered !== true) {
    await createProvider(config);
    config = { ...config, provider_registered: true };
    await saveConfig(config);
  }
  return { ready: true, provider: PROVIDER_ID, issuer: config.issuer };
}
function discovery(issuer: string) {
  return {
    issuer,
    authorization_endpoint: issuer + "/authorize",
    token_endpoint: issuer + "/token",
    userinfo_endpoint: issuer + "/userinfo",
    jwks_uri: issuer + "/.well-known/jwks.json",
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code"],
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: ["RS256"],
    token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: ["openid", "profile"],
    claims_supported: ["iss", "sub", "aud", "exp", "iat", "nonce", "auth_time", "name", "preferred_username"],
  };
}
function publicJwk(jwk: Json): Json {
  return { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", use: "sig", kid: jwk.kid };
}
async function signIdToken(config: Json, account: Account, nonce: string, clientId: string): Promise<string> {
  const privateJwk = config.signing_private_jwk as JsonWebKey & { kid?: string };
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT", kid: privateJwk.kid };
  const claims = {
    iss: config.issuer,
    sub: account.account_id,
    aud: clientId,
    iat: now,
    exp: now + 300,
    auth_time: now,
    ...(nonce ? { nonce } : {}),
    name: account.full_name,
    preferred_username: account.username,
    r18_account_id: account.account_id,
    tenant_id: account.tenant_id,
    tenant_key: account.tenant_key,
    role: account.role,
    class_ids: account.class_ids || [],
    legacy_user_id: account.legacy_user_id,
  };
  const enc = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));
  const signingInput = enc(header) + "." + enc(claims);
  const key = await crypto.subtle.importKey(
    "jwk", privateJwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"],
  );
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(signingInput));
  return signingInput + "." + base64url(new Uint8Array(signature));
}
async function accountLookup(tenantKey: string, username: string): Promise<Account | null> {
  const result = await admin.rpc("r18_auth_account_lookup", {
    p_tenant_key: tenantKey,
    p_username: normalizeUsername(username),
  });
  if (result.error) throw new Error("account_lookup_failed");
  return result.data && typeof result.data === "object" ? result.data as Account : null;
}
async function accountGet(accountId: string): Promise<Account | null> {
  const result = await admin.rpc("r18_auth_account_get", { p_account_id: accountId });
  if (result.error) throw new Error("account_lookup_failed");
  return result.data && typeof result.data === "object" ? result.data as Account : null;
}
async function rateLimit(bucket: string, maxAttempts = 8): Promise<boolean> {
  const result = await admin.rpc("r18_auth_rate_limit", {
    p_bucket_hash: await sha256(bucket),
    p_max_attempts: maxAttempts,
    p_window_seconds: 900,
    p_block_seconds: 900,
  });
  if (result.error) throw new Error("rate_limit_unavailable");
  return result.data === true;
}
async function rateLimitBlocked(bucket: string): Promise<boolean> {
  const result = await admin.rpc("r18_auth_rate_limit_check", {
    p_bucket_hash: await sha256(bucket),
    p_window_seconds: 900,
  });
  if (result.error) throw new Error("rate_limit_unavailable");
  return result.data !== true;
}
async function clearRateLimit(bucket: string): Promise<void> {
  const result = await admin.rpc("r18_auth_rate_limit_clear", {
    p_bucket_hash: await sha256(bucket),
  });
  if (result.error || result.data !== true) throw new Error("rate_limit_clear_unavailable");
}
async function recordFailedLogin(ip: string, tenantKey: string, username: string): Promise<void> {
  await Promise.all([
    rateLimit("ip:" + ip, 30),
    rateLimit("account:" + tenantKey + ":" + username, 8),
  ]);
}
async function clearLoginRateLimits(tenantKey: string, username: string): Promise<void> {
  // A successful login clears only this account's failed-password history.
  // IP failures remain counted across accounts within the active window.
  await clearRateLimit("account:" + tenantKey + ":" + username);
}
async function hashPassword(password: string): Promise<string> {
  return await argon2id({
    password,
    salt: crypto.getRandomValues(new Uint8Array(16)),
    ...ARGON_PROFILE,
    outputType: "encoded",
  });
}
async function verifyPassword(password: string, encodedHash: string): Promise<boolean> {
  try {
    return await argon2Verify({ password, hash: encodedHash });
  } catch {
    return false;
  }
}
async function handleBootstrap(req: Request) {
  if (!await originAllowed(req)) return json(403, { error: "origin_not_allowed" }, true, req.headers.get("origin") || APP_ORIGIN);
  try {
    const config = await getConfig();
    if (!config || config.provider_registered !== true) {
      return json(503, { error: "authentication_provider_not_configured" }, true, req.headers.get("origin") || APP_ORIGIN);
    }
    return json(200, {
      ready: true,
      provider: PROVIDER_ID,
      issuer: String(config.issuer || "")
    }, req.headers.has("origin"), req.headers.get("origin") || APP_ORIGIN);
  } catch {
    return json(503, { error: "authentication_setup_unavailable" }, true, req.headers.get("origin") || APP_ORIGIN);
  }
}

function sameOriginProviderPost(req: Request): boolean {
  const origin = req.headers.get("origin");
  const fetchSite = req.headers.get("sec-fetch-site");
  return !!origin && origin === new URL(req.url).origin && (!fetchSite || fetchSite === "same-origin");
}
function loginFormRedirect(appBase: string, flowId: string, tenantKey: string, role: string, username: string, message = ""): Response {
  const returnBase = new URL(appBase);
  const directSchoolEntry = returnBase.searchParams.get("r18_login_page") === "school-link-v2";
  const page = directSchoolEntry
    ? new URL(returnBase.origin + returnBase.pathname)
    : new URL("r18-fast-entry.html", appBase);
  copyR18TenantContext(returnBase, page);
  page.searchParams.set("v", "r18-fast-entry-20261214-1");
  page.searchParams.set("flow_id", flowId);
  page.searchParams.set("tenant_key", tenantKey);
  page.searchParams.set("role", role);
  page.searchParams.set("app_redirect", appBase);
  if (username) page.searchParams.set("login_hint", username);
  if (message) page.searchParams.set("error", message);
  return Response.redirect(page.href, 303);
}
async function handleAuthorize(req: Request) {
  const url = new URL(req.url);
  const config = await getConfig();
  if (!config || config.provider_registered !== true) return json(503, { error: "provider_not_ready" });
  const clientId = url.searchParams.get("client_id") || "";
  const redirectUri = url.searchParams.get("redirect_uri") || "";
  const responseType = url.searchParams.get("response_type") || "";
  const scope = url.searchParams.get("scope") || "";
  const state = url.searchParams.get("state") || "";
  const nonce = url.searchParams.get("nonce") || "";
  const challenge = url.searchParams.get("code_challenge") || "";
  const challengeMethod = url.searchParams.get("code_challenge_method") || "";
  const tenantKey = (url.searchParams.get("tenant_key") || "").trim().toLowerCase();
  const expectedRole = url.searchParams.get("expected_role") || "";
  const loginHint = normalizeUsername(url.searchParams.get("login_hint") || "");
  if (clientId !== config.client_id || responseType !== "code" ||
      redirectUri !== SUPABASE_URL + "/auth/v1/callback" ||
      !scope.split(/\s+/).includes("openid") ||
      state.length < 16 || (nonce.length > 0 && nonce.length < 16) ||
      !/^[A-Za-z0-9_-]{43,128}$/.test(challenge) ||
      challengeMethod !== "S256" ||
      !/^[a-z0-9][a-z0-9-]{2,62}$/.test(tenantKey) ||
      !["admin", "teacher"].includes(expectedRole)) {
    return json(400, { error: "invalid_authorization_request" });
  }
  // Supabase may preserve the explicit tenant return URL as app_redirect while redirect_to is generic.
  // Prefer the tenant-bound value, then retain redirect_to as a compatibility fallback.
  const requestedAppRedirect = url.searchParams.get("app_redirect") || url.searchParams.get("redirect_to") || APP_ORIGIN;
  const appRedirect = await cleanAppRedirect(requestedAppRedirect);
  if (!appRedirect) return json(400, { error: "redirect_origin_not_allowed" });
  const returnUrl = new URL(appRedirect);
  const returnTenantId = returnUrl.searchParams.get("r18_tenant_id") || "";
  const returnTenantKey = returnUrl.searchParams.get("r18_tenant_key") || "";
  if (returnUrl.searchParams.get("r18_auth_return") !== "1" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(returnTenantId) ||
      returnTenantKey !== tenantKey) {
    return json(400, { error: "tenant_return_context_required" });
  }
  const flowId = randomToken(32);
  const requestData = {
    client_id: clientId,
    redirect_uri: redirectUri,
    state,
    nonce,
    code_challenge: challenge,
    tenant_key: tenantKey,
    tenant_id: returnTenantId,
    app_redirect: appRedirect,
    expected_role: expectedRole,
    login_hint: loginHint,
  };
  const stored = await admin.rpc("r18_auth_flow_store", {
    p_flow_hash: await sha256(flowId),
    p_request_data: requestData,
    p_expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
  });
  if (stored.error || stored.data !== true) return json(503, { error: "authorization_flow_unavailable" });
  return loginFormRedirect(appRedirect, flowId, tenantKey, expectedRole, loginHint);
}
async function handleLogin(req: Request) {
  const requestOrigin = req.headers.get("origin") || "";
  const providerPost = sameOriginProviderPost(req);
  const expectedRedirectOrigin = requestOrigin && requestOrigin !== "null" && !providerPost
    ? requestOrigin
    : null;
  const length = Number(req.headers.get("content-length") || "0");
  if (length > 8192) return new Response("Request too large", { status: 413, headers: HEADERS });
  if (!(req.headers.get("content-type") || "").toLowerCase().includes("application/x-www-form-urlencoded")) {
    return new Response("Unsupported request", { status: 415, headers: HEADERS });
  }
  const form = new URLSearchParams(await req.text());
  const flowId = String(form.get("flow_id") || "");
  const tenantKey = String(form.get("tenant_key") || "").trim().toLowerCase();
  const username = normalizeUsername(form.get("username"));
  const password = String(form.get("password") || "");
  const role = String(form.get("role") || "");
  const submittedRedirect = String(form.get("r18_app_redirect") || "");
  const safeAppRedirect = await cleanAppRedirect(submittedRedirect, expectedRedirectOrigin);
  if (!safeAppRedirect) return new Response("Invalid school return context", { status: 400, headers: HEADERS });
  const returnBase = new URL(safeAppRedirect);
  const returnTenantId = returnBase.searchParams.get("r18_tenant_id") || "";
  const returnTenantKey = returnBase.searchParams.get("r18_tenant_key") || "";
  if (returnBase.searchParams.get("r18_auth_return") !== "1" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(returnTenantId) ||
      returnTenantKey !== tenantKey) {
    return new Response("School return context does not match login tenant", { status: 400, headers: HEADERS });
  }
  const retry = (_status: number, message: string) => loginFormRedirect(returnBase.href, flowId, tenantKey, role, username, message);
  const restart = (message: string) => loginFormRedirect(returnBase.href, "", tenantKey, role, username, message);
  if (flowId.length < 40 || !/^[a-z0-9][a-z0-9-]{2,62}$/.test(tenantKey) ||
      username.length < 2 || username.length > 80 ||
      password.length < 1 || password.length > 1024 || !["admin", "teacher"].includes(role)) {
    return restart("درخواست ورود معتبر نیست. از صفحه مدرسه دوباره وارد شوید.");
  }
  const forwarded = req.headers.get("x-forwarded-for") || "";
  const ip = forwarded.split(",")[0].trim() || "unknown";
  const accountBucket = "account:" + tenantKey + ":" + username;
  const ipBucket = "ip:" + ip;
  const [ipBlocked, accountBlocked] = await Promise.all([
    rateLimitBlocked(ipBucket),
    rateLimitBlocked(accountBucket),
  ]);
  if (ipBlocked || accountBlocked) {
    return retry(429, "تعداد تلاش‌ها بیش از حد مجاز است. کمی بعد دوباره تلاش کنید.");
  }
  const account = await accountLookup(tenantKey, username);
  if (!account || account.tenant_key !== tenantKey ||
      account.tenant_status !== "active" || account.status !== "active" || account.role !== role) {
    await recordFailedLogin(ip, tenantKey, username);
    return retry(401, "نام کاربری یا رمز عبور اشتباه است.");
  }
  let verified = false;
  if (account.password_hash) {
    verified = await verifyPassword(password, account.password_hash);
  } else if (typeof account.legacy_password === "string" && account.legacy_password.length > 0) {
    verified = constantTimeEqual(password, account.legacy_password);
    if (verified) {
      const upgradedHash = await hashPassword(password);
      const upgraded = await admin.rpc("r18_auth_password_upgrade", {
        p_account_id: account.account_id,
        p_password_hash: upgradedHash,
      });
      if (upgraded.error || upgraded.data !== true) return retry(503, "ورود موقتاً در دسترس نیست. دوباره تلاش کنید.");
    }
  }
  if (!verified) {
    await recordFailedLogin(ip, tenantKey, username);
    return retry(401, "نام کاربری یا رمز عبور اشتباه است.");
  }
  await clearLoginRateLimits(tenantKey, username);
  const [flowResult, config] = await Promise.all([
    admin.rpc("r18_auth_flow_take", { p_flow_hash: await sha256(flowId) }),
    getConfig(),
  ]);
  const flow = flowResult.data as Json | null;
  if (flowResult.error || !flow || !config || config.provider_registered !== true ||
      flow.tenant_key !== tenantKey || flow.tenant_id !== returnTenantId ||
      flow.app_redirect !== safeAppRedirect || flow.expected_role !== role ||
      flow.client_id !== config.client_id ||
      flow.redirect_uri !== SUPABASE_URL + "/auth/v1/callback" ||
      typeof flow.state !== "string" || flow.state.length < 16 ||
      typeof flow.nonce !== "string" || (flow.nonce.length > 0 && flow.nonce.length < 16) ||
      typeof flow.code_challenge !== "string" || !/^[A-Za-z0-9_-]{43,128}$/.test(flow.code_challenge)) {
    return restart("درخواست ورود منقضی شده است. از صفحه مدرسه دوباره وارد شوید.");
  }
  const code = randomToken(32);
  const requestData = {
    client_id: flow.client_id,
    redirect_uri: flow.redirect_uri,
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: flow.code_challenge,
  };
  const codeStored = await admin.rpc("r18_auth_code_store", {
    p_code_hash: await sha256(code),
    p_account_id: account.account_id,
    p_request_data: requestData,
    p_expires_at: new Date(Date.now() + 90_000).toISOString(),
  });
  if (codeStored.error || codeStored.data !== true) return restart("صدور کد ورود ناموفق بود. از صفحه مدرسه دوباره وارد شوید.");
  const callback = new URL(String(flow.redirect_uri));
  callback.searchParams.set("code", code);
  callback.searchParams.set("state", String(flow.state));
  return Response.redirect(callback.href, 303);
}

async function handleResolveSchoolLink(req: Request) {
  const url = new URL(req.url);
  const token = String(url.searchParams.get("token") || "");
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(token)) {
    return json(400, { error: "invalid_school_link" });
  }
  let response: Response;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6500);
  try {
    response = await fetch(CONTROL_PLANE_URL + "/rest/v1/rpc/resolve_school_link", {
      method: "POST",
      cache: "no-store",
      signal: controller.signal,
      headers: {
        apikey: CONTROL_PLANE_PUBLISHABLE_KEY,
        authorization: "Bearer " + CONTROL_PLANE_PUBLISHABLE_KEY,
        "content-type": "application/json",
      },
      body: JSON.stringify({ p_token: token }),
    });
  } catch {
    return json(503, { error: "school_link_check_unavailable" });
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) return json(401, { error: "invalid_school_link" });
  const school = await response.json().catch(() => null) as Json | null;
  const tenantId = String(school?.tenant_id || "");
  const tenantKey = String(school?.tenant_key || "").trim().toLowerCase();
  const tenantName = String(school?.display_name || school?.tenant_name || "");
  const appBasePath = String(school?.app_base_path || "/").trim();
  let appOrigin = "";
  try { appOrigin = new URL(String(school?.app_origin || "")).origin; } catch { /* invalid origin */ }
  const baseSegments = appBasePath.split("/").filter(Boolean);
  const validAppBasePath = /^\/(?:[A-Za-z0-9._-]+\/)?$/.test(appBasePath) &&
    baseSegments.every((segment) => segment !== "." && segment !== "..");
  const pagesPathMatches = appOrigin !== R18_GITHUB_PAGES_APP_ORIGIN ||
    appBasePath === R18_GITHUB_PAGES_BASE_PATH;
  if (!school ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenantId) ||
      !/^[a-z0-9][a-z0-9-]{2,62}$/.test(tenantKey) ||
      tenantName.length < 2 || tenantName.length > 120 ||
      !validAppBasePath || !pagesPathMatches ||
      !(builtInAppOriginAllowed(appOrigin) || await registeredSchoolOriginAllowed(appOrigin, appBasePath))) {
    return json(403, { error: "school_link_context_invalid" });
  }
  const target = new URL(appBasePath + "index.html", appOrigin + "/");
  target.searchParams.set("r18_tenant_context", "1");
  target.searchParams.set("r18_tenant_id", tenantId);
  target.searchParams.set("r18_tenant_key", tenantKey);
  target.searchParams.set("r18_tenant_name", tenantName);
  target.searchParams.set("r18_principal_name", String(school?.principal_name || "مدیر مدرسه").slice(0, 120));
  target.searchParams.set("r18_academic_year", String(school?.academic_year || "").slice(0, 20));
  target.searchParams.set("r18_school_link_token", token);
  return new Response(null, {
    status: 302,
    headers: { ...HEADERS, location: target.href },
  });
}

async function handleDirectLogin(req: Request) {
  const requestOrigin = req.headers.get("origin") || "";
  const origin = requestOrigin && requestOrigin !== "null" ? requestOrigin : APP_ORIGIN;
  const corsOrigin = requestOrigin === "null" ? "null" : origin;
  if (requestOrigin !== "null" && !await originAllowed(req)) {
    return json(403, { error: "origin_not_allowed" }, true, corsOrigin);
  }
  const length = Number(req.headers.get("content-length") || "0");
  if (length > 8192) return json(413, { error: "request_too_large" }, true, corsOrigin);
  let body: Json;
  try { body = await req.json(); } catch { return json(400, { error: "invalid_request" }, true, corsOrigin); }
  const linkToken = String(body.school_link_token || "");
  const username = normalizeUsername(body.username);
  const password = String(body.password || "");
  const role = String(body.role || "");
  if ((linkToken && !/^[A-Za-z0-9_-]{43,128}$/.test(linkToken)) ||
      username.length < 2 || username.length > 80 ||
      password.length < 1 || password.length > 1024 ||
      !["admin", "teacher"].includes(role)) {
    return json(400, { error: "invalid_login_request" }, true, corsOrigin);
  }

  let school: Json = {};
  let tenantId = String(body.tenant_id || "");
  let tenantKey = String(body.tenant_key || "").trim().toLowerCase();
  if (linkToken) {
    const linkController = new AbortController();
    const linkTimeout = setTimeout(() => linkController.abort(), 6500);
    let linkResponse: Response;
    try {
      linkResponse = await fetch(CONTROL_PLANE_URL + "/rest/v1/rpc/resolve_school_link", {
        method: "POST",
        cache: "no-store",
        signal: linkController.signal,
        headers: {
          apikey: CONTROL_PLANE_PUBLISHABLE_KEY,
          authorization: "Bearer " + CONTROL_PLANE_PUBLISHABLE_KEY,
          "content-type": "application/json",
        },
        body: JSON.stringify({ p_token: linkToken }),
      });
    } catch {
      return json(503, { error: "school_link_check_unavailable" }, true, corsOrigin);
    } finally {
      clearTimeout(linkTimeout);
    }
    if (!linkResponse.ok) return json(401, { error: "invalid_school_link" }, true, corsOrigin);
    const resolved = await linkResponse.json().catch(() => null) as Json | null;
    if (!resolved) return json(401, { error: "invalid_school_link" }, true, corsOrigin);
    school = resolved;
    tenantId = String(school.tenant_id || "");
    tenantKey = String(school.tenant_key || "").trim().toLowerCase();
    let registeredOrigin = "";
    try { registeredOrigin = new URL(String(school.app_origin || "")).origin; } catch { /* invalid registered origin */ }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenantId) ||
        !/^[a-z0-9][a-z0-9-]{2,62}$/.test(tenantKey) ||
        !registeredOrigin || registeredOrigin !== origin) {
      return json(403, { error: "school_link_context_invalid" }, true, corsOrigin);
    }
  } else {
    // Subsequent sign-ins use the tenant context already embedded in this
    // school's app configuration. This keeps every login on one Auth identity.
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenantId) ||
        !/^[a-z0-9][a-z0-9-]{2,62}$/.test(tenantKey)) {
      return json(400, { error: "school_context_required" }, true, corsOrigin);
    }
  }

  const forwarded = req.headers.get("x-forwarded-for") || "";
  const ip = forwarded.split(",")[0].trim() || "unknown";
  const accountBucket = "account:" + tenantKey + ":" + username;
  const ipBucket = "ip:" + ip;
  const [ipBlocked, accountBlocked] = await Promise.all([
    rateLimitBlocked(ipBucket),
    rateLimitBlocked(accountBucket),
  ]);
  if (ipBlocked || accountBlocked) {
    return json(429, { error: "rate_limit_exceeded" }, true, corsOrigin);
  }
  const account = await accountLookup(tenantKey, username);
  if (!account || account.tenant_id !== tenantId || account.tenant_key !== tenantKey ||
      account.tenant_status !== "active" || account.status !== "active" || account.role !== role) {
    await recordFailedLogin(ip, tenantKey, username);
    return json(401, { error: "invalid_credentials" }, true, corsOrigin);
  }
  let verified = false;
  if (account.password_hash) {
    verified = await verifyPassword(password, account.password_hash);
  } else if (typeof account.legacy_password === "string" && account.legacy_password.length > 0) {
    verified = constantTimeEqual(password, account.legacy_password);
    if (verified) {
      const upgradedHash = await hashPassword(password);
      const upgraded = await admin.rpc("r18_auth_password_upgrade", {
        p_account_id: account.account_id,
        p_password_hash: upgradedHash,
      });
      if (upgraded.error || upgraded.data !== true) {
        return json(503, { error: "login_temporarily_unavailable" }, true, corsOrigin);
      }
    }
  }
  if (!verified) {
    await recordFailedLogin(ip, tenantKey, username);
    return json(401, { error: "invalid_credentials" }, true, corsOrigin);
  }
  await clearLoginRateLimits(tenantKey, username);

  const syntheticEmail = "r18-" + account.account_id + "@login.dastyar.invalid";
  let user: { id: string; email?: string | null; app_metadata?: Json } | null = null;
  let createdUser = false;
  if (account.auth_user_id) {
    const found = await admin.auth.admin.getUserById(account.auth_user_id);
    if (found.error || !found.data.user) {
      return json(503, { error: "login_identity_unavailable" }, true, corsOrigin);
    }
    user = found.data.user;
  } else {
    const created = await admin.auth.admin.createUser({
      email: syntheticEmail,
      email_confirm: true,
      password: randomToken(48),
      app_metadata: {},
    });
    if (created.error || !created.data.user) {
      console.error("r18_direct_login_user_create_failed", { message: created.error?.message || "" });
      return json(503, { error: "login_identity_create_failed" }, true, corsOrigin);
    }
    user = created.data.user;
    createdUser = true;
  }

  const nextMetadata = {
    ...(user.app_metadata && typeof user.app_metadata === "object" ? user.app_metadata : {}),
    tenant_id: account.tenant_id,
    tenant_key: account.tenant_key,
    role: account.role,
    username: account.username,
    full_name: account.full_name,
    class_ids: account.class_ids || [],
    legacy_user_id: account.legacy_user_id,
    r18_account_id: account.account_id,
    provider: "custom",
  };
  const loginEmail = String(user.email || syntheticEmail).trim().toLowerCase();
  const updated = await admin.auth.admin.updateUserById(user.id, {
    email: loginEmail,
    email_confirm: true,
    app_metadata: nextMetadata,
  });
  if (updated.error) {
    if (createdUser) await admin.auth.admin.deleteUser(user.id).catch(() => undefined);
    console.error("r18_direct_login_metadata_update_failed", { code: updated.error.code || "" });
    return json(503, { error: "login_identity_update_failed" }, true, corsOrigin);
  }

  const linked = await admin.rpc("r18_auth_identity_attach", {
    p_account_id: account.account_id,
    p_auth_user_id: user.id,
  });
  if (linked.error || !linked.data || typeof linked.data !== "object") {
    if (createdUser) await admin.auth.admin.deleteUser(user.id).catch(() => undefined);
    return json(503, { error: "login_identity_link_failed" }, true, corsOrigin);
  }

  const generated = await admin.auth.admin.generateLink({ type: "magiclink", email: loginEmail });
  const tokenHash = generated.data?.properties?.hashed_token || "";
  if (generated.error || typeof tokenHash !== "string" || tokenHash.length < 20) {
    console.error("r18_direct_login_session_issue_failed", { message: generated.error?.message || "" });
    return json(503, { error: "login_session_issue_failed" }, true, corsOrigin);
  }
  return json(200, {
    ok: true,
    token_hash: tokenHash,
    token_type: "magiclink",
    tenant_id: account.tenant_id,
    tenant_key: account.tenant_key,
    tenant_name: String(school.display_name || ""),
    principal_name: String(school.principal_name || ""),
    academic_year: String(school.academic_year || ""),
    role: account.role,
  }, true, corsOrigin);
}

function parseBasicAuthorization(value: string): { clientId: string; clientSecret: string } | null {
  if (!value.toLowerCase().startsWith("basic ")) return null;
  try {
    const decoded = atob(value.slice(6).trim());
    const separator = decoded.indexOf(":");
    if (separator < 1) return null;
    return { clientId: decoded.slice(0, separator), clientSecret: decoded.slice(separator + 1) };
  } catch {
    return null;
  }
}

async function handleAttachIdentity(req: Request) {
  const origin = req.headers.get("origin") || APP_ORIGIN;
  const authorization = req.headers.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) return json(401, { error: "authentication_required" }, true, origin);
  const verified = await admin.auth.getUser(match[1]);
  if (verified.error || !verified.data.user) return json(401, { error: "authentication_required" }, true, origin);
  let body: Json;
  try { body = await req.json(); } catch { return json(400, { error: "invalid_request" }, true, origin); }
  const expectedTenantId = String(body.tenant_id || "");
  const expectedTenantKey = String(body.tenant_key || "").trim().toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(expectedTenantId) ||
      !/^[a-z0-9][a-z0-9-]{2,62}$/.test(expectedTenantKey)) {
    return json(400, { error: "tenant_context_required" }, true, origin);
  }
  const user = verified.data.user;
  const identities = Array.isArray(user.identities) ? user.identities : [];
  const identity = identities.find((item) => {
    const data = item.identity_data as Json | null;
    return !!data && typeof data.sub === "string" &&
      (item.provider === "custom" || item.provider === PROVIDER_ID || data.r18_account_id === data.sub);
  });
  if (!identity || !identity.identity_data || typeof identity.identity_data.sub !== "string") {
    return json(403, { error: "r18_custom_identity_required" }, true, origin);
  }
  const accountId = String(identity.identity_data.sub);
  const account = await accountGet(accountId);
  if (!account || account.status !== "active" || account.tenant_status !== "active" ||
      !["admin", "teacher"].includes(String(account.role || "")) ||
      (account.auth_user_id && account.auth_user_id !== user.id) ||
      identity.identity_data.preferred_username !== account.username) {
    return json(403, { error: "active_school_account_required" }, true, origin);
  }
  if (account.tenant_id !== expectedTenantId || account.tenant_key !== expectedTenantKey) {
    return json(403, { error: "tenant_context_mismatch" }, true, origin);
  }
  const previousMetadata = user.app_metadata && typeof user.app_metadata === "object" ? user.app_metadata : {};
  const nextMetadata = {
    ...previousMetadata,
    tenant_id: account.tenant_id,
    tenant_key: account.tenant_key,
    role: account.role,
    username: account.username,
    full_name: account.full_name,
    class_ids: account.class_ids || [],
    legacy_user_id: account.legacy_user_id,
    r18_account_id: account.account_id,
    provider: "custom",
  };
  const updated = await admin.auth.admin.updateUserById(user.id, { app_metadata: nextMetadata });
  if (updated.error) return json(503, { error: "identity_metadata_update_failed" }, true, origin);
  const linked = await admin.rpc("r18_auth_identity_attach", {
    p_account_id: account.account_id,
    p_auth_user_id: user.id,
  });
  if (linked.error || !linked.data || typeof linked.data !== "object") {
    await admin.auth.admin.updateUserById(user.id, { app_metadata: previousMetadata }).catch(() => undefined);
    return json(503, { error: "identity_membership_link_failed" }, true, origin);
  }
  return json(200, { ok: true, account_id: account.account_id, tenant_id: account.tenant_id, tenant_key: account.tenant_key }, true, origin);
}
async function handleToken(req: Request) {
  const config = await getConfig();
  if (!config || config.provider_registered !== true) return json(503, { error: "provider_not_ready" });
  const contentType = req.headers.get("content-type") || "";
  if (!contentType.includes("application/x-www-form-urlencoded")) return json(415, { error: "form_urlencoded_required" });
  const form = new URLSearchParams(await req.text());
  const basic = parseBasicAuthorization(req.headers.get("authorization") || "");
  const clientId = basic?.clientId || form.get("client_id") || "";
  const clientSecret = basic?.clientSecret || form.get("client_secret") || "";
  const code = form.get("code") || "";
  const redirectUri = form.get("redirect_uri") || "";
  const verifier = form.get("code_verifier") || "";
  if (clientId !== config.client_id || !constantTimeEqual(clientSecret, String(config.client_secret || ""))) {
    return json(401, { error: "invalid_client" });
  }
  if (form.get("grant_type") !== "authorization_code" || code.length < 40 ||
      redirectUri !== SUPABASE_URL + "/auth/v1/callback" ||
      verifier.length < 43 || verifier.length > 128) {
    return json(400, { error: "invalid_grant" });
  }
  const consumed = await admin.rpc("r18_auth_code_take", { p_code_hash: await sha256(code) });
  if (consumed.error || !consumed.data) return json(400, { error: "invalid_grant" });
  const stored = consumed.data as Json;
  const requestData = stored.request_data as Json;
  if (requestData.client_id !== clientId || requestData.redirect_uri !== redirectUri) return json(400, { error: "invalid_grant" });
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  if (!constantTimeEqual(challenge, String(requestData.code_challenge || ""))) return json(400, { error: "invalid_grant" });
  const account = await accountGet(String(stored.account_id || ""));
  if (!account || account.status !== "active" || account.tenant_status !== "active") return json(400, { error: "invalid_grant" });
  const accessToken = randomToken(32);
  const expiresIn = 3600;
  const savedToken = await admin.rpc("r18_auth_token_store", {
    p_token_hash: await sha256(accessToken),
    p_account_id: account.account_id,
    p_expires_at: new Date(Date.now() + expiresIn * 1000).toISOString(),
  });
  if (savedToken.error || savedToken.data !== true) return json(503, { error: "token_issue_unavailable" }, false);
  const idToken = await signIdToken(config, account, String(requestData.nonce || ""), clientId);
  return json(200, {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: expiresIn,
    id_token: idToken,
    scope: "openid profile",
  });
}
async function handleUserInfo(req: Request) {
  const authorization = req.headers.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) return json(401, { error: "invalid_token" });
  const result = await admin.rpc("r18_auth_token_lookup", { p_token_hash: await sha256(match[1]) });
  if (result.error || !result.data) return json(401, { error: "invalid_token" });
  const account = result.data as Account;
  return json(200, {
    sub: account.account_id,
    name: account.full_name,
    preferred_username: account.username,
    r18_account_id: account.account_id,
    tenant_id: account.tenant_id,
    tenant_key: account.tenant_key,
    role: account.role,
    class_ids: account.class_ids || [],
  });
}

async function handleCreateTeacher(req: Request) {
  const origin = req.headers.get("origin") || APP_ORIGIN;
  const authorization = req.headers.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) return json(401, { error: "authentication_required" }, true, origin);
  const verified = await admin.auth.getUser(match[1]);
  if (verified.error || !verified.data.user) return json(401, { error: "authentication_required" }, true, origin);
  const caller = verified.data.user;
  const metadata = caller.app_metadata || {};
  const callerTenant = String(metadata.tenant_id || "");
  const tenantKey = String(metadata.tenant_key || "");
  const callerAccountId = String(metadata.r18_account_id || "");
  if (String(metadata.role || "") !== "admin" || !callerTenant || !tenantKey || !callerAccountId) {
    return json(403, { error: "manager_access_required" }, true, origin);
  }
  const callerAccount = await accountGet(callerAccountId);
  if (!callerAccount || callerAccount.status !== "active" || callerAccount.tenant_status !== "active" ||
      callerAccount.role !== "admin" || callerAccount.tenant_id !== callerTenant ||
      callerAccount.tenant_key !== tenantKey || callerAccount.auth_user_id !== caller.id) {
    return json(403, { error: "manager_access_required" }, true, origin);
  }
  const contentLength = Number(req.headers.get("content-length") || "0");
  if (contentLength > 16384) return json(413, { error: "request_too_large" }, true, origin);
  let body: Json;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "invalid_request" }, true, origin);
  }
  const username = normalizeUsername(body.username);
  const fullName = String(body.full_name || "").trim();
  const password = String(body.password || "");
  const rawClassIds = Array.isArray(body.class_ids) ? body.class_ids : [];
  const classIds = Array.from(new Set(rawClassIds.map((value) => String(value ?? "").trim()).filter(Boolean)));
  if (username.length < 2 || username.length > 80 || /[\s\u0000-\u001f]/u.test(username) ||
      fullName.length < 2 || fullName.length > 120) {
    return json(400, { error: "invalid_teacher_data" }, true, origin);
  }
  if (password.length < 3 || password.length > 1024) {
    return json(400, { error: "password_policy_violation" }, true, origin);
  }
  if (!classIds.length || classIds.some((id) => id.length > 120)) {
    return json(400, { error: "invalid_class_assignment" }, true, origin);
  }
  if (!await rateLimit("teacher-create:" + callerTenant + ":" + caller.id, 10)) {
    return json(429, { error: "rate_limit_exceeded" }, true, origin);
  }
  const duplicate = await accountLookup(tenantKey, username);
  if (duplicate) return json(409, { error: "username_already_exists" }, true, origin);
  const classes = await admin.from("sa_classes")
    .select("id")
    .eq("tenant_id", callerTenant)
    .in("id", classIds);
  if (classes.error || !Array.isArray(classes.data) || classes.data.length !== classIds.length) {
    return json(400, { error: "invalid_class_assignment" }, true, origin);
  }
  const legacyUserId = crypto.randomUUID();
  const inserted = await admin.from("sa_users").insert({
    tenant_id: callerTenant,
    id: legacyUserId,
    username,
    password: null,
    full_name: fullName,
    role: "teacher",
    class_ids: classIds,
  }).select("id").single();
  if (inserted.error) {
    const code = String((inserted.error as { code?: string }).code || "");
    if (code === "23505") return json(409, { error: "username_already_exists" }, true, origin);
    console.error("r18_teacher_create_insert_failed", { code, message: inserted.error.message });
    return json(503, { error: "teacher_account_create_failed" }, true, origin);
  }
  const rollback = async () => {
    await admin.from("sa_users").delete()
      .eq("tenant_id", callerTenant)
      .eq("id", legacyUserId);
  };
  const account = await accountLookup(tenantKey, username);
  if (!account || account.tenant_id !== callerTenant || account.legacy_user_id !== legacyUserId ||
      account.role !== "teacher" || account.status !== "active") {
    await rollback();
    return json(503, { error: "teacher_account_create_failed" }, true, origin);
  }
  const passwordHash = await hashPassword(password);
  const saved = await admin.rpc("r18_auth_password_set", {
    p_account_id: account.account_id,
    p_password_hash: passwordHash,
  });
  if (saved.error || saved.data !== true) {
    await rollback();
    console.error("r18_teacher_create_password_failed", { code: saved.error?.code || "" });
    return json(503, { error: "teacher_account_create_failed" }, true, origin);
  }
  return json(201, {
    ok: true,
    username: account.username,
    full_name: account.full_name,
    class_ids: account.class_ids || [],
    legacy_user_id: legacyUserId,
    account_id: account.account_id,
  }, true, origin);
}

async function handleUpdateTeacherUsername(req: Request) {
  const origin = req.headers.get("origin") || APP_ORIGIN;
  const match = (req.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i);
  if (!match) return json(401, { error: "authentication_required" }, true, origin);
  const verified = await admin.auth.getUser(match[1]);
  if (verified.error || !verified.data.user) return json(401, { error: "authentication_required" }, true, origin);
  const caller = verified.data.user, meta = caller.app_metadata || {};
  const tenantId = String(meta.tenant_id || ""), tenantKey = String(meta.tenant_key || ""), managerId = String(meta.r18_account_id || "");
  if (String(meta.role || "") !== "admin" || !tenantId || !tenantKey || !managerId) return json(403, { error: "manager_access_required" }, true, origin);
  const manager = await accountGet(managerId);
  if (!manager || manager.role !== "admin" || manager.status !== "active" || manager.tenant_status !== "active" || manager.tenant_id !== tenantId || manager.tenant_key !== tenantKey || manager.auth_user_id !== caller.id) return json(403, { error: "manager_access_required" }, true, origin);
  let body: Json;
  try { body = await req.json(); } catch { return json(400, { error: "invalid_request" }, true, origin); }
  const oldUsername = normalizeUsername(body.old_username), newUsername = normalizeUsername(body.new_username);
  if (oldUsername.length < 2 || newUsername.length < 2 || newUsername.length > 80 || /[\s\u0000-\u001f]/u.test(newUsername)) return json(400, { error: "invalid_teacher_username" }, true, origin);
  if (!await rateLimit("teacher-username:" + tenantId + ":" + caller.id, 12)) return json(429, { error: "rate_limit_exceeded" }, true, origin);
  const target = await accountLookup(tenantKey, oldUsername);
  if (!target || target.tenant_id !== tenantId || target.role !== "teacher" || target.status !== "active" || target.tenant_status !== "active") return json(404, { error: "teacher_account_not_found" }, true, origin);
  if (oldUsername !== newUsername) {
    const duplicate = await accountLookup(tenantKey, newUsername);
    if (duplicate && duplicate.account_id !== target.account_id) return json(409, { error: "username_already_exists" }, true, origin);
    const renamed = await admin.rpc("r18_auth_teacher_username_rename", { p_account_id: target.account_id, p_tenant_id: tenantId, p_new_username: newUsername });
    if (renamed.error) {
      const code = String((renamed.error as { code?: string }).code || "");
      if (code === "23505") return json(409, { error: "username_already_exists" }, true, origin);
      if (code === "P0002") return json(404, { error: "teacher_account_not_found" }, true, origin);
      console.error("r18_teacher_username_update_failed", { code });
      return json(503, { error: "teacher_username_update_failed" }, true, origin);
    }
  }
  const confirmed = await accountLookup(tenantKey, newUsername);
  if (!confirmed || confirmed.account_id !== target.account_id || confirmed.legacy_user_id !== target.legacy_user_id) return json(503, { error: "teacher_username_update_failed" }, true, origin);
  return json(200, { ok: true, username: confirmed.username }, true, origin);
}
async function handleSetPassword(req: Request) {
  if (!await originAllowed(req)) return json(403, { error: "origin_not_allowed" }, true, req.headers.get("origin") || APP_ORIGIN);
  const authorization = req.headers.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) return json(401, { error: "authentication_required" }, true, req.headers.get("origin") || APP_ORIGIN);
  const caller = await admin.auth.getUser(match[1]);
  if (caller.error || !caller.data.user) return json(401, { error: "authentication_required" }, true, req.headers.get("origin") || APP_ORIGIN);
  const metadata = caller.data.user.app_metadata || {};
  const callerRole = String(metadata.role || "");
  const callerTenant = String(metadata.tenant_id || "");
  const callerAccount = String(metadata.r18_account_id || "");
  if (!callerTenant || !callerAccount || !["admin", "manager"].includes(callerRole)) {
    return json(403, { error: "manager_access_required" }, true, req.headers.get("origin") || APP_ORIGIN);
  }
  let body: Json;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "invalid_request" }, true, req.headers.get("origin") || APP_ORIGIN);
  }
  const targetId = String(body.account_id || callerAccount);
  const targetUsername = normalizeUsername(body.username || "");
  const newPassword = String(body.new_password || "");
  if (newPassword.length < 3 || newPassword.length > 1024) return json(400, { error: "password_policy_violation" }, true, req.headers.get("origin") || APP_ORIGIN);
  const target = targetUsername
    ? await accountLookup(String(metadata.tenant_key || ""), targetUsername)
    : await accountGet(targetId);
  if (!target || target.tenant_id !== callerTenant || target.status !== "active" || target.tenant_status !== "active") {
    return json(404, { error: "account_not_found" }, true, req.headers.get("origin") || APP_ORIGIN);
  }
  if (target.account_id !== callerAccount && target.role !== "teacher") {
    return json(403, { error: "only_teacher_passwords_can_be_reset" }, true, req.headers.get("origin") || APP_ORIGIN);
  }
  const hash = await hashPassword(newPassword);
  const saved = await admin.rpc("r18_auth_password_set", {
    p_account_id: target.account_id,
    p_password_hash: hash,
  });
  if (saved.error || saved.data !== true) return json(503, { error: "password_update_failed" }, true, req.headers.get("origin") || APP_ORIGIN);
  return json(200, { ok: true }, true, req.headers.get("origin") || APP_ORIGIN);
}
Deno.serve(async (req: Request) => {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "");
  const requestOrigin = req.headers.get("origin") || "";
  const opaqueLoginFormPost = req.method === "POST" && path.endsWith("/login") &&
    requestOrigin === "null" &&
    (req.headers.get("content-type") || "").toLowerCase().includes("application/x-www-form-urlencoded");
  if (req.method === "OPTIONS") {
    const opaqueDirectLoginPreflight = path.endsWith("/direct-login") && requestOrigin === "null";
    if (!opaqueDirectLoginPreflight && !await originAllowed(req)) return new Response(null, { status: 403, headers: HEADERS });
    return new Response(null, { status: 204, headers: corsHeaders(requestOrigin || APP_ORIGIN) });
  }
  const usernameLoginPost = req.method === "POST" && path.endsWith("/login");
  const opaqueDirectLoginPost = req.method === "POST" && path.endsWith("/direct-login") &&
    requestOrigin === "null" &&
    (req.headers.get("content-type") || "").toLowerCase().includes("application/json");
  // Login validates the submitted app redirect, its request origin, and tenant allow-list together.
  // This avoids a second serial Control Plane lookup while keeping other routes on the common guard.
  if (requestOrigin && !opaqueLoginFormPost && !usernameLoginPost && !opaqueDirectLoginPost && !await originAllowed(req)) {
    let refererOrigin = "";
    try { refererOrigin = new URL(req.headers.get("referer") || "").origin; } catch { /* no valid referer */ }
    console.warn("r18_origin_rejected", {
      method: req.method,
      path,
      origin: requestOrigin,
      referer_origin: refererOrigin,
      sec_fetch_site: req.headers.get("sec-fetch-site") || "",
      sec_fetch_mode: req.headers.get("sec-fetch-mode") || "",
    });
    return json(403, { error: "origin_not_allowed" });
  }
  try {
    if (req.method === "GET" && path.endsWith("/health")) return json(200, { ok: true, service: "r18-username-auth" }, !!requestOrigin, requestOrigin || APP_ORIGIN);
    if ((req.method === "GET" || req.method === "POST") && path.endsWith("/bootstrap")) return await handleBootstrap(req);
    if (req.method === "GET" && path.endsWith("/.well-known/openid-configuration")) {
      const config = await getConfig();
      if (!config) return json(503, { error: "provider_not_ready" });
      return json(200, discovery(String(config.issuer)));
    }
    if (req.method === "GET" && path.endsWith("/.well-known/jwks.json")) {
      const config = await getConfig();
      if (!config) return json(503, { error: "provider_not_ready" });
      return json(200, { keys: [publicJwk(config.signing_public_jwk as Json)] });
    }
    if (req.method === "GET" && path.endsWith("/resolve-link")) return await handleResolveSchoolLink(req);
    if (req.method === "POST" && path.endsWith("/direct-login")) return await handleDirectLogin(req);
    if (req.method === "GET" && path.endsWith("/authorize")) return await handleAuthorize(req);
    if (req.method === "POST" && path.endsWith("/login")) return await handleLogin(req);
    if (req.method === "POST" && path.endsWith("/attach-identity")) return await handleAttachIdentity(req);
    if (req.method === "POST" && path.endsWith("/token")) return await handleToken(req);
    if ((req.method === "GET" || req.method === "POST") && path.endsWith("/userinfo")) return await handleUserInfo(req);
    if (req.method === "POST" && path.endsWith("/create-teacher")) return await handleCreateTeacher(req);
    if (req.method === "POST" && path.endsWith("/update-teacher-username")) return await handleUpdateTeacherUsername(req);
    if (req.method === "POST" && path.endsWith("/set-password")) return await handleSetPassword(req);
    return json(404, { error: "not_found" }, !!requestOrigin, requestOrigin || APP_ORIGIN);
  } catch (error) {
    console.error("r18-username-auth", error);
    return json(500, { error: "authentication_service_error" }, !!requestOrigin, requestOrigin || APP_ORIGIN);
  }
});
