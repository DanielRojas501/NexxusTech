// @ts-check
const TOKEN_KEY = 'apoyandotec_access_token';
// Llave anterior a la marca única (Fase 1): su token ya no es válido, solo se borra.
if (typeof window !== 'undefined') window.localStorage.removeItem('nexxustech_access_token');
// Producción (frontend servido por el mismo Express): /api del mismo dominio, sin configurar nada.
// Desarrollo (Vite en :5173): cae al API local en :3000. VITE_API_BASE_URL solo hace falta
// si el frontend vive en un dominio distinto al del API.
const DEFAULT_API_URL = import.meta.env.DEV ? 'http://localhost:3000/api' : '/api';
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || DEFAULT_API_URL)
  .replace(/\/+$/, '');
export const apiUrl = (path) => `${API_BASE_URL}${path}`;

/** Id aleatorio de este navegador para el embudo (Fase 5). No identifica a la persona; se liga a la cuenta al registrarse. */
export function anonId() {
  const KEY = 'apoyandotec_anon_id';
  let id = window.localStorage.getItem(KEY);
  if (!id) {
    id = crypto.randomUUID().replace(/-/g, '');
    window.localStorage.setItem(KEY, id);
  }
  return id;
}

export const getAccessToken = () => {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(TOKEN_KEY);
};

export const clearAccessToken = () => {
  if (typeof window !== 'undefined') window.localStorage.removeItem(TOKEN_KEY);
};

