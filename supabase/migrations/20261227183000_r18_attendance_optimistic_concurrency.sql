-- R18 attendance optimistic concurrency protocol.
-- Additive and backward-compatible: legacy upserts still work and the revision
-- trigger advances revision/updated_at for every actual row update.
BEGIN;

ALTER TABLE public.sa_attendance
  ADD COLUMN IF NOT EXISTS revision bigint NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

CREATE OR REPLACE FUNCTION dastyar_private.bump_attendance_revision()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  NEW.revision := COALESCE(OLD.revision, 0) + 1;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS r18_attendance_revision_bump ON public.sa_attendance;
CREATE TRIGGER r18_attendance_revision_bump
BEFORE UPDATE ON public.sa_attendance
FOR EACH ROW
EXECUTE FUNCTION dastyar_private.bump_attendance_revision();

CREATE OR REPLACE FUNCTION public.r18_apply_attendance_batch(
  p_tenant_id uuid,
  p_rows jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  v_row record;
  v_existing public.sa_attendance%ROWTYPE;
  v_saved jsonb;
  v_current jsonb;
  v_applied jsonb := '[]'::jsonb;
  v_conflicts jsonb := '[]'::jsonb;
  v_count integer := 0;
  v_inserted integer := 0;
BEGIN
  IF auth.uid() IS NULL
     OR p_tenant_id IS NULL
     OR p_tenant_id IS DISTINCT FROM dastyar_private.current_tenant_id() THEN
    RAISE EXCEPTION 'authenticated school tenant context is required'
      USING ERRCODE = '42501';
  END IF;

  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'attendance rows must be a JSON array'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_array_length(p_rows) > 500 THEN
    RAISE EXCEPTION 'attendance batch exceeds the 500 row limit'
      USING ERRCODE = '22023';
  END IF;

  FOR v_row IN
    SELECT *
    FROM jsonb_to_recordset(p_rows) AS x(
      id text,
      student_id text,
      class_id text,
      date text,
      status text,
      recorded_by text,
      weekday text,
      expected_revision bigint
    )
  LOOP
    v_count := v_count + 1;
    v_saved := NULL;
    v_current := NULL;

    IF v_row.id IS NULL OR v_row.student_id IS NULL
       OR v_row.class_id IS NULL OR v_row.date IS NULL
       OR v_row.status NOT IN ('present','absent','unexcused','excused','late')
       OR (v_row.expected_revision IS NOT NULL AND v_row.expected_revision < 1) THEN
      RAISE EXCEPTION 'invalid attendance row in batch'
        USING ERRCODE = '22023';
    END IF;

    IF v_row.expected_revision IS NULL THEN
      INSERT INTO public.sa_attendance AS target (
        tenant_id, id, student_id, class_id, date, status, recorded_by, weekday
      )
      VALUES (
        p_tenant_id, v_row.id, v_row.student_id, v_row.class_id, v_row.date,
        v_row.status, v_row.recorded_by, v_row.weekday
      )
      ON CONFLICT DO NOTHING
      RETURNING to_jsonb(target) INTO v_saved;

      IF v_saved IS NOT NULL THEN
        v_inserted := v_inserted + 1;
      ELSE
        SELECT to_jsonb(target)
          INTO v_current
          FROM public.sa_attendance AS target
         WHERE target.tenant_id = p_tenant_id
           AND (
             target.id = v_row.id
             OR (
               target.student_id = v_row.student_id
               AND target.class_id = v_row.class_id
               AND target.date = v_row.date
             )
           )
         LIMIT 1
         FOR UPDATE;
      END IF;
    ELSE
      SELECT *
        INTO v_existing
        FROM public.sa_attendance AS target
       WHERE target.tenant_id = p_tenant_id
         AND target.id = v_row.id
       FOR UPDATE;

      IF FOUND THEN
        v_current := to_jsonb(v_existing);
        IF v_existing.revision = v_row.expected_revision THEN
          IF v_existing.status IS NOT DISTINCT FROM v_row.status
             AND v_existing.recorded_by IS NOT DISTINCT FROM v_row.recorded_by
             AND v_existing.weekday IS NOT DISTINCT FROM v_row.weekday THEN
            v_saved := v_current;
          ELSE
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
      ELSE
        SELECT to_jsonb(target)
          INTO v_current
          FROM public.sa_attendance AS target
         WHERE target.tenant_id = p_tenant_id
           AND target.student_id = v_row.student_id
           AND target.class_id = v_row.class_id
           AND target.date = v_row.date
         LIMIT 1
         FOR UPDATE;
      END IF;
    END IF;

    IF v_saved IS NOT NULL THEN
      v_applied := v_applied || jsonb_build_array(v_saved);
    ELSE
      IF v_current IS NULL THEN
        SELECT to_jsonb(target)
          INTO v_current
          FROM public.sa_attendance AS target
         WHERE target.tenant_id = p_tenant_id
           AND (
             target.id = v_row.id
             OR (
               target.student_id = v_row.student_id
               AND target.class_id = v_row.class_id
               AND target.date = v_row.date
             )
           )
         LIMIT 1;
      END IF;

      v_conflicts := v_conflicts || jsonb_build_array(
        jsonb_build_object(
          'id', v_row.id,
          'student_id', v_row.student_id,
          'class_id', v_row.class_id,
          'date', v_row.date,
          'expected_revision', v_row.expected_revision,
          'current', v_current
        )
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', jsonb_array_length(v_conflicts) = 0,
    'requested', v_count,
    'inserted', v_inserted,
    'applied', v_applied,
    'conflicts', v_conflicts
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.r18_apply_attendance_batch(uuid, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r18_apply_attendance_batch(uuid, jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.r18_apply_attendance_batch(uuid, jsonb) TO authenticated;

COMMIT;
