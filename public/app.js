/* Registro del Taller — app.js (JS plano, sin frameworks)
   Toda la lógica del frontend. El servidor calcula totales, saldos y
   salida ajustada; aquí SOLO se muestra lo que la API devuelve.
   Placas y número de serie son OPCIONALES (carros recién importados
   sin placas): nunca bloquean guardar. */
'use strict';

/* ---------------- Utilidades ---------------- */
const $ = (id) => document.getElementById(id);
const TOKEN_KEY = 'registro_taller_token';

const fmtMoney = (n) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(n || 0));
const fmtDate = (d) => {
  if (!d) return '—';
  const s = String(d).slice(0, 10);
  const [y, m, day] = s.split('-');
  return (y && m && day) ? `${day}/${m}/${y}` : s;
};
const todayISO = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const addDaysISO = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/* La API puede devolver camelCase o snake_case; aceptar ambas. */
const pick = (o, camel, snake) => (o && o[camel] !== undefined && o[camel] !== null) ? o[camel] : (o ? o[snake] : undefined);
const num = (v) => Number(v || 0);

let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 3500);
}
function showError(msg) { toast(msg || 'Ocurrió un error'); }

/* Identificador del carro: placas si hay, si no nº de serie, si no "Sin placas". */
function carIdLabel(job) {
  const placas = (pick(job, 'placas', 'placas') || '').toString().trim();
  const serie = (pick(job, 'numeroSerie', 'numero_serie') || '').toString().trim();
  if (placas) return placas;
  if (serie) return 'Serie ' + serie;
  return 'Sin placas';
}

const ESTADOS = { en_taller: 'En taller', esperando_partes: 'Esperando partes', listo: 'Listo', entregado: 'Entregado' };
const PART_ESTADOS = { falta: 'Falta', pedida: 'Pedida', llegada: 'Llegó' };
const QUOTE_ESTADOS = { pendiente: 'En espera', agendado: 'Agendado', convertido: 'Convertido', descartado: 'Descartado' };
/* ¿Se puede ingresar ya el carro de este presupuesto? En espera: siempre.
   Agendado: solo a partir del día de la cita (ese día en adelante). */
function quoteCheckInActive(q) {
  const estado = pick(q, 'estado', 'estado');
  if (estado === 'agendado') {
    const f = pick(q, 'fechaAgendada', 'fecha_agendada');
    return !!f && todayISO() >= String(f).slice(0, 10);
  }
  return estado === 'pendiente';
}

/* ---------------- Estado ---------------- */
const state = {
  token: localStorage.getItem(TOKEN_KEY) || null,
  user: null, taller: null,
  jobs: [], workers: [], loans: [], quotes: [], pending: [],
  currentJob: null, currentWorkerId: null, workersSeeded: false, workersLoaded: false, workerFormReturn: null,
  // Dueño de la aplicación: no tiene taller propio; entra a un taller
  // eligiéndolo (viewTallerId) y el servidor filtra por ese taller.
  isAppOwner: false, viewTallerId: null, talleres: [],
};
/* ¿Ya existe un dueño de la aplicación? Si no, la primera cuenta que
   se cree será la del dueño de la aplicación (no crea taller). */
let hasAppOwner = true;
/* Rutas que el dueño de la aplicación usa sin taller elegido. */
const NO_SCOPE = new Set(['auth-status', 'auth-login', 'auth-register', 'auth-app-status', 'list-talleres', 'list-pending-users', 'approve-user']);

/* ---------------- API ---------------- */
async function api(name, body, opts = {}) {
  const headers = {};
  if (!opts.form) headers['Content-Type'] = 'application/json';
  if (state.token) headers['Authorization'] = 'Bearer ' + state.token;
  // El dueño de la aplicación trabaja dentro del taller elegido: el
  // servidor filtra por ese tallerId. Sin taller elegido no se inyecta.
  if (state.isAppOwner && state.viewTallerId && !NO_SCOPE.has(name)) {
    if (opts.form) body.append('tallerId', String(state.viewTallerId));
    else body = Object.assign({}, body || {}, { tallerId: state.viewTallerId });
  }
  let res;
  try {
    res = await fetch('/api/' + name, {
      method: 'POST',
      headers,
      body: opts.form ? body : JSON.stringify(body || {}),
    });
  } catch (e) {
    throw new Error('Sin conexión al servidor. Revisa tu internet e inténtalo de nuevo.');
  }
  if (res.status === 401) { doLogout(true); throw new Error('Tu sesión caducó. Entra de nuevo.'); }
  let data = {};
  try { data = await res.json(); } catch (e) { /* respuesta vacía */ }
  if (!res.ok || data.ok === false) {
    const msg = data.error || data.message || ('Error del servidor (' + res.status + ')');
    if (res.status === 403) throw new Error('No tienes permiso para hacer eso.');
    throw new Error(msg);
  }
  return data;
}
async function apiPhoto(jobId, file, nota) {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('jobId', String(jobId));
  fd.append('nota', nota || '');
  return api('add-photo', fd, { form: true });
}

/* ---------------- Modal ---------------- */
function openModal(html) { $('modal-box').innerHTML = html; $('modal-overlay').classList.remove('hidden'); }
function closeModal() { $('modal-overlay').classList.add('hidden'); $('modal-box').innerHTML = ''; }
function confirmModal(title, text, onYesLabel, onYes) {
  window._confirmYes = onYes;
  openModal(`<h2>${esc(title)}</h2><p style="margin:10px 0">${esc(text)}</p>
    <div class="btn-row"><button class="btn-danger" type="button" onclick="closeModal(); window._confirmYes()"> ${esc(onYesLabel)}</button>
    <button class="btn-secondary" type="button" onclick="closeModal()">Cancelar</button></div>`);
}

/* ---------------- Auth ---------------- */
function showAuthTab(which) {
  $('tab-login').classList.toggle('active', which === 'login');
  $('tab-register').classList.toggle('active', which === 'register');
  $('form-login').classList.toggle('hidden', which !== 'login');
  $('form-register').classList.toggle('hidden', which !== 'register');
  if (which === 'register') checkAppOwner();
}
function toggleTallerName() {
  const hasCode = $('reg-code').value.trim() !== '';
  // El campo "nombre del taller" solo se pide cuando se va a crear un
  // taller nuevo: sin código Y ya existe dueño de la aplicación. Si
  // todavía no hay dueño de la aplicación, esta cuenta será la del
  // dueño de la app y no crea taller.
  const showName = !hasCode && hasAppOwner;
  $('wrap-taller-name').classList.toggle('hidden', !showName);
  $('reg-taller').required = showName;
  $('reg-app-owner-note').classList.toggle('hidden', hasAppOwner || hasCode);
}
async function checkAppOwner() {
  try {
    const data = await api('auth-app-status', {});
    hasAppOwner = data.hasAppOwner !== false;
  } catch (e) { hasAppOwner = true; /* si falla, pedir taller como antes */ }
  toggleTallerName();
}
function showApp() {
  $('screen-auth').classList.add('hidden');
  $('screen-app').classList.remove('hidden');
  const u = state.user || {};
  const t = state.taller || {};
  const isApp = u.role === 'app' || state.isAppOwner;
  // Encabezado: nombre del taller + nombre de SU dueño (dueño).
  // El dueño del taller es quien lo creó; el dueño de la aplicación
  // (Orlan) entra a ayudar, pero el que dice "(dueño)" es el del taller.
  const duenoNombre = t.duenoNombre || t.dueno_nombre || '';
  if (isApp && !state.viewTallerId) {
    $('header-user').textContent = 'Dueño de la aplicación';
  } else {
    const nombreTaller = t.nombre || t.name || 'Taller';
    const nombreDueno = duenoNombre || (u.name || u.nombre || '');
    const etiqueta = u.role === 'patron' ? ' (patrón)' : ' (dueño)';
    $('header-user').textContent = nombreTaller + ' · ' + nombreDueno + (duenoNombre ? ' (dueño)' : etiqueta);
  }
  $('btn-approvals').classList.toggle('hidden', !(u.role === 'dueno' || isApp));
  $('btn-talleres').classList.toggle('hidden', !isApp);
  if (u.role === 'dueno' || isApp) refreshPendingBadge();
  // Código del taller (para compartirlo e invitar miembros): lo ve el
  // dueño del taller y el dueño de la aplicación cuando está dentro.
  const codeEl = $('taller-code-line');
  if (codeEl) {
    const code = (u.codigoTaller || u.codigo_taller || t.codigo || '').toString().trim();
    if (code && (u.role === 'dueno' || isApp)) codeEl.textContent = 'Código del taller: ' + code + ' · Compártelo para que alguien se una a tu taller.';
    else codeEl.textContent = '';
  }
  // El dueño de la aplicación, sin taller elegido, ve la lista de
  // talleres para entrar a uno; no tiene sentido mostrarle Carros vacío.
  if (isApp && !state.viewTallerId) showTalleres();
}
function showLogin() {
  state.user = null; state.taller = null; state.viewTallerId = null; state.isAppOwner = false; state.talleres = [];
  state.workers = []; state.workersLoaded = false; state.workersSeeded = false;
  $('screen-app').classList.add('hidden');
  $('screen-auth').classList.remove('hidden');
  $('login-pending').classList.add('hidden');
}
function doLogout(expired) {
  state.token = null;
  localStorage.removeItem(TOKEN_KEY);
  showLogin();
  if (expired) toast('Tu sesión caducó. Entra de nuevo.');
}
async function doLogin(e) {
  e.preventDefault();
  $('login-error').textContent = '';
  $('login-pending').classList.add('hidden');
  try {
    const data = await api('auth-login', { email: $('login-email').value.trim(), password: $('login-password').value });
    if (data.ok === false && data.reason === 'pending') { $('login-pending').classList.remove('hidden'); return; }
    if (!data.token) throw new Error('El servidor no devolvió sesión. Inténtalo de nuevo.');
    state.token = data.token;
    localStorage.setItem(TOKEN_KEY, data.token);
    state.user = data.user || data.usuario || null;
    state.taller = data.taller || null;
    state.isAppOwner = !!data.isAppOwner || (state.user && state.user.role === 'app');
    await loadSession();
    if (!(state.isAppOwner && !state.viewTallerId)) switchTab('carros');
  } catch (err) {
    if (err.message && /pendiente/i.test(err.message)) { $('login-pending').classList.remove('hidden'); return; }
    $('login-error').textContent = err.message;
  }
}
async function doRegister(e) {
  e.preventDefault();
  $('register-error').textContent = '';
  $('register-ok').classList.add('hidden');
  const codigo = $('reg-code').value.trim();
  const payload = {
    name: $('reg-name').value.trim(), nombre: $('reg-name').value.trim(),
    email: $('reg-email').value.trim(), password: $('reg-password').value,
  };
  if (codigo) { payload.codigoTaller = codigo; payload.codigo_taller = codigo; }
  else { payload.tallerNombre = $('reg-taller').value.trim(); payload.nombreTaller = payload.tallerNombre; payload.taller = payload.tallerNombre; }
  try {
    const data = await api('auth-register', payload);
    // Cuenta pendiente: el dueño de la aplicación (o el dueño del
    // taller, si se unió con código) debe aprobarla primero.
    if (data.pending) {
      let msg = data.message || 'Cuenta creada. Quedó pendiente de aprobación.';
      if (data.taller && data.taller.codigo) msg += ' Tu código de taller es ' + data.taller.codigo + '. Apúntalo: lo necesitarás para invitar a más miembros a tu taller.';
      $('register-ok').textContent = msg;
      $('register-ok').classList.remove('hidden');
      return;
    }
    if (data.token) {
      state.token = data.token;
      localStorage.setItem(TOKEN_KEY, data.token);
      state.user = data.user || data.usuario || null;
      state.taller = data.taller || null;
      state.isAppOwner = !!data.isAppOwner || (state.user && state.user.role === 'app');
      if (data.isAppOwner) {
        $('register-ok').textContent = 'Cuenta creada. Eres el dueño de la aplicación: ves todos los talleres y apruebas las cuentas.';
        $('register-ok').classList.remove('hidden');
      } else if (data.codigoTaller || data.codigo_taller) {
        const code = data.codigoTaller || data.codigo_taller;
        $('register-ok').textContent = '¡Taller creado! Tu código de taller es ' + code + '. Compártelo por WhatsApp para que tu patrón se una.';
        $('register-ok').classList.remove('hidden');
      }
      await loadSession();
      if (!(state.isAppOwner && !state.viewTallerId)) switchTab('carros');
      if (data.codigoTaller || data.codigo_taller) toast('Código de taller: ' + (data.codigoTaller || data.codigo_taller));
      return;
    }
    // Sin token: probablemente quedó pendiente de aprobación.
    $('register-ok').textContent = 'Cuenta creada. Quedó pendiente de aprobación.';
    $('register-ok').classList.remove('hidden');
  } catch (err) { $('register-error').textContent = err.message; }
}
async function loadSession() {
  try {
    // El dueño de la aplicación pasa el taller que está viendo.
    const body = (state.isAppOwner && state.viewTallerId) ? { tallerId: state.viewTallerId } : {};
    const data = await api('auth-status', body);
    state.user = data.user || data.usuario || state.user;
    state.taller = data.taller || state.taller;
    state.isAppOwner = !!data.isAppOwner || (state.user && state.user.role === 'app');
  } catch (e) {
    // La selección quedó inválida (taller borrado): volver al selector.
    if (state.isAppOwner && state.viewTallerId) {
      state.viewTallerId = null;
      try {
        const data = await api('auth-status', {});
        state.user = data.user || data.usuario || state.user;
        state.taller = null;
        state.isAppOwner = !!data.isAppOwner || (state.user && state.user.role === 'app');
      } catch (e2) { /* seguir con lo que haya */ }
    }
  }
  showApp();
}
async function refreshPendingBadge() {
  try {
    const data = await api('list-pending-users', {});
    state.pending = data.users || data.pending || data.pendientes || [];
    const n = state.pending.length;
    $('pending-badge').textContent = n;
    $('pending-badge').classList.toggle('hidden', n === 0);
  } catch (e) { /* solo el dueño llega aquí; si falla, no bloquear */ }
}

