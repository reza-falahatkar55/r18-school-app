const CONTROL_PLANE_URL = "https://drxvglbpcfdyunowhkkw.supabase.co";
const CONTROL_PLANE_PUBLISHABLE_KEY = "sb_publishable_rMAh-Cwf19kld4GYg8PIcQ_MyRC0v_4";
const APP_ORIGIN = "https://reza-falahatkar55.github.io";
const APP_BASE_PATH = "/r18-school-app/";
const APP_BASE_URL = APP_ORIGIN + APP_BASE_PATH;
const CORS_HEADERS = {
  "access-control-allow-origin": APP_ORIGIN,
  "access-control-allow-methods": "GET, HEAD, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "600",
  "vary": "Origin",
};
const PUBLIC_CACHE = "public, max-age=0, s-maxage=300, must-revalidate";

type SchoolManifestContext = {
  tenant_id: string;
  tenant_key: string;
  display_name: string;
  app_origin: string;
  app_base_path: string;
};

function response(status: number, body: string, extra: Record<string, string> = {}) {
  return new Response(body, {
    status,
    headers: {
      ...CORS_HEADERS,
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...extra,
    },
  });
}

function xmlEscape(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&apos;",
  })[char] || char);
}

function schoolNameLines(value: string): string[] {
  const chars = Array.from(value.trim());
  const clipped = chars.length > 34 ? chars.slice(0, 33).join("") + "…" : chars.join("");
  if (Array.from(clipped).length <= 17) return [clipped];
  const parts = Array.from(clipped);
  return [parts.slice(0, 17).join(""), parts.slice(17).join("")];
}

let baseIconDataUrlPromise: Promise<string | null> | null = null;

async function getBaseIconDataUrl(): Promise<string | null> {
  if (!baseIconDataUrlPromise) {
    baseIconDataUrlPromise = (async () => {
      try {
        const image = await fetch(APP_BASE_URL + "icon-192.png", { cache: "force-cache" });
        if (!image.ok) return null;
        const bytes = new Uint8Array(await image.arrayBuffer());
        let binary = "";
        for (let offset = 0; offset < bytes.length; offset += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
        }
        return "data:image/png;base64," + btoa(binary);
      } catch {
        return null;
      }
    })();
  }
  return await baseIconDataUrlPromise;
}

function schoolIconSvg(displayName: string, baseIconDataUrl: string | null): string {
  const lines = schoolNameLines(displayName).map(xmlEscape);
  const text = lines.length === 1
    ? `<text x="256" y="458" text-anchor="middle" direction="rtl" unicode-bidi="plaintext" font-family="Tahoma,Arial,sans-serif" font-size="38" font-weight="700" fill="#ffffff">${lines[0]}</text>`
    : `<text x="256" y="438" text-anchor="middle" direction="rtl" unicode-bidi="plaintext" font-family="Tahoma,Arial,sans-serif" font-size="32" font-weight="700" fill="#ffffff"><tspan x="256" dy="0">${lines[0]}</tspan><tspan x="256" dy="38">${lines[1]}</tspan></text>`;
  const base = baseIconDataUrl
    ? `<image href="${baseIconDataUrl}" x="0" y="0" width="512" height="512" preserveAspectRatio="xMidYMid slice"/>`
    : `<rect width="512" height="512" rx="92" fill="#1565c0"/><path d="M100 174 L236 196 Q256 200 256 222 L256 356 Q244 337 224 333 L100 310 Z M412 174 L276 196 Q256 200 256 222 L256 356 Q268 337 288 333 L412 310 Z" fill="#fff" stroke="#dbeafe" stroke-width="8"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  ${base}
  <rect x="0" y="390" width="512" height="122" fill="#082f63" opacity=".94"/>
  ${text}
</svg>`;
}

