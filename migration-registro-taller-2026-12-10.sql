-- Registro del Taller (versión compartida) — migración inicial
-- Fecha: 2026-12-10
-- Corre este SQL en el SQL Editor de Supabase (proyecto propio del
-- taller, NO el de OnlyClick). Crea TODAS las tablas, activa RLS en
-- todas y da los permisos a service_role (lección TallerYa: las tablas
-- creadas por SQL NO dan permisos DML a service_role por defecto; sin
-- estos GRANT la API responde "permission denied").
-- El servidor usa SOLO la llave service_role (nunca la anon en el
-- frontend); service_role pasa por encima de RLS, así que no hacen falta
-- políticas para la API. Las fotos viven en el bucket privado
-- "taller-fotos" y se sirven con URL firmada de 1 hora.
--
-- Identificación flexible del carro (2026-12-10): en jobs y quotes las
-- placas son NULLABLES y el número de serie (numero_serie) también.
-- Un carro se puede guardar con placas, con número de serie, o sin
-- ninguno (carros recién importados que aún no tienen placas). NUNCA
-- hay NOT NULL ni validación de requerido sobre placas.

create table if not exists public.talleres (
  id bigint generated always as identity primary key,
  nombre text not null,
  codigo text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.users (
  id bigint generated always as identity primary key,
  taller_id bigint not null references public.talleres(id) on delete cascade,
  name text not null,
  email text not null unique,
  password_hash text not null,
  role text not null check (role in ('dueno', 'patron')),
  approved boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.workers (
  id bigint generated always as identity primary key,
  taller_id bigint not null references public.talleres(id) on delete cascade,
  nombre text not null,
  activo boolean not null default true,
  orden int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.jobs (
  id bigint generated always as identity primary key,
  taller_id bigint not null references public.talleres(id) on delete cascade,
  cliente_nombre text not null default '',
  cliente_telefono text,
  placas text, -- nullable: el carro puede no tener placas todavía
  numero_serie text, -- nullable: número de serie del carro (o vacío)
  marca_modelo text,
  color text,
  trabajo text,
  danos_previos text,
  fecha_ingreso date,
  fecha_salida_estimada date,
  estado text not null default 'en_taller'
    check (estado in ('en_taller', 'esperando_partes', 'listo', 'entregado')),
  presupuesto numeric not null default 0,
  anticipo numeric not null default 0,
  trabajador_id bigint references public.workers(id) on delete set null,
  pago_trabajador numeric not null default 0,
  fecha_asignacion date,
  fecha_entrega date,
  notas text,
  created_at timestamptz not null default now()
);

create table if not exists public.parts (
  id bigint generated always as identity primary key,
  job_id bigint not null references public.jobs(id) on delete cascade,
  nombre text not null,
  estado text not null default 'falta'
    check (estado in ('falta', 'pedida', 'llegada')),
  created_at timestamptz not null default now()
);

create table if not exists public.photos (
  id bigint generated always as identity primary key,
  job_id bigint not null references public.jobs(id) on delete cascade,
  storage_path text not null,
  nota text,
  created_at timestamptz not null default now()
);

create table if not exists public.job_extras (
  id bigint generated always as identity primary key,
  job_id bigint not null references public.jobs(id) on delete cascade,
  descripcion text not null,
  costo numeric not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.job_advances (
  id bigint generated always as identity primary key,
  job_id bigint not null references public.jobs(id) on delete cascade,
  monto numeric not null default 0,
  fecha date,
  nota text,
  created_at timestamptz not null default now()
);

create table if not exists public.wait_periods (
  id bigint generated always as identity primary key,
  job_id bigint not null references public.jobs(id) on delete cascade,
  inicio date not null,
  fin date,
  created_at timestamptz not null default now()
);

create table if not exists public.loans (
  id bigint generated always as identity primary key,
  taller_id bigint not null references public.talleres(id) on delete cascade,
  worker_id bigint references public.workers(id) on delete cascade,
  persona text not null default '',
  monto numeric not null default 0,
  fecha date,
  created_at timestamptz not null default now()
);

create table if not exists public.loan_payments (
  id bigint generated always as identity primary key,
  loan_id bigint not null references public.loans(id) on delete cascade,
  monto numeric not null default 0,
  fecha date,
  nota text,
  created_at timestamptz not null default now()
);

create table if not exists public.quotes (
  id bigint generated always as identity primary key,
  taller_id bigint not null references public.talleres(id) on delete cascade,
  cliente_nombre text not null default '',
  cliente_telefono text,
  marca_modelo text,
  anio text,
  placas text, -- nullable: igual que en jobs, nunca obligatoria
  numero_serie text, -- nullable: número de serie del carro (o vacío)
  color text,
  trabajo text,
  precio numeric not null default 0,
  fecha date,
  estado text not null default 'pendiente'
    check (estado in ('pendiente', 'convertido', 'descartado')),
  job_id bigint references public.jobs(id) on delete set null,
  notas text,
  created_at timestamptz not null default now()
);

-- RLS activado en TODAS las tablas.
alter table public.talleres enable row level security;
alter table public.users enable row level security;
alter table public.workers enable row level security;
alter table public.jobs enable row level security;
alter table public.parts enable row level security;
alter table public.photos enable row level security;
alter table public.job_extras enable row level security;
alter table public.job_advances enable row level security;
alter table public.wait_periods enable row level security;
alter table public.loans enable row level security;
alter table public.loan_payments enable row level security;
alter table public.quotes enable row level security;

-- GRANTs a service_role en CADA tabla (sin esto, "permission denied").
grant select, insert, update, delete on public.talleres to service_role;
grant select, insert, update, delete on public.users to service_role;
grant select, insert, update, delete on public.workers to service_role;
grant select, insert, update, delete on public.jobs to service_role;
grant select, insert, update, delete on public.parts to service_role;
grant select, insert, update, delete on public.photos to service_role;
grant select, insert, update, delete on public.job_extras to service_role;
grant select, insert, update, delete on public.job_advances to service_role;
grant select, insert, update, delete on public.wait_periods to service_role;
grant select, insert, update, delete on public.loans to service_role;
grant select, insert, update, delete on public.loan_payments to service_role;
grant select, insert, update, delete on public.quotes to service_role;

-- GRANTs en TODAS las secuencias (los id identity las crean).
grant usage, select on all sequences in schema public to service_role;

-- Índices en taller_id / job_id / loan_id.
create index if not exists idx_users_taller_id on public.users (taller_id);
create index if not exists idx_workers_taller_id on public.workers (taller_id);
create index if not exists idx_jobs_taller_id on public.jobs (taller_id);
create index if not exists idx_jobs_trabajador_id on public.jobs (trabajador_id);
create index if not exists idx_parts_job_id on public.parts (job_id);
create index if not exists idx_photos_job_id on public.photos (job_id);
create index if not exists idx_job_extras_job_id on public.job_extras (job_id);
create index if not exists idx_job_advances_job_id on public.job_advances (job_id);
create index if not exists idx_wait_periods_job_id on public.wait_periods (job_id);
create index if not exists idx_loans_taller_id on public.loans (taller_id);
create index if not exists idx_loans_worker_id on public.loans (worker_id);
create index if not exists idx_loan_payments_loan_id on public.loan_payments (loan_id);
create index if not exists idx_quotes_taller_id on public.quotes (taller_id);

-- Bucket privado para las fotos (path <taller_id>/<job_id>/<uuid>.<ext>).
insert into storage.buckets (id, name, public)
values ('taller-fotos', 'taller-fotos', false)
on conflict (id) do nothing;

-- Políticas de Storage: solo service_role opera sobre el bucket
-- (el servidor firma URLs de 1 hora para servir las fotos).
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'taller-fotos service_role full access'
  ) then
    create policy "taller-fotos service_role full access"
      on storage.objects for all
      using (bucket_id = 'taller-fotos' and auth.role() = 'service_role')
      with check (bucket_id = 'taller-fotos' and auth.role() = 'service_role');
  end if;
end $$;
