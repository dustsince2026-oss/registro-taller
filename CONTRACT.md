# Registro del Taller — versión compartida: CONTRATO

Proyecto nuevo e independiente de OnlyClick, mismo patrón de infraestructura
(GitHub + Vercel preset Node + Supabase). Todo en español. Sin Clip ni pagos.
Sin dominio (URL gratis de Vercel). PWA instalable.

LEER ANTES DE ESCRIBIR CÓDIGO:
- `~/AGENTS.md` (lecciones duras): entrypoint en vivo es `server.js`
  (los wrappers `api/*.js` NO se ejecutan en producción); Vercel preset
  "Node" (no "Other"); `vercel.json` SIN bloque `functions`; las tablas
  creadas por SQL en Supabase NO dan permisos DML a `service_role` por
  defecto (los GRANT van en el SQL).
- Patrones de código a copiar de `~/workspace/onlyclick-revert-diagnostico/`:
  `api/_lib/auth.js` (scrypt + token HMAC, 30 días), `api/_lib/store.js`
  (doble adaptador: archivo local `data/db.json` para desarrollo y
  Supabase con `@supabase/supabase-js` en producción), `server.js`
  (http nativo, estáticos + `dispatch()` de `api/_lib/handlers.js`).
- La versión personal actual (artifact slug `registro-del-taller`) tiene
  estas acciones: createjob, updatejob, deletejob, listjobs, get-job
  (implícito), setjobstatus, startwait, endwait, addpart, setpartstatus,
  removepart, addphoto, deletephoto, addextra, removeextra, assignworker,
  addadvance, removeadvance, listworkers, addworker, renameworker,
  deleteworker, seedworkers, listloans, addloan, addloanpayment,
  removeloanpayment, deleteloan, summary. La versión compartida debe
  tener TODAS, más auth/aprobación y PRESUPUESTOS (abajo).

## Identificación del carro: FLEXIBLE, nunca obligatoria

El carro se identifica por placas, o por número de serie, o por ninguno:
hay carros recién importados que todavía no tienen placas. En jobs y en
quotes, `placas` y `numero_serie` son opcionales y NUNCA bloquean guardar.
Los formularios no llevan `required` en esos campos y el servidor no los
valida como obligatorios. En tarjetas y detalle se muestra placas si hay,
si no el número de serie, y si no hay ninguno "Sin placas". Los buscadores
buscan por cliente, placas O número de serie.

## Roles y cuentas

- `dueno`: Orlan. Crea el taller, ve todo, aprueba cuentas.
- `patron`: el patrón. Ve todo lo mismo que Orlan. NO tiene poderes de
  aprobación. Los trabajadores NO tienen cuenta ni acceso.
- Un taller = una cuenta de taller (`talleres`). Cada usuario pertenece a
  UN taller (`users.taller_id`). TODAS las consultas se filtran por
  `taller_id` del usuario autenticado: un taller nunca ve datos de otro.
  (Multi-taller desde el inicio para venderlo luego a otros talleres;
  NO se construyen cobros ni planes.)

## Registro y aprobación (igual que fotógrafos en OnlyClick)

- Registro (`auth-register`): nombre, correo, contraseña. Dos caminos:
  1. Sin código: crea un taller nuevo (nombre del taller) y el usuario
     queda como `dueno`, `approved=true`, y recibe el `codigo_taller`
     (6 caracteres, ej. `A3K9Q2`) para compartir por WhatsApp.
  2. Con `codigoTaller`: se une a ese taller como `patron`,
     `approved=false` (pendiente). NO puede entrar hasta que el dueño
     lo apruebe.
- Login (`auth-login`): si `approved=false` responde
  `{ ok:false, reason:'pending' }` (cuenta pendiente de aprobación).
- El dueño ve pendientes (`list-pending-users`) y aprueba/rechaza
  (`approve-user`). Solo `dueno`.
- Auth propia (NO Supabase Auth): contraseñas scrypt + token HMAC
  firmado con `AUTH_SECRET` (30 días), mismo patrón que
  `onlyclick-revert-diagnostico/api/_lib/auth.js`. Token por header
  `Authorization: Bearer <token>`.

## Tablas (Postgres, snake_case; en JS se mapean a camelCase)

Archivo SQL: `migration-registro-taller-2026-12-10.sql` (lo escribe el
agente de backend o yo; el frontend NO lo necesita).

- `talleres` (id bigint PK, nombre text, codigo text UNIQUE, created_at)
- `users` (id, taller_id FK, name text, email text UNIQUE, password_hash
  text, role text 'dueno'|'patron', approved boolean default false,
  created_at)
- `workers` (id, taller_id FK, nombre text, activo boolean default true,
  orden int, created_at)
