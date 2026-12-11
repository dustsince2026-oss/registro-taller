# DESPLIEGUE — Registro del Taller (versión compartida)

Todo listo para desplegar. El despliegue se hace con el navegador (GitHub
web + Vercel + Supabase). NO se ha desplegado nada todavía: no existe
proyecto Supabase, repo ni proyecto Vercel para esta app.

Lecciones que ya se aplicaron en el código (de `~/AGENTS.md`):
- El entrypoint en vivo es `server.js` (los `api/*.js` NO se ejecutan).
- Vercel con preset **Node** (con "Other" la página carga pero `/api/*`
  da 404).
- `vercel.json` SIN bloque `functions` (este repo no tiene archivos de
  función en `api/`, solo `api/_lib/`).
- El SQL lleva RLS activado y GRANTs a `service_role` (sin esto la API
  da "permission denied").

## Orden de subida a GitHub (importante)

Vercel construye con CADA commit. Sube por carpetas, en este orden, para
que ningún commit intermedio falle el build por un archivo que falta:

1. Raíz: `package.json`, `server.js`, `vercel.json`, `.gitignore`,
   `README.md`, `DEPLOY.md`, `CONTRACT.md`,
   `migration-registro-taller-2026-12-10.sql`
2. `api/_lib/`: `auth.js`, `store.js`, `handlers.js`
3. `public/`: `index.html`, `app.js`, `sw.js`, `manifest.json`,
   `icon-192.png`, `icon-512.png`

NO subas `data/` (está en `.gitignore`; solo pruebas locales).

## Paso 1 — Proyecto Supabase nuevo (separado de OnlyClick)

1. En https://supabase.com/dashboard → New project.
2. Nombre: `registro-taller` (o el que prefieras). Región: la más cercana
   (us-east-1 va bien). Pon una contraseña de base de datos y guárdala.
3. Espera a que el proyecto esté listo.

## Paso 2 — Correr el SQL

1. En el proyecto nuevo: SQL Editor → New query.
2. Pega TODO el contenido de
   `migration-registro-taller-2026-12-10.sql` y corre (Run).
3. Debe crear 12 tablas (`talleres`, `users`, `workers`, `jobs`, `parts`,
   `photos`, `job_extras`, `job_advances`, `wait_periods`, `loans`,
   `loan_payments`, `quotes`), activar RLS en todas, dar los GRANTs a
   `service_role` y crear el bucket privado `taller-fotos`.
4. Verificar con estas consultas (deben devolver lo esperado):
   ```sql
   select count(*) from information_schema.tables
     where table_schema = 'public'
     and table_name in ('talleres','users','workers','jobs','parts','photos','job_extras','job_advances','wait_periods','loans','loan_payments','quotes');
   -- esperado: 12
   select count(*) from information_schema.tables
     where table_schema = 'public' and table_name in
     ('talleres','users','workers','jobs','parts','photos','job_extras','job_advances','wait_periods','loans','loan_payments','quotes')
     and row_security = true;
   -- esperado: 12
   select grantee, privilege_type from information_schema.role_table_grants
     where table_name = 'jobs' and grantee = 'service_role';
   -- esperado: SELECT, INSERT, UPDATE, DELETE
   select id, name, public from storage.buckets where id = 'taller-fotos';
   -- esperado: 1 fila, public = false
   ```

## Paso 3 — Repo GitHub nuevo

1. GitHub → New repository. Nombre sugerido: `registro-taller`.
   (Dueño: `dustsince2026-oss`, igual que OnlyClick; rama `main`.)