/* ---------------- Talleres (dueño de la aplicación) ---------------- */
// El dueño de la aplicación no tiene taller propio: elige uno para
// entrar a ayudar a administrarlo. Al entrar, el servidor filtra todo
// por ese taller (ver api(): inyecta tallerId).
function showTalleres() {
  ['carros', 'trabajadores', 'prestamos', 'presupuestos'].forEach((t) => {
    $('view-' + t).classList.add('hidden');
  });
  $('view-job').classList.add('hidden');
  $('view-aprobaciones').classList.add('hidden');
  $('view-talleres').classList.remove('hidden');
  document.querySelectorAll('nav.tabs button').forEach((b) => b.classList.remove('active'));
  loadTalleres();
}
async function loadTalleres() {
  try {
    const data = await api('list-talleres', {});
    state.talleres = data.talleres || data.items || [];
    $('talleres-list').innerHTML = state.talleres.length ? state.talleres.map((t) => {
      const id = t.id;
      const nombre = t.nombre || t.name || 'Taller';
      const dueno = t.duenoNombre || t.dueno_nombre || '';
      const codigo = t.codigo || '';
      return `<div class="card">
        <h3 style="margin:0">${esc(nombre)}</h3>
        <p class="line muted">Dueño: <b>${esc(dueno || '—')}</b> (dueño del taller)</p>
        ${codigo ? `<p class="line small muted">Código: ${esc(codigo)}</p>` : ''}
        <div class="actions"><button class="btn-green btn-small" type="button" onclick="enterTaller(${id})">Entrar a este taller</button></div>
      </div>`;
    }).join('') : '<p class="empty">Todavía no hay talleres. Cuando alguien cree un taller, lo apruebas en Aprobaciones y aparece aquí.</p>';
  } catch (err) { showError(err.message); }
}
async function enterTaller(tallerId) {
  state.viewTallerId = tallerId;
  state.workers = []; state.workersLoaded = false; state.workersSeeded = false;
  await loadSession();
  if (state.viewTallerId) switchTab('carros');
}

