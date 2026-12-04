-- ============================================================================
-- NxGen QR Student Registration & Host Acceptance System
-- Migration 001: Core Tables, Normalization Triggers, Constraints & Indexes
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. host_profiles (Linked 1:1 with Supabase auth.users)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.host_profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL UNIQUE,
  full_name text NOT NULL,
  role text NOT NULL DEFAULT 'host' CHECK (role IN ('host', 'admin')),
  is_active boolean NOT NULL DEFAULT true,
  must_change_password boolean NOT NULL DEFAULT true,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_host_profiles_role_active
  ON public.host_profiles (role, is_active);

-- ----------------------------------------------------------------------------
-- 2. registrations (Central student registration records)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.registrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  roll_number text NOT NULL CHECK (char_length(btrim(roll_number)) BETWEEN 2 AND 32),
  email text NOT NULL CHECK (char_length(btrim(email)) BETWEEN 5 AND 180),
  section text NOT NULL CHECK (
    section IN ('A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'OTHER')
  ),
  branch text NOT NULL CHECK (
    branch IN ('CSE', 'CSD+CCE', 'AI/ML', 'ECE', 'ICB', 'MECH')
  ),
  qr_token_hash text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  accepted_by uuid REFERENCES public.host_profiles(id) ON DELETE SET NULL,
  CONSTRAINT registrations_roll_number_unique UNIQUE (roll_number),
  CONSTRAINT registrations_accepted_consistency CHECK (
    (status = 'PENDING' AND accepted_at IS NULL AND accepted_by IS NULL)
    OR
    (status = 'ACCEPTED' AND accepted_at IS NOT NULL)
  )
);

-- Belt-and-suspenders DB trigger normalizing roll_number & email on write
CREATE OR REPLACE FUNCTION public.normalize_registration_fields()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.name := regexp_replace(btrim(NEW.name), '\s+', ' ', 'g');
  NEW.roll_number := upper(regexp_replace(btrim(NEW.roll_number), '\s+', '', 'g'));
  NEW.email := lower(btrim(NEW.email));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_normalize_registration_fields ON public.registrations;
CREATE TRIGGER trg_normalize_registration_fields
  BEFORE INSERT OR UPDATE ON public.registrations
  FOR EACH ROW
  EXECUTE FUNCTION public.normalize_registration_fields();

-- Explicit unique normalized functional index + query performance indexes
CREATE UNIQUE INDEX IF NOT EXISTS idx_registrations_roll_normalized_unique
  ON public.registrations ((upper(regexp_replace(roll_number, '\s+', '', 'g'))));

CREATE INDEX IF NOT EXISTS idx_registrations_roll_number
  ON public.registrations (roll_number);

CREATE INDEX IF NOT EXISTS idx_registrations_email
  ON public.registrations (email);

CREATE INDEX IF NOT EXISTS idx_registrations_status
  ON public.registrations (status);

CREATE INDEX IF NOT EXISTS idx_registrations_branch
  ON public.registrations (branch);

CREATE INDEX IF NOT EXISTS idx_registrations_section
  ON public.registrations (section);

CREATE INDEX IF NOT EXISTS idx_registrations_created_at
  ON public.registrations (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_registrations_status_created_at
  ON public.registrations (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_registrations_accepted_at
  ON public.registrations (accepted_at DESC)
  WHERE accepted_at IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 3. acceptance_logs (Immutable audit trail of student acceptances)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.acceptance_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_id uuid NOT NULL REFERENCES public.registrations(id) ON DELETE CASCADE,
  host_id uuid NOT NULL REFERENCES public.host_profiles(id) ON DELETE RESTRICT,
  host_email text NOT NULL,
  action text NOT NULL DEFAULT 'ACCEPTED' CHECK (action IN ('ACCEPTED')),
  accepted_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT acceptance_logs_one_accept_per_registration UNIQUE (registration_id, action)
);

CREATE INDEX IF NOT EXISTS idx_acceptance_logs_accepted_at
  ON public.acceptance_logs (accepted_at DESC);

CREATE INDEX IF NOT EXISTS idx_acceptance_logs_host_id
  ON public.acceptance_logs (host_id, accepted_at DESC);

-- ----------------------------------------------------------------------------
-- 4. rate_limits (Distributed fixed-window rate limiter across serverless pods)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rate_limits (
  rate_key text PRIMARY KEY,
  window_start timestamptz NOT NULL DEFAULT now(),
  hit_count integer NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_window_start
  ON public.rate_limits (window_start);
