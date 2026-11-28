#!/usr/bin/env node
/**
 * Kostantinopel API Client — CLI
 * Pemakaian: node cli.js <perintah> [argumen] [--opsi nilai]
 * Semua output JSON ditulis ke stdout; informasi/meta/error ke stderr.
 */

import { readFile, writeFile, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { KostantinopelClient, ApiError, DEFAULT_BASE_URL } from './src/client.js';
import { startServer } from './src/server.js';

const VERSION = '1.0.0';
const TOKEN_FILE = join(homedir(), '.kostantinopel.json');
const GLOBAL_VALUE_FLAGS = new Set(['base-url', 'token', 'email', 'password', 'out', 'port', 'host']);
const GLOBAL_BOOL_FLAGS = new Set(['help', 'version', 'no-save', 'raw']);
const CRUD_RESOURCES = new Set([
  'properties',
  'rooms',
  'tenants',
  'bookings',
  'invoices',
  'requests',
  'announcements',
]);

const HELP = `Kostantinopel API Client v${VERSION}

Pemakaian:
  node cli.js <perintah> [argumen] [--opsi nilai]

Autentikasi:
  login                         Login dengan --email/--password (env juga didukung)
  logout                        Logout API + hapus token lokal
  me                            Data user yang sedang login

CRUD (resource: ${[...CRUD_RESOURCES].join(', ')}):
  list   <resource> [--filter nilai]   Daftar data (--page --perPage --sort --search ...)
  get    <resource> <id>               Detail data
  create <resource> '<json>'           Tambah data (atau @file.json / - untuk stdin)
  update <resource> <id> '<json>'      Perbarui data (PATCH)
  delete <resource> <id>               Hapus data

Lainnya:
  serve                         Jalankan HTTP bridge pada PORT (default 3001)
  health                        Health check (tanpa token)
  info                          Informasi sistem
  dashboard <stats|revenue|activity|occupancy|occupancy-by-property>
  analytics <occupancy|occupancy-by-property|revenue|export>
  portal    <summary|room|invoices|requests|announcements|identity>
  system    <info|backup|reset>
  quote '<json>'                Hitung total booking tanpa menyimpan
  call <METHOD> <path> ['<json>']     Request bebas, contoh: call GET /rooms/1/availability?from=2026-12-01&to=2026-12-03

Opsi global:
  --base-url URL      Override base URL (default: ${DEFAULT_BASE_URL})
  --token TOKEN       Override bearer token
  --email EMAIL       Email untuk auto-login
  --password PASS     Password untuk auto-login
  --out FILE          Tulis hasil (termasuk CSV) ke file
  --port PORT         Port untuk perintah serve (default: $PORT atau 3001)
  --host HOST         Host untuk perintah serve (default: $HOST atau 0.0.0.0)
  --raw               Cetak response envelope penuh ({status, headers, body})
  --no-save           Jangan simpan token ke ${TOKEN_FILE}
  --help, --version

Variabel lingkungan:
  KOSTANTINOPEL_BASE_URL, KOSTANTINOPEL_TOKEN,
  KOSTANTINOPEL_EMAIL, KOSTANTINOPEL_PASSWORD,
  PORT, HOST, KOSTANTINOPEL_BRIDGE_TOKEN

Contoh:
  node cli.js login --email admin@kostantinopel.id --password admin123
  node cli.js list properties --type kost --perPage 5
  node cli.js create properties '{"name":"Kost Baru","type":"kost"}'
  node cli.js update properties 3 '{"notes":"Sudah direnovasi"}'
  node cli.js delete properties 3
  node cli.js analytics export --from 2026-01-01 --out pendapatan.csv
`;

function parseArgv(argv) {
  const flags = {};
  const query = {};
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      if (GLOBAL_BOOL_FLAGS.has(key)) {
        flags[key] = true;
      } else if (GLOBAL_VALUE_FLAGS.has(key)) {
        const value = argv[++i];
        if (value === undefined) throw new Error(`--${key} membutuhkan nilai`);
        flags[key] = value;
      } else {
        const next = argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[i + 1] : true;
        if (next !== true) i += 1;
        query[key] = next;
      }
    } else {
      positional.push(arg);
    }
  }
  return { flags, query, positional };
}