2. Sube los archivos por carpetas en el orden de arriba ("Add file >
   Upload files" sube todo a la carpeta que se está viendo).

## Paso 4 — Proyecto Vercel

1. Vercel → Add New → Project → Import el repo `registro-taller`.
2. **Framework Preset: Node** (NO "Other").
3. Sin comandos de build especiales (el proyecto no tiene build).
4. Variables de entorno (Environment Variables):
   - `SUPABASE_URL` = URL del proyecto Supabase nuevo
     (Settings → API → Project URL, `https://<ref>.supabase.co`)
   - `SUPABASE_SERVICE_ROLE_KEY` = llave service_role
     (Settings → API → service_role; NUNCA la anon, NUNCA en el repo)
   - `AUTH_SECRET` = una clave larga inventada (ej. 32+ caracteres
     aleatorios; solo firma las sesiones, no se comparte con nadie)
5. Deploy.

## Paso 5 — Verificación en vivo (curl, obligatoria)

Con la URL gratis de Vercel (`https://registro-taller-*.vercel.app`):

```bash
URL=https://registro-taller-XXXX.vercel.app
curl -s -o /dev/null -w "home: %{http_code}\n" $URL/
curl -s -X POST $URL/api/summary -H 'Content-Type: application/json' -d '{}'
# esperado: 401 {"ok":false,"error":"Inicia sesión para continuar."}
# (401 aquí es lo CORRECTO: la API exige sesión. Si da 404, el preset
#  de Vercel quedó en "Other" o el rewrite no llegó; si da 500 con
#  "configuración", falta una variable de entorno.)
```

## Paso 6 — Primer uso (cuentas)

1. **Orlan entra primero**: abre la app → "Crear cuenta" → nombre,
   correo, contraseña, nombre del taller (ej. "Taller Orlan").
   Queda como **dueño** y la app le muestra el **código del taller**
   (6 caracteres). Que lo apunte o lo mande por WhatsApp.
2. **El patrón**: abre la app → "Crear cuenta" → sus datos + el código
   del taller. Su cuenta queda **pendiente de aprobación** y el login
   le dice que espere.
3. **Orlan aprueba**: entra a la app → botón "Aprobaciones" → ve al
   patrón pendiente → "Aprobar". Desde ahí el patrón ya puede entrar
   con su correo y contraseña y ve exactamente lo mismo que Orlan.
4. En "Trabajadores", si la lista viene vacía, se siembran solos los 5
   trabajadores (Trabajador 1..5); Orlan les cambia el nombre.

## Paso 7 — Prueba de humo (con la app ya en vivo)

1. Registrar un carro **sin placas** (solo número de serie) → debe
   guardarse sin error.
2. Registrar un carro sin placas ni serie → debe guardarse.
3. Crear un presupuesto pendiente sin placas, buscarlo por número de
   serie, y convertirlo con "Pasar al taller" → el carro aparece con el
   precio y la serie, sin volver a capturar nada.
4. En un carro: agregar una parte, un extra (el total sube solo),
   asignar trabajador con pago, anotar un adelanto (el saldo baja),
   ponerlo en espera de partes (la salida se recorre).
5. En Préstamos: registrar un préstamo y un abono (el saldo baja).
6. Subir una foto de evidencia desde el teléfono (cámara) y verla en el
   detalle del carro.
7. Instalar la app: en Chrome del teléfono → menú ⋮ → "Agregar a
   pantalla de inicio" (o "Instalar aplicación") → queda el ícono RT.

## Qué falta para que quede en vivo

- [ ] El correo del patrón (para su cuenta; la crea él mismo con el
      código del taller, no hace falta dármelo a mí).
- [ ] Crear el proyecto Supabase nuevo y correr el SQL (pasos 1–2).
- [ ] Crear el repo GitHub y subir los archivos (paso 3).
- [ ] Crear el proyecto Vercel con preset Node + 3 variables (paso 4).
- [ ] Verificación en vivo + primer uso (pasos 5–7).
- [ ] (Opcional, después) Migrar los datos de la versión personal
      (artifact `registro-del-taller`) si Orlan ya registró carros ahí:
      hoy la versión compartida arranca vacía.

## Si algo falla

- `/api/*` da 404: el preset de Vercel quedó en "Other". Cambiar a
  "Node" y redeploy.
- API responde 500 de configuración: falta `SUPABASE_URL`,
  `SUPABASE_SERVICE_ROLE_KEY` o `AUTH_SECRET` en Vercel.
- API responde "permission denied for table ...": el SQL no corrió
  completo (faltan los GRANT). Volver a correr la migración.
- La página carga pero no entra ningún usuario: revisar que el SQL
  creó las tablas (consulta de verificación del paso 2).
- Un taller ve datos de otro taller: no debería pasar (todo se filtra
  por `taller_id` en el servidor); si pasa, avisarme antes de seguir
  usando la app.