async function request(path, options = {}) {
  const token = getAccessToken();
  const headers = new Headers(options.headers);
  if (options.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  if (response.status === 204) return null;
  const result = await response.json();
  if (!response.ok) {
    throw Object.assign(
      new Error(result?.error || `Request failed with status ${response.status}`),
      { status: response.status, code: result?.code },
    );
  }
  return result;
}

function saveAuth(result) {
  if (typeof result?.token !== 'string') throw new Error('The API returned an invalid session.');
  window.localStorage.setItem(TOKEN_KEY, result.token);
  return result;
}

const auth = {
  async register({ email, password, acceptTerms }) {
    return saveAuth(await request('/auth/register', { method: 'POST', body: { email, password, accept_terms: acceptTerms, anon_id: anonId() } }));
  },
  async login({ email, password }) {
    return saveAuth(await request('/auth/login', { method: 'POST', body: { email, password } }));
  },
  async me() {
    return request('/auth/me');
  },
  /** Renueva la sesión (24 h) si le quedan menos de 12 h; la app lo llama al cargar. */
  async refreshIfNeeded() {
    const token = getAccessToken();
    if (!token) return;
    try {
      const { exp } = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      if (exp * 1000 - Date.now() > 12 * 60 * 60 * 1000) return;
    } catch {
      return;
    }
    saveAuth(await request('/auth/refresh', { method: 'POST', body: {} }));
  },
  /** Cierra la sesión en todos los dispositivos (también en este). */
  async logoutAll() {
    await request('/auth/logout-all', { method: 'POST', body: {} });
    clearAccessToken();
  },
  async updateMe(updates) {
    return request('/auth/me', { method: 'PATCH', body: updates });
  },
  async sendVerification() {
    return request('/auth/send-verification', { method: 'POST', body: {} });
  },
  async verifyEmail(token) {
    return request('/auth/verify-email', { method: 'POST', body: { token } });
  },
  async requestPasswordReset(email) {
    return request('/auth/forgot-password', { method: 'POST', body: { email } });
  },
  async resetPassword(token, password) {
    return request('/auth/reset-password', { method: 'POST', body: { token, password } });
  },
  logout() {
    clearAccessToken();
  },
};

/**
 * @typedef {object} EntityApi
 * @property {(sort?: any, limit?: number, skip?: number) => Promise<any[]>} list
 * @property {(filters?: Record<string, unknown>, sort?: any, limit?: number, skip?: number) => Promise<any[]>} filter
 * @property {(id: string) => Promise<any>} get
 * @property {(record: Record<string, unknown>) => Promise<any>} create
 * @property {(id: string, updates: Record<string, unknown>) => Promise<any>} update
 * @property {(id: string) => Promise<null>} delete
 */

const entities = new Proxy(/** @type {Record<string, EntityApi>} */ ({}), {
  get(_target, entity) {
    if (typeof entity !== 'string') return undefined;
    const endpoint = `/entities/${encodeURIComponent(entity)}`;
    const query = (filters, sort, limit, skip) => {
      const params = new URLSearchParams();
      if (filters && Object.keys(filters).length) params.set('query', JSON.stringify(filters));
      if (typeof sort === 'string') params.set('sort', sort);
      else if (sort && typeof sort === 'object') {
        if (sort.sort) params.set('sort', sort.sort);
        if (sort.limit) params.set('limit', String(sort.limit));
        if (sort.skip) params.set('skip', String(sort.skip));
      }
      if (limit) params.set('limit', String(limit));
      if (skip) params.set('skip', String(skip));
      return params.size ? `?${params}` : '';
    };
    return {
      list: (sort, limit, skip) => request(`${endpoint}${query({}, sort, limit, skip)}`),
      filter: (filters, sort, limit, skip) =>
        request(`${endpoint}${query(filters || {}, sort, limit, skip)}`),
      get: (id) => request(`${endpoint}/${encodeURIComponent(id)}`),
      create: (record) => request(endpoint, { method: 'POST', body: record }),
      update: (id, updates) =>
        request(`${endpoint}/${encodeURIComponent(id)}`, { method: 'PATCH', body: updates }),
      delete: (id) => request(`${endpoint}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    };
  },
});

const functions = {
  invoke: (name, payload) =>
    request(`/functions/${encodeURIComponent(name)}`, { method: 'POST', body: payload }),
};

const query = (params) => {
  const search = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== ''));
  return search.size ? `?${search}` : '';
};

/** Cátedra (formato de evaluación), reportes, "mi parcial" y moderación. */
const catedra = {
  professors: () => request('/catedra/professors'),
  formats: (subjectId, professorId) => request(`/catedra/formats${query({ subject_id: subjectId, professor_id: professorId })}`),
  createFormat: (data) => request('/catedra/formats', { method: 'POST', body: data }),
  report: (data) => request('/reports', { method: 'POST', body: data }),
  myCourses: (term) => request(`/me/courses${query({ term })}`),
  saveCourse: (data) => request('/me/courses', { method: 'POST', body: data }),
  survey: (data) => request('/me/survey', { method: 'POST', body: data }),
  moderationQueue: () => request('/admin/moderation'),
  moderate: (data) => request('/admin/moderation', { method: 'POST', body: data }),
};

/** "Me atoré" (Fase 3) y asesores por materia. */
const stuck = {
  /** Sube la foto (un Blob JPEG) tal cual, sin JSON. */
  async upload(blob, { subjectId, professorId }) {
    const token = getAccessToken();
    const response = await fetch(`${API_BASE_URL}/functions/stuck${query({ subject_id: subjectId, professor_id: professorId })}`, {
      method: 'POST',
      headers: { 'Content-Type': blob.type || 'image/jpeg', ...(token && { Authorization: `Bearer ${token}` }) },
      body: blob,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw Object.assign(new Error(result?.error || 'No se pudo subir la foto.'), { status: response.status, code: result?.code });
    }
    return result;
  },
  rate: (conversationId, helpful) => request('/functions/rateHint', { method: 'POST', body: { conversation_id: conversationId, helpful } }),
};

const tutors = {
  forSubject: (subjectId, professorId) => request(`/tutors${query({ subject_id: subjectId, professor_id: professorId })}`),
  myCourses: () => request('/tutor/courses'),
  saveCourse: (data) => request('/tutor/courses', { method: 'POST', body: data }),
  removeCourse: (subjectId) => request(`/tutor/courses/${encodeURIComponent(subjectId)}`, { method: 'DELETE' }),
  myRequests: () => request('/tutor/bookings'),
  decline: (id) => request(`/tutor/bookings/${encodeURIComponent(id)}/decline`, { method: 'POST', body: {} }),
  complete: (id) => request(`/tutor/bookings/${encodeURIComponent(id)}/complete`, { method: 'POST', body: {} }),
  // Stripe Connect: alta de la cuenta del asesor y su estado.
  connect: () => request('/tutor/connect', { method: 'POST', body: {} }),
  connectStatus: () => request('/tutor/connect'),
};

/** Fase 4: planes (trial, Pase de Parcial, Premium semestral) y acciones del alumno sobre sus asesorías. */
const billing = {
  pricing: () => request('/pricing'),
  myPlan: () => request('/me/plan'),
  confirmBooking: (id) => request(`/bookings/${encodeURIComponent(id)}/confirm`, { method: 'POST', body: {} }),
  cancelBooking: (id) => request(`/bookings/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: {} }),
  reportNoShow: (id) => request(`/bookings/${encodeURIComponent(id)}/no-show`, { method: 'POST', body: {} }),
};

export const getPublicConfig = () => request('/config');

/** "Revisado por" vigente de una materia (Fase 7). */
export const contentReviews = (subjectId) => request(`/content/reviews${query({ subject_id: subjectId })}`);

/** Panel de admin (Fase 5). El servidor exige role = 'admin' en todo /api/admin/*. */
const admin = {
  content: () => request('/admin/content'),
  review: (contentId, tutorId) => request(`/admin/content/${encodeURIComponent(contentId)}/review`, { method: 'POST', body: { tutor_id: tutorId } }),
  tutors: () => request('/admin/tutors'),
  setTutor: (id, flags) => request(`/admin/tutors/${encodeURIComponent(id)}`, { method: 'POST', body: flags }),
  setCourse: (id, subjectId, verified) =>
    request(`/admin/tutors/${encodeURIComponent(id)}/courses/${encodeURIComponent(subjectId)}`, { method: 'POST', body: { verified } }),
  payments: () => request('/admin/payments'),
  reconcile: (sessionId) => request('/admin/payments/reconcile', { method: 'POST', body: { session_id: sessionId } }),
  refund: (type, id, password) => request('/admin/payments/refund', { method: 'POST', body: { type, id, password } }),
  funnel: () => request('/admin/funnel'),
  release: (id, password) => request(`/admin/bookings/${encodeURIComponent(id)}/release`, { method: 'POST', body: { password } }),
  retryTransfer: (id, password) => request(`/admin/bookings/${encodeURIComponent(id)}/retry-transfer`, { method: 'POST', body: { password } }),
  actions: () => request('/admin/actions'),
};

export const api = { auth, entities, functions, catedra, stuck, tutors, billing, admin };

export async function invokeBackendFunction(name, payload) {
  return functions.invoke(name, payload);
}
