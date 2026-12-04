-- ============================================================================
-- NxGen QR Student Registration & Host Acceptance System
-- Migration 002: Row Level Security (RLS), Atomic Acceptance RPC & Rate Limit
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Strict Row Level Security (Default-Deny for Public/Anon & Direct Clients)
-- ----------------------------------------------------------------------------
ALTER TABLE public.host_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.acceptance_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;

-- Drop existing policies if re-running cleanly
DROP POLICY IF EXISTS "Host can view own profile" ON public.host_profiles;

-- Authenticated hosts/admins may read ONLY their own host_profiles row.
-- No client-side INSERT/UPDATE/DELETE policies exist on any table:
-- all student records, host toggles, acceptance logs, and rate limits
-- are accessed exclusively via authorized Vercel serverless API functions.
CREATE POLICY "Host can view own profile"
  ON public.host_profiles
  FOR SELECT
  TO authenticated
  USING (auth.uid() = id);

-- Explicitly ensure anon & authenticated cannot mutate host_profiles or touch registrations/logs
REVOKE ALL ON public.registrations FROM anon, authenticated;
REVOKE ALL ON public.acceptance_logs FROM anon, authenticated;
REVOKE ALL ON public.rate_limits FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.host_profiles FROM anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Atomic Student Acceptance RPC (Concurrency-safe under simultaneous scans)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.accept_registration_atomic(
  p_token_hash text,
  p_host_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_host public.host_profiles%ROWTYPE;
  v_reg public.registrations%ROWTYPE;
  v_accept_host_email text;
  v_now timestamptz := now();
BEGIN
  -- Validate host identity, active status, and completed password setup
  SELECT *
  INTO v_host
  FROM public.host_profiles
  WHERE id = p_host_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'outcome', 'FORBIDDEN',
      'message', 'Host account not found or unauthorized.'
    );
  END IF;

  IF v_host.is_active IS NOT TRUE THEN
    RETURN jsonb_build_object(
      'outcome', 'FORBIDDEN',
      'message', 'This host account has been disabled by an administrator.'
    );
  END IF;

  IF v_host.must_change_password IS TRUE THEN
    RETURN jsonb_build_object(
      'outcome', 'PASSWORD_CHANGE_REQUIRED',
      'message', 'You must change your temporary password before accepting registrations.'
    );
  END IF;

  IF v_host.role NOT IN ('host', 'admin') THEN
    RETURN jsonb_build_object(
      'outcome', 'FORBIDDEN',
      'message', 'Insufficient permissions.'
    );
  END IF;

  -- Single atomic UPDATE guarded by status = 'PENDING'.
  -- Concurrent transactions block on the row lock and re-evaluate status = 'PENDING';
  -- only the first transaction updates the row and receives FOUND = true.
  UPDATE public.registrations
  SET
    status = 'ACCEPTED',
    accepted_at = v_now,
    accepted_by = v_host.id
  WHERE qr_token_hash = p_token_hash
    AND status = 'PENDING'
  RETURNING * INTO v_reg;

  IF FOUND THEN
    INSERT INTO public.acceptance_logs (
      registration_id,
      host_id,
      host_email,
      action,
      accepted_at
    ) VALUES (
      v_reg.id,
      v_host.id,
      v_host.email,
      'ACCEPTED',
      v_now
    );

    RETURN jsonb_build_object(
      'outcome', 'ACCEPTED',
      'message', 'Registration accepted successfully.',
      'registration', jsonb_build_object(
        'id', v_reg.id,
        'name', v_reg.name,
        'roll_number', v_reg.roll_number,
        'email', v_reg.email,
        'section', v_reg.section,
        'branch', v_reg.branch,
        'status', v_reg.status,
        'created_at', v_reg.created_at,
        'accepted_at', v_reg.accepted_at,
        'accepted_by', v_reg.accepted_by,
        'accepted_by_email', v_host.email
      )
    );
  END IF;

  -- Check if registration exists and was already accepted (including by concurrent host)
  SELECT r.*
  INTO v_reg
  FROM public.registrations r
  WHERE r.qr_token_hash = p_token_hash;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'outcome', 'NOT_FOUND',
      'message', 'Invalid or unrecognized QR verification token.'
    );
  END IF;

  SELECT hp.email
  INTO v_accept_host_email
  FROM public.host_profiles hp
  WHERE hp.id = v_reg.accepted_by;

  RETURN jsonb_build_object(
    'outcome', 'ALREADY_ACCEPTED',
    'message', 'THIS REGISTRATION HAS ALREADY BEEN ACCEPTED.',
    'registration', jsonb_build_object(
      'id', v_reg.id,
      'name', v_reg.name,
      'roll_number', v_reg.roll_number,
      'email', v_reg.email,
      'section', v_reg.section,
      'branch', v_reg.branch,
      'status', v_reg.status,
      'created_at', v_reg.created_at,
      'accepted_at', v_reg.accepted_at,
      'accepted_by', v_reg.accepted_by,
      'accepted_by_email', v_accept_host_email
    )
  );
END;
$$;

-- Restrict RPC execution strictly to service_role (never callable directly by anon/clients)
REVOKE ALL ON FUNCTION public.accept_registration_atomic(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_registration_atomic(text, uuid) TO service_role;

-- ----------------------------------------------------------------------------
-- 3. Distributed Fixed-Window Rate Limit Helper RPC
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_rate_limit(
  p_rate_key text,
  p_max_hits integer,
  p_window_seconds integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_cutoff timestamptz := v_now - make_interval(secs => p_window_seconds);
  v_row public.rate_limits%ROWTYPE;
BEGIN
  INSERT INTO public.rate_limits (rate_key, window_start, hit_count)
  VALUES (p_rate_key, v_now, 1)
  ON CONFLICT (rate_key) DO UPDATE
    SET
      hit_count = CASE
        WHEN public.rate_limits.window_start < v_cutoff THEN 1
        ELSE public.rate_limits.hit_count + 1
      END,
      window_start = CASE
        WHEN public.rate_limits.window_start < v_cutoff THEN v_now
        ELSE public.rate_limits.window_start
      END
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'allowed', v_row.hit_count <= p_max_hits,
    'count', v_row.hit_count,
    'limit', p_max_hits,
    'reset_at', v_row.window_start + make_interval(secs => p_window_seconds)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.check_rate_limit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(text, integer, integer) TO service_role;

-- ----------------------------------------------------------------------------
-- 4. Updated_at Maintenance Trigger for host_profiles
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_host_profiles_updated_at ON public.host_profiles;
CREATE TRIGGER trg_host_profiles_updated_at
  BEFORE UPDATE ON public.host_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();
