/**
 * Kostantinopel API Client
 * ---------------------------------------------------------------------------
 * SDK ESM untuk REST API Kostantinopel v1 (OpenAPI 3.0.3).
 * Node.js 20+ · tanpa dependency pihak ketiga · memakai global fetch.
 *
 * Catatan hasil uji live terhadap server staging:
 *  - Base URL aktual: <host>/api/v1 (bukan /v1 seperti di `servers` openapi.json)
 *  - POST /auth/login mengembalikan {token, expiresAt, user} LANGSUNG,
 *    sedangkan endpoint lain membungkus payload dalam {data: ...}.
 *    Method ini sudah menangani kedua bentuk tersebut.
 *  - Response daftar memiliki {data: [...], meta: {page, perPage, total, totalPages}}.
 *  - DELETE sukses mengembalikan 204 tanpa body.
 *  - Error: {error: {code, message, details?}}.
 */

export const DEFAULT_BASE_URL =
  'https://kostantinopelstagging-stagging-c1nxde-103bf4-202-150-129-246.sslip.io/api/v1';

/** Nilai enum yang diterima API (dari openapi.json). */
export const Enums = Object.freeze({
  Role: ['admin', 'tenant'],
  PropertyType: ['kost', 'kontrakan', 'apartemen', 'hotel'],
  RoomStatus: ['available', 'maintenance'],
  RoomEffectiveStatus: ['available', 'occupied', 'maintenance'],
  TenantStatus: ['active', 'inactive'],
  RentType: ['harian', 'mingguan', 'bulanan'],
  BookingStatus: ['pending', 'confirmed', 'checkin', 'checkedout', 'cancelled'],
  InvoiceEffectiveStatus: ['unpaid', 'late', 'paid'],
  PaymentMethod: ['Tunai', 'Transfer', 'QRIS', 'Kartu Debit'],
  RequestCategory: ['perbaikan', 'kebersihan', 'keamanan', 'keluhan', 'lainnya'],
  RequestStatus: ['open', 'in_progress', 'done', 'rejected'],
  RequestPriority: ['low', 'normal', 'high'],
  RevenueGroupBy: ['month', 'property', 'method'],
});

/** Error HTTP/API dengan informasi status, kode, dan detail validasi. */
export class ApiError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = options.status ?? 0;
    this.code = options.code ?? 'UNKNOWN';
    this.details = options.details ?? null;
    this.response = options.response ?? null;
    this.url = options.url ?? null;
  }

  static fromResponse(raw) {
    const body = raw.body && typeof raw.body === 'object' ? raw.body : {};
    const error = body.error && typeof body.error === 'object' ? body.error : body;
    const message =
      error.message || (typeof raw.body === 'string' && raw.body.trim()) || `HTTP ${raw.status}`;
    return new ApiError(message, {
      status: raw.status,
      code: error.code || `HTTP_${raw.status}`,
      details: error.details ?? null,
      response: raw,
      url: raw.url,
    });
  }

  get isAuthError() {
    return this.status === 401 || this.status === 403;
  }

  get isValidationError() {
    return this.status === 400;
  }

  toJSON() {
    return {
      error: { code: this.code, message: this.message, details: this.details },
      status: this.status,
    };
  }
}

/** Pastikan base URL tidak memiliki trailing slash dan diawali skema http(s). */
export function normalizeBaseUrl(value) {
  let url = String(value || DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(url)) {
    throw new Error('BASE_URL harus diawali dengan http:// atau https://');
  }
  return url;
}

