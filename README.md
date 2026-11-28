# Kostantinopel API Client

SDK + CLI **Node.js 20** untuk REST API [Kostantinopel](https://kostantinopelstagging-stagging-c1nxde-103bf4-202-150-129-246.sslip.io), dibangun dari spesifikasi OpenAPI 3.0.3 yang aktif di `/docs` dan `/openapi.json`. Tanpa dependency pihak ketiga, siap dijalankan sebagai container Docker.

## 1. Hasil analisis API

| Aspek | Temuan aktual |
|---|---|
| Base URL | `https://kostantinopelstagging-stagging-c1nxde-103bf4-202-150-129-246.sslip.io/api/v1` |
| Otentikasi | `POST /auth/login` → Bearer token; header `Authorization: Bearer <token>` |
| Akun demo admin | `admin@kostantinopel.id` / `admin123` (role `admin`) |
| Akun demo penyewa | `siti@kostantinopel.id` / `siti123` (role `tenant`, hanya endpoint `/portal/*`) |
| Format sukses | `{ "data": ... }` untuk hampir semua endpoint; daftar menyertakan `meta: {page, perPage, total, totalPages}` |
| **Pengecualian** | `POST /auth/login` mengembalikan `{token, expiresAt, user}` **tanpa** wrapper `data` — SDK sudah menangani keduanya |
| Hapus data | `204 No Content`, body kosong |
| Format error | `{ "error": { "code", "message", "details?" } }`, cth. `UNAUTHORIZED`, `VALIDATION_ERROR`, `NOT_FOUND`, `FORBIDDEN` |
| Tipe uang | `integer` Rupiah (bukan string/float) |
| ID | Berupa string numerik, cth. `"1"`, `"3"` |
| **Catatan penting** | `POST /properties` membutuhkan field `type` (`kost`/`kontrakan`/`apartemen`/`hotel`) meski openapi.json hanya menandai `name` sebagai wajib |
| Endpoint teks | `GET /analytics/revenue/export` mengembalikan `text/csv` (bukan JSON) |

Harus dicatat pula: field `servers` di `openapi.json` mencantumkan `https://api.kostantinopel.id/v1` dan `localhost:8765/api/v1`, tetapi host staging yang Anda berikan melayani API di `/api/v1`. SDK memakai base URL staging secara default dan dapat di-override.

## 2. Struktur proyek

```text
.
├── src/client.js        # SDK: core HTTP, session, error, 12 namespace resource
├── cli.js               # CLI untuk login, CRUD, dan request bebas
├── examples/crud.mjs    # Contoh alur CRUD lengkap
├── test/smoke.mjs       # Uji otomatis terhadap API live
├── Dockerfile           # Image node:20-alpine, entrypoint = CLI
├── docker-compose.yml   # Konfigurasi deploy + volume penyimpanan token
├── .env.example         # Template konfigurasi
└── openapi.json         # Spesifikasi asli yang diunduh (referensi)
```

## 3. Instalasi & konfigurasi

Tidak perlu `npm install` (tanpa dependency). Pastikan Node.js **≥ 20**.

```bash
cp .env.example .env
# Edit .env bila memakai host/kredensial lain
```

Prioritas konfigurasi: flag CLI → `KOSTANTINOPEL_TOKEN` → token tersimpan → `KOSTANTINOPEL_EMAIL`/`KOSTANTINOPEL_PASSWORD` → default SDK.

| Variable | Fungsi |
|---|---|
| `KOSTANTINOPEL_BASE_URL` | Base URL API, harus termasuk `/api/v1` |
| `KOSTANTINOPEL_TOKEN` | Bearer token; bila diisi, auto-login tidak dipakai |
| `KOSTANTINOPEL_EMAIL` | Email untuk `login` dan auto-login |
| `KOSTANTINOPEL_PASSWORD` | Password untuk `login` dan auto-login |
| `SKIP_WRITE` | Uji smoke: `1` = read-only tanpa create/update/delete (default `0`) |
| `PORT` | Port HTTP bridge saat `serve` (default `3000`) |
| `HOST` | Host bind bridge (default `0.0.0.0`) |
| `KOSTANTINOPEL_BRIDGE_TOKEN` | Token pengaman bridge; kosong = terbuka |

File `.env` sudah disediakan dengan nilai staging demo dan tidak akan masuk image Docker (`.dockerignore`) maupun git (`.gitignore`). Untuk produksi, kosongkan `KOSTANTINOPEL_TOKEN` dan berikan token melalui secret, bukan password di file.

Token hasil `login` disimpan di `~/.kostantinopel.json` dengan izin `0600`. Gunakan `--no-save` bila tidak ingin menyimpan.

## 4. Pemakaian CLI

```bash
node cli.js login --email admin@kostantinopel.id --password admin123
node cli.js me
node cli.js health

# CRUD
node cli.js list properties --type kost --perPage 5 --sort -createdAt
node cli.js get properties 1
node cli.js create properties '{"name":"Kost Baru","type":"kost","address":"Jl. A"}'
node cli.js update properties 3 '{"notes":"Sudah direnovasi"}'
node cli.js delete properties 3

# Payload dari file / stdin
node cli.js create rooms @room.json
echo '{"name":"Kost X","type":"kost"}' | node cli.js create properties -

# Modul lain
node cli.js dashboard stats
node cli.js dashboard revenue --months 12
node cli.js analytics revenue --groupBy property --from 2026-01-01
node cli.js analytics export --from 2026-01-01 --out pendapatan.csv
node cli.js portal summary
node cli.js system info

# Request arbitrer (path relatif terhadap /api/v1)
node cli.js call GET '/rooms/1/availability?from=2026-12-01&to=2026-12-03'
node cli.js raw POST /bookings/quote '{"roomId":"1","guestName":"Budi","checkIn":"2026-12-01","checkOut":"2026-12-03","rentType":"harian"}'
```

Resource yang mendukung `list|get|create|update|delete`: `properties`, `rooms`, `tenants`, `bookings`, `invoices`, `requests`, `announcements`.

Opsi tambahan: `--raw` (cetak envelope lengkap), `--out FILE` (simpan hasil/CSV ke file), `--base-url`, `--token`, `--no-save`, `--help`.

Auto-login: bila belum ada token tetapi `KOSTANTINOPEL_EMAIL` dan `KOSTANTINOPEL_PASSWORD` tersedia, CLI login otomatis sebelum menjalankan perintah.

## 5. Mode serve (HTTP bridge)

Container sekarang menjalankan `node cli.js serve` secara default (bukan lagi `--help` yang menyebabkan container langsung keluar). Bridge menyediakan:

| Endpoint | Fungsi |
|---|---|
| `GET /healthz` | Health check tanpa autentikasi |
| `GET /` | Informasi bridge |
| `GET\|POST\|PATCH\|PUT\|DELETE /api/<path>?query=...` | Diteruskan ke `<BASE_URL>/<path>` memakai token SDK |

Contoh:

```bash
docker compose up -d
curl http://127.0.0.1:3000/healthz
curl "http://127.0.0.1:3000/api/properties?perPage=5"
curl -X POST http://127.0.0.1:3000/api/properties \
  -H 'Content-Type: application/json' \
  -d '{"name":"Kost Baru","type":"kost"}'
```

Response upstream diteruskan apa adanya, termasuk `{data, meta}` dan `text/csv`; status `204` tetap `204`. Bila `KOSTANTINOPEL_BRIDGE_TOKEN` diisi, setiap request `/api/*` wajib menyertakan header `Authorization: Bearer <token>` (`/healthz` tetap terbuka). Compose memetakan bridge hanya ke `127.0.0.1` secara default; ubah binding `ports` bila bridge perlu diakses dari host lain.

Perintah CLI tetap bisa dijalankan di container yang sedang hidup:

```bash
docker compose exec kostantinopel-client node cli.js list rooms --status available
```

## 6. Pemakaian SDK

```js
import { KostantinopelClient, ApiError, Enums } from './src/client.js';

const client = new KostantinopelClient({
  email: 'admin@kostantinopel.id',
  password: 'admin123',
  autoLogin: true, // login ulang otomatis saat token kedaluwarsa
});

await client.login({ email: client.email, password: client.password });

// CRUD properti
const created = await client.properties.create({
  name: 'Kost Mawar',
  type: Enums.PropertyType[0], // 'kost'
});

const room = await client.rooms.create({
  propertyId: created.id,
  number: 'M-101',
  priceMonthly: 1000000,
});

const items = await client.properties.list({ search: 'Mawar', perPage: 10 });
console.log(items, client.lastMeta); // meta paginasi terakhir

await client.properties.update(created.id, { notes: 'Dekat kampus' });
await client.properties.remove(created.id); // 204 → null

// Paginasi otomatis
for await (const page of client.paginate('/rooms', { perPage: 20 })) {
  console.log(page.meta.page, page.items.length);
}

// Request ke endpoint mana pun
const summary = await client.api('/invoices/summary');
const csv = await client.analytics.exportRevenue({ from: '2026-01-01' });

try {
  await client.properties.get('tidak-ada');
} catch (error) {
  if (error instanceof ApiError) {
    console.error(error.status, error.code, error.message, error.details);
  }
}
```

Lihat `examples/crud.mjs` untuk alur lengkap dengan cleanup otomatis, dan `test/smoke.mjs` untuk verifikasi terhadap server live:

```bash
npm run test:smoke
SKIP_WRITE=1 npm run test:smoke   # hanya uji baca
```

## 7. Deploy Docker

```bash
# Build image
docker build -t kostantinopel-api-client:latest .

# Login lalu simpan token pada volume bernama (contoh)
docker run --rm -it \
  -e KOSTANTINOPEL_EMAIL=admin@kostantinopel.id \
  -e KOSTANTINOPEL_PASSWORD=admin123 \
  -v kostantinopel-state:/home/node \
  kostantinopel-api-client:latest login

# Jalankan perintah setelah token tersimpan
docker run --rm \
  -v kostantinopel-state:/home/node \
  kostantinopel-api-client:latest list properties --perPage 5
```

Dengan Docker Compose (service bridge aktif terus, ada healthcheck):

```bash
docker compose up -d --build
docker compose ps
docker compose logs -f kostantinopel-client

# Perintah sekali jalan (override CMD serve)
docker compose run --rm kostantinopel-client login
docker compose run --rm kostantinopel-client list rooms --status available
docker compose run --rm kostantinopel-client analytics export --out /home/node/laporan.csv
```

File `.env` di-root otomatis dibaca oleh `docker compose` (lihat `.env.example`). Image mengekspos port `3000`, menjalankan `serve` sebagai CMD, dan memiliki `HEALTHCHECK` ke `/healthz`. Container berjalan sebagai user `node` (non-root).

## 8. Cakupan endpoint

| Modul | Method SDK | Operasi API |
|---|---|---|
| Autentikasi | `auth.*` / `login`, `register`, `logout`, `me` | 6 |
| Dashboard | `dashboard.*` | 5 |
| Properti | `properties.*` | 8 |
| Kamar | `rooms.*` | 7 |
| Penyewa | `tenants.*` | 12 |
| Booking | `bookings.*` | 7 |
| Tagihan | `invoices.*` | 6 |
| Laporan & Permintaan | `requests.*` | 6 |
| Pengumuman | `announcements.*` | 6 |
| Analitik | `analytics.*` | 4 |
| Portal Penyewa | `portal.*` | 8 |
| Sistem | `system.*` | 5 |

Alias `delete()` juga tersedia sebagai pasangan `remove()` pada resource yang mendukung penghapusan. Seluruh operasi dapat dipanggil lewat `client.api(path, {method, query, body})` atau CLI `call`.

## 9. Catatan keamanan

- Jangan menyimpan token/password di image Docker; gunakan environment variable atau Docker secret.
- Akun admin demo dapat mengubah/menghapus data. Gunakan `SKIP_WRITE=1` untuk uji baca saja.
- `system.reset` dan `system.restore` bersifat destruktif terhadap data demo — sengaja tidak disediakan shortcut CLI selain lewat `system reset` / `system restore @backup.json`.
- Seluruh request memakai HTTPS dan timeout default 20 detik (`timeout` dapat diubah di constructor).
