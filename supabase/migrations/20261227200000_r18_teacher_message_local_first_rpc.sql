-- Secure teacher-scoped message baseline and Delta row retrieval.
-- sa_messages has manager-only RLS; teachers must never receive it through
-- unrestricted REST reads. This RPC exposes only messages addressed to or
-- authored by the authenticated teacher, plus chat messages in assigned classes.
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
  v_usernames text[] := ARRAY[]::text[];
BEGIN
  IF p_row IS NULL OR p_tenant_id IS NULL THEN
    RETURN ARRAY[]::text[];
  END IF;

  IF p_table_name IN ('sa_users','sa_teacher_parent_link_permission') THEN
    RETURN ARRAY[]::text[];
  END IF;

  IF p_table_name = 'sa_messages' THEN
    IF jsonb_typeof(p_row -> 'class_ids') = 'array' THEN
      SELECT COALESCE(array_agg(DISTINCT value), ARRAY[]::text[])
        INTO v_class_ids
      FROM jsonb_array_elements_text(p_row -> 'class_ids') AS x(value)
      WHERE btrim(value) <> '';
    END IF;

    IF jsonb_typeof(p_row -> 'recipient_usernames') = 'array' THEN
      SELECT COALESCE(array_agg(DISTINCT value), ARRAY[]::text[])
        INTO v_usernames
      FROM jsonb_array_elements_text(p_row -> 'recipient_usernames') AS x(value)
      WHERE btrim(value) <> '';
    END IF;

    IF NULLIF(p_row ->> 'to_user','') IS NOT NULL THEN v_usernames:=array_append(v_usernames,p_row ->> 'to_user'); END IF;
    IF cardinality(v_usernames) > 0 OR NULLIF(p_row ->> 'from_user','') IS NOT NULL OR NULLIF(p_row ->> 'sender_username','') IS NOT NULL THEN
      SELECT COALESCE(array_agg(DISTINCT class_id), ARRAY[]::text[])
        INTO v_class_ids
      FROM (
        SELECT unnest(u.class_ids) AS class_id
        FROM public.sa_users AS u
        WHERE u.tenant_id = p_tenant_id
          AND (u.username = ANY(v_usernames) OR u.username = coalesce(NULLIF(p_row ->> 'from_user',''),NULLIF(p_row ->> 'sender_username','')))
        UNION
        SELECT value AS class_id
        FROM jsonb_array_elements_text(coalesce(p_row -> 'class_ids','[]'::jsonb)) AS x(value)
      ) AS scopes
      WHERE class_id IS NOT NULL AND btrim(class_id) <> '';
    END IF;

    IF COALESCE(p_row ->> 'kind','') = 'chat' AND cardinality(v_class_ids) = 0 THEN
      SELECT COALESCE(array_agg(c.id::text), ARRAY[]::text[])
        INTO v_class_ids
      FROM public.sa_classes AS c
      WHERE c.tenant_id = p_tenant_id;
    END IF;
    RETURN v_class_ids;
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
    SELECT s.class_id INTO v_class_id
    FROM public.sa_students AS s
    WHERE s.tenant_id = p_tenant_id AND s.id = p_row ->> 'student_id'
    LIMIT 1;
  END IF;

  IF v_class_id IS NULL OR btrim(v_class_id) = '' THEN
    RETURN ARRAY[]::text[];
  END IF;
  RETURN ARRAY[v_class_id]::text[];
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_sa_teacher_messages(p_token text)
RETURNS SETOF public.sa_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_tenant_id uuid;
  v_username text;
  v_role text;
  v_class_ids text[];
