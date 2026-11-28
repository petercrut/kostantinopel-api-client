/**
 * Smoke test terhadap API live.
 * Jalankan: npm run test:smoke
 * Set SKIP_WRITE=1 untuk hanya menjalankan uji baca (read-only).
 */
import assert from 'node:assert/strict';
import { KostantinopelClient, ApiError } from '../src/client.js';

const email = process.env.KOSTANTINOPEL_EMAIL || 'admin@kostantinopel.id';
const password = process.env.KOSTANTINOPEL_PASSWORD || 'admin123';
const skipWrite = process.env.SKIP_WRITE === '1';
const results = [];

function ok(name) {
  results.push(name);
  console.log(`  ✓ ${name}`);
}

const anonymous = new KostantinopelClient();
const health = await anonymous.system.health();
assert.equal(health.status, 'ok');
ok('GET /health tanpa token');

await assert.rejects(() => anonymous.properties.list(), (error) => {
  assert.ok(error instanceof ApiError);
  assert.equal(error.status, 401);
  return true;
});
ok('Endpoint terlindungi menolak request tanpa token (401)');

const client = new KostantinopelClient({ email, password });
const session = await client.login({ email, password });
assert.ok(session.token);
assert.equal(session.user.role, 'admin');
ok('POST /auth/login + session tersimpan di client');

const me = await client.me();
assert.equal(me.email, email);
ok('GET /auth/me');

const properties = await client.properties.list({ perPage: 3 });
assert.ok(Array.isArray(properties));
assert.ok(client.lastMeta);
assert.equal(typeof client.lastMeta.total, 'number');
ok('GET /properties + meta paginasi');

const stats = await client.dashboard.stats();
assert.equal(typeof stats.roomsTotal, 'number');
ok('GET /dashboard/stats');

if (!skipWrite) {
  const name = `SMOKE-${Date.now()}`;
  const created = await client.properties.create({ name, type: 'kost', notes: 'smoke test' });
  assert.equal(created.name, name);
  ok('POST /properties');

  const detail = await client.properties.get(created.id);
  assert.equal(detail.id, created.id);
  ok('GET /properties/{id}');

  const updated = await client.properties.update(created.id, { notes: 'smoke test update' });
  assert.equal(updated.notes, 'smoke test update');
  ok('PATCH /properties/{id}');

  assert.equal(await client.properties.remove(created.id), null);
  ok('DELETE /properties/{id} (204)');

  await assert.rejects(() => client.properties.get(created.id), (error) => {
    assert.equal(error.status, 404);
    return true;
  });
  ok('Verifikasi resource terhapus (404)');
} else {
  console.log('  · SKIP_WRITE=1: uji tulis dilewati');
}

console.log(`\nSmoke test lulus: ${results.length} pemeriksaan.`);
