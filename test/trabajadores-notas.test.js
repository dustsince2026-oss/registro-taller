'use strict';
// Notas por trabajador: el dueño apunta algo para recordar de cada
// trabajador; NO se ven a simple vista, se abren picando "Notas".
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

test('notas de trabajador: alta, edición y borrado de nota', async () => {
  const taller = await fileStore.createTaller({ nombre: 'Taller Prueba', codigo: 'TEST02' });
  const user = await fileStore.createUser({
    tallerId: taller.id, name: 'Patrón', email: 'patron2@test.mx',
    passwordHash: hashPassword('secreto1'), role: 'dueno', approved: true,
  });
  const call = (route, body) => dispatch(route, { token: signToken(user.id), body });

  const nota = 'Paga el terreno los días 15.\nSolo trabaja hasta el sábado a mediodía.';
  const w = await call('add-worker', { nombre: 'Juan', notas: nota });
  assert.strictEqual(w.status, 201, JSON.stringify(w.data));
  assert.strictEqual(w.data.worker.notas, nota);
  const id = w.data.worker.id;

  // Sin notas también se da de alta (campo opcional).
  const w2 = await call('add-worker', { nombre: 'Pedro' });
  assert.strictEqual(w2.data.worker.notas, '');

  let list = await call('list-workers', {});
  assert.strictEqual(list.data.workers.find((x) => x.id === id).notas, nota);

  // Editar nota después (varias líneas se conservan).
  const nota2 = 'Ahora entra a las 8.\nTiene carro propio.';
  const ed = await call('rename-worker', { id, nombre: 'Juan', notas: nota2 });
  assert.strictEqual(ed.data.worker.notas, nota2);

  // Renombrar sin mandar notas no las borra.
  const rn = await call('rename-worker', { id, nombre: 'Juan Pérez' });
  assert.strictEqual(rn.data.worker.nombre, 'Juan Pérez');
  assert.strictEqual(rn.data.worker.notas, nota2);

  // Borrar la nota dejándola vacía.
  const del = await call('rename-worker', { id, nombre: 'Juan Pérez', notas: '' });
  assert.strictEqual(del.data.worker.notas, '');
  list = await call('list-workers', {});
  assert.strictEqual(list.data.workers.find((x) => x.id === id).notas, '');
});

test('notas ocultas tras botón Notas, formulario con textarea y SW v9', async () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  // Botón Notas en tarjeta y detalle; el contenido no se renderiza visible.
  assert.match(app, /openWorkerNotes\(\$\{id\}\)">📝 Notas/);
  assert.match(app, /openWorkerNotes\(\$\{workerId\}\)">📝 Notas/);
  assert.doesNotMatch(app, /white-space:pre-wrap">📝 \$\{esc\(w\.notas\)\}/);
  // Al picar se abre el editor de notas.
  assert.match(app, /function openWorkerNotes\(id\)/);
  assert.match(app, /<textarea id="wk-notas-solo" maxlength="2000"/);
  assert.match(app, /async function saveWorkerNotes/);
  // Alta/edición de trabajador también trae Notas varias líneas.
  assert.match(app, /<textarea id="wk-notas" maxlength="2000"/);
  assert.match(app, /api\('add-worker', \{ nombre, notas \}\)/);
  assert.match(app, /api\('rename-worker', \{ id, nombre, notas \}\)/);
  const sw = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
  assert.match(sw, /registro-taller-v9/);
  const sql = fs.readFileSync(path.join(__dirname, '..', 'migration-registro-taller-2026-12-12-trabajadores-notas.sql'), 'utf8');
  assert.match(sql, /alter table public\.workers add column if not exists notas text not null default '';/);
});
