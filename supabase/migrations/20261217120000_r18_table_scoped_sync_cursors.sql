-- Additive, backward-compatible RPCs for table-scoped cold-start hydration.
-- The existing get_sa_sync_changes RPC remains unchanged for older app builds.
-- sa_sync_pulse is updated under a per-tenant row lock by append_school_sync_event,
-- so its committed value is a safe baseline watermark for subsequent table replay.

CREATE OR REPLACE FUNCTION public.get_sa_sync_table_watermarks(p_token text)
RETURNS TABLE(table_name text, high_watermark bigint)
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

  SELECT COALESCE(p.seq, 0)
    INTO v_high_watermark
  FROM public.sa_sync_pulse AS p
  WHERE p.tenant_id = v_tenant_id AND p.id = 1;

  v_high_watermark := COALESCE(v_high_watermark, 0);

  RETURN QUERY
  SELECT allowed.table_name, v_high_watermark
  FROM (VALUES
    ('sa_users'),
    ('sa_classes'),
    ('sa_students'),
    ('sa_attendance'),
    ('sa_scores'),
    ('sa_competencies'),
    ('sa_activities'),
    ('sa_evaluations'),
    ('sa_discipline'),
    ('sa_finance'),
    ('sa_student_guidance')
  ) AS allowed(table_name)
  WHERE v_role IN ('admin', 'manager')
     OR allowed.table_name <> 'sa_users';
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

  v_limit := LEAST(GREATEST(COALESCE(p_limit_per_table, 100), 1), 500);

  RETURN QUERY
  WITH allowed(table_name) AS (
    SELECT names.table_name
    FROM (VALUES
      ('sa_users'),
      ('sa_classes'),
      ('sa_students'),
      ('sa_attendance'),
      ('sa_scores'),
      ('sa_competencies'),
      ('sa_activities'),
      ('sa_evaluations'),
      ('sa_discipline'),
      ('sa_finance'),
      ('sa_student_guidance')
    ) AS names(table_name)
    WHERE v_role IN ('admin', 'manager')
       OR names.table_name <> 'sa_users'
  ),
  cursors AS (
    SELECT a.table_name,
      CASE
        WHEN COALESCE(p_cursors ->> a.table_name, '') ~ '^[0-9]{1,18}$'
          THEN (p_cursors ->> a.table_name)::bigint
        ELSE 0::bigint
      END AS after_seq
    FROM allowed AS a
  ),
  ranked AS (
    SELECT c.seq, c.table_name, c.record_id, c.operation,
      pg_catalog.row_number() OVER (PARTITION BY c.table_name ORDER BY c.seq) AS row_num
    FROM public.sa_sync_changes AS c
    JOIN cursors AS cur ON cur.table_name = c.table_name
    WHERE c.tenant_id = v_tenant_id
      AND c.seq > cur.after_seq
      AND (
        v_role IN ('admin', 'manager')
        OR (v_role = 'teacher' AND c.scope_class_ids && v_class_ids)
      )
  )
  SELECT r.seq, r.table_name, r.record_id, r.operation
  FROM ranked AS r
  WHERE r.row_num <= v_limit
  ORDER BY r.seq;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_sa_sync_table_watermarks(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_sa_sync_changes_by_table(text, jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_sa_sync_table_watermarks(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_sa_sync_changes_by_table(text, jsonb, integer) TO authenticated, service_role;

COMMENT ON FUNCTION public.get_sa_sync_table_watermarks(text) IS
'Returns a tenant- and role-scoped baseline watermark for each supported R18 table. Used before per-table snapshot hydration.';
COMMENT ON FUNCTION public.get_sa_sync_changes_by_table(text, jsonb, integer) IS
'Returns bounded incremental events independently after each supplied table cursor. Existing global-cursor RPC remains supported.';
