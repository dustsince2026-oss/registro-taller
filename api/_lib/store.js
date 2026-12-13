'use strict';
// Capa de datos con dos adaptadores y la MISMA interfaz:
//
// 1) Archivo local (por defecto, sin variables de entorno):
//    guarda en data/db.json y data/uploads/. Solo para desarrollo local.
//    EN VERCEL NO SIRVE COMO DATO COMPARTIDO: el sistema de archivos de
//    las funciones serverless es efímero y no se comparte entre usuarios.
//
// 2) Supabase (producción en Vercel): pon SUPABASE_URL y
//    SUPABASE_SERVICE_ROLE_KEY en las variables de entorno de Vercel y
//    crea las tablas con migration-registro-taller-2026-12-10.sql.
//    Las fotos van al bucket privado "taller-fotos" y se sirven con URL
//    firmada de 1 hora. En local van a data/uploads/.
//
// El require de @supabase/supabase-js es perezoso (dentro de función,
// con try/catch) para que el adaptador local funcione sin npm install.
// Las filas de Postgres vienen en snake_case y aquí se mapean a
// camelCase (placas, numeroSerie, fechaIngreso, ...).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const PHOTO_BUCKET = 'taller-fotos';

// ---------------- Adaptador de archivo local ----------------
function emptyDb() {
  return {
    talleres: [], users: [], workers: [], jobs: [], parts: [], photos: [],
    jobExtras: [], jobAdvances: [], waitPeriods: [], loans: [],
    loanPayments: [], quotes: [],
    seq: { taller: 1, user: 1, worker: 1, job: 1, part: 1, photo: 1, extra: 1, advance: 1, wait: 1, loan: 1, loanPayment: 1, quote: 1 },
  };
}
function loadDb() {
  try {
    const db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    const base = emptyDb();
    for (const k of Object.keys(base)) if (db[k] === undefined) db[k] = base[k];
    if (!db.seq) db.seq = base.seq;
    for (const k of Object.keys(base.seq)) if (db.seq[k] === undefined) db.seq[k] = base.seq[k];
    return db;
  } catch (_) { return emptyDb(); }
}
function saveDb(db) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}
function nextId(db, kind) { const id = db.seq[kind]; db.seq[kind] += 1; return id; }
const nowIso = () => new Date().toISOString();