async function readStoredToken() {
  try {
    const data = JSON.parse(await readFile(TOKEN_FILE, 'utf8'));
    return data.token || null;
  } catch {
    return null;
  }
}

async function saveToken(token, metadata) {
  await writeFile(
    TOKEN_FILE,
    JSON.stringify({ token, ...metadata, savedAt: new Date().toISOString() }, null, 2),
    { mode: 0o600 },
  );
}

async function clearStoredToken() {
  await rm(TOKEN_FILE, { force: true });
}

async function readStdin() {
  return new Promise((resolve, reject) => {
    let text = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      text += chunk;
    });
    process.stdin.on('end', () => resolve(text));
    process.stdin.on('error', reject);
  });
}

async function parseBody(input) {
  if (input === undefined) return undefined;
  let text = input;
  if (input === '-') text = await readStdin();
  else if (input.startsWith('@')) text = await readFile(input.slice(1), 'utf8');
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`JSON tidak valid: ${error.message}`);
  }
}

function requireArg(value, name) {
  if (value === undefined) throw new Error(`${name} wajib diisi. Lihat --help.`);
  return value;
}

function serializeHeaders(headers) {
  return headers ? Object.fromEntries([...headers.entries()]) : {};
}

async function output(client, result, flags) {
  let value = result;
  if (flags.raw) {
    const raw = client.lastResponse;
    value = raw
      ? { status: raw.status, ok: raw.ok, headers: serializeHeaders(raw.headers), body: raw.body }
      : null;
  }
  if (value === null || value === undefined) value = { ok: true };

  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  if (flags.out) {
    await writeFile(flags.out, text, 'utf8');
    console.error(`Tersimpan ke ${flags.out}`);
  } else {
    console.log(text);
  }

  if (!flags.raw && !flags.out && Array.isArray(result) && client.lastMeta) {
    const { page, totalPages, total } = client.lastMeta;
    console.error(`[meta] halaman ${page}/${totalPages} · total ${total} data`);
  }
}

async function runCrud(client, action, resource, args, query) {
  const api = client[resource];
  if (!api) throw new Error(`Resource '${resource}' tidak dikenal.`);
  switch (action) {
    case 'list':
      return api.list(query);
    case 'get':
      return api.get(requireArg(args[0], 'id'));
    case 'create':
      return api.create((await parseBody(args[0])) ?? {});
    case 'update':
      return api.update(requireArg(args[0], 'id'), (await parseBody(args[1])) ?? {});
    case 'delete':
    case 'remove':
      return api.remove(requireArg(args[0], 'id'));
    default:
      throw new Error(`Aksi '${action}' tidak dikenal untuk resource.`);
  }
}

async function runDashboard(client, sub, query) {
  const api = client.dashboard;
  const map = {
    stats: () => api.stats(),
    revenue: () => api.revenue(query),
    activity: () => api.activity(query),
    occupancy: () => api.occupancy(),
    'occupancy-by-property': () => api.occupancyByProperty(),
  };
  if (!map[sub]) throw new Error(`Sub-perintah dashboard '${sub}' tidak dikenal.`);
  return map[sub]();
}

async function runAnalytics(client, sub, query, flags) {
  const api = client.analytics;
  switch (sub) {
    case 'occupancy':
      return api.occupancy();
    case 'occupancy-by-property':
      return api.occupancyByProperty();
    case 'revenue':
      return api.revenue(query);
    case 'export':
      return api.exportRevenue(query);
    default:
      throw new Error(`Sub-perintah analytics '${sub}' tidak dikenal.`);
  }
}

async function runPortal(client, sub, args, query) {
  const api = client.portal;
  switch (sub) {
    case 'summary':
      return api.summary();
    case 'room':
      return api.room();
    case 'invoices':
      return api.invoices(query);
    case 'requests':
      return api.requests();
    case 'announcements':
      return api.announcements();
    case 'identity':
      return api.updateIdentity((await parseBody(args[0])) ?? {});
    case 'pay':
      return api.payInvoice(requireArg(args[0], 'id'), (await parseBody(args[1])) ?? {});
    default:
      throw new Error(`Sub-perintah portal '${sub}' tidak dikenal.`);
  }
}

async function runSystem(client, sub, args) {
  const api = client.system;
  switch (sub) {
    case 'info':
      return api.info();
    case 'backup':
      return api.backup();
    case 'reset':
      return api.reset();
    case 'restore':
      return api.restore((await parseBody(args[0])) ?? {});
    default:
      throw new Error(`Sub-perintah system '${sub}' tidak dikenal.`);
  }
}

