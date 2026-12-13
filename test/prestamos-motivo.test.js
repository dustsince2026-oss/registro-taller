'use strict';
// Préstamos con motivo: cada préstamo guarda para qué fue, se suma al
// total adeudado del trabajador y los abonos siguen igual.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const DB = path.join(__dirname, '..', 'data', 'db.json');
const backup = fs.existsSync(DB) ? fs.readFileSync(DB) : null;
fs.rmSync(DB, { force: true });
process.on('exit', () => {
  if (backup) fs.writeFileSync(DB, backup); else fs.rmSync(DB, { force: true });
});

const { dispatch } = require('../api/_lib/handlers');
const { fileStore } = require('../api/_lib/store');
const { hashPassword, signToken } = require('../api/_lib/auth');

test('préstamos con motivo, total y abono', async () => {
  const taller = await fileStore.createTaller({ nombre: 'Taller Prueba', codigo: 'TEST01' });
  const user = await fileStore.createUser({
    tallerId: taller.id, name: 'Patrón', email: 'patron@test.mx',
    passwordHash: hashPassword('secreto1'), role: 'dueno', approved: true,
  });
  const token = signToken(user.id);
  const call = (route, body) => dispatch(route, { token, body });

  const w = await call('add-worker', { nombre: 'Orlan' });
  assert.strictEqual(w.status, 201, JSON.stringify(w.data));
  const workerId = w.data.worker.id;

  const l1 = await call('add-loan', { workerId, monto: 1000, motivo: 'Mensualidad terreno', fecha: '2026-12-12' });
  assert.strictEqual(l1.status, 201, JSON.stringify(l1.data));
  assert.strictEqual(l1.data.loan.motivo, 'Mensualidad terreno');
  assert.strictEqual(l1.data.loan.saldo, 1000);

  const l2 = await call('add-loan', { workerId, monto: 1000, motivo: 'Arreglar carro', fecha: '2026-12-19' });
  assert.strictEqual(l2.status, 201);
  assert.strictEqual(l2.data.loan.motivo, 'Arreglar carro');

  // Sin motivo también se guarda (campo opcional).
  const l3 = await call('add-loan', { workerId, monto: 500 });
  assert.strictEqual(l3.status, 201);
  assert.strictEqual(l3.data.loan.motivo, '');

  const list = await call('list-loans', {});
  assert.strictEqual(list.data.loans.length, 3);
  const motivos = list.data.loans.map((l) => l.motivo).sort();
  assert.deepStrictEqual(motivos, ['', 'Arreglar carro', 'Mensualidad terreno']);

  // Abono sigue funcionando y baja el saldo de su préstamo.
  const pay = await call('add-loan-payment', { loanId: l1.data.loan.id, monto: 400, nota: 'Abono semana' });
  assert.strictEqual(pay.status, 201, JSON.stringify(pay.data));
  assert.strictEqual(pay.data.loan.saldo, 600);
  assert.strictEqual(pay.data.loan.motivo, 'Mensualidad terreno');

  // Total adeudado del trabajador = 600 + 1000 + 500.
  const workers = await call('list-workers', {});
  const orlan = workers.data.workers.find((x) => x.id === workerId);
  assert.strictEqual(orlan.saldoPrestamos, 2100);
  assert.strictEqual(orlan.prestamos.length, 3);
});

test('el formulario de préstamo carga trabajadores sin pasar por la pestaña', async () => {
  // Bug 2026-12-12: state.workers solo se llenaba en la pestaña
  // Trabajadores; yendo directo a Préstamos el select salía vacío.
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.match(app, /async function ensureWorkers/);
  assert.match(app, /async function openLoanForm\(\) \{\n  openModal\(`<h2>Agregar préstamo<\/h2><p class="muted">Cargando trabajadores…<\/p>`\);\n  try \{ await ensureWorkers\(\); \}/);
  assert.match(app, /ensureWorkers\(\)\.catch/); // loadLoans también los carga
  assert.match(app, /Todavía no hay trabajadores dados de alta en este taller/);
  assert.match(app, /openWorkerForm\(null, 'loan'\)/);
  // Orlan 2026-12-12: donde decía "Persona" que diga "Motivo".
  // El trabajador se elige de la lista y el campo de texto es Motivo;
  // el nombre a mano solo aparece si no hay trabajadores dados de alta.
  assert.doesNotMatch(app, /<label>Persona<\/label>/);
  assert.doesNotMatch(app, /Escribir persona/);
  assert.match(app, /— Elige trabajador —/);
  assert.match(app, /<label>Motivo <span class="opt">\(¿para qué se le prestó\?\)<\/span><\/label>\n    <input id="ln-motivo"/);
  assert.match(app, /<label>Nombre <span class="opt">\(o escríbelo a mano\)<\/span><\/label>/);
  const sw = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
  assert.match(sw, /registro-taller-v9/);
});
