-- Registro del Taller (versión compartida) — presupuestos con 3 opciones
-- Fecha: 2026-12-11
-- Corre este SQL en el SQL Editor de Supabase DESPUÉS de la migración
-- inicial (migration-registro-taller-2026-12-10.sql). Agrega el estado
-- 'agendado' y la fecha de llegada a la tabla quotes.
-- NO cambia datos existentes: los presupuestos actuales son 'pendiente',
-- 'convertido' o 'descartado' y pasan la nueva restricción sin tocarlos.
-- (El adaptador local de archivos no necesita migración: los campos
-- nuevos funcionan sin ella en las pruebas locales.)
--
-- Los 3 resultados al crear un presupuesto (el servidor los calcula):
--   1. "Se queda al trabajo": crea el carro en el taller de una vez
--      (el presupuesto queda 'convertido' con su job_id).
--   2. "Agendado": estado 'agendado' + fecha_agendada. El botón
--      "Ya llegó: ingresarlo al taller" solo se activa a partir del
--      día de la cita; con "Reagendar" se mueve la fecha.
--   3. "En espera": estado 'pendiente' (como antes), sin fecha; el
--      botón de ingreso está siempre activo.
--
-- 'pendiente' sigue siendo "En espera" en la app (no es un estado
-- nuevo); 'agendado' es el único estado nuevo.

-- 1) Columna de fecha agendada (nullable: solo la usan los agendados).
alter table public.quotes
  add column if not exists fecha_agendada date;

-- 2) Nuevo estado 'agendado' en la restricción (el nombre
-- quotes_estado_check es el que Postgres generó al crear la tabla).
alter table public.quotes drop constraint if exists quotes_estado_check;
alter table public.quotes add constraint quotes_estado_check
  check (estado in ('pendiente', 'agendado', 'convertido', 'descartado'));

-- 3) Índice para el aviso de llegadas (buscar agendados por fecha).
create index if not exists idx_quotes_fecha_agendada
  on public.quotes (fecha_agendada);

-- PENDIENTE (fuera de esta migración): el aviso de la tarde anterior
-- (un día antes, ~17:45, avisando que el carro llega al día siguiente)
-- NO lo manda esta app: en la versión personal lo manda un cron de
-- Muse. La versión compartida necesitará su propio mecanismo de aviso
-- (por ejemplo, una función programada de Vercel o un cron externo que
-- consulte los agendados de mañana y avise al dueño y al patrón).
-- La app sí muestra el aviso al abrirla (banner "Aviso de llegadas"
-- con "Hoy llega" y "Mañana llega" en Carros y en Presupuestos).
