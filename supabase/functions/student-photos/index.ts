import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";

const SUPABASE_URL = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const APP_ORIGIN = "https://reza-falahatkar55.github.io";
const BUCKET = "student-photos";
const MAX_FILE_BYTES = 256 * 1024;
const SIGNED_URL_SECONDS = 60 * 60;

const CORS_HEADERS = {
  "access-control-allow-origin": APP_ORIGIN,
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "apikey, content-type, x-client-info",
  "access-control-max-age": "600",
  "vary": "Origin",
};
const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store, max-age=0",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};
const admin = SUPABASE_URL && SERVICE_ROLE_KEY
  ? createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    })
  : null;

type PhotoToken = { tenant_id: string; username: string; role: string; class_ids: string[]; expires_at: string; last_used_at?: string | null };
type Student = { id: string; class_id: string | null; photo_path: string | null };

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: { ...HEADERS, ...CORS_HEADERS } });
}
function safeSegment(value: unknown): string | null {
  const text = String(value ?? "").trim();
  if (!text || text.length > 180 || text === "." || text === ".." || /[\\/\u0000-\u001f]/.test(text)) return null;
  return text;
}
function expectedPath(tenantId: string, classId: string, studentId: string): string {
  return tenantId + "/" + classId + "/" + studentId + ".jpg";
}
function validPhotoPath(token: PhotoToken, student: Student): boolean {
  const legacy = expectedPath(token.tenant_id, String(student.class_id), String(student.id));
  const versionedPrefix = token.tenant_id + "/" + String(student.class_id) + "/" + String(student.id) + "/";
  const path = String(student.photo_path || "");
  return path === legacy || (path.startsWith(versionedPrefix) && /^[a-f0-9-]{36}\.jpg$/i.test(path.slice(versionedPrefix.length)));
}
async function authorizeToken(token: unknown): Promise<PhotoToken | null> {
  if (!admin || typeof token !== "string" || token.length < 48 || token.length > 256) return null;
  const result = await admin.from("sa_student_photo_tokens")
    .select("tenant_id,username,role,class_ids,expires_at,last_used_at")
    .eq("token", token).gt("expires_at", new Date().toISOString()).maybeSingle();
  if (result.error || !result.data) return null;
  const row = result.data as PhotoToken;
  const role = String(row.role || "").toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(row.tenant_id) ||
      !["admin", "teacher"].includes(role)) return null;
  row.role = role;
  row.class_ids = Array.isArray(row.class_ids) ? row.class_ids.map(String) : [];
  const lastUsed = row.last_used_at ? Date.parse(row.last_used_at) : 0;
  if (!lastUsed || Date.now() - lastUsed >= 5 * 60 * 1000) {
    await admin.from("sa_student_photo_tokens")
      .update({ last_used_at: new Date().toISOString() }).eq("token", token);
  }
  return row;
}
function studentAllowed(token: PhotoToken, student: Student): boolean {
  if (!student || !safeSegment(student.id) || !safeSegment(student.class_id)) return false;
  return token.role === "admin" || token.class_ids.includes(String(student.class_id));
}
async function getStudent(token: PhotoToken, studentId: unknown): Promise<Student | null> {
  const id = safeSegment(studentId);
  if (!admin || !id) return null;
  const result = await admin.from("sa_students").select("id,class_id,photo_path")
    .eq("tenant_id", token.tenant_id).eq("id", id).maybeSingle();
  if (result.error || !result.data) return null;
  const student = result.data as Student;
  return studentAllowed(token, student) ? student : null;
}
async function listPhotos(token: PhotoToken, requestedIds: unknown): Promise<Response> {
  if (!admin) return json(503, { ok: false, error: "photo_service_not_configured" });
  let ids: string[] | null = null;
  if (requestedIds !== undefined) {
    if (!Array.isArray(requestedIds) || requestedIds.length > 200) return json(400, { ok: false, error: "invalid_student_ids" });
    ids = Array.from(new Set(requestedIds.map(safeSegment).filter((x): x is string => !!x)));
    if (ids.length !== requestedIds.length) return json(400, { ok: false, error: "invalid_student_ids" });
    if (!ids.length) return json(200, { ok: true, photos: [] });
  }
  let query = admin.from("sa_students").select("id,class_id,photo_path")
    .eq("tenant_id", token.tenant_id).not("photo_path", "is", null);
  if (token.role === "teacher") {
    if (!token.class_ids.length) return json(200, { ok: true, photos: [] });
    query = query.in("class_id", token.class_ids);
  }
  if (ids) query = query.in("id", ids);
  const rows = await query.limit(1000);
  if (rows.error) return json(500, { ok: false, error: "photo_list_failed" });
  const valid = (rows.data || []).filter((row: Student) =>
    studentAllowed(token, row) &&
    validPhotoPath(token, row)
  );
  const photos: Array<{ student_id: string; signed_url: string; photo_path: string }> = [];
  for (let offset = 0; offset < valid.length; offset += 100) {
    const batch = valid.slice(offset, offset + 100);
    const signed = await admin.storage.from(BUCKET).createSignedUrls(
      batch.map((row: Student) => String(row.photo_path)), SIGNED_URL_SECONDS
    );
    if (signed.error) return json(503, { ok: false, error: "photo_signing_failed" });
    const byPath = new Map((signed.data || []).map((item: any) => [String(item.path), String(item.signedUrl || "")]));
    for (const row of batch) {
      const url = byPath.get(String(row.photo_path));
      if (url) photos.push({ student_id: String(row.id), signed_url: url, photo_path: String(row.photo_path) });
    }
  }
  return json(200, { ok: true, photos });
}
async function uploadPhoto(token: PhotoToken, studentId: unknown, file: File): Promise<Response> {
  if (!admin) return json(503, { ok: false, error: "photo_service_not_configured" });
  if (!(file instanceof File) || file.type !== "image/jpeg" || file.size < 4 || file.size > MAX_FILE_BYTES)
    return json(400, { ok: false, error: "invalid_photo_file" });
  const signature = new Uint8Array(await file.slice(0, 3).arrayBuffer());
  if (signature[0] !== 0xff || signature[1] !== 0xd8 || signature[2] !== 0xff)
    return json(400, { ok: false, error: "invalid_jpeg_signature" });
  const student = await getStudent(token, studentId);
  if (!student || !student.class_id) return json(404, { ok: false, error: "student_not_found_or_not_allowed" });
  const oldPath = String(student.photo_path || "");
  const path = expectedPath(token.tenant_id, String(student.class_id), String(student.id))
    .replace(/\.jpg$/, "/" + crypto.randomUUID() + ".jpg");
  const uploaded = await admin.storage.from(BUCKET).upload(path, file, {
    contentType: "image/jpeg", cacheControl: "3600", upsert: false,
  });
  if (uploaded.error) return json(503, { ok: false, error: "photo_upload_failed" });
  const updated = await admin.from("sa_students").update({ photo_path: path })
    .eq("tenant_id", token.tenant_id).eq("id", student.id);
  if (updated.error) {
    await admin.storage.from(BUCKET).remove([path]);
    return json(500, { ok: false, error: "photo_metadata_update_failed" });
  }
  if (oldPath && oldPath !== path && validPhotoPath(token, { ...student, photo_path: oldPath })) {
    await admin.storage.from(BUCKET).remove([oldPath]);
  }
  const signed = await admin.storage.from(BUCKET).createSignedUrl(path, SIGNED_URL_SECONDS);
  if (signed.error || !signed.data?.signedUrl)
    return json(503, { ok: false, error: "photo_saved_but_signing_failed", photo_path: path });
  return json(200, { ok: true, signed_url: signed.data.signedUrl, photo_path: path });
}
async function deletePhoto(token: PhotoToken, studentId: unknown): Promise<Response> {
  if (!admin) return json(503, { ok: false, error: "photo_service_not_configured" });
  const student = await getStudent(token, studentId);
  if (!student || !student.class_id) return json(404, { ok: false, error: "student_not_found_or_not_allowed" });
  const currentPath = String(student.photo_path || "");
  if (currentPath && !validPhotoPath(token, student)) return json(409, { ok: false, error: "photo_path_scope_mismatch" });
  const updated = await admin.from("sa_students").update({ photo_path: null })
    .eq("tenant_id", token.tenant_id).eq("id", student.id);
  if (updated.error) return json(500, { ok: false, error: "photo_metadata_delete_failed" });
  if (currentPath) {
    const removed = await admin.storage.from(BUCKET).remove([currentPath]);
    if (removed.error) return json(200, { ok: true, cleanup_pending: true });
  }
  return json(200, { ok: true });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (req.method !== "POST") return json(405, { ok: false, error: "method_not_allowed" });
  const origin = req.headers.get("origin") || "";
  if (origin && origin !== APP_ORIGIN) return json(403, { ok: false, error: "origin_not_allowed" });
  if (!admin) return json(503, { ok: false, error: "photo_service_not_configured" });

  try {
    const contentType = req.headers.get("content-type") || "";
    let token: unknown, action = "", studentId: unknown, studentIds: unknown, file: File | null = null;
    if (contentType.toLowerCase().includes("multipart/form-data")) {
      const length = Number(req.headers.get("content-length") || 0);
      if (length > MAX_FILE_BYTES + 32 * 1024) return json(413, { ok: false, error: "photo_too_large" });
      const form = await req.formData();
      token = form.get("token");
      studentId = form.get("student_id");
      const value = form.get("file");
      if (value instanceof File) file = value;
    } else {
      const body = await req.json().catch(() => null);
      if (!body || typeof body !== "object" || Array.isArray(body)) return json(400, { ok: false, error: "invalid_request" });
      token = (body as Record<string, unknown>).token;
      action = String((body as Record<string, unknown>).action || "");
      studentId = (body as Record<string, unknown>).student_id;
      studentIds = (body as Record<string, unknown>).student_ids;
    }
    const context = await authorizeToken(token);
    if (!context) return json(401, { ok: false, error: "photo_session_invalid_or_expired" });
    if (file) return await uploadPhoto(context, studentId, file);
    if (action === "list") return await listPhotos(context, studentIds);
    if (action === "delete") return await deletePhoto(context, studentId);
    return json(400, { ok: false, error: "unsupported_photo_action" });
  } catch {
    return json(500, { ok: false, error: "photo_request_failed" });
  }
});
