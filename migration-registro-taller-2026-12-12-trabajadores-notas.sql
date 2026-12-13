-- Registro del Taller: notas por trabajador (2026-12-12)
-- Correr en Supabase (proyecto registro-taller) ANTES de desplegar el código.
-- El código tolera si falta la columna (guarda sin notas), pero para que
-- las notas se conserven hay que correr esto primero.
alter table public.workers add column if not exists notas text not null default '';