async function main() {
  const { flags, query, positional } = parseArgv(process.argv.slice(2));
  if (flags.help || positional[0] === 'help') {
    console.log(HELP);
    return;
  }
  if (flags.version) {
    console.log(VERSION);
    return;
  }

  const command = positional[0];
  const storedToken = flags.token ? null : await readStoredToken();
  const token = flags.token || process.env.KOSTANTINOPEL_TOKEN || storedToken;
  const email = flags.email || process.env.KOSTANTINOPEL_EMAIL || null;
  const password = flags.password || process.env.KOSTANTINOPEL_PASSWORD || null;
  const client = new KostantinopelClient({
    baseUrl: flags['base-url'] || process.env.KOSTANTINOPEL_BASE_URL || DEFAULT_BASE_URL,
    token,
    email,
    password,
    autoLogin: true,
  });

  if (command === 'login') {
    if (!email || !password) {
      throw new Error('Login membutuhkan --email dan --password (atau env KOSTANTINOPEL_EMAIL/PASSWORD).');
    }
    const result = await client.login({ email, password });
    if (!flags['no-save']) {
      await saveToken(client.token, { email, expiresAt: client.expiresAt });
      console.error(`Token disimpan di ${TOKEN_FILE}`);
    }
    await output(client, result, flags);
    return;
  }

  if (command === 'logout') {
    try {
      await client.logout();
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) throw error;
    }
    await clearStoredToken();
    await output(client, { ok: true }, flags);
    return;
  }

  if (!command) {
    console.log(HELP);
    return;
  }

  if (!client.token && email && password) {
    try {
      await client.login({ email, password });
      if (!flags['no-save']) await saveToken(client.token, { email, expiresAt: client.expiresAt });
      console.error(`Auto-login sebagai ${email}`);
    } catch (error) {
      // Untuk mode serve, bridge tetap boleh hidup dan login ulang per request.
      if (command !== 'serve') throw error;
      console.error(`Peringatan auto-login gagal: ${error.message}`);
    }
  }

  const args = positional.slice(1);
  let result;

  switch (command) {
    case 'serve':
      await startServer(client, {
        port: flags.port ? Number(flags.port) : undefined,
        host: flags.host,
      });
      return;
    case 'me':
    case 'whoami':
      result = await client.me();
      break;
    case 'health':
      result = await client.system.health();
      break;
    case 'info':
      result = await client.system.info();
      break;
    case 'dashboard':
      result = await runDashboard(client, requireArg(args[0], 'sub-perintah dashboard'), query);
      break;
    case 'analytics':
      result = await runAnalytics(client, requireArg(args[0], 'sub-perintah analytics'), query, flags);
      break;
    case 'portal':
      result = await runPortal(client, requireArg(args[0], 'sub-perintah portal'), args.slice(1), query);
      break;
    case 'system':
      result = await runSystem(client, requireArg(args[0], 'sub-perintah system'), args.slice(1));
      break;
    case 'quote':
      result = await client.bookings.quote((await parseBody(args[0])) ?? {});
      break;
    case 'call': {
      const method = requireArg(args[0], 'method');
      const path = requireArg(args[1], 'path');
      result = await client.api(path, { method, body: await parseBody(args[2]) });
      break;
    }
    case 'raw': {
      const method = requireArg(args[0], 'method');
      const path = requireArg(args[1], 'path');
      result = await client.raw(path, { method, body: await parseBody(args[2]) });
      break;
    }
    case 'list':
    case 'get':
    case 'create':
    case 'update':
    case 'delete':
    case 'remove':
      result = await runCrud(
        client,
        command,
        requireArg(args[0], 'resource'),
        args.slice(1),
        query,
      );
      break;
    default:
      throw new Error(`Perintah '${command}' tidak dikenal. Jalankan --help.`);
  }

  await output(client, result, flags);
}

main().catch((error) => {
  if (error instanceof ApiError) {
    console.error(`API error ${error.status} [${error.code}]: ${error.message}`);
    if (error.details) console.error(JSON.stringify(error.details, null, 2));
  } else {
    console.error(`Error: ${error.message}`);
  }
  process.exitCode = 1;
});
