-- Signal Ahead! (WebPulse) — Supabase Postgres Schema
-- Strictly separates fleet/orders, POD photos, A/B benchmarks, and telemetry logs.

create table if not exists public.trucks (
  id text primary key,
  driver text not null,
  route_name text not null,
  progress double precision not null default 0.1,
  speed_kmh integer not null default 58,
  status text not null default 'in-transit',
  signal_dbm integer not null default -68,
  active_order_id text,
  eta_minutes integer not null default 10,
  next_stop text,
  updated_at timestamptz not null default now()
);

create table if not exists public.orders (
  id text primary key,
  customer text not null,
  destination text not null,
  service_tier text not null default 'Priority Express',
  weight_kg numeric(6,2) not null default 2.5,
  assigned_truck text references public.trucks(id) on delete set null,
  status text not null default 'in-transit',
  eta text not null default 'Pending',
  eta_minutes integer not null default 12,
  instructions text default '',
  p0_sync_state text not null default 'confirmed',
  idempotency_key text unique,
  delivered_at timestamptz,
  milestones jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

-- Strictly isolated POD photos table (supports Storage URL or compressed WebP data URI text)
create table if not exists public.pod_photos (
  id text primary key,
  order_id text not null references public.orders(id) on delete cascade,
  captured_by text not null,
  caption text not null default '',
  status text not null default 'uploaded',
  full_bytes integer not null default 0,
  tiny_bytes integer not null default 0,
  full_url text not null,
  tiny_url text not null,
  created_at timestamptz not null default now()
);

-- Strictly separated A/B Benchmark runs (never mixed with pod_photos)
create table if not exists public.ab_benchmarks (
  id uuid primary key default gen_random_uuid(),
  preset_id text not null,
  standard_total_ms integer not null,
  standard_succeeded integer not null,
  standard_failed integer not null,
  standard_stalls integer not null,
  webpulse_total_ms integer not null,
  webpulse_succeeded integer not null,
  webpulse_p0_confirmed integer not null,
  webpulse_offloaded integer not null,
  webpulse_kb_saved integer not null,
  webpulse_p2_deferred integer not null,
  created_at timestamptz not null default now()
);

-- Telemetry prediction accuracy snapshots
create table if not exists public.telemetry_logs (
  id uuid primary key default gen_random_uuid(),
  preset_id text not null,
  signal_state text not null,
  ewma_rtt_ms integer,
  slope_ms_per_sec numeric(8,2),
  true_positives integer not null default 0,
  false_positives integer not null default 0,
  missed_events integer not null default 0,
  avg_lead_time_sec numeric(6,2),
  created_at timestamptz not null default now()
);

-- Dispatcher / Admin audit trail
create table if not exists public.audit_logs (
  id text primary key,
  actor text not null default 'system',
  action text not null,
  detail text not null default '',
  created_at timestamptz not null default now()
);

-- Create a public read / worker-write bucket for POD photos if using Supabase Storage:
-- insert into storage.buckets (id, name, public) values ('pod-photos', 'pod-photos', true) on conflict do nothing;
