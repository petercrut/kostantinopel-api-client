/**
 * Contoh CRUD penuh memakai SDK.
 * Jalankan: node examples/crud.mjs
 */
import { KostantinopelClient, ApiError } from '../src/client.js';

const client = new KostantinopelClient({
  // Default sudah menunjuk ke server staging Kostantinopel.
  // baseUrl: 'https://.../api/v1',
  email: process.env.KOSTANTINOPEL_EMAIL || 'admin@kostantinopel.id',
  password: process.env.KOSTANTINOPEL_PASSWORD || 'admin123',
});

let createdId = null;

try {
  // 1. Login -- token tersimpan otomatis di client dan dipakai semua request berikutnya.
  const session = await client.login({ email: client.email, password: client.password });
  console.log('Login:', session.user.email, '| role:', session.user.role);

  // 2. CREATE -- `type` wajib diisi walaupun tidak tertulis di openapi.json.
  const property = await client.properties.create({
    name: `SDK Demo ${Date.now()}`,
    type: 'kost',
    address: 'Jl. Contoh No. 1',
    phone: '081234567890',
    notes: 'Dibuat oleh SDK',
  });
  createdId = property.id;
  console.log('Create:', property.id, property.name);

  // 3. READ -- daftar dengan filter + meta paginasi.
  const list = await client.properties.list({ search: 'SDK Demo', perPage: 5 });
  console.log('List:', list.length, 'data | meta:', client.lastMeta);

  // 4. READ by id.
  const detail = await client.properties.get(createdId);
  console.log('Get:', detail.id, detail.name);

  // 5. UPDATE (PATCH).
  const updated = await client.properties.update(createdId, { notes: 'Diubah oleh SDK' });
  console.log('Update:', updated.notes);

  // 6. DELETE -- sukses mengembalikan 204, SDK mengembalikan null.
  await client.properties.remove(createdId);
  createdId = null;
  console.log('Delete: ok');

  // Contoh paginasi otomatis pada resource lain.
  for await (const page of client.paginate('/rooms', { perPage: 5 })) {
    console.log(`Halaman ${page.meta?.page}/${page.meta?.totalPages}: ${page.items.length} kamar`);
  }
} catch (error) {
  if (error instanceof ApiError) {
    console.error(`API ${error.status} [${error.code}]: ${error.message}`, error.details || '');
  } else {
    console.error(error);
  }
  process.exitCode = 1;
} finally {
  // Pastikan data uji tidak tertinggal bila terjadi kegagalan di tengah.
  if (createdId) {
    try {
      await client.properties.remove(createdId);
      console.log('Cleanup: data uji dihapus');
    } catch {
      /* abaikan */
    }
  }
}
