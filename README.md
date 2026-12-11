# Registro del Taller — versión compartida

App real para el taller de carrocería de Orlan, para que la usen él y su
patrón con cuentas y los mismos datos. Cada taller ve solo sus datos
(multi-taller desde el inicio, listo para venderse luego a otros talleres;
NO hay cobros ni planes construidos).

## Qué hace

- **Carros**: registro al ingresar (cliente, carro, trabajo, daños previos
  con fotos de evidencia y nota por foto), partes (falta / pedida /
  llegada), fecha de ingreso y salida estimada que se recorre sola un día
  por cada día en espera de partes. Al entrar un carro, arriba del
  detalle sale el cuadro de **fotos de entrada** para tomarle fotos de
  cómo llegó, ahí mismo.
- **Identificación flexible del carro**: placas, número de serie, o
  ninguno (carros recién importados sin placas). Nunca bloquea guardar.
- **Trabajadores**: 5 con nombre editable; por carro, cuánto le toca, día
  de asignación y fecha de entrega.
- **Presupuesto**: cuánto se cobró, extras dentro del trabajo (el total se
  actualiza solo), anticipo del cliente con desglose y saldo, imagen JPG
  del presupuesto para WhatsApp.
- **Adelantos**: por trabajo asignado, cuánto se le ha dado al trabajador
  y cuánto le falta.
- **Préstamos**: pestaña aparte, a quién, cuánto, abonos y saldo.
- **Presupuesto primero**: el presupuesto es el primer paso y la única
  captura de datos del carro. Al crearlo se elige qué sigue:
  **Se queda al trabajo** (entra directo a Carros),
  **Agendado** (con fecha; el botón "Ya llegó: ingresarlo al taller"
  se activa el día de la cita, con "Reagendar" para moverla) o
  **En espera** (queda guardado en Presupuestos, con el botón de
  ingreso siempre activo). Al ingresar, el carro se crea con toda la
  información y el precio, sin volver a capturar nada (solo salida
  estimada, anticipo y daños previos opcionales). El botón
  "+ Registrar carro (sin presupuesto)" es solo para el que llega sin
  presupuesto: abre el mismo formulario de presupuesto y sus datos
  también se guardan como presupuesto, así todo carro en el taller
  tiene su presupuesto detrás. Se buscan por cliente, placas o número
  de serie. En Carros y en Presupuestos aparece el aviso de llegadas
  ("Hoy llega" / "Mañana llega").
- **Cuentas**: Orlan es el **dueño de la aplicación** (ve todos los
  talleres, entra a cualquiera a ayudar y aprueba cuentas); el patrón
  es el **dueño de su taller** (lo crea él, queda pendiente hasta que
  Orlan lo aprueba, y su nombre sale con "(dueño)" en el encabezado).
  Con el código de su taller puede invitar más miembros. Otros
  talleres se registran igual: crean su taller, Orlan los aprueba y
  cada uno solo ve lo suyo. Los trabajadores no tienen cuenta.

## Estructura

- `server.js` — entrypoint local (http nativo; sirve `public/` y
  `/api/*`); exporta `handleRequest` para que lo reutilice la función
  serverless de Vercel.
- `api/index.js` — función serverless de Vercel para `/api/*`
  (envoltura de `handleRequest`).
- `api/_lib/handlers.js` — 41 endpoints (ver `CONTRACT.md`).
- `api/_lib/store.js` — doble adaptador: archivo local `data/db.json`
  (desarrollo) y Supabase (producción).
- `api/_lib/auth.js` — contraseñas scrypt + token HMAC (30 días).
- `public/` — PWA móvil en español (sin frameworks ni CDNs); fondo de
  taller (`taller-fondo.webp`), logo (`logo-taller.png`) e íconos
  (`icon-192.png`, `icon-512.png`, `icon.webp`).
- `migration-registro-taller-2026-12-10.sql` — 12 tablas + RLS + GRANTs
  + bucket privado `taller-fotos`.
- `migration-registro-taller-2026-12-11-presupuestos.sql` — estado
  `agendado` + `fecha_agendada` en `quotes` (presupuestos con 3
  opciones; correr después de la migración inicial).
- `migration-registro-taller-2026-12-11-roles.sql` — modelo de roles
  (rol `app` para el dueño de la aplicación, `taller_id` nullable,
  primera cuenta = dueño de la aplicación, borrado seguro del taller
  vacío de Orlan; correr después de las dos anteriores).
- `CONTRACT.md` — contrato completo (esquema, reglas, endpoints).
- `DEPLOY.md` — checklist de despliegue paso a paso.

## Desarrollo local

```bash
npm install   # solo para @supabase/supabase-js; sin variables usa el adaptador local
AUTH_SECRET=una-clave-larga npm run dev   # http://localhost:3000
```

Sin `SUPABASE_URL` la app guarda en `data/db.json` (solo pruebas, nunca
en Vercel: el sistema de archivos serverless es efímero).

## Variables de entorno (producción)

Solo nombres (los valores van en Vercel, nunca en el repo):

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `AUTH_SECRET` (clave larga inventada, solo para firmar las sesiones)
