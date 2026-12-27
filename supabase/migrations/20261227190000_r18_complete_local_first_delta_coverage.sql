-- Complete the table-change journal for user-visible school data that already
-- has tenant/class RLS. Authentication tokens, photo tokens, portal secrets,
-- and file-storage token tables intentionally remain outside the device cache.
BEGIN;

CREATE OR REPLACE FUNCTION dastyar_private.school_sync_scope(
  p_table_name text,
  p_row jsonb,
  p_tenant_id uuid
)
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_class_id text;
  v_class_ids text[] := ARRAY[]::text[];
BEGIN
  IF p_row IS NULL OR p_tenant_id IS NULL THEN
    RETURN ARRAY[]::text[];
  END IF;

  -- Staff accounts and tenant-wide manager settings are manager-only.
  IF p_table_name IN ('sa_users','sa_teacher_parent_link_permission') THEN
    RETURN ARRAY[]::text[];
  END IF;

  -- Messages are manager-readable. School chat is scoped to the tenant's
  -- classes so a teacher event can never become a school-wide unscoped event.
  IF p_table_name = 'sa_messages' THEN
    IF COALESCE(p_row ->> 'kind','') = 'chat' THEN
      IF jsonb_typeof(p_row -> 'class_ids') = 'array' THEN
        SELECT COALESCE(array_agg(DISTINCT value), ARRAY[]::text[])
          INTO v_class_ids
        FROM jsonb_array_elements_text(p_row -> 'class_ids') AS x(value)
        WHERE btrim(value) <> '';
      END IF;
      IF cardinality(v_class_ids) = 0 THEN
        SELECT COALESCE(array_agg(c.id::text), ARRAY[]::text[])
          INTO v_class_ids
        FROM public.sa_classes AS c
        WHERE c.tenant_id = p_tenant_id;
      END IF;
      RETURN v_class_ids;
    END IF;
    RETURN ARRAY[]::text[];
  END IF;

  IF jsonb_typeof(p_row -> 'class_ids') = 'array' THEN
    SELECT COALESCE(array_agg(DISTINCT value), ARRAY[]::text[])
      INTO v_class_ids
    FROM jsonb_array_elements_text(p_row -> 'class_ids') AS x(value)
    WHERE btrim(value) <> '';
  END IF;
  IF cardinality(v_class_ids) > 0 THEN
    RETURN v_class_ids;
  END IF;

  IF p_table_name = 'sa_classes' THEN
    v_class_id := NULLIF(p_row ->> 'id', '');
  ELSE
    v_class_id := NULLIF(p_row ->> 'class_id', '');
  END IF;

  IF v_class_id IS NOT NULL AND btrim(v_class_id) <> '' THEN
    RETURN ARRAY[v_class_id]::text[];
  END IF;

  IF NULLIF(p_row ->> 'student_id', '') IS NOT NULL THEN
    SELECT s.class_id
      INTO v_class_id
    FROM public.sa_students AS s
    WHERE s.tenant_id = p_tenant_id
      AND s.id = p_row ->> 'student_id'
    LIMIT 1;
  END IF;

  IF v_class_id IS NULL OR btrim(v_class_id) = '' THEN
    RETURN ARRAY[]::text[];
  END IF;
  RETURN ARRAY[v_class_id]::text[];
END;
$function$;

-- Add change capture to class-scoped tables omitted by the original journal.
DO $triggers$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'sa_achievements',
    'sa_weekly_schedules',
    'sa_homework_tasks',
    'sa_homework_feedback',
    'sa_class_homework',
    'sa_class_homework_feedback',
    'sa_messages',
    'sa_teacher_parent_link_permission'
  ]
  LOOP
    IF to_regclass('public.' || v_table) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS r18_capture_sync_change ON public.%I', v_table);
      EXECUTE format(
        'CREATE TRIGGER r18_capture_sync_change AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION dastyar_private.capture_school_sync_change()',
        v_table
      );
    END IF;
  END LOOP;