BEGIN
  IF p_token IS NULL OR length(p_token) < 48 THEN
    RAISE EXCEPTION 'SYNC_AUTH_REQUIRED' USING ERRCODE='28000';
  END IF;
  SELECT t.tenant_id,t.username,lower(coalesce(t.role,'')),coalesce(t.class_ids,ARRAY[]::text[])
    INTO v_tenant_id,v_username,v_role,v_class_ids
  FROM public.sa_student_photo_tokens AS t
  WHERE t.token=p_token AND t.expires_at>pg_catalog.clock_timestamp()
  ORDER BY t.created_at DESC LIMIT 1;
  IF v_tenant_id IS NULL OR v_role<>'teacher' OR NULLIF(v_username,'') IS NULL THEN
    RAISE EXCEPTION 'SYNC_AUTH_INVALID_OR_EXPIRED' USING ERRCODE='28000';
  END IF;

  RETURN QUERY
  SELECT m.*
  FROM public.sa_messages AS m
  WHERE m.tenant_id=v_tenant_id
    AND (
      m.from_user=v_username
      OR m.to_user=v_username
      OR m.sender_username=v_username
      OR (jsonb_typeof(m.recipient_usernames)='array' AND m.recipient_usernames ? v_username)
      OR (
        m.kind='chat'
        AND (
          jsonb_typeof(m.class_ids) IS DISTINCT FROM 'array'
          OR jsonb_array_length(coalesce(m.class_ids,'[]'::jsonb))=0
          OR EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(m.class_ids) AS x(class_id)
            WHERE x.class_id=ANY(v_class_ids)
          )
        )
      )
    )
  ORDER BY m.created_at,m.id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_sa_sync_message_rows(p_token text,p_ids text[])
RETURNS SETOF public.sa_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_tenant_id uuid;
  v_username text;
  v_role text;
  v_class_ids text[];
BEGIN
  IF p_token IS NULL OR length(p_token)<48 THEN
    RAISE EXCEPTION 'SYNC_AUTH_REQUIRED' USING ERRCODE='28000';
  END IF;
  SELECT t.tenant_id,t.username,lower(coalesce(t.role,'')),coalesce(t.class_ids,ARRAY[]::text[])
    INTO v_tenant_id,v_username,v_role,v_class_ids
  FROM public.sa_student_photo_tokens AS t
  WHERE t.token=p_token AND t.expires_at>pg_catalog.clock_timestamp()
  ORDER BY t.created_at DESC LIMIT 1;
  IF v_tenant_id IS NULL OR v_role<>'teacher' OR NULLIF(v_username,'') IS NULL THEN
    RAISE EXCEPTION 'SYNC_AUTH_INVALID_OR_EXPIRED' USING ERRCODE='28000';
  END IF;

  RETURN QUERY
  SELECT m.*
  FROM public.sa_messages AS m
  WHERE m.tenant_id=v_tenant_id
    AND m.id=ANY(coalesce(p_ids,ARRAY[]::text[]))
    AND (
      m.from_user=v_username
      OR m.sender_username=v_username
      OR (jsonb_typeof(m.recipient_usernames)='array' AND m.recipient_usernames ? v_username)
      OR (
        m.kind='chat'
        AND (
          jsonb_typeof(m.class_ids) IS DISTINCT FROM 'array'
          OR jsonb_array_length(coalesce(m.class_ids,'[]'::jsonb))=0
          OR EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(m.class_ids) AS x(class_id)
            WHERE x.class_id=ANY(v_class_ids)
          )
        )
      )
    );
