CREATE TABLE public.jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  type text NOT NULL CHECK (type IN ('transcribe', 'extract')),
  target_id uuid NOT NULL,
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 256),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_run_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, type, idempotency_key),
  CHECK ((status = 'running') = (lease_until IS NOT NULL))
);

CREATE INDEX jobs_runnable ON public.jobs (next_run_at, id) WHERE status = 'queued';
CREATE INDEX jobs_expired ON public.jobs (lease_until) WHERE status = 'running';
GRANT SELECT (id) ON public.jobs TO pendant_api;
