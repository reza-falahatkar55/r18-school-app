-- Fix the incremental-sync token issuer.
-- The caller identity and tenant are derived exclusively from the active Supabase Auth session.
-- Keep the legacy p_password argument for API compatibility; it is intentionally not used.
BEGIN;

CREATE OR REPLACE FUNCTION public.issue_sa_student_photo_token(p_username text, p_password text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_context jsonb;
  v_tenant_id uuid;
  v_token text;
  v_class_ids text[];
  v_username text;
  v_full_name text;
  v_role text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'نشست ورود معتبر نیست.' USING errcode = '42501';
  END IF;

  v_context := public.r18_auth_context(p_username);
  v_tenant_id := (v_context->>'tenant_id')::uuid;
  v_username := coalesce(v_context->>'username','');
  v_full_name := coalesce(v_context->>'full_name','');
  v_role := lower(coalesce(v_context->>'app_role',''));

  IF v_tenant_id IS NULL OR v_role NOT IN ('admin','teacher') THEN
    RAISE EXCEPTION 'دسترسی همگام‌سازی برای این حساب مجاز نیست.' USING errcode = '42501';
  END IF;

  SELECT coalesce(array_agg(value), array[]::text[])
    INTO v_class_ids
  FROM jsonb_array_elements_text(coalesce(v_context->'class_ids','[]'::jsonb)) AS x(value);

  IF v_role = 'teacher' AND NOT EXISTS (
    SELECT 1 FROM public.sa_classes c
    WHERE c.tenant_id = v_tenant_id AND c.id = ANY(v_class_ids)
  ) THEN
    SELECT coalesce(array_agg(DISTINCT c.id), array[]::text[])
      INTO v_class_ids
    FROM public.sa_classes c
    WHERE c.tenant_id = v_tenant_id
      AND (
        (v_username <> '' AND lower(btrim(coalesce(c.teacher_user,''))) = lower(btrim(v_username)))
        OR (v_full_name <> '' AND lower(btrim(coalesce(c.teacher_name,''))) = lower(btrim(v_full_name)))
      );
  END IF;

  v_token := replace(pg_catalog.gen_random_uuid()::text || pg_catalog.gen_random_uuid()::text, '-', '');
  INSERT INTO public.sa_student_photo_tokens
    (tenant_id, token, user_id, username, role, class_ids, expires_at)
  VALUES
    (v_tenant_id, v_token, v_context->>'user_record_id', v_username, v_role,
     coalesce(v_class_ids,array[]::text[]), pg_catalog.now() + interval '12 hours');

  RETURN v_token;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.issue_sa_student_photo_token(text,text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.issue_sa_student_photo_token(text,text) FROM anon;
GRANT EXECUTE ON FUNCTION public.issue_sa_student_photo_token(text,text) TO authenticated;

COMMIT;