END;
$function$;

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
  IF p_token IS NULL OR length(p_token)<48 THEN
    RAISE EXCEPTION 'SYNC_AUTH_REQUIRED' USING ERRCODE='28000';
  END IF;
  SELECT t.tenant_id,lower(coalesce(t.role,'')) INTO v_tenant_id,v_role
  FROM public.sa_student_photo_tokens t
  WHERE t.token=p_token AND t.expires_at>pg_catalog.clock_timestamp()
  ORDER BY t.created_at DESC LIMIT 1;
  IF v_tenant_id IS NULL OR v_role NOT IN ('admin','manager','teacher') THEN
    RAISE EXCEPTION 'SYNC_AUTH_INVALID_OR_EXPIRED' USING ERRCODE='28000';
  END IF;
  SELECT coalesce(p.seq,0) INTO v_high_watermark
  FROM public.sa_sync_pulse p WHERE p.tenant_id=v_tenant_id AND p.id=1;
  v_high_watermark:=coalesce(v_high_watermark,0);

  RETURN QUERY
  SELECT a.table_name,v_high_watermark
  FROM (VALUES
    ('sa_users'),('sa_classes'),('sa_students'),('sa_attendance'),
    ('sa_scores'),('sa_competencies'),('sa_activities'),('sa_evaluations'),
    ('sa_discipline'),('sa_documents'),('sa_finance'),('sa_student_guidance'),
    ('sa_achievements'),('sa_weekly_schedules'),('sa_homework_tasks'),
    ('sa_homework_feedback'),('sa_class_homework'),('sa_class_homework_feedback'),
    ('sa_messages'),('sa_teacher_parent_link_permission')
  ) AS a(table_name)
  WHERE v_role IN ('admin','manager')
     OR (v_role='teacher' AND a.table_name NOT IN ('sa_users','sa_teacher_parent_link_permission'));
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_sa_sync_changes_by_table(
  p_token text,p_cursors jsonb DEFAULT '{}'::jsonb,p_limit_per_table integer DEFAULT 100
)
RETURNS TABLE(seq bigint,table_name text,record_id text,operation text)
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
  SELECT t.tenant_id,lower(coalesce(t.role,'')),coalesce(t.class_ids,ARRAY[]::text[])
    INTO v_tenant_id,v_role,v_class_ids
  FROM public.sa_student_photo_tokens t
  WHERE t.token=p_token AND t.expires_at>pg_catalog.clock_timestamp()
  ORDER BY t.created_at DESC LIMIT 1;
  IF v_tenant_id IS NULL OR v_role NOT IN ('admin','manager','teacher') THEN
    RAISE EXCEPTION 'SYNC_AUTH_INVALID_OR_EXPIRED' USING ERRCODE='28000';
  END IF;
  v_limit:=least(greatest(coalesce(p_limit_per_table,100),1),500);

  RETURN QUERY
  WITH allowed(table_name) AS (
    SELECT a.table_name FROM (VALUES
      ('sa_users'),('sa_classes'),('sa_students'),('sa_attendance'),
      ('sa_scores'),('sa_competencies'),('sa_activities'),('sa_evaluations'),
      ('sa_discipline'),('sa_documents'),('sa_finance'),('sa_student_guidance'),
      ('sa_achievements'),('sa_weekly_schedules'),('sa_homework_tasks'),
      ('sa_homework_feedback'),('sa_class_homework'),('sa_class_homework_feedback'),
      ('sa_messages'),('sa_teacher_parent_link_permission')
    ) AS a(table_name)
    WHERE v_role IN ('admin','manager')
       OR (v_role='teacher' AND a.table_name NOT IN ('sa_users','sa_teacher_parent_link_permission'))
  ), cursors AS (
    SELECT a.table_name,
      CASE WHEN coalesce(p_cursors->>a.table_name,'') ~ '^[0-9]{1,18}$'
        THEN (p_cursors->>a.table_name)::bigint ELSE 0::bigint END AS after_seq
    FROM allowed a
    WHERE coalesce(p_cursors,'{}'::jsonb) ? a.table_name
  ), ranked AS (
    SELECT c.seq,c.table_name,c.record_id,c.operation,
      pg_catalog.row_number() OVER(PARTITION BY c.table_name ORDER BY c.seq) AS row_num
    FROM public.sa_sync_changes c
    JOIN cursors cur ON cur.table_name=c.table_name
    WHERE c.tenant_id=v_tenant_id AND c.seq>cur.after_seq
      AND (v_role IN ('admin','manager') OR c.scope_class_ids && v_class_ids)
  )
  SELECT r.seq,r.table_name,r.record_id,r.operation
  FROM ranked r WHERE r.row_num<=v_limit ORDER BY r.seq;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_sa_teacher_messages(text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.get_sa_sync_message_rows(text,text[]) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.get_sa_sync_table_watermarks(text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.get_sa_sync_changes_by_table(text,jsonb,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_sa_teacher_messages(text) TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_sa_sync_message_rows(text,text[]) TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_sa_sync_table_watermarks(text) TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_sa_sync_changes_by_table(text,jsonb,integer) TO authenticated,service_role;

COMMIT;