- `jobs` (id, taller_id FK, cliente_nombre text, cliente_telefono text,
  placas text nullable, numero_serie text nullable, marca_modelo text,
  color text, trabajo text,
  danos_previos text, fecha_ingreso date, fecha_salida_estimada date,
  estado text 'en_taller'|'esperando_partes'|'listo'|'entregado',
  presupuesto numeric default 0, anticipo numeric default 0,
  trabajador_id FK nullable, pago_trabajador numeric default 0,
  fecha_asignacion date nullable, fecha_entrega date nullable,
  notas text, created_at)
- `parts` (id, job_id FK, nombre text, estado text
  'falta'|'pedida'|'llegada', created_at)
- `photos` (id, job_id FK, storage_path text, nota text, created_at)
  (la foto vive en Supabase Storage, bucket `taller-fotos`; en la BD
  solo el path, NUNCA base64)
- `job_extras` (id, job_id FK, descripcion text, costo numeric, created_at)
- `job_advances` (id, job_id FK, monto numeric, fecha date, nota text,
  created_at)
- `wait_periods` (id, job_id FK, inicio date, fin date nullable, created_at)
- `loans` (id, taller_id FK, worker_id FK nullable, persona text,
  monto numeric, fecha date, created_at)
- `loan_payments` (id, loan_id FK, monto numeric, fecha date, nota text,
  created_at)
- `quotes` — PRESUPUESTOS PENDIENTES (id, taller_id FK,
  cliente_nombre text, cliente_telefono text, marca_modelo text,
  anio text, placas text nullable, numero_serie text nullable,
  color text, trabajo text, precio numeric,
  fecha date (fecha del presupuesto), estado text
  'pendiente'|'convertido'|'descartado', job_id FK nullable,
  notas text, created_at)

RLS activado en TODAS las tablas + GRANT select/insert/update/delete a
`service_role` + GRANT usage/select en TODAS las secuencias (lección
TallerYa: sin esto la API da "permission denied"). Bucket `taller-fotos`
privado (las fotos se sirven con URL firmada de 1 hora).

## Reglas de negocio (el servidor las calcula, nunca el cliente)

- Salida estimada ajustada: `fecha_salida_estimada` es la base.
  `dias_espera` = suma de días de `wait_periods` cerrados + días del
  periodo abierto (hoy - inicio). `salida_ajustada` = base + dias_espera.
  `start-wait` abre un periodo (solo si estado = esperando_partes y no
  hay uno abierto); `end-wait` lo cierra con fin = hoy y el carro vuelve
  a `en_taller`. `set-job-status` a `entregado` pone `fecha_entrega` =
  hoy; a `esperando_partes` abre espera; al salir de `esperando_partes`
  cierra la espera abierta.
- Totales del carro: `total = presupuesto + suma(extras)`.
  `saldo_cliente = total - anticipo`. `saldo_trabajador =
  pago_trabajador - suma(advances)`.
- Préstamos: `saldo_prestamo = monto - suma(pagos)`.
- `list-workers` devuelve por trabajador: trabajos activos, pago
  pendiente (suma de saldo_trabajador de sus trabajos no entregados),
  adelantos dados, saldo de préstamos.
- Borrar trabajador: sus trabajos quedan sin asignar (trabajador_id =
  null), sus préstamos y abonos se borran con él (igual que el artifact).
- Borrar carro: borra partes, extras, adelantos, periodos de espera y
  fotos (archivo de Storage también).

## API (todo POST /api/<nombre>, JSON, Bearer salvo auth-register/login)

Auth: `auth-register`, `auth-login`, `auth-status`, `list-pending-users`
(dueno), `approve-user` (dueno, {userId, approve}).
Carros: `list-jobs` (con partes, fotos con URL firmada, extras, adelantos,
periodos, totales y salida_ajustada), `create-job`, `update-job` {id, ...},
`delete-job` {id}, `get-job` {id}, `set-job-status` {id, estado},
`start-wait` {id}, `end-wait` {id}.
Partes: `add-part` {jobId, nombre}, `set-part-status` {partId, estado},
`remove-part` {partId}.
Fotos: `add-photo` multipart (campo `file` + `jobId` + `nota`), máx 8 MB,
jpg/png/webp; `delete-photo` {photoId}. En local se guarda en
`data/uploads/`; en Supabase en el bucket `taller-fotos` con path
`<taller_id>/<job_id>/<uuid>.<ext>`.
Extras: `add-extra` {jobId, descripcion, costo}, `remove-extra` {extraId}.
Trabajadores: `list-workers`, `add-worker` {nombre}, `rename-worker`
{id, nombre}, `delete-worker` {id}, `seed-workers` (crea Trabajador 1..5
si hay menos de 5), `assign-worker` {jobId, workerId|null,
pagoTrabajador}.
Adelantos: `add-advance` {jobId, monto, fecha, nota},
`remove-advance` {advanceId}.
Préstamos: `list-loans`, `add-loan` {workerId?, persona, monto, fecha},
`add-loan-payment` {loanId, monto, fecha, nota},
`remove-loan-payment` {id}, `delete-loan` {id}.
PRESUPUESTOS: `list-quotes` {q?} (busca por cliente, placas O numero_serie,
contiene, case-insensitive; sin q lista todos los pendientes primero),
`create-quote` {cliente_nombre, cliente_telefono, marca_modelo, anio,
placas?, numero_serie?, color, trabajo, precio, fecha, notas},
`update-quote` {id, ...campos}, `delete-quote` {id},
`convert-quote` {id, fechaIngreso?, fechaSalidaEstimada?} → crea el job
con TODOS los datos del presupuesto (cliente, carro, trabajo, precio →
presupuesto, numero_serie si hay, fecha del presupuesto queda en notas), fecha_ingreso =
fechaIngreso o hoy, fecha_salida_estimada = fechaSalidaEstimada o
hoy+7 días; marca el presupuesto `estado='convertido'`, `job_id` = nuevo
job; responde `{ ok:true, job }`.
Resumen: `summary` (conteo de carros por estado + pendientes).