/* ---------------- Pestañas ---------------- */
function switchTab(tab) {
  ['carros', 'trabajadores', 'prestamos', 'presupuestos'].forEach((t) => {
    $('view-' + t).classList.toggle('hidden', t !== tab);
  });
  $('view-job').classList.add('hidden');
  $('view-aprobaciones').classList.add('hidden');
  $('view-talleres').classList.add('hidden');
  document.querySelectorAll('nav.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  if (tab === 'carros') { loadJobs(); renderArrivalsBanner(); }
  if (tab === 'trabajadores') loadWorkers();
  if (tab === 'prestamos') loadLoans();
  if (tab === 'presupuestos') loadQuotes();
}
function showApprovals() {
  ['carros', 'trabajadores', 'prestamos', 'presupuestos'].forEach((t) => $('view-' + t).classList.add('hidden'));
  $('view-job').classList.add('hidden');
  $('view-talleres').classList.add('hidden');
  $('view-aprobaciones').classList.remove('hidden');
  loadPending();
}
async function loadPending() {
  try {
    const data = await api('list-pending-users', {});
    state.pending = data.users || data.pending || data.pendientes || [];
    $('pending-badge').textContent = state.pending.length;
    $('pending-badge').classList.toggle('hidden', state.pending.length === 0);
    $('pending-list').innerHTML = state.pending.length ? state.pending.map((u) => {
      const id = u.id; const name = u.name || u.nombre || u.email;
      const tallerNombre = u.tallerNombre || u.taller_nombre || '';
      // Dueño de taller nuevo (creó su taller, espera aprobación del
      // dueño de la aplicación) o patrón (se unió con código).
      const rolTxt = u.role === 'dueno' ? 'Dueño de taller nuevo' : (u.role === 'patron' ? 'Patrón (se unió con código)' : (u.role === 'app' ? 'Dueño de la aplicación' : ''));
      return `<div class="card"><h3>${esc(name)}</h3><p class="muted">${esc(u.email || '')}${tallerNombre ? ' · ' + esc(tallerNombre) : ''}${rolTxt ? ' · ' + esc(rolTxt) : ''}</p>
        <div class="actions"><button class="btn-green btn-small" type="button" onclick="decideUser(${id}, true)">Aprobar</button>
        <button class="btn-danger btn-small" type="button" onclick="decideUser(${id}, false)">Rechazar</button></div></div>`;
    }).join('') : '<p class="empty">No hay cuentas pendientes.</p>';
  } catch (err) { showError(err.message); }
}
async function decideUser(userId, approve) {
  try {
    await api('approve-user', { userId, approve });
    toast(approve ? 'Cuenta aprobada.' : 'Cuenta rechazada.');
    loadPending();
  } catch (err) { showError(err.message); }
}

/* ---------------- CARROS ---------------- */
async function loadJobs() {
  try {
    const data = await api('list-jobs', {});
    state.jobs = data.jobs || data.items || [];
    renderJobs();
    try {
      const s = await api('summary', {});
      const c = s.conteo || s.counts || s.porEstado || s;
      const chips = [];
      if (c && typeof c === 'object') {
        Object.keys(ESTADOS).forEach((k) => { if (c[k] !== undefined) chips.push(`<span class="chip ${k}">${ESTADOS[k]}: ${c[k]}</span>`); });
        if (s.pendientes !== undefined) chips.push(`<span class="chip">Presupuestos pendientes: ${s.pendientes}</span>`);
      }
      $('summary-chips').innerHTML = chips.join('');
    } catch (e) { /* el resumen es opcional */ }
  } catch (err) { showError(err.message); }
}
function jobMatches(job, q) {
  if (!q) return true;
  const hay = [pick(job, 'clienteNombre', 'cliente_nombre'), pick(job, 'placas', 'placas'), pick(job, 'numeroSerie', 'numero_serie'), pick(job, 'marcaModelo', 'marca_modelo'), pick(job, 'trabajo', 'trabajo')].join(' ').toLowerCase();
  return q.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
}
function renderJobs() {
  const q = ($('search-carros').value || '').trim();
  const f = $('filter-estado').value;
  const list = state.jobs.filter((j) => (!f || pick(j, 'estado', 'estado') === f) && jobMatches(j, q));
  $('jobs-list').innerHTML = list.length ? list.map((j) => {
    const id = j.id;
    const total = pick(j, 'total', 'total');
    const pres = pick(j, 'presupuesto', 'presupuesto');
    const dias = num(pick(j, 'diasEspera', 'dias_espera'));
    const salida = pick(j, 'salidaAjustada', 'salida_ajustada') || pick(j, 'fechaSalidaEstimada', 'fecha_salida_estimada');
    return `<div class="card" onclick="openJob(${id})">
      <div style="display:flex; justify-content:space-between; gap:8px;">
        <h3 style="margin:0">${esc(pick(j, 'clienteNombre', 'cliente_nombre') || 'Sin cliente')}</h3>
        <span class="chip ${esc(pick(j, 'estado', 'estado') || '')}">${esc(ESTADOS[pick(j, 'estado', 'estado')] || pick(j, 'estado', 'estado') || '')}</span>
      </div>
      <p class="line">${esc(pick(j, 'marcaModelo', 'marca_modelo') || '')} ${pick(j, 'color', 'color') ? '· ' + esc(pick(j, 'color', 'color')) : ''}</p>
      <p class="line muted">${esc(carIdLabel(j))}</p>
      <p class="line small">Salida: <b>${esc(fmtDate(salida))}</b>${dias > 0 ? ` <span style="color:var(--yellow)">(+${dias} días por espera)</span>` : ''}</p>
      <p class="line">Presupuesto: <b>${fmtMoney(pres)}</b>${total !== undefined && num(total) !== num(pres) ? ` · Total: <b>${fmtMoney(total)}</b>` : ''}</p>
    </div>`;
  }).join('') : '<p class="empty">No hay carros aquí. Registra el primero con el botón de arriba.</p>';
}
function openJobForm(editId) {
  const j = editId ? state.jobs.find((x) => x.id === editId) || state.currentJob : null;
  const v = (camel, snake) => j ? esc(pick(j, camel, snake) || '') : '';
  openModal(`<h2>${j ? 'Editar carro' : 'Registrar carro'}</h2>
  <form onsubmit="saveJob(event, ${j ? j.id : 'null'})">
    <label>Nombre del cliente *</label>
    <input id="jf-cliente" required value="${v('clienteNombre', 'cliente_nombre')}">
    <label>Teléfono del cliente</label>
    <input id="jf-tel" type="tel" value="${v('clienteTelefono', 'cliente_telefono')}" placeholder="10 dígitos">
    <label>Placas <span class="opt">(opcional — si no tiene, déjalo vacío)</span></label>
    <input id="jf-placas" value="${v('placas', 'placas')}" placeholder="Ej. ABC-123">
    <label>Número de serie <span class="opt">(opcional — para carros sin placas)</span></label>
    <input id="jf-serie" value="${v('numeroSerie', 'numero_serie')}" placeholder="VIN / nº de serie">
    <p class="hint">Se puede registrar solo con placas, solo con el número de serie, o sin ninguno.</p>
    <label>Marca y modelo</label>
    <input id="jf-modelo" value="${v('marcaModelo', 'marca_modelo')}" placeholder="Ej. Nissan Versa 2019">
    <label>Color</label>
    <input id="jf-color" value="${v('color', 'color')}">
    <label>Trabajo a realizar</label>
    <textarea id="jf-trabajo">${v('trabajo', 'trabajo')}</textarea>
    <label>Daños previos</label>
    <textarea id="jf-danos">${v('danosPrevios', 'danos_previos')}</textarea>
    <label>Fecha de ingreso</label>
    <input id="jf-ingreso" type="date" value="${j ? esc(String(pick(j, 'fechaIngreso', 'fecha_ingreso') || '').slice(0, 10)) : todayISO()}">
    <label>Fecha de salida estimada</label>
    <input id="jf-salida" type="date" value="${j ? esc(String(pick(j, 'fechaSalidaEstimada', 'fecha_salida_estimada') || '').slice(0, 10)) : addDaysISO(todayISO(), 7)}">
    <label>Presupuesto (MXN)</label>
    <input id="jf-presupuesto" type="number" min="0" step="0.01" inputmode="decimal" value="${j ? num(pick(j, 'presupuesto', 'presupuesto')) : ''}" placeholder="0">
    <label>Anticipo (MXN)</label>
    <input id="jf-anticipo" type="number" min="0" step="0.01" inputmode="decimal" value="${j ? num(pick(j, 'anticipo', 'anticipo')) : ''}" placeholder="0">
    <label>Notas</label>
    <textarea id="jf-notas">${v('notas', 'notas')}</textarea>
    <button class="btn-block" type="submit">Guardar carro</button>
    <button class="btn-secondary btn-block" type="button" onclick="closeModal()">Cancelar</button>
  </form>`);
}
async function saveJob(e, id) {
  e.preventDefault();
  const payload = {
    cliente_nombre: $('jf-cliente').value.trim(), clienteNombre: $('jf-cliente').value.trim(),
    cliente_telefono: $('jf-tel').value.trim(), clienteTelefono: $('jf-tel').value.trim(),
    placas: $('jf-placas').value.trim() || null,
    numero_serie: $('jf-serie').value.trim() || null, numeroSerie: $('jf-serie').value.trim() || null,
    marca_modelo: $('jf-modelo').value.trim(), marcaModelo: $('jf-modelo').value.trim(),
    color: $('jf-color').value.trim(),
    trabajo: $('jf-trabajo').value.trim(),
    danos_previos: $('jf-danos').value.trim(), danosPrevios: $('jf-danos').value.trim(),
    fecha_ingreso: $('jf-ingreso').value || null, fechaIngreso: $('jf-ingreso').value || null,
    fecha_salida_estimada: $('jf-salida').value || null, fechaSalidaEstimada: $('jf-salida').value || null,
    presupuesto: num($('jf-presupuesto').value), anticipo: num($('jf-anticipo').value),
    notas: $('jf-notas').value.trim(),
  };
  try {
    if (id) await api('update-job', Object.assign({ id }, payload));
    else await api('create-job', payload);
    closeModal(); toast('Carro guardado.');
    loadJobs();
    if (id && state.currentJob) openJob(id);
  } catch (err) { showError(err.message); }
}
async function deleteJob(id) {
  confirmModal('Borrar carro', 'Se borra el carro con sus partes, extras, adelantos, esperas y fotos. ¿Seguro?', 'Sí, borrar', async () => {
    try { await api('delete-job', { id }); toast('Carro borrado.'); backToJobs(); loadJobs(); }
    catch (err) { showError(err.message); }
  });
}
function backToJobs() {
  $('view-job').classList.add('hidden');
  $('view-carros').classList.remove('hidden');
  state.currentJob = null;
}
async function openJob(id) {
  try {
    const data = await api('get-job', { id });
    const job = data.job || data;
    state.currentJob = job;
    renderJobDetail(job);
    $('view-carros').classList.add('hidden');
    $('view-job').classList.remove('hidden');
    window.scrollTo(0, 0);
  } catch (err) { showError(err.message); }
}
function renderJobDetail(j) {
  const id = j.id;
  const estado = pick(j, 'estado', 'estado');
  const total = pick(j, 'total', 'total');
  const saldoCliente = pick(j, 'saldoCliente', 'saldo_cliente');
  const saldoTrabajador = pick(j, 'saldoTrabajador', 'saldo_trabajador');
  const dias = num(pick(j, 'diasEspera', 'dias_espera'));
  const parts = j.parts || j.partes || [];
  const photos = j.photos || j.fotos || [];
  const extras = j.extras || [];
  const advances = j.advances || j.adelantos || [];
  const waits = j.waitPeriods || j.periodosEspera || j.wait_periods || [];
  const openWait = waits.find((w) => !pick(w, 'fin', 'fin'));
  const workerId = pick(j, 'trabajadorId', 'trabajador_id');
  const worker = state.workers.find((w) => w.id === workerId);
  const pagoTrabajador = pick(j, 'pagoTrabajador', 'pago_trabajador');
  const tel = (pick(j, 'clienteTelefono', 'cliente_telefono') || '').toString().replace(/\D/g, '');
  $('job-detail').innerHTML = `
  ${photos.length === 0 ? `<div class="section-box" style="border:2px solid var(--accent);">
    <h3 style="margin-top:0">📷 Fotos de entrada</h3>
    <p class="small">Tómale fotos al carro de <b>cómo llegó</b>, antes de empezar el trabajo. Quedan guardadas en este carro.</p>
    <label for="photo-file-entry">Tomar foto con la cámara</label>
    <input id="photo-file-entry" type="file" accept="image/*" capture="camera">
    <label for="photo-note-entry">Nota de la foto <span class="opt">(opcional)</span></label>
    <input id="photo-note-entry" type="text" placeholder="Ej. Golpe en la defensa">
    <button class="btn-block" type="button" onclick="uploadEntryPhoto(${id})">Subir foto de entrada</button>
  </div>` : ''}
  <div class="section-box">
    <div style="display:flex; justify-content:space-between; gap:8px;">
      <h2 style="margin:0">${esc(pick(j, 'clienteNombre', 'cliente_nombre') || 'Sin cliente')}</h2>
      <span class="chip ${esc(estado || '')}">${esc(ESTADOS[estado] || estado || '')}</span>
    </div>
    <div style="margin-top:10px">
      <div class="kv"><span>Carro</span><b>${esc(pick(j, 'marcaModelo', 'marca_modelo') || '—')} ${pick(j, 'color', 'color') ? '· ' + esc(pick(j, 'color', 'color')) : ''}</b></div>
      <div class="kv"><span>Placas</span><b>${esc((pick(j, 'placas', 'placas') || '').toString().trim() || '—')}</b></div>
      <div class="kv"><span>Nº de serie</span><b>${esc((pick(j, 'numeroSerie', 'numero_serie') || '').toString().trim() || '—')}</b></div>
      <div class="kv"><span>Teléfono</span><b>${esc(pick(j, 'clienteTelefono', 'cliente_telefono') || '—')}</b></div>
      <div class="kv"><span>Ingreso</span><b>${esc(fmtDate(pick(j, 'fechaIngreso', 'fecha_ingreso')))}</b></div>
      <div class="kv"><span>Salida estimada</span><b>${esc(fmtDate(pick(j, 'fechaSalidaEstimada', 'fecha_salida_estimada')))}</b></div>
      <div class="kv"><span>Salida ajustada</span><b>${esc(fmtDate(pick(j, 'salidaAjustada', 'salida_ajustada')))}${dias > 0 ? ` (+${dias} días por espera)` : ''}</b></div>
      ${pick(j, 'fechaEntrega', 'fecha_entrega') ? `<div class="kv"><span>Entregado</span><b>${esc(fmtDate(pick(j, 'fechaEntrega', 'fecha_entrega')))}</b></div>` : ''}
    </div>
    ${pick(j, 'trabajo', 'trabajo') ? `<h3>Trabajo</h3><p>${esc(pick(j, 'trabajo', 'trabajo'))}</p>` : ''}
    ${pick(j, 'danosPrevios', 'danos_previos') ? `<h3>Daños previos</h3><p>${esc(pick(j, 'danosPrevios', 'danos_previos'))}</p>` : ''}
    ${pick(j, 'notas', 'notas') ? `<h3>Notas</h3><p>${esc(pick(j, 'notas', 'notas'))}</p>` : ''}
    <div class="actions" style="display:flex; gap:8px; flex-wrap:wrap; margin-top:12px;">
      <button class="btn-secondary btn-small" type="button" onclick="openJobForm(${id})">Editar datos</button>
      <button class="btn-danger btn-small" type="button" onclick="deleteJob(${id})">Borrar carro</button>
    </div>
  </div>

  <div class="section-box">
    <h3>Estado</h3>
    <div class="btn-row">
      ${['en_taller', 'esperando_partes', 'listo', 'entregado'].map((s) => `<button type="button" class="${estado === s ? '' : 'btn-secondary'} btn-small" onclick="setJobStatus(${id}, '${s}')">${ESTADOS[s]}</button>`).join('')}
    </div>
    <h3>Espera por partes</h3>
    ${openWait
      ? `<p class="small">En espera desde el ${esc(fmtDate(pick(openWait, 'inicio', 'inicio')))}.</p><button class="btn-green" type="button" onclick="endWait(${id})">Terminar espera (llegaron las partes)</button>`
      : `<button class="btn-secondary" type="button" onclick="startWait(${id})">Iniciar espera por partes</button>`}
    ${dias > 0 ? `<p class="muted small" style="margin-top:6px">Días de espera acumulados: ${dias}</p>` : ''}
  </div>

  <div class="section-box">
    <h3>Fotos</h3>
    <label for="photo-file">Tomar foto con la cámara</label>
    <input id="photo-file" type="file" accept="image/*" capture="camera">
    <label for="photo-note">Nota de la foto <span class="opt">(opcional)</span></label>
    <input id="photo-note" type="text" placeholder="Ej. Antes de empezar">
    <button class="btn-block" type="button" onclick="uploadPhoto(${id})">Subir foto</button>
    <div class="photos-grid">${photos.length ? photos.map((p) => {
      const url = p.url || p.urlFirmada || p.signedUrl || p.url_firmada || p.storagePath || p.storage_path || '';
      return `<div class="photo-item">${url ? `<img src="${esc(url)}" alt="Foto del carro" loading="lazy">` : '<div style="height:150px;display:flex;align-items:center;justify-content:center;color:var(--muted)">Sin imagen</div>'}
        <div class="cap">${esc(p.nota || p.note || '')}<br><button class="btn-danger" type="button" onclick="deletePhoto(${p.id}, ${id})">Borrar foto</button></div></div>`;
    }).join('') : '<p class="muted">Aún no hay fotos.</p>'}</div>
  </div>

  <div class="section-box">
    <h3>Partes</h3>
    ${parts.length ? parts.map((p) => `<div class="row-item"><span>${esc(p.nombre || p.name)}</span>
      <span style="display:flex; gap:6px; align-items:center;">
      <select style="width:130px; min-height:44px;" onchange="setPartStatus(${p.id}, this.value, ${id})">
        ${Object.keys(PART_ESTADOS).map((s) => `<option value="${s}" ${pick(p, 'estado', 'estado') === s ? 'selected' : ''}>${PART_ESTADOS[s]}</option>`).join('')}
      </select>
      <button class="btn-danger btn-small" type="button" onclick="removePart(${p.id}, ${id})">✕</button></span></div>`).join('') : '<p class="muted">Sin partes registradas.</p>'}
    <div style="display:flex; gap:8px; margin-top:10px;"><input id="new-part" type="text" placeholder="Ej. Defensa delantera"><button type="button" onclick="addPart(${id})">Agregar</button></div>
  </div>

  <div class="section-box">
    <h3>Cuenta del cliente</h3>
    <div class="total-row"><span>Presupuesto</span><b>${fmtMoney(pick(j, 'presupuesto', 'presupuesto'))}</b></div>
    ${extras.map((x) => `<div class="total-row"><span>Extra: ${esc(x.descripcion || x.description)}</span><b>${fmtMoney(x.costo || x.cost)} <button class="btn-danger btn-small" type="button" onclick="removeExtra(${x.id}, ${id})">✕</button></b></div>`).join('')}
    <div class="total-row grand"><span>Total</span><b>${fmtMoney(total !== undefined ? total : pick(j, 'presupuesto', 'presupuesto'))}</b></div>
    <div class="total-row"><span>Anticipo</span><b>${fmtMoney(pick(j, 'anticipo', 'anticipo'))}</b></div>
    <div class="total-row grand"><span>Saldo del cliente</span><b>${fmtMoney(saldoCliente !== undefined ? saldoCliente : 0)}</b></div>
    <div style="display:flex; gap:8px; margin-top:10px;">
      <input id="new-extra-desc" type="text" placeholder="Extra: descripción">
      <input id="new-extra-costo" type="number" min="0" step="0.01" inputmode="decimal" placeholder="$" style="width:110px">
      <button type="button" onclick="addExtra(${id})">+</button>
    </div>
    <div style="display:flex; gap:8px; margin-top:10px;">
      <input id="new-anticipo" type="number" min="0" step="0.01" inputmode="decimal" placeholder="Nuevo anticipo $">
      <button class="btn-secondary" type="button" onclick="updateAnticipo(${id})">Guardar anticipo</button>
    </div>
    <div class="btn-row" style="margin-top:14px;">
      <button class="btn-blue" type="button" onclick="shareQuoteJPG(${id})">📷 Presupuesto JPG</button>
      ${tel ? `<button class="btn-green" type="button" onclick="sendWhatsApp(${id})">💬 WhatsApp</button>` : ''}
    </div>
  </div>

  <div class="section-box">
    <h3>Trabajador asignado</h3>
    <p>${worker ? `<b>${esc(worker.nombre || worker.name)}</b> desde ${esc(fmtDate(pick(j, 'fechaAsignacion', 'fecha_asignacion')))}` : 'Sin asignar'}</p>
    <button class="btn-secondary btn-block" type="button" onclick="openAssignForm(${id})">${worker ? 'Cambiar asignación' : 'Asignar trabajador'}</button>
    <h3>Adelantos al trabajador</h3>
    <div class="total-row"><span>Le toca (pago)</span><b>${fmtMoney(pagoTrabajador)}</b></div>
    ${advances.map((a) => `<div class="total-row"><span>${esc(fmtDate(pick(a, 'fecha', 'fecha')))}${a.nota || a.note ? ' · ' + esc(a.nota || a.note) : ''}</span><b>${fmtMoney(a.monto)} <button class="btn-danger btn-small" type="button" onclick="removeAdvance(${a.id}, ${id})">✕</button></b></div>`).join('')}
    <div class="total-row grand"><span>Saldo del trabajador</span><b>${fmtMoney(saldoTrabajador !== undefined ? saldoTrabajador : pagoTrabajador)}</b></div>
    <div style="display:flex; gap:8px; margin-top:10px; flex-wrap:wrap;">
      <input id="new-adv-monto" type="number" min="0" step="0.01" inputmode="decimal" placeholder="Monto $">
      <input id="new-adv-fecha" type="date" value="${todayISO()}">
      <input id="new-adv-nota" type="text" placeholder="Nota (opcional)">
      <button type="button" onclick="addAdvance(${id})">Dar adelanto</button>
    </div>
  </div>`;
}
async function reloadJob(id) { const data = await api('get-job', { id }); state.currentJob = data.job || data; renderJobDetail(state.currentJob); }
async function setJobStatus(id, estado) {
  try { await api('set-job-status', { id, estado }); toast('Estado: ' + ESTADOS[estado]); reloadJob(id); loadJobs(); }
  catch (err) { showError(err.message); }
}
async function startWait(id) {
  try { await api('start-wait', { id }); toast('Espera iniciada.'); reloadJob(id); loadJobs(); }
  catch (err) { showError(err.message); }
}
async function endWait(id) {
  try { await api('end-wait', { id }); toast('Espera terminada.'); reloadJob(id); loadJobs(); }
  catch (err) { showError(err.message); }
}
async function uploadPhoto(jobId, fileId, noteId) {
  const input = $(fileId || 'photo-file');
  const noteEl = $(noteId || 'photo-note');
  if (!input.files || !input.files[0]) { toast('Primero toma o elige una foto.'); return; }
  const file = input.files[0];
  if (file.size > 8 * 1024 * 1024) { toast('La foto pesa más de 8 MB.'); return; }
  try {
    await apiPhoto(jobId, file, noteEl ? noteEl.value.trim() : '');
    toast('Foto subida.');
    input.value = ''; if (noteEl) noteEl.value = '';
    reloadJob(jobId);
  } catch (err) { showError(err.message); }
}
/* Foto de entrada: la del banner que aparece arriba del detalle cuando
   el carro aún no tiene fotos (al entrar al taller). */
async function uploadEntryPhoto(jobId) {
  await uploadPhoto(jobId, 'photo-file-entry', 'photo-note-entry');
}
async function deletePhoto(photoId, jobId) {
  try { await api('delete-photo', { photoId }); toast('Foto borrada.'); reloadJob(jobId); }
  catch (err) { showError(err.message); }
}
async function addPart(jobId) {
  const nombre = $('new-part').value.trim();
  if (!nombre) { toast('Escribe el nombre de la parte.'); return; }
  try { await api('add-part', { jobId, nombre }); reloadJob(jobId); } catch (err) { showError(err.message); }
}
async function setPartStatus(partId, estado, jobId) {
  try { await api('set-part-status', { partId, estado }); reloadJob(jobId); } catch (err) { showError(err.message); }
}
async function removePart(partId, jobId) {
  try { await api('remove-part', { partId }); reloadJob(jobId); } catch (err) { showError(err.message); }
}
async function addExtra(jobId) {
  const descripcion = $('new-extra-desc').value.trim();
  const costo = num($('new-extra-costo').value);
  if (!descripcion) { toast('Escribe la descripción del extra.'); return; }
  try { await api('add-extra', { jobId, descripcion, costo }); reloadJob(jobId); } catch (err) { showError(err.message); }
}
async function removeExtra(extraId, jobId) {
  try { await api('remove-extra', { extraId }); reloadJob(jobId); } catch (err) { showError(err.message); }
}
async function updateAnticipo(jobId) {
  const anticipo = num($('new-anticipo').value);
  try { await api('update-job', { id: jobId, anticipo }); toast('Anticipo guardado.'); reloadJob(jobId); loadJobs(); }
  catch (err) { showError(err.message); }
}
async function addAdvance(jobId) {
  const monto = num($('new-adv-monto').value);
  if (monto <= 0) { toast('Escribe el monto del adelanto.'); return; }
  try {
    await api('add-advance', { jobId, monto, fecha: $('new-adv-fecha').value || todayISO(), nota: $('new-adv-nota').value.trim() });
    toast('Adelanto registrado.'); reloadJob(jobId);
  } catch (err) { showError(err.message); }
}
async function removeAdvance(advanceId, jobId) {
  try { await api('remove-advance', { advanceId }); reloadJob(jobId); } catch (err) { showError(err.message); }
}
async function openAssignForm(jobId) {
  try { await ensureWorkers(); } catch (err) { showError(err.message); }
  const j = state.currentJob;
  const currentWorker = pick(j, 'trabajadorId', 'trabajador_id');
  const currentPago = pick(j, 'pagoTrabajador', 'pago_trabajador');
  openModal(`<h2>Asignar trabajador</h2>
  <form onsubmit="saveAssign(event, ${jobId})">
    <label>Trabajador</label>
    <select id="as-worker">
      <option value="">— Sin asignar —</option>
      ${state.workers.map((w) => `<option value="${w.id}" ${String(w.id) === String(currentWorker) ? 'selected' : ''}>${esc(w.nombre || w.name)}</option>`).join('')}
    </select>
    <label>¿Cuánto le toca? (MXN)</label>
    <input id="as-pago" type="number" min="0" step="0.01" inputmode="decimal" value="${num(currentPago)}">
    <button class="btn-block" type="submit">Guardar asignación</button>
    <button class="btn-secondary btn-block" type="button" onclick="closeModal()">Cancelar</button>
  </form>`);
}
async function saveAssign(e, jobId) {
  e.preventDefault();
  const workerId = $('as-worker').value ? Number($('as-worker').value) : null;
  const pagoTrabajador = num($('as-pago').value);
  try {
    await api('assign-worker', { jobId, workerId, pagoTrabajador });
    closeModal(); toast('Trabajador asignado.'); reloadJob(jobId);
  } catch (err) { showError(err.message); }
}

/* ---------------- Presupuesto JPG + WhatsApp ---------------- */
function quoteText(j, forWhatsApp) {
  const extras = j.extras || [];
  const total = pick(j, 'total', 'total');
  const lines = [
    'PRESUPUESTO — ' + ((state.taller && (state.taller.nombre || state.taller.name)) || 'Taller'),
    'Cliente: ' + (pick(j, 'clienteNombre', 'cliente_nombre') || ''),
    'Carro: ' + (pick(j, 'marcaModelo', 'marca_modelo') || '') + (pick(j, 'color', 'color') ? ' · ' + pick(j, 'color', 'color') : ''),
    'Identificación: ' + carIdLabel(j),
    'Trabajo: ' + (pick(j, 'trabajo', 'trabajo') || ''),
  ];
  extras.forEach((x) => lines.push('Extra: ' + (x.descripcion || x.description) + ' — ' + fmtMoney(x.costo || x.cost)));
  lines.push('Presupuesto: ' + fmtMoney(pick(j, 'presupuesto', 'presupuesto')));
  lines.push('Total: ' + fmtMoney(total !== undefined ? total : pick(j, 'presupuesto', 'presupuesto')));
  lines.push('Anticipo: ' + fmtMoney(pick(j, 'anticipo', 'anticipo')));
  lines.push('Saldo: ' + fmtMoney(pick(j, 'saldoCliente', 'saldo_cliente') !== undefined ? pick(j, 'saldoCliente', 'saldo_cliente') : 0));
  lines.push('Salida estimada: ' + fmtDate(pick(j, 'salidaAjustada', 'salida_ajustada') || pick(j, 'fechaSalidaEstimada', 'fecha_salida_estimada')));
  return lines.join(forWhatsApp ? '\n' : '\n');
}
function wrapText(ctx, text, maxWidth) {
  const words = String(text || '').split(/\s+/);
  const lines = [];
  let line = '';
  words.forEach((w) => {
    const test = line ? line + ' ' + w : w;
    if (ctx.measureText(test).width > maxWidth && line) { lines.push(line); line = w; }
    else line = test;
  });
  if (line) lines.push(line);
  return lines;
}
async function shareQuoteJPG(jobId) {
  const j = state.currentJob && state.currentJob.id === jobId ? state.currentJob : null;
  if (!j) { toast('Abre el carro primero.'); return; }
  try {
    const W = 1080, pad = 60;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    ctx.font = 'bold 44px sans-serif';
    const lines = [];
    const taller = (state.taller && (state.taller.nombre || state.taller.name)) || 'Taller';
    lines.push({ text: 'PRESUPUESTO', size: 54, bold: true, color: '#f5a623', gap: 26 });
    lines.push({ text: taller, size: 40, bold: true, color: '#ffffff', gap: 40 });
    const body = [
      'Cliente: ' + (pick(j, 'clienteNombre', 'cliente_nombre') || ''),
      'Carro: ' + (pick(j, 'marcaModelo', 'marca_modelo') || '') + (pick(j, 'color', 'color') ? ' · ' + pick(j, 'color', 'color') : ''),
      'Identificación: ' + carIdLabel(j),
      'Trabajo: ' + (pick(j, 'trabajo', 'trabajo') || ''),
    ];
    (j.extras || []).forEach((x) => body.push('Extra: ' + (x.descripcion || x.description) + ' — ' + fmtMoney(x.costo || x.cost)));
    body.push('Presupuesto: ' + fmtMoney(pick(j, 'presupuesto', 'presupuesto')));
    body.push('Total: ' + fmtMoney(pick(j, 'total', 'total') !== undefined ? pick(j, 'total', 'total') : pick(j, 'presupuesto', 'presupuesto')));
    body.push('Anticipo: ' + fmtMoney(pick(j, 'anticipo', 'anticipo')));
    body.push('Saldo: ' + fmtMoney(pick(j, 'saldoCliente', 'saldo_cliente') !== undefined ? pick(j, 'saldoCliente', 'saldo_cliente') : 0));
    body.push('Salida estimada: ' + fmtDate(pick(j, 'salidaAjustada', 'salida_ajustada') || pick(j, 'fechaSalidaEstimada', 'fecha_salida_estimada')));
    body.forEach((b) => lines.push({ text: b, size: 34, bold: false, color: '#f2f2f2', gap: 14, wrap: true }));
    // Medir altura
    let y = pad + 40;
    const measured = [];
    lines.forEach((l) => {
      ctx.font = (l.bold ? 'bold ' : '') + l.size + 'px sans-serif';
      const wrapped = l.wrap ? wrapText(ctx, l.text, W - pad * 2) : [l.text];
      measured.push({ l, wrapped });
      y += wrapped.length * (l.size + 12) + l.gap;
    });
    const H = y + pad;
    canvas.width = W; canvas.height = H;
    ctx.fillStyle = '#1a1a1a'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#f5a623'; ctx.fillRect(0, 0, W, 10);
    let cy = pad + 40;
    measured.forEach(({ l, wrapped }) => {
      ctx.font = (l.bold ? 'bold ' : '') + l.size + 'px sans-serif';
      ctx.fillStyle = l.color;
      wrapped.forEach((wline) => { ctx.fillText(wline, pad, cy); cy += l.size + 12; });
      cy += l.gap;
    });
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.92));
    if (!blob) throw new Error('No se pudo generar la imagen.');
    const fileName = 'presupuesto-' + (pick(j, 'clienteNombre', 'cliente_nombre') || 'taller').toString().trim().replace(/\s+/g, '-').toLowerCase() + '.jpg';
    const file = new File([blob], fileName, { type: 'image/jpeg' });
    if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Presupuesto — ' + taller });
      toast('Imagen compartida.');
    } else if (navigator.share) {
      try { await navigator.share({ files: [file], title: 'Presupuesto — ' + taller }); toast('Imagen compartida.'); }
      catch (e) { downloadBlob(blob, fileName); }
    } else {
      downloadBlob(blob, fileName);
      toast('Imagen descargada.');
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    showError(err.message || 'No se pudo generar la imagen.');
  }
}
function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = fileName;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
function sendWhatsApp(jobId) {
  const j = state.currentJob && state.currentJob.id === jobId ? state.currentJob : null;
  if (!j) return;
  let tel = (pick(j, 'clienteTelefono', 'cliente_telefono') || '').toString().replace(/\D/g, '');
  if (!tel) { toast('Este cliente no tiene teléfono registrado.'); return; }
  if (tel.length === 10) tel = '52' + tel; // México
  window.open('https://wa.me/' + tel + '?text=' + encodeURIComponent(quoteText(j, true)), '_blank');
}