END
$triggers$;

CREATE OR REPLACE FUNCTION public.get_sa_sync_table_watermarks(p_token text)
RETURNS TABLE(table_name text, high_watermark bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_tenant_id uuid;
  v_role text;
  v_high_watermark bigint;
BEGIN
  IF p_token IS NULL OR length(p_token) < 48 THEN
    RAISE EXCEPTION 'SYNC_AUTH_REQUIRED' USING ERRCODE = '28000';
  END IF;

  SELECT t.tenant_id, lower(COALESCE(t.role, ''))
    INTO v_tenant_id, v_role
  FROM public.sa_student_photo_tokens AS t
  WHERE t.token = p_token
    AND t.expires_at > pg_catalog.clock_timestamp()
  ORDER BY t.created_at DESC
  LIMIT 1;

  IF v_tenant_id IS NULL OR v_role NOT IN ('admin', 'manager', 'teacher') THEN
    RAISE EXCEPTION 'SYNC_AUTH_INVALID_OR_EXPIRED' USING ERRCODE = '28000';
  END IF;

  SELECT COALESCE(p.seq, 0)
    INTO v_high_watermark
  FROM public.sa_sync_pulse AS p
  WHERE p.tenant_id = v_tenant_id AND p.id = 1;
  v_high_watermark := COALESCE(v_high_watermark, 0);

  RETURN QUERY
  SELECT allowed.table_name, v_high_watermark
  FROM (VALUES
    ('sa_users'),('sa_classes'),('sa_students'),('sa_attendance'),
    ('sa_scores'),('sa_competencies'),('sa_activities'),('sa_evaluations'),
    ('sa_discipline'),('sa_documents'),('sa_finance'),('sa_student_guidance'),
    ('sa_achievements'),('sa_weekly_schedules'),('sa_homework_tasks'),
    ('sa_homework_feedback'),('sa_class_homework'),('sa_class_homework_feedback'),
    ('sa_messages'),('sa_teacher_parent_link_permission')
  ) AS allowed(table_name)
  WHERE (v_role IN ('admin','manager'))
     OR (v_role = 'teacher' AND allowed.table_name NOT IN
       ('sa_users','sa_messages','sa_teacher_parent_link_permission'));
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_sa_sync_changes_by_table(
  p_token text,
  p_cursors jsonb DEFAULT '{}'::jsonb,
  p_limit_per_table integer DEFAULT 100
)
RETURNS TABLE(seq bigint, table_name text, record_id text, operation text)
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

  SELECT t.tenant_id, lower(COALESCE(t.role, '')), COALESCE(t.class_ids, ARRAY[]::text[])
    INTO v_tenant_id, v_role, v_class_ids
  FROM public.sa_student_photo_tokens AS t
  WHERE t.token = p_token
    AND t.expires_at > pg_catalog.clock_timestamp()
  ORDER BY t.created_at DESC
  LIMIT 1;

  IF v_tenant_id IS NULL OR v_role NOT IN ('admin', 'manager', 'teacher') THEN
    RAISE EXCEPTION 'SYNC_AUTH_INVALID_OR_EXPIRED' USING ERRCODE = '28000';
  END IF;
  v_limit := LEAST(GREATEST(COALESCE(p_limit_per_table,100),1),500);

  RETURN QUERY
  WITH allowed(table_name) AS (
    SELECT names.table_name
    FROM (VALUES
      ('sa_users'),('sa_classes'),('sa_students'),('sa_attendance'),
      ('sa_scores'),('sa_competencies'),('sa_activities'),('sa_evaluations'),
      ('sa_discipline'),('sa_documents'),('sa_finance'),('sa_student_guidance'),
      ('sa_achievements'),('sa_weekly_schedules'),('sa_homework_tasks'),
      ('sa_homework_feedback'),('sa_class_homework'),('sa_class_homework_feedback'),
      ('sa_messages'),('sa_teacher_parent_link_permission')
    ) AS names(table_name)
    WHERE (v_role IN ('admin','manager'))
       OR (v_role = 'teacher' AND names.table_name NOT IN
         ('sa_users','sa_messages','sa_teacher_parent_link_permission'))
  ),
  cursors AS (
    SELECT a.table_name,
      CASE WHEN COALESCE(p_cursors ->> a.table_name,'') ~ '^[0-9]{1,18}$'
        THEN (p_cursors ->> a.table_name)::bigint ELSE 0::bigint END AS after_seq
    FROM allowed AS a
    WHERE COALESCE(p_cursors,'{}'::jsonb) ? a.table_name
  ),
  ranked AS (
    SELECT c.seq,c.table_name,c.record_id,c.operation,
      pg_catalog.row_number() OVER (PARTITION BY c.table_name ORDER BY c.seq) AS row_num
    FROM public.sa_sync_changes AS c
    JOIN cursors AS cur ON cur.table_name=c.table_name
    WHERE c.tenant_id=v_tenant_id
      AND c.seq>cur.after_seq
      AND (v_role IN ('admin','manager') OR c.scope_class_ids && v_class_ids)
  )
  SELECT r.seq,r.table_name,r.record_id,r.operation
  FROM ranked AS r
  WHERE r.row_num<=v_limit
  ORDER BY r.seq;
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
  IF p_token IS NULL OR length(p_token)<48 THEN
    RAISE EXCEPTION 'SYNC_AUTH_REQUIRED' USING ERRCODE='28000';
  END IF;
  IF p_class_id IS NULL OR btrim(p_class_id)='' THEN
    RAISE EXCEPTION 'SYNC_CLASS_REQUIRED' USING ERRCODE='22023';
  END IF;

  SELECT t.tenant_id,lower(coalesce(t.role,'')),coalesce(t.class_ids,ARRAY[]::text[])
    INTO v_tenant_id,v_role,v_class_ids
  FROM public.sa_student_photo_tokens AS t
  WHERE t.token=p_token AND t.expires_at>pg_catalog.clock_timestamp()
  ORDER BY t.created_at DESC LIMIT 1;

  IF v_tenant_id IS NULL OR v_role<>'teacher' THEN
    RAISE EXCEPTION 'SYNC_AUTH_INVALID_OR_EXPIRED' USING ERRCODE='28000';
  END IF;
  IF NOT (p_class_id=ANY(v_class_ids)) OR NOT EXISTS(
    SELECT 1 FROM public.sa_classes c WHERE c.tenant_id=v_tenant_id AND c.id=p_class_id
  ) THEN
    RAISE EXCEPTION 'SYNC_CLASS_FORBIDDEN' USING ERRCODE='42501';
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
      'sa_finance','sa_student_guidance','sa_achievements','sa_weekly_schedules',
      'sa_homework_tasks','sa_homework_feedback','sa_class_homework',
      'sa_class_homework_feedback'
    ]::text[])
  ORDER BY c.seq
  LIMIT v_limit;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_sa_sync_table_watermarks(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_sa_sync_changes_by_table(text,jsonb,integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_sa_sync_changes_by_class(text,text,bigint,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_sa_sync_table_watermarks(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_sa_sync_changes_by_table(text,jsonb,integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_sa_sync_changes_by_class(text,text,bigint,integer) TO authenticated, service_role;

COMMENT ON FUNCTION public.get_sa_sync_table_watermarks(text) IS
'Returns role- and tenant-scoped watermarks for all R18 cacheable school tables.';
COMMENT ON FUNCTION public.get_sa_sync_changes_by_table(text,jsonb,integer) IS
'Returns bounded incremental changes for explicitly hydrated role- and tenant-scoped tables.';
COMMENT ON FUNCTION public.get_sa_sync_changes_by_class(text,text,bigint,integer) IS
'Returns incremental changes for the exact class assigned to the teacher token.';

COMMIT;
