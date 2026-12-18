-- Fix PostgREST 17 service-role detection for the teacher username rename RPC.
-- Keep the existing tenant, account, collision, and row-lock checks unchanged.
CREATE OR REPLACE FUNCTION public.r18_auth_teacher_username_rename(
  p_account_id uuid,
  p_tenant_id uuid,
  p_new_username text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_account dastyar_private.username_auth_accounts%ROWTYPE;
  v_tenant dastyar_private.tenants%ROWTYPE;
  v_username text := pg_catalog.lower(pg_catalog.translate(pg_catalog.btrim(coalesce(p_new_username, '')), 'يىك', 'ییک'));
  v_updated_id text;
  v_jwt_claims text := current_setting('request.jwt.claims', true);
  v_jwt_role text := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(v_jwt_claims, '')::jsonb ->> 'role',
    ''
  );
BEGIN
  -- PostgREST 17 reliably exposes the full JWT claims JSON; older per-claim
  -- settings remain supported for compatibility with existing deployments.
  IF v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'service role required' USING ERRCODE = '42501';
  END IF;

  IF p_account_id IS NULL OR p_tenant_id IS NULL OR
     pg_catalog.length(v_username) < 2 OR pg_catalog.length(v_username) > 80 OR
     v_username ~ '[[:space:][:cntrl:]]' THEN
    RAISE EXCEPTION 'teacher username or tenant input is invalid' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_account
  FROM dastyar_private.username_auth_accounts a
  WHERE a.account_id = p_account_id
    AND a.tenant_id = p_tenant_id
    AND a.app_role = 'teacher'
    AND a.status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'active teacher account required' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_tenant
  FROM dastyar_private.tenants t
  WHERE t.id = p_tenant_id
    AND t.status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'active school tenant required' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM dastyar_private.username_auth_accounts a
    WHERE a.tenant_id = p_tenant_id
      AND a.username_normalized = v_username
      AND a.account_id <> p_account_id
  ) OR EXISTS (
    SELECT 1
    FROM public.sa_users u
    WHERE u.tenant_id = p_tenant_id
      AND u.id <> v_account.legacy_user_id
      AND pg_catalog.lower(pg_catalog.translate(pg_catalog.btrim(u.username), 'يىك', 'ییک')) = v_username
  ) THEN
    RAISE EXCEPTION 'teacher username already exists in this school' USING ERRCODE = '23505';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM dastyar_private.memberships m
    WHERE m.tenant_id = p_tenant_id
      AND pg_catalog.lower(pg_catalog.translate(pg_catalog.btrim(m.username), 'يىك', 'ییک')) = v_username
      AND (
        v_account.auth_user_id IS NULL
        OR m.auth_user_id IS DISTINCT FROM v_account.auth_user_id
      )
      AND pg_catalog.lower(pg_catalog.translate(pg_catalog.btrim(m.username), 'يىك', 'ییک')) <> v_account.username_normalized
  ) THEN
    RAISE EXCEPTION 'teacher username is already assigned to another school membership' USING ERRCODE = '23505';
  END IF;

  UPDATE dastyar_private.memberships m
  SET username = v_username,
      updated_at = now()
  WHERE m.tenant_id = p_tenant_id
    AND (
      (v_account.auth_user_id IS NOT NULL AND m.auth_user_id = v_account.auth_user_id)
      OR pg_catalog.lower(pg_catalog.translate(pg_catalog.btrim(m.username), 'يىك', 'ییک')) = v_account.username_normalized
    );

  UPDATE public.sa_users u
  SET username = v_username
  WHERE u.tenant_id = p_tenant_id
    AND u.id = v_account.legacy_user_id
  RETURNING u.id INTO v_updated_id;

  IF v_updated_id IS NULL THEN
    RAISE EXCEPTION 'teacher legacy user record is missing' USING ERRCODE = 'P0002';
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'account_id', p_account_id,
    'tenant_id', p_tenant_id,
    'legacy_user_id', v_updated_id,
    'username', v_username
  );
END
$function$;
