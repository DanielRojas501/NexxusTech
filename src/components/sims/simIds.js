/**
 * IDs de los simuladores distintos (sin alias como 'riemann'). Vive aparte de `registry.jsx`
 * para que contar simuladores no descargue Three.js (M-7). Mantenerlo igual a las llaves de SIMS.
 */
export const SIM_IDS = ['rotation', 'vector3d', 'grapher', 'oscillator', 'network', 'engine3d', 'gears3d', 'truss3d'];
