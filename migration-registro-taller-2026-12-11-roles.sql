-- Registro del Taller (versión compartida) — modelo de roles
-- Fecha: 2026-12-11
-- Corre este SQL en el SQL Editor de Supabase DESPUÉS de la migración
-- inicial (migration-registro-taller-2026-12-10.sql) y de la de
-- presupuestos (migration-registro-taller-2026-12-11-presupuestos.sql).
-- NO cambia datos de carros, trabajadores, préstamos ni presupuestos.
--
-- Modelo de roles (decisión de Orlan 2026-12-11):
--   'app'    = DUEÑO DE LA APLICACIÓN (uno solo, la primera cuenta:
--              Orlan). No tiene taller propio; ve TODOS los talleres,
--              entra a cualquiera para ayudar a administrar y aprueba
--              cuentas/talleres nuevos en "Aprobaciones".
--   'dueno'  = DUEÑO DEL TALLER (quien lo crea). En el encabezado de
--              su taller la app muestra su nombre con "(dueño)".
--              Aprueba a los miembros de SU taller (los que entran con
--              su código de 6 caracteres).
--   'patron' = miembro de un taller (entra con el código del taller).
--              Ve lo mismo que el dueño de su taller, sin aprobar.
-- Flujo nuevo: quien crea un taller queda PENDIENTE hasta que el dueño
-- de la aplicación lo aprueba. El código de 6 caracteres se queda para
-- que el dueño del taller invite miembros a SU propio taller.
-- Otros talleres: mismo flujo — se registran, crean su taller (son sus
-- dueños), Orlan los aprueba. Aislamiento estricto por taller_id.
--
-- El taller vacío que Orlan creó al registrarse (0 carros, su cuenta
-- como dueña) se borra aquí de forma segura, para que su patrón cree
-- el suyo como dueño del taller. Si ese taller tuviera carros, el
-- borrado NO toca nada (ver guardas abajo) y habría que traspasarlo
-- a mano; no se borra un taller con datos.

-- 1) El dueño de la aplicación no tiene taller: users.taller_id
--    pasa a ser nullable (antes NOT NULL).
alter table public.users alter column taller_id drop not null;

-- 2) Nuevo rol 'app' en la restricción (el nombre users_role_check
--    es el que Postgres generó al crear la tabla).
alter table public.users drop constraint if exists users_role_check;
alter table public.users add constraint users_role_check
  check (role in ('app', 'dueno', 'patron'));

-- 3) La primera cuenta registrada es el dueño de la aplicación.
--    Hoy es la cuenta de Orlan, la única que existe: pasa a rol 'app'
--    y se le quita el taller (su taller vacío se borra en el paso 4).
--    Si ya hubiera un dueño de la aplicación, esto no toca nada.
update public.users
  set role = 'app', taller_id = null
  where id = (select min(id) from public.users)
    and role <> 'app';

-- 4) Borrar el taller vacío del dueño de la aplicación.
--    Guardas: SIN trabajos, SIN usuarios, SIN trabajadores,
--    SIN préstamos y SIN presupuestos. Un taller con cualquier dato
--    NO se borra (el delete no afecta ninguna fila en ese caso).
--    Después del paso 3, el taller de Orlan ya no tiene usuarios:
--    si además está vacío (0 carros), se borra y su patrón podrá
--    crear el suyo como dueño del taller.
delete from public.talleres t
  where not exists (select 1 from public.jobs j where j.taller_id = t.id)
    and not exists (select 1 from public.users u where u.taller_id = t.id)
    and not exists (select 1 from public.workers w where w.taller_id = t.id)
    and not exists (select 1 from public.loans l where l.taller_id = t.id)
    and not exists (select 1 from public.quotes q where q.taller_id = t.id);

-- Verificación (correr a mano después, solo lectura):
--   select id, name, email, role, taller_id from public.users order by id;
--   select id, nombre, codigo from public.talleres;
-- Esperado: 1 usuario con role = 'app' y taller_id null (Orlan);
-- 0 talleres (el vacío se borró). Si el taller de Orlan tuviera
-- carros, seguiría existiendo y habría que traspasarlo al patrón
-- a mano (no borrarlo).
