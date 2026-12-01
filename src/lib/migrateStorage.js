// Cambio de nombres internos a Nexxus Tech: se importa antes que todo en main.jsx.
// Los datos del invitado, el id del embudo y el tema se copian a la llave nueva.
// Los tokens anteriores ya no son válidos (cambió iss/aud del JWT), solo se borran.
const RENAMED = {
  apoyandotec_anon_id: 'nexxus_tech_anon_id',
  apoya_guest_profile: 'nexxus_guest_profile',
  apoya_guest_progress: 'nexxus_guest_progress',
  apoya_guest_exams: 'nexxus_guest_exams',
  apoya_guest_eval_modes: 'nexxus_guest_eval_modes',
  'vertice-its-prefs': 'nexxus_tech_prefs',
};
const STALE = ['apoyandotec_access_token', 'nexxustech_access_token'];

export function migrateStorage(storage) {
  for (const [from, to] of Object.entries(RENAMED)) {
    const value = storage.getItem(from);
    if (value === null) continue;
    if (storage.getItem(to) === null) storage.setItem(to, value);
    storage.removeItem(from);
  }
  STALE.forEach((key) => storage.removeItem(key));
}

if (typeof window !== 'undefined') migrateStorage(window.localStorage);
