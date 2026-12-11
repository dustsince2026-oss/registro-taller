'use strict';
// Lógica de la app, independiente del transporte (Vercel o servidor local).
// Cada endpoint recibe { store, body, query, token, file } y devuelve
// { status, data }. Toda respuesta de escritura es { ok:true, ... } o
// { ok:false, error:'...' }. Sin sesión: 401. Sin permiso (otro taller o
// no dueño donde se exige): 403.
//
// Reglas que el SERVIDOR calcula (nunca el cliente):
// - salida_ajustada = fecha_salida_estimada + dias_espera (periodos
//   cerrados + periodo abierto hasta hoy).
// - total del carro = presupuesto + suma(extras); saldo_cliente =
//   total - anticipo; saldo_trabajador = pago_trabajador - suma(adelantos).
// - saldo_prestamo = monto - suma(abonos).
// - El carro se identifica por placas O por numero_serie O por ninguno:
//   las placas NUNCA son obligatorias (carros recién importados sin
//   placas). En ningún endpoint se valida placas como requerido.
const crypto = require('crypto');
const { getStore } = require('./store');
const { hashPassword, verifyPassword, signToken, verifyToken, publicUser } = require('./auth');

function err(status, message) { const e = new Error(message); e.status = status; return e; }
function ok(data, status) { return { status: status || 200, data: { ok: true, ...data } }; }

const ESTADOS_JOB = ['en_taller', 'esperando_partes', 'listo', 'entregado'];
const ESTADOS_PART = ['falta', 'pedida', 'llegada'];
const ESTADOS_QUOTE = ['pendiente', 'convertido', 'descartado'];
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const PHOTO_MIMES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

