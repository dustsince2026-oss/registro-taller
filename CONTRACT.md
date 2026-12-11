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

## Roles y cuentas (decisión de Orlan 2026-12-11)

- `app`: DUEÑO DE LA APLICACIÓN (uno solo, la primera cuenta: Orlan).
  No tiene taller propio; ve TODOS los talleres, entra a cualquiera
  para ayudar a administrar y aprueba cuentas/talleres nuevos en
  "Aprobaciones". En la app ve una lista de talleres para elegir.
- `dueno`: DUEÑO DEL TALLER (quien lo crea). En el encabezado de su
  taller la app muestra su nombre con "(dueño)". Aprueba a los
  miembros de SU taller (los que entran con su código de 6 caracteres).
  Su cuenta queda pendiente hasta que el dueño de la aplicación la
  aprueba.
- `patron`: miembro de un taller (entra con el código del taller). Ve
  todo lo mismo que el dueño de su taller. NO tiene poderes de
  aprobación. Los trabajadores NO tienen cuenta ni acceso.
- Un taller = una cuenta de taller (`talleres`). Cada usuario pertenece
  a UN taller (`users.taller_id`), SALVO el dueño de la aplicación
  (`taller_id` null). TODAS las consultas se filtran por `taller_id`
  del usuario autenticado (el dueño de la aplicación pasa el taller
  que está viendo como `tallerId` en cada petición): un taller nunca
  ve datos de otro. (Multi-taller desde el inicio para venderlo luego
  a otros talleres; NO se construyen cobros ni planes.)

## Registro y aprobación (igual que fotógrafos en OnlyClick)

- Registro (`auth-register`): nombre, correo, contraseña. Tres caminos:
  1. Con `codigoTaller`: se une a ese taller como `patron`,
     `approved=false` (pendiente). NO puede entrar hasta que el dueño
     de ese taller (o el dueño de la aplicación) lo apruebe.
  2. Sin código y TODAVÍA NO HAY dueño de la aplicación: esta es la
     primera cuenta de la plataforma → queda como `app` (dueño de la
     aplicación), `approved=true`, SIN taller. No crea taller.
     (`auth-app-status` dice si ya hay dueño de la aplicación.)
  3. Sin código y ya hay dueño de la aplicación: crea un taller nuevo
     (nombre del taller) y queda como `dueno`, `approved=false`
     (pendiente). Recibe el `codigo_taller` (6 caracteres) para
     compartir por WhatsApp cuando lo aprueben.
- Login (`auth-login`): si `approved=false` responde
  `{ ok:false, reason:'pending' }` (cuenta pendiente de aprobación).
- Aprobaciones (`list-pending-users` / `approve-user`): el dueño de la
  aplicación ve TODAS las cuentas pendientes (dueños de talleres nuevos
  y patrones) y aprueba/rechaza a cualquiera. El dueño de un taller ve
  solo los pendientes de SU taller y solo aprueba patrones (a otro
  dueño lo aprueba el dueño de la aplicación).
- Auth propia (NO Supabase Auth): contraseñas scrypt + token HMAC
  firmado con `AUTH_SECRET` (30 días), mismo patrón que
  `onlyclick-revert-diagnostico/api/_lib/auth.js`. Token por header
  `Authorization: Bearer <token>`.

## Tablas (Postgres, snake_case; en JS se mapean a camelCase)

Archivo SQL: `migration-registro-taller-2026-12-10.sql` (lo escribe el
agente de backend o yo; el frontend NO lo necesita).

- `talleres` (id bigint PK, nombre text, codigo text UNIQUE, created_at)
- `users` (id, taller_id FK nullable — null para el dueño de la
  aplicación, name text, email text UNIQUE, password_hash
  text, role text 'app'|'dueno'|'patron', approved boolean default false,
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
- `quotes` — PRESUPUESTOS (id, taller_id FK,
  cliente_nombre text, cliente_telefono text, marca_modelo text,
  anio text, placas text nullable, numero_serie text nullable,
  color text, trabajo text, precio numeric,
  fecha date (fecha del presupuesto), estado text
  'pendiente'|'agendado'|'convertido'|'descartado',
  fecha_agendada date nullable (solo agendados), job_id FK nullable,
  notas text, created_at)
  Estados: 'pendiente' = En espera (sin fecha, ingreso siempre activo);
  'agendado' = con fecha_agendada (el ingreso se activa el día de la
  cita en adelante); 'convertido' = ya entró al taller (job_id);
  'descartado' = ya no vino / descartado.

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

Auth: `auth-register`, `auth-login`, `auth-status`, `auth-app-status`
(público: ¿ya hay dueño de la aplicación?), `list-talleres` (dueño de
la aplicación), `list-pending-users` (dueño de la aplicación o dueño
del taller), `approve-user` (dueño de la aplicación o dueño del taller,
{userId, approve}).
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
contiene, case-insensitive; sin q lista pendientes y agendados primero,
agendados por fecha_agendada), `create-quote` {cliente_nombre,
cliente_telefono, marca_modelo, anio, placas?, numero_serie?, color,
trabajo, precio, fecha, notas, outcome?, fechaAgendada?,
fechaIngreso?, fechaSalidaEstimada?, anticipo?} — outcome:
'se_queda' crea el carro en el taller de una vez (responde
`{ ok:true, quote, job }` con el presupuesto 'convertido');
'agendado' exige fechaAgendada y guarda estado 'agendado';
'en_espera' (por defecto) guarda estado 'pendiente'.
`update-quote` {id, ...campos, estado?, fechaAgendada?} — 'agendado'
exige fecha (la del parche o la que ya tenía); al volver a 'pendiente'
se borra fecha_agendada; 'convertido' no se puede poner por aquí
(usa convert-quote). `delete-quote` {id},
`convert-quote` {id, fechaIngreso?, fechaSalidaEstimada?, anticipo?} →
crea el job con TODOS los datos del presupuesto (cliente, carro, trabajo,
precio → presupuesto, numero_serie si hay, fecha del presupuesto queda en
notas), fecha_ingreso = fechaIngreso o hoy, fecha_salida_estimada =
fechaSalidaEstimada o hoy+7 días, anticipo = anticipo o 0; solo desde
'pendiente' o 'agendado', y un agendado solo a partir de su
fecha_agendada (antes devuelve 400); marca el presupuesto
`estado='convertido'`, `job_id` = nuevo job; responde `{ ok:true, job }`.
Resumen: `summary` (conteo de carros por estado + pendientes).