const fileStore = {
  kind: 'file',

  // ---- Talleres ----
  async createTaller(t) {
    const db = loadDb();
    const row = { id: nextId(db, 'taller'), nombre: t.nombre, codigo: t.codigo, createdAt: nowIso() };
    db.talleres.push(row); saveDb(db); return row;
  },
  async findTallerByCodigo(codigo) {
    const want = String(codigo || '').trim().toUpperCase();
    return loadDb().talleres.find(x => String(x.codigo || '').toUpperCase() === want) || null;
  },
  async findTallerById(id) { return loadDb().talleres.find(x => x.id === Number(id)) || null; },

  // ---- Usuarios ----
  async createUser(u) {
    const db = loadDb();
    // tallerId puede ser null: el dueño de la aplicación no tiene taller.
    const row = { id: nextId(db, 'user'), tallerId: u.tallerId != null ? Number(u.tallerId) : null, name: u.name, email: String(u.email).toLowerCase(), passwordHash: u.passwordHash, role: u.role, approved: u.approved !== false, createdAt: nowIso() };
    db.users.push(row); saveDb(db); return row;
  },
  async findUserByEmail(email) {
    return loadDb().users.find(u => String(u.email).toLowerCase() === String(email).toLowerCase()) || null;
  },
  async findUserById(id) { return loadDb().users.find(u => u.id === Number(id)) || null; },
  // Dueño de la aplicación (rol 'app'): hay uno solo, la primera cuenta.
  async findAppOwner() {
    return loadDb().users.find(u => u.role === 'app') || null;
  },
  // Todos los talleres (solo el dueño de la aplicación los ve).
  async listTalleres() {
    return loadDb().talleres.slice().sort((a, b) => a.id - b.id);
  },
  // Dueño de un taller: el usuario con rol 'dueno' dentro de ese taller.
  async findDuenoByTallerId(tallerId) {
    return loadDb().users.find(u => Number(u.tallerId) === Number(tallerId) && u.role === 'dueno') || null;
  },
  // Todas las cuentas pendientes, de todos los talleres (dueño de la app).
  async listAllPendingUsers() {
    return loadDb().users.filter(u => u.approved === false).sort((a, b) => a.id - b.id);
  },
  async listPendingUsers(tallerId) {
    return loadDb().users.filter(u => Number(u.tallerId) === Number(tallerId) && u.approved === false).sort((a, b) => a.id - b.id);
  },
  async updateUser(id, patch) {
    const db = loadDb(); const u = db.users.find(x => x.id === Number(id));
    if (!u) return null; Object.assign(u, patch); saveDb(db); return u;
  },
  async deleteUser(id) {
    const db = loadDb();
    const before = db.users.length;
    db.users = db.users.filter(x => x.id !== Number(id)); saveDb(db);
    return before - db.users.length;
  },

  // ---- Trabajadores ----
  async createWorker(w) {
    const db = loadDb();
    const row = { id: nextId(db, 'worker'), tallerId: Number(w.tallerId), nombre: w.nombre, notas: w.notas || '', activo: w.activo !== false, orden: w.orden != null ? Number(w.orden) : 0, createdAt: nowIso() };
    db.workers.push(row); saveDb(db); return row;
  },
  async listWorkers(tallerId) {
    return loadDb().workers.filter(w => Number(w.tallerId) === Number(tallerId)).sort((a, b) => (a.orden - b.orden) || (a.id - b.id));
  },
  async getWorker(id) { return loadDb().workers.find(w => w.id === Number(id)) || null; },
  async updateWorker(id, patch) {
    const db = loadDb(); const w = db.workers.find(x => x.id === Number(id));
    if (!w) return null; Object.assign(w, patch); saveDb(db); return w;
  },
  async deleteWorker(id) {
    const db = loadDb();
    const before = db.workers.length;
    db.workers = db.workers.filter(x => x.id !== Number(id)); saveDb(db);
    return before - db.workers.length;
  },

  // ---- Carros (jobs) ----
  async createJob(j) {
    const db = loadDb();
    const row = {
      id: nextId(db, 'job'), tallerId: Number(j.tallerId),
      clienteNombre: j.clienteNombre || '', clienteTelefono: j.clienteTelefono || '',
      placas: j.placas || null, numeroSerie: j.numeroSerie || null,
      marcaModelo: j.marcaModelo || '', color: j.color || '', trabajo: j.trabajo || '',
      danosPrevios: j.danosPrevios || '', fechaIngreso: j.fechaIngreso || null,
      fechaSalidaEstimada: j.fechaSalidaEstimada || null,
      estado: j.estado || 'en_taller',
      presupuesto: Number(j.presupuesto || 0), anticipo: Number(j.anticipo || 0),
      trabajadorId: j.trabajadorId != null ? Number(j.trabajadorId) : null,
      pagoTrabajador: Number(j.pagoTrabajador || 0),
      fechaAsignacion: j.fechaAsignacion || null, fechaEntrega: j.fechaEntrega || null,
      notas: j.notas || '', createdAt: nowIso(),
    };
    db.jobs.push(row); saveDb(db); return row;
  },
  async listJobs(tallerId) {
    return loadDb().jobs.filter(j => Number(j.tallerId) === Number(tallerId)).sort((a, b) => b.id - a.id);
  },
  async listJobsByWorker(tallerId, workerId) {
    return loadDb().jobs.filter(j => Number(j.tallerId) === Number(tallerId) && Number(j.trabajadorId) === Number(workerId)).sort((a, b) => b.id - a.id);
  },
  async getJob(id) { return loadDb().jobs.find(j => j.id === Number(id)) || null; },
  async updateJob(id, patch) {
    const db = loadDb(); const j = db.jobs.find(x => x.id === Number(id));
    if (!j) return null; Object.assign(j, patch); saveDb(db); return j;
  },
  async deleteJob(id) {
    const db = loadDb();
    const before = db.jobs.length;
    db.jobs = db.jobs.filter(x => x.id !== Number(id)); saveDb(db);
    return before - db.jobs.length;
  },

  // ---- Partes ----
  async listParts(jobId) { return loadDb().parts.filter(p => Number(p.jobId) === Number(jobId)).sort((a, b) => a.id - b.id); },
  async getPart(id) { return loadDb().parts.find(p => p.id === Number(id)) || null; },
  async addPart(p) {
    const db = loadDb();
    const row = { id: nextId(db, 'part'), jobId: Number(p.jobId), nombre: p.nombre, estado: p.estado || 'falta', createdAt: nowIso() };
    db.parts.push(row); saveDb(db); return row;
  },
  async updatePart(id, patch) {
    const db = loadDb(); const p = db.parts.find(x => x.id === Number(id));
    if (!p) return null; Object.assign(p, patch); saveDb(db); return p;
  },
  async deletePart(id) {
    const db = loadDb(); const before = db.parts.length;
    db.parts = db.parts.filter(x => x.id !== Number(id)); saveDb(db);
    return before - db.parts.length;
  },
  async deletePartsByJob(jobId) {
    const db = loadDb(); const before = db.parts.length;
    db.parts = db.parts.filter(x => Number(x.jobId) !== Number(jobId)); saveDb(db);
    return before - db.parts.length;
  },

  // ---- Fotos ----
  // storagePath en local es solo el nombre del archivo dentro de
  // data/uploads/; en Supabase es <taller_id>/<job_id>/<uuid>.<ext>.
  async createPhoto(p) {
    const db = loadDb();
    const id = nextId(db, 'photo');
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    const storagePath = `${id}-${crypto.randomUUID()}.${p.ext}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, storagePath), p.buffer);
    const row = { id, jobId: Number(p.jobId), storagePath, nota: p.nota || '', mimeType: p.mimeType, createdAt: nowIso() };
    db.photos.push(row); saveDb(db); return row;
  },
  async listPhotos(jobId) { return loadDb().photos.filter(p => Number(p.jobId) === Number(jobId)).sort((a, b) => a.id - b.id); },
  async getPhoto(id) { return loadDb().photos.find(p => p.id === Number(id)) || null; },
  async deletePhoto(id) {
    const db = loadDb(); const p = db.photos.find(x => x.id === Number(id));
    if (p) { try { fs.unlinkSync(path.join(UPLOAD_DIR, p.storagePath)); } catch (_) {} }
    db.photos = db.photos.filter(x => x.id !== Number(id)); saveDb(db);
    return p || null;
  },
  async readPhotoBytes(photo) {
    return fs.readFileSync(path.join(UPLOAD_DIR, photo.storagePath));
  },
  async photoUrl(photo) { return `/api/photo-file?photoId=${photo.id}`; },

  // ---- Extras ----
  async listExtras(jobId) { return loadDb().jobExtras.filter(e => Number(e.jobId) === Number(jobId)).sort((a, b) => a.id - b.id); },
  async getExtra(id) { return loadDb().jobExtras.find(e => e.id === Number(id)) || null; },
  async addExtra(e) {
    const db = loadDb();
    const row = { id: nextId(db, 'extra'), jobId: Number(e.jobId), descripcion: e.descripcion, costo: Number(e.costo || 0), createdAt: nowIso() };
    db.jobExtras.push(row); saveDb(db); return row;
  },
  async deleteExtra(id) {
    const db = loadDb(); const before = db.jobExtras.length;
    db.jobExtras = db.jobExtras.filter(x => x.id !== Number(id)); saveDb(db);
    return before - db.jobExtras.length;
  },
  async deleteExtrasByJob(jobId) {
    const db = loadDb(); const before = db.jobExtras.length;
    db.jobExtras = db.jobExtras.filter(x => Number(x.jobId) !== Number(jobId)); saveDb(db);
    return before - db.jobExtras.length;
  },

  // ---- Adelantos ----
  async listAdvances(jobId) { return loadDb().jobAdvances.filter(a => Number(a.jobId) === Number(jobId)).sort((a, b) => a.id - b.id); },
  async getAdvance(id) { return loadDb().jobAdvances.find(a => a.id === Number(id)) || null; },
  async addAdvance(a) {
    const db = loadDb();
    const row = { id: nextId(db, 'advance'), jobId: Number(a.jobId), monto: Number(a.monto || 0), fecha: a.fecha || null, nota: a.nota || '', createdAt: nowIso() };
    db.jobAdvances.push(row); saveDb(db); return row;
  },
  async deleteAdvance(id) {
    const db = loadDb(); const before = db.jobAdvances.length;
    db.jobAdvances = db.jobAdvances.filter(x => x.id !== Number(id)); saveDb(db);
    return before - db.jobAdvances.length;
  },
  async deleteAdvancesByJob(jobId) {
    const db = loadDb(); const before = db.jobAdvances.length;
    db.jobAdvances = db.jobAdvances.filter(x => Number(x.jobId) !== Number(jobId)); saveDb(db);
    return before - db.jobAdvances.length;
  },

  // ---- Periodos de espera ----
  async listWaits(jobId) { return loadDb().waitPeriods.filter(w => Number(w.jobId) === Number(jobId)).sort((a, b) => a.id - b.id); },
  async getOpenWait(jobId) {
    return loadDb().waitPeriods.find(w => Number(w.jobId) === Number(jobId) && !w.fin) || null;
  },
  async addWait(w) {
    const db = loadDb();
    const row = { id: nextId(db, 'wait'), jobId: Number(w.jobId), inicio: w.inicio, fin: w.fin || null, createdAt: nowIso() };
    db.waitPeriods.push(row); saveDb(db); return row;
  },
  async updateWait(id, patch) {
    const db = loadDb(); const w = db.waitPeriods.find(x => x.id === Number(id));
    if (!w) return null; Object.assign(w, patch); saveDb(db); return w;
  },
  async deleteWaitsByJob(jobId) {
    const db = loadDb(); const before = db.waitPeriods.length;
    db.waitPeriods = db.waitPeriods.filter(x => Number(x.jobId) !== Number(jobId)); saveDb(db);
    return before - db.waitPeriods.length;
  },

  // ---- Préstamos ----
  async listLoans(tallerId) {
    return loadDb().loans.filter(l => Number(l.tallerId) === Number(tallerId)).sort((a, b) => b.id - a.id);
  },
  async listLoansByWorker(workerId) {
    return loadDb().loans.filter(l => Number(l.workerId) === Number(workerId)).sort((a, b) => b.id - a.id);
  },
  async getLoan(id) { return loadDb().loans.find(l => l.id === Number(id)) || null; },
  async createLoan(l) {
    const db = loadDb();
    const row = { id: nextId(db, 'loan'), tallerId: Number(l.tallerId), workerId: l.workerId != null ? Number(l.workerId) : null, persona: l.persona || '', monto: Number(l.monto || 0), motivo: l.motivo || '', fecha: l.fecha || null, createdAt: nowIso() };
    db.loans.push(row); saveDb(db); return row;
  },
  async deleteLoan(id) {
    const db = loadDb();
    db.loanPayments = db.loanPayments.filter(x => Number(x.loanId) !== Number(id));
    const before = db.loans.length;
    db.loans = db.loans.filter(x => x.id !== Number(id)); saveDb(db);
    return before - db.loans.length;
  },
  async listLoanPayments(loanId) { return loadDb().loanPayments.filter(p => Number(p.loanId) === Number(loanId)).sort((a, b) => a.id - b.id); },
  async getLoanPayment(id) { return loadDb().loanPayments.find(p => p.id === Number(id)) || null; },
  async addLoanPayment(p) {
    const db = loadDb();
    const row = { id: nextId(db, 'loanPayment'), loanId: Number(p.loanId), monto: Number(p.monto || 0), fecha: p.fecha || null, nota: p.nota || '', createdAt: nowIso() };
    db.loanPayments.push(row); saveDb(db); return row;
  },
  async deleteLoanPayment(id) {
    const db = loadDb(); const before = db.loanPayments.length;
    db.loanPayments = db.loanPayments.filter(x => x.id !== Number(id)); saveDb(db);
    return before - db.loanPayments.length;
  },

  // ---- Presupuestos (quotes) ----
  async listQuotes(tallerId, q) {
    let rows = loadDb().quotes.filter(x => Number(x.tallerId) === Number(tallerId));
    const needle = String(q || '').trim().toLowerCase();
    if (needle) {
      rows = rows.filter(x =>
        String(x.clienteNombre || '').toLowerCase().includes(needle) ||
        String(x.placas || '').toLowerCase().includes(needle) ||
        String(x.numeroSerie || '').toLowerCase().includes(needle));
    }
    return sortQuotes(rows);
  },
  async getQuote(id) { return loadDb().quotes.find(x => x.id === Number(id)) || null; },
  async createQuote(q) {
    const db = loadDb();
    const row = {
      id: nextId(db, 'quote'), tallerId: Number(q.tallerId),
      clienteNombre: q.clienteNombre || '', clienteTelefono: q.clienteTelefono || '',
      marcaModelo: q.marcaModelo || '', anio: q.anio || '', placas: q.placas || null,
      numeroSerie: q.numeroSerie || null, color: q.color || '', trabajo: q.trabajo || '',
      precio: Number(q.precio || 0), fecha: q.fecha || null, estado: q.estado || 'pendiente',
      fechaAgendada: q.fechaAgendada || null,
      jobId: q.jobId != null ? Number(q.jobId) : null, notas: q.notas || '', createdAt: nowIso(),
    };
    db.quotes.push(row); saveDb(db); return row;
  },
  async updateQuote(id, patch) {
    const db = loadDb(); const q = db.quotes.find(x => x.id === Number(id));
    if (!q) return null; Object.assign(q, patch); saveDb(db); return q;
  },
  async deleteQuote(id) {
    const db = loadDb(); const before = db.quotes.length;
    db.quotes = db.quotes.filter(x => x.id !== Number(id)); saveDb(db);
    return before - db.quotes.length;
  },
};

// ---------------- Adaptador Supabase ----------------
let supabaseClient = null;
function supabase() {
  if (supabaseClient) return supabaseClient;
  // Limpieza fuerte: la llave/URL pegadas pueden traer un salto de línea
  // o un carácter invisible EN MEDIO del valor, y eso hace que fetch
  // falle con "invalid header value". Solo quedan los caracteres ASCII
  // imprimibles. La URL debe ser SOLO el proyecto
  // (https://<ref>.supabase.co): si trae /rest/v1 o /auth/v1 al final,
  // el cliente lo duplica y PostgREST responde PGRST125.
  const clean = (v) => String(v || '').replace(/[^\x21-\x7E]/g, '');
  const cleanUrl = (v) => clean(v).replace(/\/(rest|auth)\/v1\/?$/i, '').replace(/\/+$/, '');
  const url = cleanUrl(process.env.SUPABASE_URL);
  const key = clean(process.env.SUPABASE_SERVICE_ROLE_KEY);
  if (!url || !key) throw new Error('Falta SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY. Sin ellas, en Vercel los datos no se comparten ni persisten.');
  let createClient;
  try { ({ createClient } = require('@supabase/supabase-js')); } catch (_) {
    throw new Error('Falta el paquete @supabase/supabase-js. Corre: npm install');
  }
  supabaseClient = createClient(url, key, { auth: { persistSession: false } });
  return supabaseClient;
}

function unwrap(res, what) {
  if (res.error) throw new Error((what ? what + ': ' : '') + res.error.message);
  return res.data;
}

// Mapeos snake_case (Postgres) -> camelCase (JS). numeroSerie viaja en
// jobs y quotes; placas es nullable y nunca obligatoria.
function mapTaller(r) { return r ? { id: r.id, nombre: r.nombre, codigo: r.codigo, createdAt: r.created_at } : null; }
function mapUser(r) { return r ? { id: r.id, tallerId: r.taller_id != null ? Number(r.taller_id) : null, name: r.name, email: r.email, passwordHash: r.password_hash, role: r.role, approved: r.approved !== false, createdAt: r.created_at } : null; }
function mapWorker(r) { return r ? { id: r.id, tallerId: r.taller_id != null ? Number(r.taller_id) : null, nombre: r.nombre, notas: r.notas || '', activo: r.activo !== false, orden: r.orden != null ? Number(r.orden) : 0, createdAt: r.created_at } : null; }
function mapJob(r) {
  return r ? {
    id: r.id, tallerId: r.taller_id != null ? Number(r.taller_id) : null,
    clienteNombre: r.cliente_nombre || '', clienteTelefono: r.cliente_telefono || '',
    placas: r.placas || null, numeroSerie: r.numero_serie || null,
    marcaModelo: r.marca_modelo || '', color: r.color || '', trabajo: r.trabajo || '',
    danosPrevios: r.danos_previos || '', fechaIngreso: r.fecha_ingreso || null,
    fechaSalidaEstimada: r.fecha_salida_estimada || null, estado: r.estado || 'en_taller',
    presupuesto: Number(r.presupuesto || 0), anticipo: Number(r.anticipo || 0),
    trabajadorId: r.trabajador_id != null ? Number(r.trabajador_id) : null,
    pagoTrabajador: Number(r.pago_trabajador || 0),
    fechaAsignacion: r.fecha_asignacion || null, fechaEntrega: r.fecha_entrega || null,
    notas: r.notas || '', createdAt: r.created_at,
  } : null;
}
function mapPart(r) { return r ? { id: r.id, jobId: r.job_id != null ? Number(r.job_id) : null, nombre: r.nombre, estado: r.estado || 'falta', createdAt: r.created_at } : null; }
function mapPhoto(r) { return r ? { id: r.id, jobId: r.job_id != null ? Number(r.job_id) : null, storagePath: r.storage_path, nota: r.nota || '', mimeType: r.mime_type || '', createdAt: r.created_at } : null; }
function mapExtra(r) { return r ? { id: r.id, jobId: r.job_id != null ? Number(r.job_id) : null, descripcion: r.descripcion, costo: Number(r.costo || 0), createdAt: r.created_at } : null; }
function mapAdvance(r) { return r ? { id: r.id, jobId: r.job_id != null ? Number(r.job_id) : null, monto: Number(r.monto || 0), fecha: r.fecha || null, nota: r.nota || '', createdAt: r.created_at } : null; }
function mapWait(r) { return r ? { id: r.id, jobId: r.job_id != null ? Number(r.job_id) : null, inicio: r.inicio, fin: r.fin || null, createdAt: r.created_at } : null; }
function mapLoan(r) { return r ? { id: r.id, tallerId: r.taller_id != null ? Number(r.taller_id) : null, workerId: r.worker_id != null ? Number(r.worker_id) : null, persona: r.persona || '', monto: Number(r.monto || 0), motivo: r.motivo || '', fecha: r.fecha || null, createdAt: r.created_at } : null; }
function mapLoanPayment(r) { return r ? { id: r.id, loanId: r.loan_id != null ? Number(r.loan_id) : null, monto: Number(r.monto || 0), fecha: r.fecha || null, nota: r.nota || '', createdAt: r.created_at } : null; }
// Pendientes y agendados primero; entre agendados, por fecha de llegada.
function sortQuotes(rows) {
  const rank = (x) => (x.estado === 'agendado' || x.estado === 'pendiente') ? 0 : 1;
  return rows.sort((a, b) => {
    const ra = rank(a), rb = rank(b);
    if (ra !== rb) return ra - rb;
    if (a.estado === 'agendado' && b.estado === 'agendado') {
      const fa = a.fechaAgendada || '9999', fb = b.fechaAgendada || '9999';
      if (fa !== fb) return fa < fb ? -1 : 1;
    }
    return b.id - a.id;
  });
}
function mapQuote(r) {
  return r ? {
    id: r.id, tallerId: r.taller_id != null ? Number(r.taller_id) : null,
    clienteNombre: r.cliente_nombre || '', clienteTelefono: r.cliente_telefono || '',
    marcaModelo: r.marca_modelo || '', anio: r.anio || '', placas: r.placas || null,
    numeroSerie: r.numero_serie || null, color: r.color || '', trabajo: r.trabajo || '',
    precio: Number(r.precio || 0), fecha: r.fecha || null, estado: r.estado || 'pendiente',
    fechaAgendada: r.fecha_agendada || null,
    jobId: r.job_id != null ? Number(r.job_id) : null, notas: r.notas || '', createdAt: r.created_at,
  } : null;
}

// Parche JS (camelCase) -> columnas Postgres (snake_case) para updates.
function jobPatch(p) {
  const out = {};
  if (p.clienteNombre !== undefined) out.cliente_nombre = p.clienteNombre;
  if (p.clienteTelefono !== undefined) out.cliente_telefono = p.clienteTelefono;
  if (p.placas !== undefined) out.placas = p.placas || null;
  if (p.numeroSerie !== undefined) out.numero_serie = p.numeroSerie || null;
  if (p.marcaModelo !== undefined) out.marca_modelo = p.marcaModelo;
  if (p.color !== undefined) out.color = p.color;
  if (p.trabajo !== undefined) out.trabajo = p.trabajo;
  if (p.danosPrevios !== undefined) out.danos_previos = p.danosPrevios;
  if (p.fechaIngreso !== undefined) out.fecha_ingreso = p.fechaIngreso;
  if (p.fechaSalidaEstimada !== undefined) out.fecha_salida_estimada = p.fechaSalidaEstimada;
  if (p.estado !== undefined) out.estado = p.estado;
  if (p.presupuesto !== undefined) out.presupuesto = Number(p.presupuesto || 0);
  if (p.anticipo !== undefined) out.anticipo = Number(p.anticipo || 0);
  if (p.trabajadorId !== undefined) out.trabajador_id = p.trabajadorId != null ? Number(p.trabajadorId) : null;
  if (p.pagoTrabajador !== undefined) out.pago_trabajador = Number(p.pagoTrabajador || 0);
  if (p.fechaAsignacion !== undefined) out.fecha_asignacion = p.fechaAsignacion;
  if (p.fechaEntrega !== undefined) out.fecha_entrega = p.fechaEntrega;
  if (p.notas !== undefined) out.notas = p.notas;
  return out;
}
function quotePatch(p) {
  const out = {};
  if (p.clienteNombre !== undefined) out.cliente_nombre = p.clienteNombre;
  if (p.clienteTelefono !== undefined) out.cliente_telefono = p.clienteTelefono;
  if (p.marcaModelo !== undefined) out.marca_modelo = p.marcaModelo;
  if (p.anio !== undefined) out.anio = p.anio;
  if (p.placas !== undefined) out.placas = p.placas || null;
  if (p.numeroSerie !== undefined) out.numero_serie = p.numeroSerie || null;
  if (p.color !== undefined) out.color = p.color;
  if (p.trabajo !== undefined) out.trabajo = p.trabajo;
  if (p.precio !== undefined) out.precio = Number(p.precio || 0);
  if (p.fecha !== undefined) out.fecha = p.fecha;
  if (p.estado !== undefined) out.estado = p.estado;
  if (p.fechaAgendada !== undefined) out.fecha_agendada = p.fechaAgendada || null;
  if (p.jobId !== undefined) out.job_id = p.jobId != null ? Number(p.jobId) : null;
  if (p.notas !== undefined) out.notas = p.notas;
  return out;
}

const supabaseStore = {
  kind: 'supabase',

  // ---- Talleres ----
  async createTaller(t) {
    const data = unwrap(await supabase().from('talleres').insert({ nombre: t.nombre, codigo: t.codigo }).select().single(), 'Crear taller');
    return mapTaller(data);
  },
  async findTallerByCodigo(codigo) {
    const { data } = await supabase().from('talleres').select().ilike('codigo', String(codigo || '').trim()).maybeSingle();
    return mapTaller(data);
  },
  async findTallerById(id) {
    const { data } = await supabase().from('talleres').select().eq('id', id).maybeSingle();
    return mapTaller(data);
  },

  // ---- Usuarios ----
  async createUser(u) {
    // taller_id puede ser null: el dueño de la aplicación no tiene taller.
    const data = unwrap(await supabase().from('users').insert({
      taller_id: u.tallerId != null ? Number(u.tallerId) : null, name: u.name, email: String(u.email).toLowerCase(),
      password_hash: u.passwordHash, role: u.role, approved: u.approved !== false,
    }).select().single(), 'Crear usuario');
    return mapUser(data);
  },
  async findUserByEmail(email) {
    const { data } = await supabase().from('users').select().ilike('email', String(email || '')).maybeSingle();
    return mapUser(data);
  },
  async findUserById(id) {
    const { data } = await supabase().from('users').select().eq('id', id).maybeSingle();
    return mapUser(data);
  },
  // Dueño de la aplicación (rol 'app'): hay uno solo, la primera cuenta.
  async findAppOwner() {
    const { data } = await supabase().from('users').select().eq('role', 'app').order('id').limit(1).maybeSingle();
    return mapUser(data);
  },
  // Todos los talleres (solo el dueño de la aplicación los ve).
  async listTalleres() {
    const data = unwrap(await supabase().from('talleres').select().order('id'), 'Listar talleres');
    return (data || []).map(mapTaller);
  },
  // Dueño de un taller: el usuario con rol 'dueno' dentro de ese taller.
  async findDuenoByTallerId(tallerId) {
    const { data } = await supabase().from('users').select().eq('taller_id', tallerId).eq('role', 'dueno').maybeSingle();
    return mapUser(data);
  },
  // Todas las cuentas pendientes, de todos los talleres (dueño de la app).
  async listAllPendingUsers() {
    const data = unwrap(await supabase().from('users').select().eq('approved', false).order('id'), 'Listar pendientes');
    return (data || []).map(mapUser);
  },
  async listPendingUsers(tallerId) {
    const data = unwrap(await supabase().from('users').select().eq('taller_id', tallerId).eq('approved', false).order('id'), 'Listar pendientes');
    return (data || []).map(mapUser);
  },
  async updateUser(id, patch) {
    const row = {};
    if (patch.approved !== undefined) row.approved = !!patch.approved;
    if (patch.role !== undefined) row.role = patch.role;
    if (patch.name !== undefined) row.name = patch.name;
    const data = unwrap(await supabase().from('users').update(row).eq('id', id).select().single(), 'Actualizar usuario');
    return mapUser(data);
  },
  async deleteUser(id) {
    const { count, error } = await supabase().from('users').delete({ count: 'exact' }).eq('id', id);
    if (error) throw new Error(error.message);
    return count || 0;
  },

  // ---- Trabajadores ----
  async createWorker(w) {
    const row = {
      taller_id: Number(w.tallerId), nombre: w.nombre, notas: w.notas || '', activo: w.activo !== false, orden: w.orden != null ? Number(w.orden) : 0,
    };
    let res = await supabase().from('workers').insert(row).select().single();
    if (res.error && /notas/i.test(res.error.message || '')) {
      // Columna notas aún no migrada: guardar sin ella en vez de fallar.
      delete row.notas;
      res = await supabase().from('workers').insert(row).select().single();
    }
    return mapWorker(unwrap(res, 'Crear trabajador'));
  },
  async listWorkers(tallerId) {
    const data = unwrap(await supabase().from('workers').select().eq('taller_id', tallerId).order('orden').order('id'), 'Listar trabajadores');
    return (data || []).map(mapWorker);
  },
  async getWorker(id) {
    const { data } = await supabase().from('workers').select().eq('id', id).maybeSingle();
    return mapWorker(data);
  },
  async updateWorker(id, patch) {
    const row = {};
    if (patch.nombre !== undefined) row.nombre = patch.nombre;
    if (patch.notas !== undefined) row.notas = patch.notas;
    if (patch.activo !== undefined) row.activo = !!patch.activo;
    if (patch.orden !== undefined) row.orden = Number(patch.orden);
    let res = await supabase().from('workers').update(row).eq('id', id).select().single();
    if (res.error && /notas/i.test(res.error.message || '')) {
      // Columna notas aún no migrada: actualizar sin ella en vez de fallar.
      delete row.notas;
      res = await supabase().from('workers').update(row).eq('id', id).select().single();
    }
    return mapWorker(unwrap(res, 'Actualizar trabajador'));
  },
  async deleteWorker(id) {
    const { count, error } = await supabase().from('workers').delete({ count: 'exact' }).eq('id', id);
    if (error) throw new Error(error.message);
    return count || 0;
  },

  // ---- Carros (jobs) ----
  async createJob(j) {
    const data = unwrap(await supabase().from('jobs').insert({
      taller_id: Number(j.tallerId), cliente_nombre: j.clienteNombre || '', cliente_telefono: j.clienteTelefono || '',
      placas: j.placas || null, numero_serie: j.numeroSerie || null,
      marca_modelo: j.marcaModelo || '', color: j.color || '', trabajo: j.trabajo || '',
      danos_previos: j.danosPrevios || '', fecha_ingreso: j.fechaIngreso || null,
      fecha_salida_estimada: j.fechaSalidaEstimada || null, estado: j.estado || 'en_taller',
      presupuesto: Number(j.presupuesto || 0), anticipo: Number(j.anticipo || 0),
      trabajador_id: j.trabajadorId != null ? Number(j.trabajadorId) : null,
      pago_trabajador: Number(j.pagoTrabajador || 0),
      fecha_asignacion: j.fechaAsignacion || null, fecha_entrega: j.fechaEntrega || null,
      notas: j.notas || '',
    }).select().single(), 'Crear carro');
    return mapJob(data);
  },
  async listJobs(tallerId) {
    const data = unwrap(await supabase().from('jobs').select().eq('taller_id', tallerId).order('id', { ascending: false }), 'Listar carros');
    return (data || []).map(mapJob);
  },
  async listJobsByWorker(tallerId, workerId) {
    const data = unwrap(await supabase().from('jobs').select().eq('taller_id', tallerId).eq('trabajador_id', workerId).order('id', { ascending: false }), 'Listar carros del trabajador');
    return (data || []).map(mapJob);
  },
  async getJob(id) {
    const { data } = await supabase().from('jobs').select().eq('id', id).maybeSingle();
    return mapJob(data);
  },
  async updateJob(id, patch) {
    const data = unwrap(await supabase().from('jobs').update(jobPatch(patch)).eq('id', id).select().single(), 'Actualizar carro');
    return mapJob(data);
  },
  async deleteJob(id) {
    const { count, error } = await supabase().from('jobs').delete({ count: 'exact' }).eq('id', id);
    if (error) throw new Error(error.message);
    return count || 0;
  },

  // ---- Partes ----
  async listParts(jobId) {
    const data = unwrap(await supabase().from('parts').select().eq('job_id', jobId).order('id'), 'Listar partes');
    return (data || []).map(mapPart);
  },
  async getPart(id) {
    const { data } = await supabase().from('parts').select().eq('id', id).maybeSingle();
    return mapPart(data);
  },
  async addPart(p) {
    const data = unwrap(await supabase().from('parts').insert({ job_id: Number(p.jobId), nombre: p.nombre, estado: p.estado || 'falta' }).select().single(), 'Agregar parte');
    return mapPart(data);
  },
  async updatePart(id, patch) {
    const row = {};
    if (patch.nombre !== undefined) row.nombre = patch.nombre;
    if (patch.estado !== undefined) row.estado = patch.estado;
    const data = unwrap(await supabase().from('parts').update(row).eq('id', id).select().single(), 'Actualizar parte');
    return mapPart(data);
  },
  async deletePart(id) {
    const { count, error } = await supabase().from('parts').delete({ count: 'exact' }).eq('id', id);
    if (error) throw new Error(error.message);
    return count || 0;
  },
  async deletePartsByJob(jobId) {
    const { count, error } = await supabase().from('parts').delete({ count: 'exact' }).eq('job_id', jobId);
    if (error) throw new Error(error.message);
    return count || 0;
  },

  // ---- Fotos ----
  async createPhoto(p) {
    const storagePath = `${p.tallerId}/${p.jobId}/${crypto.randomUUID()}.${p.ext}`;
    const { error: upErr } = await supabase().storage.from(PHOTO_BUCKET).upload(storagePath, p.buffer, { contentType: p.mimeType, upsert: false });
    if (upErr) throw new Error('No se pudo subir la foto: ' + upErr.message);
    const data = unwrap(await supabase().from('photos').insert({ job_id: Number(p.jobId), storage_path: storagePath, nota: p.nota || '' }).select().single(), 'Guardar foto');
    return mapPhoto(data);
  },
  async listPhotos(jobId) {
    const data = unwrap(await supabase().from('photos').select().eq('job_id', jobId).order('id'), 'Listar fotos');
    return (data || []).map(mapPhoto);
  },
  async getPhoto(id) {
    const { data } = await supabase().from('photos').select().eq('id', id).maybeSingle();
    return mapPhoto(data);
  },
  async deletePhoto(id) {
    const photo = await this.getPhoto(id);
    if (!photo) return null;
    const { error: delErr } = await supabase().from('photos').delete().eq('id', id);
    if (delErr) throw new Error(delErr.message);
    if (photo.storagePath) {
      await supabase().storage.from(PHOTO_BUCKET).remove([photo.storagePath]).catch(() => {});
    }
    return photo;
  },
  async readPhotoBytes(photo) {
    const { data, error } = await supabase().storage.from(PHOTO_BUCKET).download(photo.storagePath);
    if (error) throw new Error('No se pudo leer la foto: ' + error.message);
    return Buffer.from(await data.arrayBuffer());
  },
  // URL firmada de 1 hora (bucket privado).
  async photoUrl(photo) {
    const { data, error } = await supabase().storage.from(PHOTO_BUCKET).createSignedUrl(photo.storagePath, 3600);
    if (error) throw new Error('No se pudo firmar la foto: ' + error.message);
    return data.signedUrl;
  },

  // ---- Extras ----
  async listExtras(jobId) {
    const data = unwrap(await supabase().from('job_extras').select().eq('job_id', jobId).order('id'), 'Listar extras');
    return (data || []).map(mapExtra);
  },
  async getExtra(id) {
    const { data } = await supabase().from('job_extras').select().eq('id', id).maybeSingle();
    return mapExtra(data);
  },
  async addExtra(e) {
    const data = unwrap(await supabase().from('job_extras').insert({ job_id: Number(e.jobId), descripcion: e.descripcion, costo: Number(e.costo || 0) }).select().single(), 'Agregar extra');
    return mapExtra(data);
  },
  async deleteExtra(id) {
    const { count, error } = await supabase().from('job_extras').delete({ count: 'exact' }).eq('id', id);
    if (error) throw new Error(error.message);
    return count || 0;
  },
  async deleteExtrasByJob(jobId) {
    const { count, error } = await supabase().from('job_extras').delete({ count: 'exact' }).eq('job_id', jobId);
    if (error) throw new Error(error.message);
    return count || 0;
  },

  // ---- Adelantos ----
  async listAdvances(jobId) {
    const data = unwrap(await supabase().from('job_advances').select().eq('job_id', jobId).order('id'), 'Listar adelantos');
    return (data || []).map(mapAdvance);
  },
  async getAdvance(id) {
    const { data } = await supabase().from('job_advances').select().eq('id', id).maybeSingle();
    return mapAdvance(data);
  },
  async addAdvance(a) {
    const data = unwrap(await supabase().from('job_advances').insert({ job_id: Number(a.jobId), monto: Number(a.monto || 0), fecha: a.fecha || null, nota: a.nota || '' }).select().single(), 'Agregar adelanto');
    return mapAdvance(data);
  },
  async deleteAdvance(id) {
    const { count, error } = await supabase().from('job_advances').delete({ count: 'exact' }).eq('id', id);
    if (error) throw new Error(error.message);
    return count || 0;
  },
  async deleteAdvancesByJob(jobId) {
    const { count, error } = await supabase().from('job_advances').delete({ count: 'exact' }).eq('job_id', jobId);
    if (error) throw new Error(error.message);
    return count || 0;
  },

  // ---- Periodos de espera ----
  async listWaits(jobId) {
    const data = unwrap(await supabase().from('wait_periods').select().eq('job_id', jobId).order('id'), 'Listar esperas');
    return (data || []).map(mapWait);
  },
  async getOpenWait(jobId) {
    const { data } = await supabase().from('wait_periods').select().eq('job_id', jobId).is('fin', null).order('id', { ascending: false }).limit(1).maybeSingle();
    return mapWait(data);
  },
  async addWait(w) {
    const data = unwrap(await supabase().from('wait_periods').insert({ job_id: Number(w.jobId), inicio: w.inicio, fin: w.fin || null }).select().single(), 'Abrir espera');
    return mapWait(data);
  },
  async updateWait(id, patch) {
    const row = {};
    if (patch.inicio !== undefined) row.inicio = patch.inicio;
    if (patch.fin !== undefined) row.fin = patch.fin;
    const data = unwrap(await supabase().from('wait_periods').update(row).eq('id', id).select().single(), 'Actualizar espera');
    return mapWait(data);
  },
  async deleteWaitsByJob(jobId) {
    const { count, error } = await supabase().from('wait_periods').delete({ count: 'exact' }).eq('job_id', jobId);
    if (error) throw new Error(error.message);
    return count || 0;
  },

  // ---- Préstamos ----
  async listLoans(tallerId) {
    const data = unwrap(await supabase().from('loans').select().eq('taller_id', tallerId).order('id', { ascending: false }), 'Listar préstamos');
    return (data || []).map(mapLoan);
  },
  async listLoansByWorker(workerId) {
    const data = unwrap(await supabase().from('loans').select().eq('worker_id', workerId).order('id', { ascending: false }), 'Listar préstamos del trabajador');
    return (data || []).map(mapLoan);
  },
  async getLoan(id) {
    const { data } = await supabase().from('loans').select().eq('id', id).maybeSingle();
    return mapLoan(data);
  },
  async createLoan(l) {
    const row = {
      taller_id: Number(l.tallerId), worker_id: l.workerId != null ? Number(l.workerId) : null,
      persona: l.persona || '', monto: Number(l.monto || 0), motivo: l.motivo || '', fecha: l.fecha || null,
    };
    let res = await supabase().from('loans').insert(row).select().single();
    if (res.error && /motivo/i.test(res.error.message || '')) {
      // Columna motivo aún no migrada: guardar sin ella en vez de fallar.
      delete row.motivo;
      res = await supabase().from('loans').insert(row).select().single();
    }
    return mapLoan(unwrap(res, 'Crear préstamo'));
  },
  async deleteLoan(id) {
    const { error: payErr } = await supabase().from('loan_payments').delete().eq('loan_id', id);
    if (payErr) throw new Error(payErr.message);
    const { count, error } = await supabase().from('loans').delete({ count: 'exact' }).eq('id', id);
    if (error) throw new Error(error.message);
    return count || 0;
  },
  async listLoanPayments(loanId) {
    const data = unwrap(await supabase().from('loan_payments').select().eq('loan_id', loanId).order('id'), 'Listar abonos');
    return (data || []).map(mapLoanPayment);
  },
  async getLoanPayment(id) {
    const { data } = await supabase().from('loan_payments').select().eq('id', id).maybeSingle();
    return mapLoanPayment(data);
  },
  async addLoanPayment(p) {
    const data = unwrap(await supabase().from('loan_payments').insert({ loan_id: Number(p.loanId), monto: Number(p.monto || 0), fecha: p.fecha || null, nota: p.nota || '' }).select().single(), 'Agregar abono');
    return mapLoanPayment(data);
  },
  async deleteLoanPayment(id) {
    const { count, error } = await supabase().from('loan_payments').delete({ count: 'exact' }).eq('id', id);
    if (error) throw new Error(error.message);
    return count || 0;
  },

  // ---- Presupuestos (quotes) ----
  async listQuotes(tallerId, q) {
    const needle = String(q || '').trim().replace(/[%_]/g, '');
    let query = supabase().from('quotes').select().eq('taller_id', tallerId);
    if (needle) {
      const like = `%${needle}%`;
      query = query.or(`cliente_nombre.ilike.${like},placas.ilike.${like},numero_serie.ilike.${like}`);
    }
    const data = unwrap(await query.order('id', { ascending: false }), 'Listar presupuestos');
    const rows = (data || []).map(mapQuote);
    // Sin búsqueda: pendientes y agendados primero; con búsqueda se
    // respeta el orden por id.
    if (!needle) sortQuotes(rows);
    return rows;
  },
  async getQuote(id) {
    const { data } = await supabase().from('quotes').select().eq('id', id).maybeSingle();
    return mapQuote(data);
  },
  async createQuote(q) {
    const data = unwrap(await supabase().from('quotes').insert({
      taller_id: Number(q.tallerId), cliente_nombre: q.clienteNombre || '', cliente_telefono: q.clienteTelefono || '',
      marca_modelo: q.marcaModelo || '', anio: q.anio || '', placas: q.placas || null,
      numero_serie: q.numeroSerie || null, color: q.color || '', trabajo: q.trabajo || '',
      precio: Number(q.precio || 0), fecha: q.fecha || null, estado: q.estado || 'pendiente',
      fecha_agendada: q.fechaAgendada || null,
      job_id: q.jobId != null ? Number(q.jobId) : null, notas: q.notas || '',
    }).select().single(), 'Crear presupuesto');
    return mapQuote(data);
  },
  async updateQuote(id, patch) {
    const data = unwrap(await supabase().from('quotes').update(quotePatch(patch)).eq('id', id).select().single(), 'Actualizar presupuesto');
    return mapQuote(data);
  },
  async deleteQuote(id) {
    const { count, error } = await supabase().from('quotes').delete({ count: 'exact' }).eq('id', id);
    if (error) throw new Error(error.message);
    return count || 0;
  },
};

// ---------------- Selector de adaptador ----------------
// Sin SUPABASE_URL se usa el archivo local (desarrollo). En Vercel sin
// variables, getStore() devuelve el local PERO handlers.js detecta la
// falta de configuración y responde error claro en vez de datos vacíos
// (ver dispatch: la API en producción exige Supabase).
function getStore() {
  if (process.env.SUPABASE_URL) return supabaseStore;
  return fileStore;
}

module.exports = { getStore, fileStore, supabaseStore };