/* ---------------- TRABAJADORES ---------------- */
/* Carga los trabajadores del taller (con siembra inicial si no hay).
   OJO: state.workers solo se llenaba al entrar a la pestaña
   Trabajadores; si el usuario iba directo a Préstamos, el select del
   formulario salía vacío. Todo formulario que liste trabajadores debe
   pasar por ensureWorkers() antes de renderizar. */
async function fetchWorkers() {
  const data = await api('list-workers', {});
  state.workers = data.workers || data.items || [];
  if (state.workers.length === 0 && !state.workersSeeded) {
    state.workersSeeded = true;
    try {
      await api('seed-workers', {});
      const data2 = await api('list-workers', {});
      state.workers = data2.workers || data2.items || [];
    } catch (e) { /* si el seed falla, se muestra la lista vacía */ }
  }
  state.workersLoaded = true;
  return state.workers;
}
async function ensureWorkers(force) {
  if (force || !state.workersLoaded) await fetchWorkers();
  return state.workers;
}
async function loadWorkers() {
  try {
    await fetchWorkers();
    renderWorkers();
  } catch (err) { showError(err.message); }
}
async function seedWorkers(manual) {
  try {
    await api('seed-workers', {});
    state.workersSeeded = true;
    toast('Trabajadores sembrados.');
    loadWorkers();
  } catch (err) { showError(err.message); }
}
function renderWorkers() {
  $('workers-list').innerHTML = state.workers.length ? state.workers.map((w) => {
    const id = w.id;
    const activos = pick(w, 'trabajosActivos', 'trabajos_activos');
    const pendiente = pick(w, 'pagoPendiente', 'pago_pendiente');
    const adelantos = pick(w, 'adelantosDados', 'adelantos_dados');
    const prestamos = pick(w, 'saldoPrestamos', 'saldo_prestamos');
    return `<div class="card" onclick="showWorkerDetail(${id})">
      <h3 style="margin:0">${esc(w.nombre || w.name)}</h3>
      <p class="line small">Trabajos activos: <b>${activos !== undefined ? activos : '—'}</b> · Pago pendiente: <b>${fmtMoney(pendiente)}</b></p>
      <p class="line small">Adelantos dados: <b>${fmtMoney(adelantos)}</b> · Préstamos: <b>${fmtMoney(prestamos)}</b></p>
      <div class="actions">
        <button class="btn-secondary btn-small" type="button" onclick="event.stopPropagation(); openWorkerNotes(${id})">📝 Notas${w.notas ? ' •' : ''}</button>
        <button class="btn-secondary btn-small" type="button" onclick="event.stopPropagation(); openWorkerForm(${id})">Editar</button>
        <button class="btn-danger btn-small" type="button" onclick="event.stopPropagation(); deleteWorker(${id})">Borrar</button>
      </div>
    </div>`;
  }).join('') : '<p class="empty">No hay trabajadores. Usa "Sembrar 5 trabajadores" o agrega uno.</p>';
  if (state.currentWorkerId) showWorkerDetail(state.currentWorkerId, true);
}
function openWorkerForm(editId, returnTo) {
  state.workerFormReturn = returnTo || null;
  const w = editId ? state.workers.find((x) => x.id === editId) : null;
  openModal(`<h2>${w ? 'Editar trabajador' : 'Agregar trabajador'}</h2>
  <form onsubmit="saveWorker(event, ${w ? w.id : 'null'})">
    <label>Nombre</label>
    <input id="wk-nombre" required value="${w ? esc(w.nombre || w.name) : ''}" placeholder="Ej. Juan Pérez">
    <label>Notas <span class="opt">(para recordar algo de este trabajador)</span></label>
    <textarea id="wk-notas" maxlength="2000" placeholder="Ej. Paga el terreno los días 15. Solo trabaja hasta el sábado a mediodía.">${w ? esc(w.notas || '') : ''}</textarea>
    <button class="btn-block" type="submit">Guardar</button>
    <button class="btn-secondary btn-block" type="button" onclick="closeModal()">Cancelar</button>
  </form>`);
}
async function saveWorker(e, id) {
  e.preventDefault();
  const nombre = $('wk-nombre').value.trim();
  const notas = $('wk-notas').value.trim();
  try {
    if (id) await api('rename-worker', { id, nombre, notas });
    else await api('add-worker', { nombre, notas });
    toast('Trabajador guardado.');
    await ensureWorkers(true);
    const returnTo = state.workerFormReturn; state.workerFormReturn = null;
    if (returnTo === 'loan') { openLoanForm(); return; }
    closeModal(); loadWorkers();
  } catch (err) { showError(err.message); }
}
function openWorkerNotes(id) {
  const w = state.workers.find((x) => x.id === id);
  if (!w) return;
  openModal(`<h2>Notas de ${esc(w.nombre || w.name)}</h2>
  <form onsubmit="saveWorkerNotes(event, ${id})">
    <label>Notas <span class="opt">(solo se ven al picar Notas)</span></label>
    <textarea id="wk-notas-solo" maxlength="2000" placeholder="Ej. Paga el terreno los días 15. Solo trabaja hasta el sábado a mediodía.">${esc(w.notas || '')}</textarea>
    <button class="btn-block" type="submit">Guardar notas</button>
    <button class="btn-secondary btn-block" type="button" onclick="closeModal()">Cerrar</button>
  </form>`);
}
async function saveWorkerNotes(e, id) {
  e.preventDefault();
  const w = state.workers.find((x) => x.id === id);
  if (!w) return;
  try {
    await api('rename-worker', { id, nombre: w.nombre || w.name, notas: $('wk-notas-solo').value.trim() });
    toast('Notas guardadas.');
    closeModal();
    await ensureWorkers(true);
    renderWorkers();
  } catch (err) { showError(err.message); }
}
async function deleteWorker(id) {
  confirmModal('Borrar trabajador', 'Sus trabajos quedan sin asignar y sus préstamos y abonos se borran con él. ¿Seguro?', 'Sí, borrar', async () => {
    try {
      await api('delete-worker', { id });
      if (state.currentWorkerId === id) { state.currentWorkerId = null; $('worker-detail').innerHTML = ''; }
      toast('Trabajador borrado.'); loadWorkers();
    } catch (err) { showError(err.message); }
  });
}
async function showWorkerDetail(workerId, keep) {
  state.currentWorkerId = workerId;
  const w = state.workers.find((x) => x.id === workerId);
  if (!w) return;
  const myJobs = state.jobs.filter((j) => String(pick(j, 'trabajadorId', 'trabajador_id')) === String(workerId) && pick(j, 'estado', 'estado') !== 'entregado');
  const myLoans = state.loans.filter((l) => String(pick(l, 'workerId', 'worker_id')) === String(workerId));
  const saldoPrestamos = myLoans.reduce((s, l) => s + num(pick(l, 'saldo', 'saldo_prestamo') !== undefined ? pick(l, 'saldo', 'saldo_prestamo') : pick(l, 'monto', 'monto')), 0);
  $('worker-detail').innerHTML = `<div class="section-box">
    <h2 style="margin-top:0">${esc(w.nombre || w.name)}</h2>
    <p class="small">Pago pendiente: <b>${fmtMoney(pick(w, 'pagoPendiente', 'pago_pendiente'))}</b> · Adelantos dados: <b>${fmtMoney(pick(w, 'adelantosDados', 'adelantos_dados'))}</b> · Saldo de préstamos: <b>${fmtMoney(saldoPrestamos)}</b></p>
    <button class="btn-secondary btn-block" type="button" onclick="openWorkerNotes(${workerId})">📝 Notas${w.notas ? ' •' : ''}</button>
    <h3>Sus trabajos</h3>
    ${myJobs.length ? myJobs.map((j) => `<div class="row-item"><span>${esc(pick(j, 'clienteNombre', 'cliente_nombre') || '')} — ${esc(pick(j, 'marcaModelo', 'marca_modelo') || '')}<br><span class="muted small">${esc(carIdLabel(j))} · ${esc(ESTADOS[pick(j, 'estado', 'estado')] || '')}</span></span>
      <span style="text-align:right">Pago: <b>${fmtMoney(pick(j, 'pagoTrabajador', 'pago_trabajador'))}</b><br><span class="small">Saldo: <b>${fmtMoney(pick(j, 'saldoTrabajador', 'saldo_trabajador'))}</b></span><br>
      <button class="btn-secondary btn-small" type="button" onclick="openJob(${j.id})">Ver carro</button></span></div>`).join('') : '<p class="muted">Sin trabajos activos.</p>'}
    <h3>Sus préstamos</h3>
    ${myLoans.length ? myLoans.map((l) => `<div class="row-item"><span>${esc(fmtDate(pick(l, 'fecha', 'fecha')))}${l.motivo ? ' · ' + esc(l.motivo) : ''}<br><span class="muted small">Préstamo: ${fmtMoney(pick(l, 'monto', 'monto'))}</span></span><b>Saldo: ${fmtMoney(pick(l, 'saldo', 'saldo_prestamo') !== undefined ? pick(l, 'saldo', 'saldo_prestamo') : pick(l, 'monto', 'monto'))}</b></div>`).join('') + `<div class="total-row grand"><span>Total adeudado</span><b>${fmtMoney(saldoPrestamos)}</b></div>` : '<p class="muted">Sin préstamos.</p>'}
  </div>`;
  if (!keep) $('worker-detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ---------------- PRÉSTAMOS ---------------- */
async function loadLoans() {
  try {
    const [data] = await Promise.all([api('list-loans', {}), ensureWorkers().catch(() => state.workers)]);
    state.loans = data.loans || data.items || [];
    renderLoans();
  } catch (err) { showError(err.message); }
}
function renderLoans() {
  $('loans-list').innerHTML = state.loans.length ? state.loans.map((l) => {
    const id = l.id;
    const pagos = l.payments || l.pagos || l.abonos || [];
    const saldo = pick(l, 'saldo', 'saldo_prestamo');
    const workerId = pick(l, 'workerId', 'worker_id');
    const worker = workerId ? state.workers.find((w) => w.id === workerId) : null;
    return `<div class="card">
      <h3 style="margin:0">${esc(l.persona || (worker ? worker.nombre || worker.name : 'Préstamo'))}</h3>
      ${l.motivo ? `<p class="line small">Motivo: <b>${esc(l.motivo)}</b></p>` : ''}
      <p class="line small">Fecha: ${esc(fmtDate(pick(l, 'fecha', 'fecha')))}</p>
      <div class="total-row"><span>Monto</span><b>${fmtMoney(pick(l, 'monto', 'monto'))}</b></div>
      ${pagos.map((p) => `<div class="total-row"><span>Abono ${esc(fmtDate(pick(p, 'fecha', 'fecha')))}${p.nota || p.note ? ' · ' + esc(p.nota || p.note) : ''}</span><b>−${fmtMoney(p.monto)} <button class="btn-danger btn-small" type="button" onclick="removeLoanPayment(${p.id})">✕</button></b></div>`).join('')}
      <div class="total-row grand"><span>Saldo</span><b>${fmtMoney(saldo !== undefined ? saldo : num(pick(l, 'monto', 'monto')) - pagos.reduce((s, p) => s + num(p.monto), 0))}</b></div>
      <div class="actions">
        <button class="btn-green btn-small" type="button" onclick="openLoanPaymentForm(${id})">Agregar abono</button>
        <button class="btn-danger btn-small" type="button" onclick="deleteLoan(${id})">Borrar préstamo</button>
      </div>
    </div>`;
  }).join('') : '<p class="empty">No hay préstamos. Agrega el primero con el botón de arriba.</p>';
}
async function openLoanForm() {
  openModal(`<h2>Agregar préstamo</h2><p class="muted">Cargando trabajadores…</p>`);
  try { await ensureWorkers(); } catch (err) { showError(err.message); }
  const sinTrabajadores = state.workers.length === 0;
  openModal(`<h2>Agregar préstamo</h2>
  <form onsubmit="saveLoan(event)">
    <label>Trabajador</label>
    ${sinTrabajadores
      ? `<p class="empty">Todavía no hay trabajadores dados de alta en este taller.</p>
         <button class="btn-secondary btn-block" type="button" onclick="openWorkerForm(null, 'loan')">+ Agregar trabajador</button>
         <label>Nombre <span class="opt">(o escríbelo a mano)</span></label>
         <input id="ln-persona" placeholder="¿A quién se le prestó?">`
      : `<select id="ln-worker" required>
      <option value="">— Elige trabajador —</option>
      ${state.workers.map((w) => `<option value="${w.id}">${esc(w.nombre || w.name)}</option>`).join('')}
    </select>`}
    <label>Motivo <span class="opt">(¿para qué se le prestó?)</span></label>
    <input id="ln-motivo" type="text" maxlength="200" placeholder="Ej. Mensualidad terreno">
    <label>Monto (MXN) *</label>
    <input id="ln-monto" type="number" min="0.01" step="0.01" inputmode="decimal" required placeholder="0">
    <label>Fecha</label>
    <input id="ln-fecha" type="date" value="${todayISO()}">
    <button class="btn-block" type="submit">Guardar préstamo</button>
    <button class="btn-secondary btn-block" type="button" onclick="closeModal()">Cancelar</button>
  </form>`);
}
async function saveLoan(e) {
  e.preventDefault();
  const workerSel = $('ln-worker');
  const workerId = workerSel && workerSel.value ? Number(workerSel.value) : null;
  const personaInput = $('ln-persona'); // solo existe si no hay trabajadores dados de alta
  const persona = personaInput ? personaInput.value.trim() : '';
  if (!workerId && !persona) { showError(workerSel ? 'Elige el trabajador de la lista.' : 'Escribe el nombre de a quién se le prestó.'); return; }
  try {
    await api('add-loan', { workerId, persona, monto: num($('ln-monto').value), motivo: $('ln-motivo').value.trim(), fecha: $('ln-fecha').value || todayISO() });
    closeModal(); toast('Préstamo guardado.'); loadLoans();
  } catch (err) { showError(err.message); }
}
function openLoanPaymentForm(loanId) {
  openModal(`<h2>Agregar abono</h2>
  <form onsubmit="saveLoanPayment(event, ${loanId})">
    <label>Monto (MXN) *</label>
    <input id="lp-monto" type="number" min="0.01" step="0.01" inputmode="decimal" required placeholder="0">
    <label>Fecha</label>
    <input id="lp-fecha" type="date" value="${todayISO()}">
    <label>Nota <span class="opt">(opcional)</span></label>
    <input id="lp-nota" type="text">
    <button class="btn-block" type="submit">Guardar abono</button>
    <button class="btn-secondary btn-block" type="button" onclick="closeModal()">Cancelar</button>
  </form>`);
}
async function saveLoanPayment(e, loanId) {
  e.preventDefault();
  try {
    await api('add-loan-payment', { loanId, monto: num($('lp-monto').value), fecha: $('lp-fecha').value || todayISO(), nota: $('lp-nota').value.trim() });
    closeModal(); toast('Abono guardado.'); loadLoans();
  } catch (err) { showError(err.message); }
}
async function removeLoanPayment(id) {
  try { await api('remove-loan-payment', { id }); loadLoans(); } catch (err) { showError(err.message); }
}
async function deleteLoan(id) {
  confirmModal('Borrar préstamo', 'Se borra el préstamo con sus abonos. ¿Seguro?', 'Sí, borrar', async () => {
    try { await api('delete-loan', { id }); toast('Préstamo borrado.'); loadLoans(); }
    catch (err) { showError(err.message); }
  });
}

/* ---------------- PRESUPUESTOS ---------------- */
/* Aviso de llegadas (banner en Carros y en Presupuestos): qué carros
   agendados llegan hoy y cuáles mañana. Es solo un aviso en la app: el
   aviso de la tarde anterior (~17:45) NO lo manda esta app, necesita su
   propio mecanismo programado (ver la migración 2026-12-11). */
function paintArrivalsBanner() {
  const slots = [$('arrivals-carros'), $('arrivals-presupuestos')].filter(Boolean);
  if (!slots.length) return;
  const hoy = todayISO();
  const manana = addDaysISO(hoy, 1);
  const agendados = state.quotes.filter((x) => pick(x, 'estado', 'estado') === 'agendado');
  const para = (f) => agendados.filter((x) => String(pick(x, 'fechaAgendada', 'fecha_agendada') || '').slice(0, 10) === f);
  const hoyLlegan = para(hoy), mananaLlegan = para(manana);
  if (!hoyLlegan.length && !mananaLlegan.length) {
    slots.forEach((el) => { el.innerHTML = ''; });
    return;
  }
  const item = (x) => `<div class="row-item"><span>${esc(pick(x, 'clienteNombre', 'cliente_nombre') || '')} — ${esc(pick(x, 'marcaModelo', 'marca_modelo') || '')}<br><span class="muted small">${esc(carIdLabel(x))}</span></span><b>${fmtMoney(pick(x, 'precio', 'precio'))}</b></div>`;
  const html = `<div class="arrivals"><h3>🔔 Aviso de llegadas</h3>
    ${hoyLlegan.length ? `<p class="small"><b>Hoy llega:</b></p>${hoyLlegan.map(item).join('')}` : ''}
    ${mananaLlegan.length ? `<p class="small"><b>Mañana llega:</b></p>${mananaLlegan.map(item).join('')}` : ''}
  </div>`;
  slots.forEach((el) => { el.innerHTML = html; });
}
async function renderArrivalsBanner() {
  try {
    const data = await api('list-quotes', {});
    state.quotes = data.quotes || data.items || [];
  } catch (e) { /* sin presupuestos no hay aviso */ }
  paintArrivalsBanner();
}
async function loadQuotes() {
  try {
    const q = ($('search-presupuestos').value || '').trim();
    const data = await api('list-quotes', q ? { q } : {});
    state.quotes = data.quotes || data.items || [];
    renderQuotes();
    paintArrivalsBanner();
  } catch (err) { showError(err.message); }
}
function quoteMatches(qq, q) {
  if (!q) return true;
  const hay = [pick(qq, 'clienteNombre', 'cliente_nombre'), pick(qq, 'placas', 'placas'), pick(qq, 'numeroSerie', 'numero_serie'), pick(qq, 'marcaModelo', 'marca_modelo')].join(' ').toLowerCase();
  return q.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
}
function renderQuotes() {
  const q = ($('search-presupuestos').value || '').trim();
  const list = state.quotes.filter((x) => quoteMatches(x, q));
  $('quotes-list').innerHTML = list.length ? list.map((x) => {
    const id = x.id;
    const estado = pick(x, 'estado', 'estado') || 'pendiente';
    const fechaAg = pick(x, 'fechaAgendada', 'fecha_agendada');
    const puedeEntrar = quoteCheckInActive(x);
    return `<div class="card">
      <div style="display:flex; justify-content:space-between; gap:8px;">
        <h3 style="margin:0">${esc(pick(x, 'clienteNombre', 'cliente_nombre') || 'Sin cliente')}</h3>
        <span class="chip ${esc(estado)}">${esc(QUOTE_ESTADOS[estado] || estado)}</span>
      </div>
      <p class="line">${esc(pick(x, 'marcaModelo', 'marca_modelo') || '')}${pick(x, 'anio', 'anio') ? ' ' + esc(pick(x, 'anio', 'anio')) : ''} ${pick(x, 'color', 'color') ? '· ' + esc(pick(x, 'color', 'color')) : ''}</p>
      <p class="line muted">${esc(carIdLabel(x))}</p>
      <p class="line small">${esc(pick(x, 'trabajo', 'trabajo') || '')}</p>
      <p class="line">Precio: <b>${fmtMoney(pick(x, 'precio', 'precio'))}</b> · Fecha: ${esc(fmtDate(pick(x, 'fecha', 'fecha')))}</p>
      ${estado === 'agendado' ? `<p class="line small">Agendado para: <b>${esc(fmtDate(fechaAg))}</b></p>` : ''}
      ${estado === 'agendado' && !puedeEntrar ? `<p class="muted small">La opción de ingresarlo al taller se activa el día de la cita. Si el cliente no llega o reagenda, no se activa — muévele la fecha con «Reagendar».</p>` : ''}
      <div class="actions">
        ${(estado === 'pendiente' || estado === 'agendado') ? `<button class="btn-green btn-small" type="button" ${puedeEntrar ? '' : 'disabled'} onclick="openConvertForm(${id})">Ya llegó: ingresarlo al taller</button>` : ''}
        ${estado === 'agendado' ? `<button class="btn-secondary btn-small" type="button" onclick="openRescheduleForm(${id})">Reagendar</button>
        <button class="btn-secondary btn-small" type="button" onclick="unscheduleQuote(${id})">Quitar la fecha</button>
        <button class="btn-secondary btn-small" type="button" onclick="discardQuote(${id})">Ya no vino</button>` : ''}
        ${estado === 'pendiente' ? `<button class="btn-secondary btn-small" type="button" onclick="openScheduleForm(${id})">Agendar su llegada</button>` : ''}
        <button class="btn-secondary btn-small" type="button" onclick="openQuoteForm(${id})">Editar</button>
        <button class="btn-danger btn-small" type="button" onclick="deleteQuote(${id})">Borrar</button>
      </div>
    </div>`;
  }).join('') : '<p class="empty">No hay presupuestos. Crea el primero con el botón de arriba.</p>';
}
/* Presupuesto primero (decisión 2026-12-10): el presupuesto es el
   primer paso y la única captura de datos del carro. El botón
   "+ Registrar carro" es solo para el que llega sin presupuesto: abre
   este mismo formulario en modo walkIn (opción "Se queda" fija, sin
   elegir), así sus datos también se guardan como presupuesto. */
function openWalkInForm() { openQuoteForm(null, { walkIn: true }); }
function openQuoteForm(editId, opts) {
  const x = editId ? state.quotes.find((q) => q.id === editId) : null;
  const walkIn = !x && opts && opts.walkIn;
  const v = (camel, snake) => x ? esc(pick(x, camel, snake) || '') : '';
  const fechaAg = x ? String(pick(x, 'fechaAgendada', 'fecha_agendada') || '').slice(0, 10) : '';
  const isAgendado = x && pick(x, 'estado', 'estado') === 'agendado';
  openModal(`<h2>${x ? 'Editar presupuesto' : walkIn ? 'Registrar carro — llegó sin presupuesto' : 'Nuevo presupuesto'}</h2>
  <form onsubmit="saveQuote(event, ${x ? x.id : 'null'})">
    <label>Nombre del cliente *</label>
    <input id="qf-cliente" required value="${v('clienteNombre', 'cliente_nombre')}">
    <label>Teléfono del cliente</label>
    <input id="qf-tel" type="tel" value="${v('clienteTelefono', 'cliente_telefono')}" placeholder="10 dígitos">
    <label>Marca y modelo</label>
    <input id="qf-modelo" value="${v('marcaModelo', 'marca_modelo')}" placeholder="Ej. Nissan Versa 2019">
    <label>Año</label>
    <input id="qf-anio" value="${v('anio', 'anio')}" placeholder="Ej. 2019">
    <label>Placas <span class="opt">(opcional — si no tiene, déjalo vacío)</span></label>
    <input id="qf-placas" value="${v('placas', 'placas')}" placeholder="Ej. ABC-123">
    <label>Número de serie <span class="opt">(opcional — para carros sin placas)</span></label>
    <input id="qf-serie" value="${v('numeroSerie', 'numero_serie')}" placeholder="VIN / nº de serie">
    <p class="hint">Se puede guardar solo con placas, solo con el número de serie, o sin ninguno.</p>
    <label>Color</label>
    <input id="qf-color" value="${v('color', 'color')}">
    <label>Trabajo a realizar</label>
    <textarea id="qf-trabajo">${v('trabajo', 'trabajo')}</textarea>
    <label>Precio (MXN) *</label>
    <input id="qf-precio" type="number" min="0" step="0.01" inputmode="decimal" required value="${x ? num(pick(x, 'precio', 'precio')) : ''}" placeholder="0">
    <label>Fecha del presupuesto</label>
    <input id="qf-fecha" type="date" value="${x ? esc(String(pick(x, 'fecha', 'fecha') || '').slice(0, 10)) : todayISO()}">
    ${x ? (isAgendado ? `<label>Fecha agendada *</label><input id="qf-fecha-agendada" type="date" required value="${esc(fechaAg)}">` : '') : `
    ${walkIn ? `<input type="radio" name="qf-outcome" value="se_queda" checked style="display:none">
    <p class="hint">El carro llegó sin presupuesto: sus datos se guardan como presupuesto y el carro entra al taller de una vez.</p>` : `
    <fieldset style="border:1px solid var(--line); border-radius:12px; padding:12px; margin-top:14px;">
      <legend style="font-weight:700; padding:0 6px;">¿Qué sigue con este carro?</legend>
      <label style="display:flex; gap:8px; align-items:flex-start; font-weight:400; margin:8px 0;">
        <input type="radio" name="qf-outcome" value="se_queda" style="width:auto; min-height:0; margin-top:5px;" onchange="toggleQuoteOutcome()"> <span><b>Se queda al trabajo</b><br><span class="muted small">Al guardar, el carro pasa directo a Carros en el taller.</span></span></label>
      <label style="display:flex; gap:8px; align-items:flex-start; font-weight:400; margin:8px 0;">
        <input type="radio" name="qf-outcome" value="agendado" style="width:auto; min-height:0; margin-top:5px;" onchange="toggleQuoteOutcome()"> <span><b>Agendado</b><br><span class="muted small">Se le pone fecha; el día de la cita se activa ingresarlo al taller.</span></span></label>
      <label style="display:flex; gap:8px; align-items:flex-start; font-weight:400; margin:8px 0;">
        <input type="radio" name="qf-outcome" value="en_espera" checked style="width:auto; min-height:0; margin-top:5px;" onchange="toggleQuoteOutcome()"> <span><b>En espera</b><br><span class="muted small">Queda guardado en Presupuestos; si llega, se ingresa desde su presupuesto.</span></span></label>
    </fieldset>`}
    <div id="qf-sequeda" class="${walkIn ? '' : 'hidden'}">
      <label>Fecha de ingreso</label>
      <input id="qf-ingreso" type="date" value="${todayISO()}">
      <label>Fecha de salida estimada</label>
      <input id="qf-salida" type="date" value="${addDaysISO(todayISO(), 7)}">
      <label>Anticipo (MXN) <span class="opt">(opcional)</span></label>
      <input id="qf-anticipo" type="number" min="0" step="0.01" inputmode="decimal" placeholder="0">
      <label>Daños previos <span class="opt">(opcional — se ven en el carro)</span></label>
      <textarea id="qf-danos" placeholder="Ej. Rayón en la puerta derecha"></textarea>
    </div>
    <div id="qf-agendado" class="hidden">
      <label>Fecha en que traerán el carro *</label>
      <input id="qf-fecha-agendada" type="date">
    </div>`}
    <label>Notas</label>
    <textarea id="qf-notas">${v('notas', 'notas')}</textarea>
    <button class="btn-block" type="submit" id="qf-submit">${walkIn ? 'Guardar e ingresar el carro al taller' : 'Guardar presupuesto'}</button>
    <button class="btn-secondary btn-block" type="button" onclick="closeModal()">Cancelar</button>
  </form>`);
}
function toggleQuoteOutcome() {
  const sel = document.querySelector('input[name="qf-outcome"]:checked');
  const o = sel ? sel.value : 'en_espera';
  $('qf-sequeda').classList.toggle('hidden', o !== 'se_queda');
  $('qf-agendado').classList.toggle('hidden', o !== 'agendado');
  const fechaAg = $('qf-fecha-agendada');
  if (fechaAg) fechaAg.required = (o === 'agendado');
  const btn = $('qf-submit');
  if (btn) btn.textContent = o === 'se_queda' ? 'Guardar e ingresar el carro al taller' : 'Guardar presupuesto';
}
async function saveQuote(e, id) {
  e.preventDefault();
  const outcomeEl = document.querySelector('input[name="qf-outcome"]:checked');
  const outcome = outcomeEl ? outcomeEl.value : null;
  const payload = {
    cliente_nombre: $('qf-cliente').value.trim(), clienteNombre: $('qf-cliente').value.trim(),
    cliente_telefono: $('qf-tel').value.trim(), clienteTelefono: $('qf-tel').value.trim(),
    marca_modelo: $('qf-modelo').value.trim(), marcaModelo: $('qf-modelo').value.trim(),
    anio: $('qf-anio').value.trim(),
    placas: $('qf-placas').value.trim() || null,
    numero_serie: $('qf-serie').value.trim() || null, numeroSerie: $('qf-serie').value.trim() || null,
    color: $('qf-color').value.trim(),
    trabajo: $('qf-trabajo').value.trim(),
    precio: num($('qf-precio').value),
    fecha: $('qf-fecha').value || todayISO(),
    notas: $('qf-notas').value.trim(),
  };
  if (outcome) {
    payload.outcome = outcome;
    if (outcome === 'agendado') payload.fechaAgendada = $('qf-fecha-agendada').value || null;
    if (outcome === 'se_queda') {
      payload.fechaIngreso = $('qf-ingreso').value || todayISO();
      payload.fechaSalidaEstimada = $('qf-salida').value || addDaysISO(todayISO(), 7);
      payload.anticipo = num($('qf-anticipo').value);
      const danosEl = $('qf-danos');
      if (danosEl) { payload.danosPrevios = danosEl.value.trim(); payload.danos_previos = danosEl.value.trim(); }
    }
  } else if (id) {
    // Edición: solo se puede mover la fecha de un presupuesto agendado.
    const fa = $('qf-fecha-agendada');
    if (fa) payload.fechaAgendada = fa.value || null;
  }
  try {
    let data;
    if (id) data = await api('update-quote', Object.assign({ id }, payload));
    else data = await api('create-quote', payload);
    closeModal();
    if (data && data.job && data.job.id) {
      toast('Carro en el taller. Tómale las fotos de cómo llegó.');
      await loadJobs();
      switchTab('carros');
      openJob(data.job.id);
    } else {
      toast('Presupuesto guardado.');
    }
    loadQuotes();
  } catch (err) { showError(err.message); }
}
async function deleteQuote(id) {
  confirmModal('Borrar presupuesto', 'Se borra el presupuesto. ¿Seguro?', 'Sí, borrar', async () => {
    try { await api('delete-quote', { id }); toast('Presupuesto borrado.'); loadQuotes(); }
    catch (err) { showError(err.message); }
  });
}
function openConvertForm(quoteId) {
  openModal(`<h2>Ingresar el carro al taller</h2>
  <p class="muted">Se crea el carro con todos los datos del presupuesto. No se vuelve a llenar nada.</p>
  <form onsubmit="convertQuote(event, ${quoteId})">
    <label>Fecha de ingreso</label>
    <input id="cv-ingreso" type="date" value="${todayISO()}">
    <label>Fecha de salida estimada</label>
    <input id="cv-salida" type="date" value="${addDaysISO(todayISO(), 7)}">
    <label>Anticipo (MXN) <span class="opt">(opcional)</span></label>
    <input id="cv-anticipo" type="number" min="0" step="0.01" inputmode="decimal" placeholder="0">
    <label>Daños previos <span class="opt">(opcional — se ven en el carro)</span></label>
    <textarea id="cv-danos" placeholder="Ej. Rayón en la puerta derecha"></textarea>
    <button class="btn-block" type="submit">Ingresar el carro al taller</button>
    <button class="btn-secondary btn-block" type="button" onclick="closeModal()">Cancelar</button>
  </form>`);
}
async function convertQuote(e, quoteId) {
  e.preventDefault();
  try {
    const q = state.quotes.find((x) => x.id === quoteId);
    const payload = {
      id: quoteId,
      fechaIngreso: $('cv-ingreso').value || todayISO(),
      fechaSalidaEstimada: $('cv-salida').value || addDaysISO(todayISO(), 7),
      anticipo: num($('cv-anticipo').value),
      danosPrevios: $('cv-danos').value.trim(), danos_previos: $('cv-danos').value.trim(),
    };
    // El número de serie (y placas) viaja al trabajo creado, por si el
    // backend lo toma del presupuesto o del payload directo.
    if (q) {
      payload.numero_serie = pick(q, 'numeroSerie', 'numero_serie') || null;
      payload.numeroSerie = payload.numero_serie;
      payload.placas = pick(q, 'placas', 'placas') || null;
    }
    const data = await api('convert-quote', payload);
    closeModal();
    toast('Carro en el taller. Tómale las fotos de cómo llegó.');
    const job = data.job || null;
    await loadJobs();
    if (job && job.id) { switchTab('carros'); openJob(job.id); }
    else switchTab('carros');
    loadQuotes();
  } catch (err) { showError(err.message); }
}
function openRescheduleForm(quoteId) {
  const q = state.quotes.find((x) => x.id === quoteId);
  const cur = q ? String(pick(q, 'fechaAgendada', 'fecha_agendada') || '').slice(0, 10) : '';
  openModal(`<h2>Reagendar</h2>
  <p class="muted">Mueve la fecha en que traerán el carro. La opción de ingresarlo al taller se activa ese día.</p>
  <form onsubmit="rescheduleQuote(event, ${quoteId})">
    <label>Nueva fecha *</label>
    <input id="rs-fecha" type="date" required value="${esc(cur)}">
    <button class="btn-block" type="submit">Guardar nueva fecha</button>
    <button class="btn-secondary btn-block" type="button" onclick="closeModal()">Cancelar</button>
  </form>`);
}
async function rescheduleQuote(e, quoteId) {
  e.preventDefault();
  try {
    await api('update-quote', { id: quoteId, estado: 'agendado', fechaAgendada: $('rs-fecha').value });
    closeModal(); toast('Fecha reagendada.'); loadQuotes();
  } catch (err) { showError(err.message); }
}
function openScheduleForm(quoteId) {
  openModal(`<h2>Agendar su llegada</h2>
  <p class="muted">Ponle fecha a este presupuesto. Ese día se activa ingresarlo al taller.</p>
  <form onsubmit="scheduleQuote(event, ${quoteId})">
    <label>Fecha en que traerán el carro *</label>
    <input id="sc-fecha" type="date" required value="${addDaysISO(todayISO(), 1)}">
    <button class="btn-block" type="submit">Agendar</button>
    <button class="btn-secondary btn-block" type="button" onclick="closeModal()">Cancelar</button>
  </form>`);
}
async function scheduleQuote(e, quoteId) {
  e.preventDefault();
  try {
    await api('update-quote', { id: quoteId, estado: 'agendado', fechaAgendada: $('sc-fecha').value });
    closeModal(); toast('Llegada agendada.'); loadQuotes();
  } catch (err) { showError(err.message); }
}
async function unscheduleQuote(quoteId) {
  confirmModal('Quitar la fecha agendada', 'El presupuesto vuelve a "En espera" y se puede ingresar en cualquier momento. ¿Seguro?', 'Sí, quitar fecha', async () => {
    try { await api('update-quote', { id: quoteId, estado: 'pendiente', fechaAgendada: null }); toast('Fecha quitada.'); loadQuotes(); }
    catch (err) { showError(err.message); }
  });
}
async function discardQuote(quoteId) {
  confirmModal('Ya no vino', 'El presupuesto se marca como descartado. ¿Seguro?', 'Sí, descartar', async () => {
    try { await api('update-quote', { id: quoteId, estado: 'descartado' }); toast('Presupuesto descartado.'); loadQuotes(); }
    catch (err) { showError(err.message); }
  });
}

/* ---------------- Inicio ---------------- */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => { /* PWA opcional */ });
  });
}
(async function init() {
  checkAppOwner();
  toggleTallerName();
  if (state.token) {
    try { await loadSession(); if (!(state.isAppOwner && !state.viewTallerId)) switchTab('carros'); }
    catch (e) { showLogin(); }
  } else {
    showLogin();
  }
})();