TODA respuesta de escritura: `{ ok:true, ... }` o
`{ ok:false, error:'...' }`. Sin sesión: 401. Sin permiso (otro taller o
no dueño donde se exige): 403. Validar en servidor que el recurso
pertenece al `taller_id` del usuario en CADA endpoint.

## Frontend (public/)

Móvil primero, español, sin frameworks (JS plano, un solo `app.js`).
Pantallas: login / registro (con o sin código de taller) / app con
pestañas en dos grupos: "Trabajos y presupuestos" (Carros,
Presupuestos) y "Trabajadores y préstamos" (Trabajadores, Préstamos).
Fondo fijo de taller (`taller-fondo.webp`: pintor en cabina de
pintura) con velo del color de fondo al 90%. Logo del taller
(`logo-taller.png`: carro azul con pistola de pintar, esquinas
redondeadas, 96×96) centrado arriba en las 4 vistas principales.
El dueño de la aplicación ve además "Talleres" (lista de todos los
talleres para entrar a uno) y "Aprobaciones" con contador de
pendientes. El dueño de un taller ve "Aprobaciones" con los pendientes
de su propio taller. El encabezado muestra el nombre del taller y el
nombre de SU dueño con "(dueño)".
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
  **Fotos de entrada:** cuando un carro entra al taller, arriba del
  detalle sale un cuadro destacado ("Fotos de entrada") para tomarle
  fotos de cómo llegó, con cámara y nota; aparece mientras el carro no
  tenga fotos. La sección de Fotos del detalle se queda para las demás
  fotos.
- Trabajadores: lista de 5 (sembrar si vacía), renombrar, agregar,
  borrar; al picar uno: sus trabajos con pago, adelantos y saldo, y sus
  préstamos con saldo.
- Préstamos: lista con persona, monto, abonos, saldo; agregar préstamo
  (elegir trabajador o escribir persona), agregar abono, borrar.
- Presupuestos (presupuesto primero, 2026-12-10): el presupuesto es el
  primer paso y la única captura de datos del carro. Lista con buscador
  (cliente o placas), tarjeta con cliente, carro, trabajo, precio, fecha
  y estado ("En espera", "Agendado", "Convertido", "Descartado"); al
  crear se elige "Se queda al trabajo" (pide ingreso, salida estimada,
  anticipo y daños previos opcionales y el carro pasa directo a Carros),
  "Agendado" (pide fecha) o "En espera". Al ingresar un carro (por
  "Se queda" o por "Ya llegó") NO se vuelve a llenar nada: toma todo del
  presupuesto y solo pide salida estimada, anticipo y daños previos
  opcionales. El botón "+ Registrar carro (sin presupuesto)" de Carros
  es solo para el que llega sin presupuesto: abre el mismo formulario de
  presupuesto con "Se queda" fijo, y sus datos también se guardan como
  presupuesto. En el servidor, `create-job` directo también crea el
  presupuesto ya convertido ligado al carro (`autoQuoteForJob`), así
  TODO carro en el taller tiene su presupuesto detrás, sin importar por
  qué camino entró (el presupuesto es la única fuente de datos).
  En un agendado, el botón "Ya llegó: ingresarlo al taller" está
  desactivado hasta el día de la cita (ese día se activa y pide fecha
  de ingreso, salida estimada, anticipo y daños previos opcionales);
  "Reagendar" mueve la fecha, "Quitar la fecha" lo vuelve a "En espera"
  y "Ya no vino" lo descarta. En un presupuesto en espera el botón de
  ingreso está siempre activo y hay "Agendar su llegada" para ponerle
  fecha. Banner "Aviso de llegadas" ("Hoy llega" / "Mañana llega") en
  Carros y en Presupuestos. El aviso de la tarde anterior (~17:45) NO
  lo manda esta app: necesita su propio mecanismo programado.
- PWA: `manifest.json` + `sw.js` (caché de estáticos, red para /api).
  Iconos `icon-192.png`, `icon-512.png` e `icon.webp` (carro azul con
  pistola de pintar, igual que el logo).
- Guardar el token en `localStorage`. Sin dependencias externas.
- NO inventar datos de ejemplo: la app arranca vacía salvo los 5
  trabajadores que se siembran al entrar a la pestaña.

## Archivos del proyecto

- `package.json` (solo `@supabase/supabase-js`; scripts: `start` →
  `node server.js`, `dev` igual)
- `server.js` (entrypoint local: http nativo, sirve `public/`,
  `/api/*` → dispatch; exporta `handleRequest` para la función
  serverless de Vercel; NUNCA poner rutas en `api/*.js` salvo la
  envoltura)
- `api/index.js` (función serverless de Vercel para `/api/*`:
  envoltura de `handleRequest` de `server.js`)
- `vercel.json` (rewrites: `/api/*` → función, resto → SPA)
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