TODA respuesta de escritura: `{ ok:true, ... }` o
`{ ok:false, error:'...' }`. Sin sesión: 401. Sin permiso (otro taller o
no dueño donde se exige): 403. Validar en servidor que el recurso
pertenece al `taller_id` del usuario en CADA endpoint.

## Frontend (public/)

Móvil primero, español, sin frameworks (JS plano, un solo `app.js`).
Pantallas: login / registro (con o sin código de taller) / app con 4
pestañas: Carros, Trabajadores, Préstamos, Presupuestos. El dueño ve
además "Aprobaciones" con contador de pendientes.
- Carros: lista con buscador, filtro por estado, tarjeta con cliente,
  carro, estado, salida ajustada (con "+N días por espera" si aplica),
  presupuesto/total. Detalle: datos, trabajo, daños, fotos (tomar con
  cámara `<input capture="camera">`, ver, borrar, nota por foto),
  partes (agregar/cambiar estado/borrar), extras, anticipo y desglose
  (presupuesto + extras = total, anticipo, saldo), asignación de
  trabajador (selector + cuánto le toca + fecha asignación), adelantos
  (agregar con monto/fecha/nota, borrar, saldo), botones de estado y
  espera, botón "Presupuesto JPG" (genera imagen con canvas: taller,
  cliente, carro, trabajo, extras, total, anticipo, saldo; compartir con
  `navigator.share` con archivo si se puede, si no descargar) y botón
  WhatsApp (abre `wa.me/<tel>` con el presupuesto en texto).
- Trabajadores: lista de 5 (sembrar si vacía), renombrar, agregar,
  borrar; al picar uno: sus trabajos con pago, adelantos y saldo, y sus
  préstamos con saldo.
- Préstamos: lista con persona, monto, abonos, saldo; agregar préstamo
  (elegir trabajador o escribir persona), agregar abono, borrar.
- Presupuestos: lista con buscador (cliente o placas), tarjeta con
  cliente, carro, trabajo, precio, fecha; crear/editar/borrar; botón
  "Pasar al taller" (convertir: pide fecha de ingreso y salida estimada,
  con valores por defecto hoy y hoy+7) → abre el carro creado.
- PWA: `manifest.json` + `sw.js` (caché de estáticos, red para /api).
  Iconos `icon-192.png` e `icon-512.png` (los genera el coordinador).
- Guardar el token en `localStorage`. Sin dependencias externas.
- NO inventar datos de ejemplo: la app arranca vacía salvo los 5
  trabajadores que se siembran al entrar a la pestaña.

## Archivos del proyecto

- `package.json` (solo `@supabase/supabase-js`; scripts: `start` →
  `node server.js`, `dev` igual)
- `server.js` (entrypoint: http nativo, sirve `public/`, `/api/*` →
  dispatch; NUNCA poner rutas en `api/*.js`)
- `vercel.json` (SOLO rewrite a server.js, SIN bloque `functions`)
- `api/_lib/auth.js`, `api/_lib/store.js`, `api/_lib/handlers.js`
  (store con doble adaptador: local JSON si NO hay SUPABASE_URL, si no
  Supabase; en Vercel sin variables la API responde error claro de
  configuración, no datos vacíos)
- `public/index.html`, `public/app.js`, `public/sw.js`,
  `public/manifest.json`, `public/icon-192.png`, `public/icon-512.png`
- `migration-registro-taller-2026-12-10.sql`
- `DEPLOY.md` (lo escribe el coordinador), `README.md`
- `.gitignore` (data/, node_modules/)
- Variables de entorno (SOLO nombres): `SUPABASE_URL`,
  `SUPABASE_SERVICE_ROLE_KEY`, `AUTH_SECRET`
