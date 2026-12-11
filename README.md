# Registro del Taller — versión compartida

App real para el taller de carrocería de Orlan, para que la usen él y su
patrón con cuentas y los mismos datos. Cada taller ve solo sus datos
(multi-taller desde el inicio, listo para venderse luego a otros talleres;
NO hay cobros ni planes construidos).

## Qué hace

- **Carros**: registro al ingresar (cliente, carro, trabajo, daños previos
  con fotos de evidencia y nota por foto), partes (falta / pedida /
  llegada), fecha de ingreso y salida estimada que se recorre sola un día
  por cada día en espera de partes.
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
- **Presupuestos pendientes**: cotizaciones de carros que todavía no
  entran (cliente, carro, trabajo, precio, fecha); se buscan por cliente,
  placas o número de serie; con un toque se convierten en trabajo al
  taller con toda la información y el precio, sin volver a capturar nada.
- **Cuentas**: Orlan es dueño (crea el taller y aprueba cuentas); el
  patrón se registra con el código del taller y entra cuando Orlan lo
  aprueba. Los trabajadores no tienen cuenta.

## Estructura

- `server.js` — entrypoint (http nativo; sirve `public/` y `/api/*`).
- `api/_lib/handlers.js` — 41 endpoints (ver `CONTRACT.md`).
- `api/_lib/store.js` — doble adaptador: archivo local `data/db.json`
  (desarrollo) y Supabase (producción).
- `api/_lib/auth.js` — contraseñas scrypt + token HMAC (30 días).
- `public/` — PWA móvil en español (sin frameworks ni CDNs).
- `migration-registro-taller-2026-12-10.sql` — 12 tablas + RLS + GRANTs
  + bucket privado `taller-fotos`.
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
