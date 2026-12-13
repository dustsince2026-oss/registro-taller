-- Registro del Taller: motivo del préstamo a trabajador (2026-12-12)
-- Correr en Supabase (proyecto registro-taller) ANTES de desplegar el código.
-- El código tolera si falta la columna (guarda sin motivo), pero para que
-- el motivo se conserve hay que correr esto primero.
alter table public.loans add column if not exists motivo text not null default '';