// ---- Fechas (YYYY-MM-DD, hora de Tijuana: el taller está en Ensenada) ----
// OJO: toISOString() da la fecha UTC y en la tarde en Tijuana ya es otro
// día en UTC; todas las fechas de negocio (ingreso, espera, adelantos)
// se calculan con la fecha de Tijuana.
function todayStr() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Tijuana', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const g = (t) => parts.find((p) => p.type === t).value;
  return `${g('year')}-${g('month')}-${g('day')}`;
}
function addDaysStr(dateStr, n) {
  const d = new Date(String(dateStr).slice(0, 10) + 'T00:00:00Z');
  if (Number.isNaN(d.getTime())) return todayStr();
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function daysBetween(a, b) {
  const da = new Date(String(a).slice(0, 10) + 'T00:00:00Z');
  const db = new Date(String(b).slice(0, 10) + 'T00:00:00Z');
  if (Number.isNaN(da.getTime()) || Number.isNaN(db.getTime())) return 0;
  return Math.round((db - da) / 86400000);
}
function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
function num(v, def) { const n = Number(v); return Number.isFinite(n) ? n : (def || 0); }
function cleanStr(v) { return String(v == null ? '' : v).trim(); }
function cleanOrNull(v) { const s = cleanStr(v); return s ? s : null; }
function validDate(v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null; }

// ---- Sesión y permisos ----
async function currentUser(store, token) {
  const id = verifyToken(token);
  if (!id) return null;
  return store.findUserById(id);
}
function requireAuth(user) {
  if (!user) throw err(401, 'Inicia sesión para continuar.');
  if (user.approved === false) throw err(403, 'Tu cuenta está pendiente de aprobación por el dueño del taller.');
  return user;
}
function requireDueno(user) {
  requireAuth(user);
  if (user.role !== 'dueno') throw err(403, 'Solo el dueño del taller puede hacer eso.');
  return user;
}
async function tallerOf(store, user) {
  return store.findTallerById(user.tallerId);
}
// Un recurso pertenece al taller del usuario o no existe / no es suyo.
function assertSameTaller(user, tallerId, what) {
  if (tallerId == null || Number(tallerId) !== Number(user.tallerId)) throw err(403, (what || 'El recurso') + ' pertenece a otro taller.');
}
async function assertJob(store, user, jobId) {
  const job = await store.getJob(jobId);
  if (!job) throw err(404, 'Carro no encontrado.');
  assertSameTaller(user, job.tallerId, 'El carro');
  return job;
}
async function assertQuote(store, user, quoteId) {
  const q = await store.getQuote(quoteId);
  if (!q) throw err(404, 'Presupuesto no encontrado.');
  assertSameTaller(user, q.tallerId, 'El presupuesto');
  return q;
}
async function assertLoan(store, user, loanId) {
  const loan = await store.getLoan(loanId);
  if (!loan) throw err(404, 'Préstamo no encontrado.');
  assertSameTaller(user, loan.tallerId, 'El préstamo');
  return loan;
}
async function assertWorker(store, user, workerId) {
  const w = await store.getWorker(workerId);
  if (!w) throw err(404, 'Trabajador no encontrado.');
  assertSameTaller(user, w.tallerId, 'El trabajador');
  return w;
}
async function jobChildren(store, job, token) {
  const [parts, photos, extras, advances, waits] = await Promise.all([
    store.listParts(job.id), store.listPhotos(job.id), store.listExtras(job.id),
    store.listAdvances(job.id), store.listWaits(job.id),
  ]);
  const photosConUrl = [];
  for (const p of photos) {
    let url = await store.photoUrl(p);
    // En local la foto se sirve por /api/photo-file y el token va en la
    // URL (un <img> no manda el header Bearer).
    if (store.kind === 'file' && token) url += '&token=' + encodeURIComponent(token);
    photosConUrl.push({ ...p, url });
  }
  const hoy = todayStr();
  let diasEspera = 0;
  for (const w of waits) {
    const fin = w.fin || hoy;
    diasEspera += Math.max(0, daysBetween(w.inicio, fin));
  }
  const totalExtras = round2(extras.reduce((s, e) => s + Number(e.costo || 0), 0));
  const total = round2(Number(job.presupuesto || 0) + totalExtras);
  const totalAdelantos = round2(advances.reduce((s, a) => s + Number(a.monto || 0), 0));
  return {
    ...job,
    parts, photos: photosConUrl, extras, advances, waits,
    totalExtras, total,
    saldoCliente: round2(total - Number(job.anticipo || 0)),
    totalAdelantos,
    saldoTrabajador: round2(Number(job.pagoTrabajador || 0) - totalAdelantos),
    diasEspera,
    salidaAjustada: job.fechaSalidaEstimada ? addDaysStr(job.fechaSalidaEstimada, diasEspera) : null,
  };
}
async function enrichLoan(store, loan) {
  const pagos = await store.listLoanPayments(loan.id);
  const totalPagado = round2(pagos.reduce((s, p) => s + Number(p.monto || 0), 0));
  return { ...loan, pagos, totalPagado, saldo: round2(Number(loan.monto || 0) - totalPagado) };
}

// Código de taller: 6 caracteres sin los confusos (0/O, 1/I/L).
const CODIGO_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function makeCodigoTaller() {
  let out = '';
  for (let i = 0; i < 6; i++) out += CODIGO_CHARS[crypto.randomInt(CODIGO_CHARS.length)];
  return out;
}

// ---- Transiciones de estado del carro (con periodos de espera) ----
// A 'entregado': fecha_entrega = hoy. A 'esperando_partes': abre espera
// si no hay una abierta. Al salir de 'esperando_partes': cierra la
// espera abierta con fin = hoy. Al salir de 'entregado': se limpia la
// fecha de entrega (el carro vuelve al taller).
async function applyJobStatus(store, job, nuevo) {
  const hoy = todayStr();
  const open = await store.getOpenWait(job.id);
  const leavingEspera = job.estado === 'esperando_partes' && nuevo !== 'esperando_partes';
  if (nuevo === 'esperando_partes' && !open) {
    await store.addWait({ jobId: job.id, inicio: hoy, fin: null });
  }
  if (leavingEspera && open) {
    await store.updateWait(open.id, { fin: hoy });
  }
  const patch = { estado: nuevo };
  if (nuevo === 'entregado') patch.fechaEntrega = hoy;
  if (nuevo !== 'entregado' && job.estado === 'entregado') patch.fechaEntrega = null;
  return store.updateJob(job.id, patch);
}

// ================= Auth y aprobación =================
async function register(store, b) {
  const name = cleanStr(b.name);
  const email = cleanStr(b.email).toLowerCase();
  const password = String(b.password || '');
  if (!name) throw err(400, 'Escribe tu nombre.');
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw err(400, 'Escribe un correo válido.');
  if (password.length < 6) throw err(400, 'La contraseña debe tener al menos 6 caracteres.');
  const existing = await store.findUserByEmail(email);
  if (existing) throw err(400, 'Ese correo ya tiene cuenta. Inicia sesión.');
  const codigoTaller = cleanStr(b.codigoTaller).toUpperCase();
  if (codigoTaller) {
    const taller = await store.findTallerByCodigo(codigoTaller);
    if (!taller) throw err(400, 'Código de taller no válido. Pídele el código al dueño del taller.');
    const user = await store.createUser({ tallerId: taller.id, name, email, passwordHash: hashPassword(password), role: 'patron', approved: false });
    return ok({ pending: true, message: 'Cuenta creada. Quedaste pendiente de aprobación por el dueño del taller.', user: publicUser(user, taller) });
  }
  const tallerNombre = cleanStr(b.tallerNombre);
  if (!tallerNombre) throw err(400, 'Escribe el nombre del taller.');
  let codigo = '';
  for (let i = 0; i < 10; i++) {
    const c = makeCodigoTaller();
    if (!(await store.findTallerByCodigo(c))) { codigo = c; break; }
  }
  if (!codigo) throw err(500, 'No se pudo generar el código del taller. Inténtalo de nuevo.');
  const taller = await store.createTaller({ nombre: tallerNombre, codigo });
  const user = await store.createUser({ tallerId: taller.id, name, email, passwordHash: hashPassword(password), role: 'dueno', approved: true });
  return ok({ token: signToken(user.id), user: publicUser(user, taller), codigoTaller: taller.codigo, taller: { id: taller.id, nombre: taller.nombre, codigo: taller.codigo } });
}

async function login(store, b) {
  const email = cleanStr(b.email).toLowerCase();
  const password = String(b.password || '');
  const user = email ? await store.findUserByEmail(email) : null;
  if (!user || !verifyPassword(password, user.passwordHash)) {
    throw err(401, 'Correo o contraseña incorrectos.');
  }
  if (user.approved === false) {
    return { status: 200, data: { ok: false, reason: 'pending', error: 'Tu cuenta está pendiente de aprobación por el dueño del taller.' } };
  }
  const taller = await tallerOf(store, user);
  return ok({ token: signToken(user.id), user: publicUser(user, taller) });
}

async function authStatus(store, token) {
  const user = await currentUser(store, token);
  if (!user) throw err(401, 'Inicia sesión para continuar.');
  const taller = await tallerOf(store, user);
  return ok({ user: publicUser(user, taller), pending: user.approved === false });
}

async function listPendingUsers(store, user) {
  requireDueno(user);
  const rows = await store.listPendingUsers(user.tallerId);
  const taller = await tallerOf(store, user);
  return ok({ users: rows.map(u => publicUser(u, taller)) });
}

async function approveUser(store, user, b) {
  requireDueno(user);
  const targetId = Number(b.userId);
  if (!targetId) throw err(400, 'Falta el usuario.');
  const target = await store.findUserById(targetId);
  if (!target) throw err(404, 'Usuario no encontrado.');
  assertSameTaller(user, target.tallerId, 'El usuario');
  if (target.role === 'dueno') throw err(400, 'El dueño no necesita aprobación.');
  if (b.approve === false || b.approve === 'false') {
    await store.deleteUser(target.id);
    return ok({ approved: false, rejected: true, message: 'Solicitud rechazada.' });
  }
  const updated = await store.updateUser(target.id, { approved: true });
  return ok({ approved: true, user: publicUser(updated) });
}

// ================= Carros =================
async function listJobs(store, user, token) {
  requireAuth(user);
  const jobs = await store.listJobs(user.tallerId);
  const out = [];
  for (const j of jobs) out.push(await jobChildren(store, j, token));
  return ok({ jobs: out });
}

async function createJob(store, user, b) {
  requireAuth(user);
  const clienteNombre = cleanStr(b.clienteNombre);
  if (!clienteNombre) throw err(400, 'Escribe el nombre del cliente.');
  // Placas y numeroSerie son OPCIONALES (carro recién importado sin
  // placas, o identificado solo por número de serie, o sin ninguno).
  const hoy = todayStr();
  const trabajadorId = b.trabajadorId != null && b.trabajadorId !== '' ? Number(b.trabajadorId) : null;
  if (trabajadorId != null) {
    const w = await store.getWorker(trabajadorId);
    if (!w || Number(w.tallerId) !== Number(user.tallerId)) throw err(400, 'Trabajador no válido.');
  }
  const job = await store.createJob({
    tallerId: user.tallerId,
    clienteNombre,
    clienteTelefono: cleanStr(b.clienteTelefono),
    placas: cleanOrNull(b.placas),
    numeroSerie: cleanOrNull(b.numeroSerie),
    marcaModelo: cleanStr(b.marcaModelo),
    color: cleanStr(b.color),
    trabajo: cleanStr(b.trabajo),
    danosPrevios: cleanStr(b.danosPrevios),
    fechaIngreso: validDate(b.fechaIngreso) || hoy,
    fechaSalidaEstimada: validDate(b.fechaSalidaEstimada) || addDaysStr(hoy, 7),
    estado: 'en_taller',
    presupuesto: num(b.presupuesto, 0),
    anticipo: num(b.anticipo, 0),
    trabajadorId,
    pagoTrabajador: num(b.pagoTrabajador, 0),
    fechaAsignacion: validDate(b.fechaAsignacion),
    notas: cleanStr(b.notas),
  });
  return ok({ job: await jobChildren(store, job, null) }, 201);
}

function jobPatchFromBody(b) {
  const p = {};
  if (b.clienteNombre !== undefined) p.clienteNombre = cleanStr(b.clienteNombre);
  if (b.clienteTelefono !== undefined) p.clienteTelefono = cleanStr(b.clienteTelefono);
  if (b.placas !== undefined) p.placas = cleanOrNull(b.placas);
  if (b.numeroSerie !== undefined) p.numeroSerie = cleanOrNull(b.numeroSerie);
  if (b.marcaModelo !== undefined) p.marcaModelo = cleanStr(b.marcaModelo);
  if (b.color !== undefined) p.color = cleanStr(b.color);
  if (b.trabajo !== undefined) p.trabajo = cleanStr(b.trabajo);
  if (b.danosPrevios !== undefined) p.danosPrevios = cleanStr(b.danosPrevios);
  if (b.fechaIngreso !== undefined) p.fechaIngreso = validDate(b.fechaIngreso);
  if (b.fechaSalidaEstimada !== undefined) p.fechaSalidaEstimada = validDate(b.fechaSalidaEstimada);
  if (b.presupuesto !== undefined) p.presupuesto = num(b.presupuesto, 0);
  if (b.anticipo !== undefined) p.anticipo = num(b.anticipo, 0);
  if (b.trabajadorId !== undefined) p.trabajadorId = (b.trabajadorId == null || b.trabajadorId === '') ? null : Number(b.trabajadorId);
  if (b.pagoTrabajador !== undefined) p.pagoTrabajador = num(b.pagoTrabajador, 0);
  if (b.fechaAsignacion !== undefined) p.fechaAsignacion = validDate(b.fechaAsignacion);
  if (b.fechaEntrega !== undefined) p.fechaEntrega = validDate(b.fechaEntrega);
  if (b.notas !== undefined) p.notas = cleanStr(b.notas);
  return p;
}

async function updateJob(store, user, b, token) {
  requireAuth(user);
  const job = await assertJob(store, user, b.id);
  const patch = jobPatchFromBody(b);
  if (patch.clienteNombre !== undefined && !patch.clienteNombre) throw err(400, 'Escribe el nombre del cliente.');
  if (patch.trabajadorId != null) {
    const w = await store.getWorker(patch.trabajadorId);
    if (!w || Number(w.tallerId) !== Number(user.tallerId)) throw err(400, 'Trabajador no válido.');
  }
  // Si viene estado, pasa por las transiciones (esperas / entrega).
  let updated = job;
  if (b.estado !== undefined) {
    if (!ESTADOS_JOB.includes(b.estado)) throw err(400, 'Estado no válido.');
    if (b.estado !== job.estado) updated = await applyJobStatus(store, job, b.estado);
    delete patch.estado;
  }
  if (Object.keys(patch).length) updated = await store.updateJob(job.id, patch);
  return ok({ job: await jobChildren(store, updated, token) });
}

async function deleteJob(store, user, b) {
  requireAuth(user);
  const job = await assertJob(store, user, b.id);
  const photos = await store.listPhotos(job.id);
  for (const p of photos) await store.deletePhoto(p.id);
  await store.deletePartsByJob(job.id);
  await store.deleteExtrasByJob(job.id);
  await store.deleteAdvancesByJob(job.id);
  await store.deleteWaitsByJob(job.id);
  await store.deleteJob(job.id);
  return ok({ deleted: true });
}

async function getJob(store, user, b, token) {
  requireAuth(user);
  const job = await assertJob(store, user, b.id);
  return ok({ job: await jobChildren(store, job, token) });
}

async function setJobStatus(store, user, b, token) {
  requireAuth(user);
  if (!ESTADOS_JOB.includes(b.estado)) throw err(400, 'Estado no válido.');
  const job = await assertJob(store, user, b.id);
  const updated = b.estado === job.estado ? job : await applyJobStatus(store, job, b.estado);
  return ok({ job: await jobChildren(store, updated, token) });
}

async function startWait(store, user, b, token) {
  requireAuth(user);
  const job = await assertJob(store, user, b.id);
  if (job.estado !== 'esperando_partes') throw err(400, 'El carro debe estar en espera de partes para abrir un periodo de espera.');
  const open = await store.getOpenWait(job.id);
  if (open) throw err(400, 'Ya hay un periodo de espera abierto para este carro.');
  await store.addWait({ jobId: job.id, inicio: todayStr(), fin: null });
  return ok({ job: await jobChildren(store, job, token) });
}

async function endWait(store, user, b, token) {
  requireAuth(user);
  const job = await assertJob(store, user, b.id);
  const open = await store.getOpenWait(job.id);
  if (!open) throw err(400, 'No hay un periodo de espera abierto para este carro.');
  await store.updateWait(open.id, { fin: todayStr() });
  const updated = job.estado === 'esperando_partes'
    ? await store.updateJob(job.id, { estado: 'en_taller' })
    : job;
  return ok({ job: await jobChildren(store, updated, token) });
}

// ================= Partes =================
async function addPart(store, user, b, token) {
  requireAuth(user);
  const job = await assertJob(store, user, b.jobId);
  const nombre = cleanStr(b.nombre);
  if (!nombre) throw err(400, 'Escribe el nombre de la parte.');
  const part = await store.addPart({ jobId: job.id, nombre, estado: 'falta' });
  return ok({ part, job: await jobChildren(store, job, token) }, 201);
}
async function setPartStatus(store, user, b, token) {
  requireAuth(user);
  if (!ESTADOS_PART.includes(b.estado)) throw err(400, 'Estado de parte no válido.');
  const part = await store.getPart(b.partId);
  if (!part) throw err(404, 'Parte no encontrada.');
  const job = await assertJob(store, user, part.jobId);
  const updated = await store.updatePart(part.id, { estado: b.estado });
  return ok({ part: updated, job: await jobChildren(store, job, token) });
}
async function removePart(store, user, b) {
  requireAuth(user);
  const part = await store.getPart(b.partId);
  if (!part) throw err(404, 'Parte no encontrada.');
  await assertJob(store, user, part.jobId);
  await store.deletePart(part.id);
  return ok({ deleted: true });
}

// ================= Fotos =================
// add-photo: multipart (campo `file` + `jobId` + `nota`), máx 8 MB,
// jpg/png/webp. server.js pone el archivo en req.file; también se acepta
// JSON con fileBase64 + fileMimeType (mismo límite y mismos tipos).
async function addPhoto(store, user, b, req, token) {
  requireAuth(user);
  const job = await assertJob(store, user, b.jobId);
  let buffer = null;
  let mimeType = '';
  if (req.file && req.file.buffer) {
    buffer = req.file.buffer;
    mimeType = String(req.file.mimeType || '').toLowerCase();
  } else if (b.fileBase64) {
    mimeType = String(b.fileMimeType || '').toLowerCase();
    try { buffer = Buffer.from(String(b.fileBase64), 'base64'); } catch (_) { buffer = null; }
  }
  if (!buffer || !buffer.length) throw err(400, 'No llegó ninguna foto.');
  if (buffer.length > MAX_PHOTO_BYTES) throw err(400, 'La foto no puede pesar más de 8 MB.');
  const ext = PHOTO_MIMES[mimeType];
  if (!ext) throw err(400, 'La foto debe ser JPG, PNG o WebP.');
  const photo = await store.createPhoto({ jobId: job.id, tallerId: user.tallerId, nota: cleanStr(b.nota), mimeType, ext, buffer });
  let url = await store.photoUrl(photo);
  if (store.kind === 'file' && token) url += '&token=' + encodeURIComponent(token);
  return ok({ photo: { ...photo, url }, job: await jobChildren(store, job, token) }, 201);
}
async function deletePhoto(store, user, b) {
  requireAuth(user);
  const photo = await store.getPhoto(b.photoId);
  if (!photo) throw err(404, 'Foto no encontrada.');
  await assertJob(store, user, photo.jobId);
  await store.deletePhoto(photo.id);
  return ok({ deleted: true });
}
async function photoFile(store, user, query) {
  // Archivo de foto: el token va en la URL (?token=) porque un <img>
  // no manda el header Bearer. Sin sesión o sin permiso: 403/401.
  if (!user) throw err(401, 'Inicia sesión para continuar.');
  requireAuth(user);
  const photo = await store.getPhoto(query.photoId);
  if (!photo) throw err(404, 'Foto no encontrada.');
  await assertJob(store, user, photo.jobId);
  const bytes = await store.readPhotoBytes(photo);
  return { file: { bytes, mimeType: photo.mimeType || 'image/jpeg', filename: photo.storagePath || 'foto.jpg', inline: true, cacheable: false } };
}

// ================= Extras =================
async function addExtra(store, user, b, token) {
  requireAuth(user);
  const job = await assertJob(store, user, b.jobId);
  const descripcion = cleanStr(b.descripcion);
  if (!descripcion) throw err(400, 'Escribe la descripción del extra.');
  const costo = num(b.costo, 0);
  if (costo < 0) throw err(400, 'El costo no puede ser negativo.');
  const extra = await store.addExtra({ jobId: job.id, descripcion, costo });
  return ok({ extra, job: await jobChildren(store, job, token) }, 201);
}
async function removeExtra(store, user, b) {
  requireAuth(user);
  const extra = await store.getExtra(b.extraId);
  if (!extra) throw err(404, 'Extra no encontrado.');
  await assertJob(store, user, extra.jobId);
  await store.deleteExtra(extra.id);
  return ok({ deleted: true });
}

// ================= Trabajadores =================
async function listWorkers(store, user) {
  requireAuth(user);
  const workers = await store.listWorkers(user.tallerId);
  const out = [];
  for (const w of workers) {
    const jobs = await store.listJobsByWorker(user.tallerId, w.id);
    const activos = jobs.filter(j => j.estado !== 'entregado');
    let pagoPendiente = 0;
    let adelantosDados = 0;
    const trabajos = [];
    for (const j of activos) {
      const advances = await store.listAdvances(j.id);
      const totalAdelantos = round2(advances.reduce((s, a) => s + Number(a.monto || 0), 0));
      pagoPendiente += round2(Number(j.pagoTrabajador || 0) - totalAdelantos);
      adelantosDados += totalAdelantos;
      trabajos.push({
        id: j.id, clienteNombre: j.clienteNombre, marcaModelo: j.marcaModelo,
        placas: j.placas, numeroSerie: j.numeroSerie, estado: j.estado,
        pagoTrabajador: round2(Number(j.pagoTrabajador || 0)),
        adelantos: totalAdelantos,
        saldoTrabajador: round2(Number(j.pagoTrabajador || 0) - totalAdelantos),
      });
    }
    const loans = await store.listLoansByWorker(w.id);
    let saldoPrestamos = 0;
    const prestamos = [];
    for (const l of loans) {
      const enriched = await enrichLoan(store, l);
      saldoPrestamos += enriched.saldo;
      prestamos.push(enriched);
    }
    out.push({
      ...w,
      trabajosActivos: activos.length,
      pagoPendiente: round2(pagoPendiente),
      adelantosDados: round2(adelantosDados),
      saldoPrestamos: round2(saldoPrestamos),
      trabajos, prestamos,
    });
  }
  return ok({ workers: out });
}
async function addWorker(store, user, b) {
  requireAuth(user);
  const nombre = cleanStr(b.nombre);
  if (!nombre) throw err(400, 'Escribe el nombre del trabajador.');
  const workers = await store.listWorkers(user.tallerId);
  const worker = await store.createWorker({ tallerId: user.tallerId, nombre, activo: true, orden: workers.length });
  return ok({ worker }, 201);
}
async function renameWorker(store, user, b) {
  requireAuth(user);
  const w = await assertWorker(store, user, b.id);
  const nombre = cleanStr(b.nombre);
  if (!nombre) throw err(400, 'Escribe el nombre del trabajador.');
  const updated = await store.updateWorker(w.id, { nombre });
  return ok({ worker: updated });
}
async function deleteWorker(store, user, b) {
  requireAuth(user);
  const w = await assertWorker(store, user, b.id);
  // Sus trabajos quedan sin asignar; sus préstamos y abonos se borran.
  const jobs = await store.listJobsByWorker(user.tallerId, w.id);
  for (const j of jobs) await store.updateJob(j.id, { trabajadorId: null });
  const loans = await store.listLoansByWorker(w.id);
  for (const l of loans) await store.deleteLoan(l.id);
  await store.deleteWorker(w.id);
  return ok({ deleted: true });
}
async function seedWorkers(store, user) {
  requireAuth(user);
  const workers = await store.listWorkers(user.tallerId);
  const existingNames = new Set(workers.map(w => String(w.nombre || '').trim().toLowerCase()));
  let created = [];
  let total = workers.length;
  for (let n = 1; n <= 5 && total < 5; n++) {
    const nombre = 'Trabajador ' + n;
    if (existingNames.has(nombre.toLowerCase())) continue;
    const w = await store.createWorker({ tallerId: user.tallerId, nombre, activo: true, orden: total });
    created.push(w);
    existingNames.add(nombre.toLowerCase());
    total++;
  }
  return ok({ workers: await store.listWorkers(user.tallerId), created: created.length });
}
async function assignWorker(store, user, b, token) {
  requireAuth(user);
  const job = await assertJob(store, user, b.jobId);
  const workerId = (b.workerId == null || b.workerId === '') ? null : Number(b.workerId);
  const patch = {};
  if (workerId != null) {
    const w = await store.getWorker(workerId);
    if (!w || Number(w.tallerId) !== Number(user.tallerId)) throw err(400, 'Trabajador no válido.');
    patch.trabajadorId = workerId;
    if (job.trabajadorId !== workerId) patch.fechaAsignacion = todayStr();
  } else {
    patch.trabajadorId = null;
    patch.fechaAsignacion = null;
  }
  if (b.pagoTrabajador !== undefined) patch.pagoTrabajador = num(b.pagoTrabajador, 0);
  const updated = await store.updateJob(job.id, patch);
  return ok({ job: await jobChildren(store, updated, token) });
}

// ================= Adelantos =================
async function addAdvance(store, user, b, token) {
  requireAuth(user);
  const job = await assertJob(store, user, b.jobId);
  const monto = num(b.monto, 0);
  if (monto <= 0) throw err(400, 'El adelanto debe ser mayor a $0.');
  const advance = await store.addAdvance({ jobId: job.id, monto, fecha: validDate(b.fecha) || todayStr(), nota: cleanStr(b.nota) });
  return ok({ advance, job: await jobChildren(store, job, token) }, 201);
}
async function removeAdvance(store, user, b) {
  requireAuth(user);
  const advance = await store.getAdvance(b.advanceId);
  if (!advance) throw err(404, 'Adelanto no encontrado.');
  await assertJob(store, user, advance.jobId);
  await store.deleteAdvance(advance.id);
  return ok({ deleted: true });
}

// ================= Préstamos =================
async function listLoans(store, user) {
  requireAuth(user);
  const loans = await store.listLoans(user.tallerId);
  const workers = await store.listWorkers(user.tallerId);
  const byId = new Map(workers.map(w => [w.id, w.nombre]));
  const out = [];
  for (const l of loans) {
    const enriched = await enrichLoan(store, l);
    out.push({ ...enriched, workerNombre: l.workerId != null ? (byId.get(Number(l.workerId)) || '') : '' });
  }
  return ok({ loans: out });
}
async function addLoan(store, user, b) {
  requireAuth(user);
  const monto = num(b.monto, 0);
  if (monto <= 0) throw err(400, 'El préstamo debe ser mayor a $0.');
  let workerId = (b.workerId == null || b.workerId === '') ? null : Number(b.workerId);
  let persona = cleanStr(b.persona);
  if (workerId != null) {
    const w = await store.getWorker(workerId);
    if (!w || Number(w.tallerId) !== Number(user.tallerId)) throw err(400, 'Trabajador no válido.');
    if (!persona) persona = w.nombre;
  }
  if (!persona) throw err(400, 'Escribe a quién se le presta o elige un trabajador.');
  const loan = await store.createLoan({ tallerId: user.tallerId, workerId, persona, monto, fecha: validDate(b.fecha) || todayStr() });
  return ok({ loan: await enrichLoan(store, loan) }, 201);
}
async function addLoanPayment(store, user, b) {
  requireAuth(user);
  const loan = await assertLoan(store, user, b.loanId);
  const monto = num(b.monto, 0);
  if (monto <= 0) throw err(400, 'El abono debe ser mayor a $0.');
  const payment = await store.addLoanPayment({ loanId: loan.id, monto, fecha: validDate(b.fecha) || todayStr(), nota: cleanStr(b.nota) });
  return ok({ payment, loan: await enrichLoan(store, loan) }, 201);
}
async function removeLoanPayment(store, user, b) {
  requireAuth(user);
  const payment = await store.getLoanPayment(b.id);
  if (!payment) throw err(404, 'Abono no encontrado.');
  await assertLoan(store, user, payment.loanId);
  await store.deleteLoanPayment(payment.id);
  return ok({ deleted: true });
}
async function deleteLoan(store, user, b) {
  requireAuth(user);
  const loan = await assertLoan(store, user, b.id);
  await store.deleteLoan(loan.id);
  return ok({ deleted: true });
}

// ================= Presupuestos =================
async function listQuotes(store, user, b) {
  requireAuth(user);
  const quotes = await store.listQuotes(user.tallerId, b.q);
  return ok({ quotes });
}
async function createQuote(store, user, b) {
  requireAuth(user);
  const clienteNombre = cleanStr(b.clienteNombre);
  if (!clienteNombre) throw err(400, 'Escribe el nombre del cliente.');
  // Placas y numeroSerie opcionales, igual que en los carros.
  const quote = await store.createQuote({
    tallerId: user.tallerId,
    clienteNombre,
    clienteTelefono: cleanStr(b.clienteTelefono),
    marcaModelo: cleanStr(b.marcaModelo),
    anio: cleanStr(b.anio),
    placas: cleanOrNull(b.placas),
    numeroSerie: cleanOrNull(b.numeroSerie),
    color: cleanStr(b.color),
    trabajo: cleanStr(b.trabajo),
    precio: num(b.precio, 0),
    fecha: validDate(b.fecha) || todayStr(),
    estado: 'pendiente',
    notas: cleanStr(b.notas),
  });
  return ok({ quote }, 201);
}
function quotePatchFromBody(b) {
  const p = {};
  if (b.clienteNombre !== undefined) p.clienteNombre = cleanStr(b.clienteNombre);
  if (b.clienteTelefono !== undefined) p.clienteTelefono = cleanStr(b.clienteTelefono);
  if (b.marcaModelo !== undefined) p.marcaModelo = cleanStr(b.marcaModelo);
  if (b.anio !== undefined) p.anio = cleanStr(b.anio);
  if (b.placas !== undefined) p.placas = cleanOrNull(b.placas);
  if (b.numeroSerie !== undefined) p.numeroSerie = cleanOrNull(b.numeroSerie);
  if (b.color !== undefined) p.color = cleanStr(b.color);
  if (b.trabajo !== undefined) p.trabajo = cleanStr(b.trabajo);
  if (b.precio !== undefined) p.precio = num(b.precio, 0);
  if (b.fecha !== undefined) p.fecha = validDate(b.fecha);
  if (b.estado !== undefined) p.estado = b.estado;
  if (b.notas !== undefined) p.notas = cleanStr(b.notas);
  return p;
}
async function updateQuote(store, user, b) {
  requireAuth(user);
  const quote = await assertQuote(store, user, b.id);
  const patch = quotePatchFromBody(b);
  if (patch.clienteNombre !== undefined && !patch.clienteNombre) throw err(400, 'Escribe el nombre del cliente.');
  if (patch.estado !== undefined) {
    if (!ESTADOS_QUOTE.includes(patch.estado)) throw err(400, 'Estado de presupuesto no válido.');
    if (patch.estado === 'convertido' && quote.estado !== 'convertido') throw err(400, 'Para convertir usa "Pasar al taller".');
  }
  const updated = await store.updateQuote(quote.id, patch);
  return ok({ quote: updated });
}
async function deleteQuote(store, user, b) {
  requireAuth(user);
  const quote = await assertQuote(store, user, b.id);
  await store.deleteQuote(quote.id);
  return ok({ deleted: true });
}
async function convertQuote(store, user, b, token) {
  requireAuth(user);
  const quote = await assertQuote(store, user, b.id);
  if (quote.estado !== 'pendiente') throw err(400, 'Este presupuesto ya no está pendiente.');
  const hoy = todayStr();
  const fechaIngreso = validDate(b.fechaIngreso) || hoy;
  const fechaSalidaEstimada = validDate(b.fechaSalidaEstimada) || addDaysStr(hoy, 7);
  // La fecha del presupuesto y el año quedan en las notas del carro.
  const notasExtra = [];
  if (quote.anio) notasExtra.push('Año: ' + quote.anio);
  if (quote.fecha) notasExtra.push('Presupuesto del ' + quote.fecha + '.');
  const notas = [cleanStr(quote.notas), ...notasExtra].filter(Boolean).join(' ');
  const job = await store.createJob({
    tallerId: user.tallerId,
    clienteNombre: quote.clienteNombre,
    clienteTelefono: quote.clienteTelefono,
    placas: quote.placas,
    numeroSerie: quote.numeroSerie,
    marcaModelo: quote.marcaModelo,
    color: quote.color,
    trabajo: quote.trabajo,
    danosPrevios: '',
    fechaIngreso,
    fechaSalidaEstimada,
    estado: 'en_taller',
    presupuesto: Number(quote.precio || 0),
    anticipo: 0,
    trabajadorId: null,
    pagoTrabajador: 0,
    notas,
  });
  await store.updateQuote(quote.id, { estado: 'convertido', jobId: job.id });
  return ok({ job: await jobChildren(store, job, token) });
}

// ================= Resumen =================
async function summary(store, user) {
  requireAuth(user);
  const jobs = await store.listJobs(user.tallerId);
  const porEstado = { en_taller: 0, esperando_partes: 0, listo: 0, entregado: 0 };
  for (const j of jobs) if (porEstado[j.estado] !== undefined) porEstado[j.estado]++;
  const pendientes = await store.listPendingUsers(user.tallerId);
  const quotes = await store.listQuotes(user.tallerId);
  const presupuestosPendientes = quotes.filter(q => q.estado === 'pendiente').length;
  const loans = await store.listLoans(user.tallerId);
  let saldoPrestamos = 0;
  for (const l of loans) saldoPrestamos += (await enrichLoan(store, l)).saldo;
  return ok({
    porEstado,
    totalCarros: jobs.length,
    carrosActivos: jobs.filter(j => j.estado !== 'entregado').length,
    pendientesAprobacion: pendientes.length,
    presupuestosPendientes,
    saldoPrestamos: round2(saldoPrestamos),
  });
}

// ================= Dispatch =================
async function dispatch(route, req) {
  try {
    const store = getStore();
    // En Vercel sin Supabase configurado no se responde con datos
    // vacíos: error claro de configuración (el adaptador local es solo
    // para desarrollo y el disco de Vercel es efímero).
    if (store.kind === 'file' && process.env.VERCEL) {
      throw err(500, 'Falta configurar SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY en Vercel.');
    }
    const user = await currentUser(store, req.token);
    const b = req.body || {};
    switch (route) {
      case 'auth-register': return register(store, b);
      case 'auth-login': return login(store, b);
      case 'auth-status': return authStatus(store, req.token);
      case 'list-pending-users': return listPendingUsers(store, user);
      case 'approve-user': return approveUser(store, user, b);
      case 'list-jobs': return listJobs(store, user, req.token);
      case 'create-job': return createJob(store, user, b);
      case 'update-job': return updateJob(store, user, b, req.token);
      case 'delete-job': return deleteJob(store, user, b);
      case 'get-job': return getJob(store, user, b, req.token);
      case 'set-job-status': return setJobStatus(store, user, b, req.token);
      case 'start-wait': return startWait(store, user, b, req.token);
      case 'end-wait': return endWait(store, user, b, req.token);
      case 'add-part': return addPart(store, user, b, req.token);
      case 'set-part-status': return setPartStatus(store, user, b, req.token);
      case 'remove-part': return removePart(store, user, b);
      case 'add-photo': return addPhoto(store, user, b, req, req.token);
      case 'delete-photo': return deletePhoto(store, user, b);
      case 'photo-file': return photoFile(store, user, req.query || {});
      case 'add-extra': return addExtra(store, user, b, req.token);
      case 'remove-extra': return removeExtra(store, user, b);
      case 'list-workers': return listWorkers(store, user);
      case 'add-worker': return addWorker(store, user, b);
      case 'rename-worker': return renameWorker(store, user, b);
      case 'delete-worker': return deleteWorker(store, user, b);
      case 'seed-workers': return seedWorkers(store, user);
      case 'assign-worker': return assignWorker(store, user, b, req.token);
      case 'add-advance': return addAdvance(store, user, b, req.token);
      case 'remove-advance': return removeAdvance(store, user, b);
      case 'list-loans': return listLoans(store, user);
      case 'add-loan': return addLoan(store, user, b);
      case 'add-loan-payment': return addLoanPayment(store, user, b);
      case 'remove-loan-payment': return removeLoanPayment(store, user, b);
      case 'delete-loan': return deleteLoan(store, user, b);
      case 'list-quotes': return listQuotes(store, user, b);
      case 'create-quote': return createQuote(store, user, b);
      case 'update-quote': return updateQuote(store, user, b);
      case 'delete-quote': return deleteQuote(store, user, b);
      case 'convert-quote': return convertQuote(store, user, b, req.token);
      case 'summary': return summary(store, user);
      default: throw err(404, 'Ruta no encontrada: ' + route);
    }
  } catch (e) {
    return { status: e.status || 500, data: { ok: false, error: e.message || 'Error del servidor.' } };
  }
}

module.exports = { dispatch, err };
