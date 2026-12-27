-- Harden attendance RPC against a row id paired with another logical student/class/date.
-- Also reject duplicate logical operations in one atomic batch before any writes.
BEGIN;
CREATE OR REPLACE FUNCTION public.r18_apply_attendance_batch(
  p_tenant_id uuid,
  p_rows jsonb,
  p_deletes jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  v_row record;
  v_delete record;
  v_lock record;
  v_existing public.sa_attendance%ROWTYPE;
  v_saved jsonb;
  v_current jsonb;
  v_deleted jsonb;
  v_applied jsonb := '[]'::jsonb;
  v_deleted_rows jsonb := '[]'::jsonb;
  v_conflicts jsonb := '[]'::jsonb;
  v_requested integer := 0;
  v_inserted integer := 0;
  v_row_found boolean;
BEGIN
  IF auth.uid() IS NULL OR p_tenant_id IS NULL
     OR p_tenant_id IS DISTINCT FROM dastyar_private.current_tenant_id() THEN
    RAISE EXCEPTION 'authenticated school tenant context is required'
      USING ERRCODE = '42501';
  END IF;

  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array'
     OR p_deletes IS NULL OR jsonb_typeof(p_deletes) <> 'array' THEN
    RAISE EXCEPTION 'attendance rows and deletes must be JSON arrays'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_array_length(p_rows) + jsonb_array_length(p_deletes) > 500 THEN
    RAISE EXCEPTION 'attendance batch exceeds the 500 operation limit'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_rows) AS x(id text)
    GROUP BY id
    HAVING count(*) > 1
  ) OR EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_deletes) AS x(id text)
    GROUP BY id
    HAVING count(*) > 1
  ) OR EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_rows) AS x(student_id text,class_id text,date text)
    GROUP BY student_id,class_id,date
    HAVING count(*) > 1
  ) OR EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_deletes) AS x(student_id text,class_id text,date text)
    GROUP BY student_id,class_id,date
    HAVING count(*) > 1
  ) OR EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_rows) AS r(id text)
    JOIN jsonb_to_recordset(p_deletes) AS d(id text) USING(id)
  ) OR EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_rows) AS r(student_id text,class_id text,date text)
    JOIN jsonb_to_recordset(p_deletes) AS d(student_id text,class_id text,date text)
      USING(student_id,class_id,date)
  ) THEN
    RAISE EXCEPTION 'duplicate or overlapping attendance operations'
      USING ERRCODE = '22023';
  END IF;

  -- Acquire all logical-key locks in a deterministic order before row checks.
  FOR v_lock IN
    SELECT lock_key
    FROM (
      SELECT 'id:' || x.id AS lock_key
      FROM jsonb_to_recordset(p_rows) AS x(id text)
      UNION
      SELECT 'id:' || x.id AS lock_key
      FROM jsonb_to_recordset(p_deletes) AS x(id text)
      UNION
      SELECT 'natural:' || x.student_id || ':' || x.class_id || ':' || x.date AS lock_key
      FROM jsonb_to_recordset(p_rows) AS x(student_id text,class_id text,date text)
      UNION
      SELECT 'natural:' || x.student_id || ':' || x.class_id || ':' || x.date AS lock_key
      FROM jsonb_to_recordset(p_deletes) AS x(student_id text,class_id text,date text)
    ) AS keys
    ORDER BY lock_key
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(p_tenant_id::text || ':' || v_lock.lock_key, 0)
    );
  END LOOP;

  -- Preflight all upserts. No writes occur until every operation passes.
  FOR v_row IN
    SELECT *
    FROM jsonb_to_recordset(p_rows) AS x(
      id text, student_id text, class_id text, date text, status text,
      recorded_by text, weekday text, expected_revision bigint
    )
    ORDER BY id
  LOOP
    v_requested := v_requested + 1;
    v_current := NULL;
    v_row_found := false;

    IF v_row.id IS NULL OR v_row.student_id IS NULL OR v_row.class_id IS NULL
       OR v_row.date IS NULL
       OR v_row.status NOT IN ('present','absent','unexcused','excused','late')
       OR (v_row.expected_revision IS NOT NULL AND v_row.expected_revision < 1) THEN
      RAISE EXCEPTION 'invalid attendance row in batch'
        USING ERRCODE = '22023';
    END IF;

    SELECT *
      INTO v_existing
      FROM public.sa_attendance AS target
     WHERE target.tenant_id = p_tenant_id
       AND target.id = v_row.id
     FOR UPDATE;
    v_row_found := FOUND;

    IF NOT v_row_found THEN
      SELECT *
        INTO v_existing
        FROM public.sa_attendance AS target
       WHERE target.tenant_id = p_tenant_id
         AND target.student_id = v_row.student_id
         AND target.class_id = v_row.class_id
         AND target.date = v_row.date
       FOR UPDATE;
      v_row_found := FOUND;
    END IF;

    IF v_row_found THEN
      v_current := to_jsonb(v_existing);
      IF v_existing.id = v_row.id
         AND v_existing.status IS NOT DISTINCT FROM v_row.status
         AND v_existing.recorded_by IS NOT DISTINCT FROM v_row.recorded_by
         AND v_existing.weekday IS NOT DISTINCT FROM v_row.weekday THEN
        -- Idempotent replay: the exact intended state is already on the server.
        CONTINUE;
      END IF;

      IF v_existing.id IS DISTINCT FROM v_row.id
         OR v_existing.student_id IS DISTINCT FROM v_row.student_id
         OR v_existing.class_id IS DISTINCT FROM v_row.class_id
         OR v_existing.date IS DISTINCT FROM v_row.date
         OR v_row.expected_revision IS NULL
         OR v_existing.revision IS DISTINCT FROM v_row.expected_revision THEN
        v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object(
          'operation','upsert','id',v_row.id,'student_id',v_row.student_id,
          'class_id',v_row.class_id,'date',v_row.date,
          'expected_revision',v_row.expected_revision,'current',v_current
        ));
      END IF;
    ELSIF v_row.expected_revision IS NOT NULL THEN
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object(
        'operation','upsert','id',v_row.id,'student_id',v_row.student_id,
        'class_id',v_row.class_id,'date',v_row.date,
        'expected_revision',v_row.expected_revision,'current',NULL
      ));
    END IF;
  END LOOP;

  -- Preflight all deletes. An absent row is an idempotent successful delete.
  FOR v_delete IN
    SELECT *
    FROM jsonb_to_recordset(p_deletes) AS x(
      id text, student_id text, class_id text, date text, expected_revision bigint
    )
    ORDER BY id
  LOOP
    v_requested := v_requested + 1;
    IF v_delete.id IS NULL OR v_delete.student_id IS NULL
       OR v_delete.class_id IS NULL OR v_delete.date IS NULL
       OR (v_delete.expected_revision IS NOT NULL AND v_delete.expected_revision < 1) THEN
      RAISE EXCEPTION 'invalid attendance delete in batch'
        USING ERRCODE = '22023';
    END IF;

    SELECT *
      INTO v_existing
      FROM public.sa_attendance AS target
     WHERE target.tenant_id = p_tenant_id
       AND target.id = v_delete.id
     FOR UPDATE;

    IF FOUND THEN
      v_current := to_jsonb(v_existing);
      IF v_existing.student_id IS DISTINCT FROM v_delete.student_id
         OR v_existing.class_id IS DISTINCT FROM v_delete.class_id
         OR v_existing.date IS DISTINCT FROM v_delete.date
         OR v_delete.expected_revision IS NULL
         OR v_existing.revision IS DISTINCT FROM v_delete.expected_revision THEN
        v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object(
          'operation','delete','id',v_delete.id,'student_id',v_delete.student_id,
          'class_id',v_delete.class_id,'date',v_delete.date,
          'expected_revision',v_delete.expected_revision,'current',v_current
        ));
      END IF;
    END IF;
  END LOOP;

  IF jsonb_array_length(v_conflicts) > 0 THEN
    RETURN jsonb_build_object(
      'ok',false,'requested',v_requested,'inserted',0,
      'applied','[]'::jsonb,'deleted','[]'::jsonb,'conflicts',v_conflicts
    );
  END IF;

  -- Apply all rows only after the complete preflight has passed.
  FOR v_row IN
    SELECT *
    FROM jsonb_to_recordset(p_rows) AS x(
      id text, student_id text, class_id text, date text, status text,
      recorded_by text, weekday text, expected_revision bigint
    )
    ORDER BY id
  LOOP
    v_saved := NULL;
    SELECT to_jsonb(target)
      INTO v_saved
      FROM public.sa_attendance AS target
     WHERE target.tenant_id = p_tenant_id
       AND target.id = v_row.id;

    IF v_saved IS NULL THEN
      INSERT INTO public.sa_attendance AS target (
        tenant_id,id,student_id,class_id,date,status,recorded_by,weekday
      )
      VALUES (
        p_tenant_id,v_row.id,v_row.student_id,v_row.class_id,v_row.date,
        v_row.status,v_row.recorded_by,v_row.weekday
      )
      RETURNING to_jsonb(target) INTO v_saved;
      v_inserted := v_inserted + 1;
    ELSE
      IF (v_saved->>'status') IS DISTINCT FROM v_row.status
         OR (v_saved->>'recorded_by') IS DISTINCT FROM v_row.recorded_by
         OR (v_saved->>'weekday') IS DISTINCT FROM v_row.weekday THEN
        UPDATE public.sa_attendance AS target
           SET status = v_row.status,
               recorded_by = v_row.recorded_by,
               weekday = v_row.weekday
         WHERE target.tenant_id = p_tenant_id
           AND target.id = v_row.id
           AND target.revision = v_row.expected_revision
        RETURNING to_jsonb(target) INTO v_saved;
      END IF;
    END IF;
    v_applied := v_applied || jsonb_build_array(v_saved);
  END LOOP;

  -- Apply deletes only after the same atomic preflight has passed.
  FOR v_delete IN
    SELECT *
    FROM jsonb_to_recordset(p_deletes) AS x(
      id text, student_id text, class_id text, date text, expected_revision bigint
    )
    ORDER BY id
  LOOP
    v_deleted := NULL;
    DELETE FROM public.sa_attendance AS target
     WHERE target.tenant_id = p_tenant_id
       AND target.id = v_delete.id
       AND target.revision = v_delete.expected_revision
    RETURNING to_jsonb(target) INTO v_deleted;
    IF v_deleted IS NOT NULL THEN
      v_deleted_rows := v_deleted_rows || jsonb_build_array(v_deleted);
    ELSE
      v_deleted_rows := v_deleted_rows || jsonb_build_array(jsonb_build_object(
        'id',v_delete.id,'student_id',v_delete.student_id,
        'class_id',v_delete.class_id,'date',v_delete.date,'already_absent',true
      ));
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok',true,'requested',v_requested,'inserted',v_inserted,
    'applied',v_applied,'deleted',v_deleted_rows,'conflicts','[]'::jsonb
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.r18_apply_attendance_batch(uuid, jsonb, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r18_apply_attendance_batch(uuid, jsonb, jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.r18_apply_attendance_batch(uuid, jsonb, jsonb) TO authenticated;

COMMIT;