/** Bangun URL lengkap dari base URL, path, dan query parameter. */
export function buildUrl(baseUrl, path, query) {
  const cleanPath = `/${String(path ?? '').replace(/^\/+/, '')}`;
  const url = new URL(normalizeBaseUrl(baseUrl) + cleanPath);
  for (const [key, value] of Object.entries(query || {})) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      for (const item of value) url.searchParams.append(key, String(item));
    } else {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

/** Ambil isi `data` dari envelope API; kompatibel dengan response login tanpa envelope. */
export function unwrapEnvelope(body) {
  if (
    body &&
    typeof body === 'object' &&
    !Array.isArray(body) &&
    Object.prototype.hasOwnProperty.call(body, 'data')
  ) {
    return body.data;
  }
  return body;
}

export class KostantinopelClient {
  /**
   * @param {object} [options]
   * @param {string} [options.baseUrl] URL lengkap termasuk /api/v1
   * @param {string} [options.token] Bearer token (opsional)
   * @param {string} [options.email] Email untuk auto-login (opsional)
   * @param {string} [options.password] Password untuk auto-login (opsional)
   * @param {number} [options.timeout] Timeout request dalam ms (default 20000)
   * @param {boolean} [options.autoLogin] Login otomatis saat token kedaluwarsa
   * @param {object} [options.headers] Header tambahan
   */
  constructor(options = {}) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl || DEFAULT_BASE_URL);
    this.timeout = options.timeout ?? 20000;
    this.autoLogin = options.autoLogin ?? false;
    this.extraHeaders = options.headers || {};
    this.userAgent = options.userAgent || 'kostantinopel-node-client/1.0.0';

    this.token = options.token || null;
    this.email = options.email || null;
    this.password = options.password || null;
    this.expiresAt = null;
    this.user = null;

    /** Response penuh terakhir: {status, ok, headers, body, url}. */
    this.lastResponse = null;
    /** Meta paginasi terakhir: {page, perPage, total, totalPages} atau null. */
    this.lastMeta = null;
  }

  /* ------------------------------------------------------------------ */
  /* Session & autentikasi                                              */
  /* ------------------------------------------------------------------ */

  setToken(token) {
    this.token = token || null;
    return this;
  }

  setSession(session = {}) {
    if (session.token) this.token = session.token;
    if (session.expiresAt !== undefined) this.expiresAt = session.expiresAt;
    if (session.user !== undefined) this.user = session.user;
    return this;
  }

  clearSession() {
    this.token = null;
    this.expiresAt = null;
    this.user = null;
    return this;
  }

  get isAuthenticated() {
    return Boolean(this.token);
  }

  isTokenExpired() {
    if (!this.expiresAt) return false;
    return Date.now() >= Number(this.expiresAt);
  }

  /** Gabung segmen path menjadi /a/b/c dengan encoding aman untuk ID dari input user. */
  #path(...segments) {
    const parts = segments
      .map((s) => String(s).replace(/^\/+|\/+$/g, ''))
      .filter(Boolean)
      .map((s) => encodeURIComponent(s));
    return `/${parts.join('/')}`;
  }

  /* ------------------------------------------------------------------ */
  /* Inti HTTP                                                          */
  /* ------------------------------------------------------------------ */

  /**
   * Lakukan request mentah. Melempar ApiError untuk status >= 400.
   * @returns {Promise<{status:number, ok:boolean, headers:Headers, body:any, url:string}>}
   */
  async request(path, options = {}) {
    const {
      method = 'GET',
      query,
      body,
      auth = true,
      timeout = this.timeout,
      signal,
      headers: perRequestHeaders,
    } = options;

    if (auth && this.autoLogin && this.email && this.password && this.isTokenExpired()) {
      await this.login({ email: this.email, password: this.password });
    }

    const url = buildUrl(this.baseUrl, path, query);
    const headers = {
      Accept: 'application/json',
      'User-Agent': this.userAgent,
      ...this.extraHeaders,
      ...(perRequestHeaders || {}),
    };
    if (body !== undefined && body !== null) headers['Content-Type'] = 'application/json';
    if (auth && this.token) headers.Authorization = `Bearer ${this.token}`;

    let response;
    try {
      response = await fetch(url, {
        method: method.toUpperCase(),
        headers,
        body: body === undefined || body === null ? undefined : JSON.stringify(body),
        signal: signal || AbortSignal.timeout(timeout),
      });
    } catch (error) {
      throw new ApiError(`Gagal terhubung ke API: ${error.message}`, {
        code: 'NETWORK_ERROR',
        url,
      });
    }

    const text = await response.text();
    const contentType = response.headers.get('content-type') || '';
    let parsed = null;
    if (text) {
      if (/json/i.test(contentType)) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = text;
        }
      } else {
        parsed = text;
      }
    }

    const raw = {
      status: response.status,
      ok: response.ok,
      headers: response.headers,
      body: parsed,
      url,
    };
    this.lastResponse = raw;

    if (!response.ok) throw ApiError.fromResponse(raw);
    return raw;
  }

  /** Alias dari request(). */
  raw(path, options) {
    return this.request(path, options);
  }

  /**
   * Request + unwrapping envelope {data}. Meta paginasi disimpan di lastMeta.
   * @returns {Promise<any>} payload (array untuk daftar, objek untuk detail, null untuk 204)
   */
  async api(path, options = {}) {
    const raw = await this.request(path, options);
    const envelope = raw.body;
    this.lastMeta =
      envelope && typeof envelope === 'object' && envelope.meta ? envelope.meta : null;
    if (envelope === null || envelope === undefined || envelope === '') return null;
    return unwrapEnvelope(envelope);
  }

  /** Generator paginasi otomatis untuk endpoint daftar. */
  async *paginate(path, options = {}) {
    const { page = 1, perPage = 20, ...rest } = options;
    let current = page;
    for (;;) {
      const items = await this.api(path, { ...rest, query: { ...(rest.query || {}), page: current, perPage } });
      yield { items: Array.isArray(items) ? items : [], meta: this.lastMeta };
      const totalPages = this.lastMeta?.totalPages ?? 1;
      if (!this.lastMeta || current >= Number(totalPages)) break;
      current += 1;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Autentikasi                                                        */
  /* ------------------------------------------------------------------ */

  async login(credentials) {
    const result = await this.api('/auth/login', {
      method: 'POST',
      body: credentials,
      auth: false,
    });
    if (result && result.token) this.setSession(result);
    return result;
  }

  async register(payload) {
    const result = await this.api('/auth/register', {
      method: 'POST',
      body: payload,
      auth: false,
    });
    if (result && result.token) this.setSession(result);
    return result;
  }

  async logout() {
    try {
      return await this.api('/auth/logout', { method: 'POST' });
    } finally {
      this.clearSession();
    }
  }

  me() {
    return this.api('/auth/me');
  }

  updateProfile(body) {
    return this.api('/auth/profile', { method: 'PATCH', body });
  }

  changePassword(body) {
    return this.api('/auth/change-password', { method: 'POST', body });
  }

  /* ------------------------------------------------------------------ */
  /* Namespaces resource                                                */
  /* ------------------------------------------------------------------ */

  get auth() {
    return {
      login: (credentials) => this.login(credentials),
      register: (payload) => this.register(payload),
      logout: () => this.logout(),
      me: () => this.me(),
      updateProfile: (body) => this.updateProfile(body),
      changePassword: (body) => this.changePassword(body),
    };
  }

  get dashboard() {
    return {
      stats: () => this.api('/dashboard/stats'),
      revenue: (query) => this.api('/dashboard/revenue', { query }),
      activity: (query) => this.api('/dashboard/activity', { query }),
      occupancy: () => this.api('/dashboard/occupancy'),
      occupancyByProperty: () => this.api('/dashboard/occupancy/by-property'),
    };
  }

  get properties() {
    return {
      list: (query) => this.api('/properties', { query }),
      create: (body) => this.api('/properties', { method: 'POST', body }),
      get: (id) => this.api(this.#path('/properties', id)),
      update: (id, body) => this.api(this.#path('/properties', id), { method: 'PATCH', body }),
      remove: (id) => this.api(this.#path('/properties', id), { method: 'DELETE' }),
      delete: (id) => this.api(this.#path('/properties', id), { method: 'DELETE' }),
      rooms: (id) => this.api(this.#path('/properties', id, 'rooms')),
      summary: (id) => this.api(this.#path('/properties', id, 'summary')),
    };
  }

  get rooms() {
    return {
      list: (query) => this.api('/rooms', { query }),
      create: (body) => this.api('/rooms', { method: 'POST', body }),
      get: (id) => this.api(this.#path('/rooms', id)),
      update: (id, body) => this.api(this.#path('/rooms', id), { method: 'PATCH', body }),
      remove: (id) => this.api(this.#path('/rooms', id), { method: 'DELETE' }),
      delete: (id) => this.api(this.#path('/rooms', id), { method: 'DELETE' }),
      availability: (id, query) => this.api(this.#path('/rooms', id, 'availability'), { query }),
      tenants: (id) => this.api(this.#path('/rooms', id, 'tenants')),
    };
  }

  get tenants() {
    return {
      list: (query) => this.api('/tenants', { query }),
      create: (body) => this.api('/tenants', { method: 'POST', body }),
      get: (id) => this.api(this.#path('/tenants', id)),
      update: (id, body) => this.api(this.#path('/tenants', id), { method: 'PATCH', body }),
      remove: (id) => this.api(this.#path('/tenants', id), { method: 'DELETE' }),
      delete: (id) => this.api(this.#path('/tenants', id), { method: 'DELETE' }),
      endTenancy: (id) => this.api(this.#path('/tenants', id, 'end-tenancy'), { method: 'POST' }),
      createAccount: (id, body) =>
        this.api(this.#path('/tenants', id, 'account'), { method: 'POST', body }),
      deleteAccount: (id) =>
        this.api(this.#path('/tenants', id, 'account'), { method: 'DELETE' }),
      resetAccountPassword: (id, body) =>
        this.api(this.#path('/tenants', id, 'account', 'password'), { method: 'PATCH', body }),
      invoices: (id) => this.api(this.#path('/tenants', id, 'invoices')),
      requests: (id) => this.api(this.#path('/tenants', id, 'requests')),
      updateIdentity: (id, body) =>
        this.api(this.#path('/tenants', id, 'identity'), { method: 'PATCH', body }),
    };
  }

  get bookings() {
    return {
      list: (query) => this.api('/bookings', { query }),
      create: (body) => this.api('/bookings', { method: 'POST', body }),
      quote: (body) => this.api('/bookings/quote', { method: 'POST', body }),
      get: (id) => this.api(this.#path('/bookings', id)),
      update: (id, body) => this.api(this.#path('/bookings', id), { method: 'PATCH', body }),
      remove: (id) => this.api(this.#path('/bookings', id), { method: 'DELETE' }),
      delete: (id) => this.api(this.#path('/bookings', id), { method: 'DELETE' }),
      updateStatus: (id, body) =>
        this.api(this.#path('/bookings', id, 'status'), {
          method: 'PATCH',
          body: typeof body === 'string' ? { status: body } : body,
        }),
    };
  }

  get invoices() {
    return {
      list: (query) => this.api('/invoices', { query }),
      create: (body) => this.api('/invoices', { method: 'POST', body }),
      summary: () => this.api('/invoices/summary'),
      get: (id) => this.api(this.#path('/invoices', id)),
      update: (id, body) => this.api(this.#path('/invoices', id), { method: 'PATCH', body }),
      pay: (id, body) => this.api(this.#path('/invoices', id, 'payment'), { method: 'POST', body }),
    };
  }

  get requests() {
    return {
      list: (query) => this.api('/requests', { query }),
      create: (body) => this.api('/requests', { method: 'POST', body }),
      get: (id) => this.api(this.#path('/requests', id)),
      update: (id, body) => this.api(this.#path('/requests', id), { method: 'PATCH', body }),
      remove: (id) => this.api(this.#path('/requests', id), { method: 'DELETE' }),
      delete: (id) => this.api(this.#path('/requests', id), { method: 'DELETE' }),
      respond: (id, body) =>
        this.api(this.#path('/requests', id, 'response'), { method: 'POST', body }),
    };
  }

  get announcements() {
    return {
      list: (query) => this.api('/announcements', { query }),
      create: (body) => this.api('/announcements', { method: 'POST', body }),
      get: (id) => this.api(this.#path('/announcements', id)),
      update: (id, body) => this.api(this.#path('/announcements', id), { method: 'PATCH', body }),
      remove: (id) => this.api(this.#path('/announcements', id), { method: 'DELETE' }),
      delete: (id) => this.api(this.#path('/announcements', id), { method: 'DELETE' }),
      pin: (id, pinned) =>
        this.api(this.#path('/announcements', id, 'pin'), {
          method: 'PATCH',
          body: typeof pinned === 'boolean' ? { pinned } : pinned,
        }),
    };
  }

  get analytics() {
    return {
      occupancy: () => this.api('/analytics/occupancy'),
      occupancyByProperty: () => this.api('/analytics/occupancy/by-property'),
      revenue: (query) => this.api('/analytics/revenue', { query }),
      /** Mengembalikan teks CSV (content-type text/csv). */
      exportRevenue: async (query = {}) => {
        const raw = await this.request('/analytics/revenue/export', {
          query: { format: 'csv', ...query },
        });
        return raw.body;
      },
    };
  }

  get portal() {
    return {
      summary: () => this.api('/portal/summary'),
      room: () => this.api('/portal/room'),
      invoices: (query) => this.api('/portal/invoices', { query }),
      payInvoice: (id, body) =>
        this.api(this.#path('/portal', 'invoices', id, 'payment'), { method: 'POST', body }),
      requests: () => this.api('/portal/requests'),
      createRequest: (body) => this.api('/portal/requests', { method: 'POST', body }),
      announcements: () => this.api('/portal/announcements'),
      updateIdentity: (body) => this.api('/portal/identity', { method: 'PATCH', body }),
    };
  }

  get system() {
    return {
      health: () => this.api('/health', { auth: false }),
      info: () => this.api('/system/info'),
      backup: () => this.api('/system/backup'),
      restore: (body) => this.api('/system/restore', { method: 'POST', body }),
      reset: () => this.api('/system/reset', { method: 'POST' }),
    };
  }
}

export function createClient(options) {
  return new KostantinopelClient(options);
}

export default KostantinopelClient;