function makeManifest(context: SchoolManifestContext, baseIconDataUrl: string | null) {
  const key = context.tenant_key;
  const name = context.display_name.trim();
  const encodedKey = encodeURIComponent(key);
  // A PWA must be able to restore its own school even if browser storage is unavailable.
  // These values are public routing metadata returned by the trusted control-plane lookup.
  const startUrl = new URL(APP_BASE_URL);
  startUrl.searchParams.set("source", "pwa");
  startUrl.searchParams.set("school", key);
  startUrl.searchParams.set("r18_tenant_context", "1");
  startUrl.searchParams.set("r18_tenant_id", context.tenant_id);
  startUrl.searchParams.set("r18_tenant_key", key);
  startUrl.searchParams.set("r18_tenant_name", name);
  const shareActionUrl = new URL(APP_BASE_URL);
  shareActionUrl.searchParams.set("share-target", "1");
  shareActionUrl.searchParams.set("school", key);
  shareActionUrl.searchParams.set("r18_tenant_context", "1");
  shareActionUrl.searchParams.set("r18_tenant_id", context.tenant_id);
  shareActionUrl.searchParams.set("r18_tenant_key", key);
  shareActionUrl.searchParams.set("r18_tenant_name", name);
  const shareAction = shareActionUrl.href;
  const icon = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(schoolIconSvg(name, baseIconDataUrl));
  return {
    id: APP_BASE_URL + "?school=" + encodedKey,
    name: "دستیار مدرسه و معلم - " + name,
    short_name: Array.from(name).length > 14 ? Array.from(name).slice(0, 13).join("") + "…" : name,
    description: "دستیار مدرسه و معلم برای " + name,
    start_url: startUrl.href,
    scope: APP_BASE_URL,
    display: "standalone",
    display_override: ["standalone", "minimal-ui"],
    orientation: "any",
    background_color: "#1565C0",
    theme_color: "#1565C0",
    lang: "fa",
    dir: "rtl",
    prefer_related_applications: false,
    categories: ["education", "productivity"],
    icons: [
      { src: icon, sizes: "any", type: "image/svg+xml", purpose: "any" },
      { src: APP_BASE_URL + "icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: APP_BASE_URL + "icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
    launch_handler: { client_mode: "navigate-new" },
    share_target: {
      action: shareAction,
      method: "POST",
      enctype: "multipart/form-data",
      params: {
        title: "title",
        text: "text",
        url: "url",
        files: [{
          name: "files",
          accept: [
            "application/pdf",
            "application/octet-stream",
            "application/json",
            ".json",
            "text/plain",
            ".txt",
            ".pdf",
            "application/msword",
            ".doc",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            ".docx",
            "image/*",
          ],
        }],
      },
    },
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    return response(405, "method_not_allowed", { allow: "GET, HEAD, OPTIONS" });
  }
  const origin = req.headers.get("origin") || "";
  if (origin && origin !== APP_ORIGIN) return response(403, "origin_not_allowed");

  const url = new URL(req.url);
  const tenantKey = String(url.searchParams.get("school") || "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{2,62}$/.test(tenantKey)) return response(400, "invalid_school");

  const lookup = await fetch(CONTROL_PLANE_URL + "/rest/v1/rpc/r18_school_pwa_manifest_get", {
    method: "POST",
    headers: {
      apikey: CONTROL_PLANE_PUBLISHABLE_KEY,
      authorization: "Bearer " + CONTROL_PLANE_PUBLISHABLE_KEY,
      "content-type": "application/json",
    },
    body: JSON.stringify({ p_tenant_key: tenantKey }),
  });
  if (!lookup.ok) return response(404, "school_not_found");
  const context = await lookup.json().catch(() => null) as SchoolManifestContext | null;
  if (!context ||
      context.tenant_key !== tenantKey ||
      typeof context.tenant_id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(context.tenant_id) ||
      typeof context.display_name !== "string" ||
      context.display_name.trim().length < 2 ||
      context.display_name.length > 120 ||
      context.app_origin !== APP_ORIGIN ||
      context.app_base_path !== APP_BASE_PATH) {
    return response(404, "school_not_found");
  }

  const baseIconDataUrl = await getBaseIconDataUrl();
  const manifest = makeManifest(context, baseIconDataUrl);
  return new Response(req.method === "HEAD" ? null : JSON.stringify(manifest), {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      "content-type": "application/manifest+json; charset=utf-8",
      "cache-control": PUBLIC_CACHE,
      "x-content-type-options": "nosniff",
    },
  });
});
