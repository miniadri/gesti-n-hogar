CREATE TABLE IF NOT EXISTS public.store_catalog_import_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_key text NOT NULL,
  provider_key text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','completed','failed')),
  products_seen integer NOT NULL DEFAULT 0,
  new_products integer NOT NULL DEFAULT 0,
  price_changes integer NOT NULL DEFAULT 0,
  inactive_products integer NOT NULL DEFAULT 0,
  history_rows integer NOT NULL DEFAULT 0,
  error_message text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS store_catalog_import_runs_store_started_idx
  ON public.store_catalog_import_runs (store_key, started_at DESC);
ALTER TABLE public.store_catalog_import_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.store_catalog_import_runs FROM anon, authenticated;
GRANT ALL ON public.store_catalog_import_runs TO service_role;
