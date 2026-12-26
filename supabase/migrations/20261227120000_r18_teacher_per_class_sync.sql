-- Per-class teacher baseline watermarks and incremental change streams.
-- A teacher may hydrate one assigned class at a time without resetting the
-- cursors of classes already cached on this device.

CREATE OR REPLACE FUNCTION public.get_sa_sync_class_watermark(
  p_token text,
  p_class_id text
)
RETURNS TABLE(high_watermark bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_tenant_id uuid;
  v_role text;
  v_class_ids text[];
  v_high_watermark bigint;
BEGIN
  IF p_token IS NULL OR length(p_token) < 48 THEN
    RAISE EXCEPTION 'SYNC_AUTH_REQUIRED' USING ERRCODE = '28000';
  END IF;
  IF p_class_id IS NULL OR btrim(p_class_id) = '' THEN
    RAISE EXCEPTION 'SYNC_CLASS_REQUIRED' USING ERRCODE = '22023';
  END IF;

  SELECT t.tenant_id, lower(coalesce(t.role,'')), coalesce(t.class_ids,ARRAY[]::text[])
    INTO v_tenant_id,v_role,v_class_ids
  FROM public.sa_student_photo_tokens AS t
  WHERE t.token=p_token AND t.expires_at>pg_catalog.clock_timestamp()
  ORDER BY t.created_at DESC
  LIMIT 1;

  IF v_tenant_id IS NULL OR v_role <> 'teacher' THEN
    RAISE EXCEPTION 'SYNC_AUTH_INVALID_OR_EXPIRED' USING ERRCODE = '28000';
  END IF;
  IF NOT (p_class_id = ANY(v_class_ids)) OR NOT EXISTS (
    SELECT 1 FROM public.sa_classes c
    WHERE c.tenant_id=v_tenant_id AND c.id=p_class_id
  ) THEN
    RAISE EXCEPTION 'SYNC_CLASS_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(p.seq,0) INTO v_high_watermark
  FROM public.sa_sync_pulse p
  WHERE p.tenant_id=v_tenant_id AND p.id=1;
  RETURN QUERY SELECT coalesce(v_high_watermark,0);
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_sa_sync_changes_by_class(
  p_token text,
  p_class_id text,
  p_after bigint DEFAULT 0,
  p_limit integer DEFAULT 500
)
RETURNS TABLE(seq bigint,table_name text,record_id text,operation text,scope_class_id text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_tenant_id uuid;
  v_role text;
  v_class_ids text[];
  v_limit integer;
BEGIN
  IF p_token IS NULL OR length(p_token) < 48 THEN
    RAISE EXCEPTION 'SYNC_AUTH_REQUIRED' USING ERRCODE = '28000';
  END IF;
  IF p_class_id IS NULL OR btrim(p_class_id) = '' THEN
    RAISE EXCEPTION 'SYNC_CLASS_REQUIRED' USING ERRCODE = '22023';
  END IF;

  SELECT t.tenant_id,lower(coalesce(t.role,'')),coalesce(t.class_ids,ARRAY[]::text[])
    INTO v_tenant_id,v_role,v_class_ids
  FROM public.sa_student_photo_tokens t
  WHERE t.token=p_token AND t.expires_at>pg_catalog.clock_timestamp()
  ORDER BY t.created_at DESC
  LIMIT 1;

  IF v_tenant_id IS NULL OR v_role <> 'teacher' THEN
    RAISE EXCEPTION 'SYNC_AUTH_INVALID_OR_EXPIRED' USING ERRCODE = '28000';
  END IF;
  IF NOT (p_class_id = ANY(v_class_ids)) OR NOT EXISTS (
    SELECT 1 FROM public.sa_classes c
    WHERE c.tenant_id=v_tenant_id AND c.id=p_class_id
  ) THEN
    RAISE EXCEPTION 'SYNC_CLASS_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  v_limit:=least(greatest(coalesce(p_limit,500),1),500);

  RETURN QUERY
  SELECT c.seq,c.table_name,c.record_id,c.operation,p_class_id
  FROM public.sa_sync_changes c
  WHERE c.tenant_id=v_tenant_id
    AND c.seq>greatest(coalesce(p_after,0),0)
    AND c.scope_class_ids @> ARRAY[p_class_id]::text[]
    AND c.table_name=ANY(ARRAY[
      'sa_classes','sa_students','sa_attendance','sa_scores','sa_competencies',
      'sa_activities','sa_evaluations','sa_documents','sa_discipline',
      'sa_finance','sa_student_guidance'
    ]::text[])
  ORDER BY c.seq
  LIMIT v_limit;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_sa_sync_class_watermark(text,text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.get_sa_sync_changes_by_class(text,text,bigint,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_sa_sync_class_watermark(text,text) TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_sa_sync_changes_by_class(text,text,bigint,integer) TO authenticated,service_role;

COMMENT ON FUNCTION public.get_sa_sync_class_watermark(text,text) IS
'Returns the tenant change-log watermark for one class assigned to the authenticated teacher token.';
COMMENT ON FUNCTION public.get_sa_sync_changes_by_class(text,text,bigint,integer) IS
'Returns incremental change events for exactly one class assigned to the authenticated teacher token.';
