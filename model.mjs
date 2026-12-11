import { catalog } from './catalog.mjs';

export const key = 'vfit-noir/state-v1';
export const exerciseById = new Map(catalog.map(exercise => [exercise.id, exercise]));
export const DAY = 86_400_000;
export const restChoices = [90, 105, 120];
const item = (id, sets, amount, unit = 'reps', side = false) => ({ id, sets, amount, unit, side });

export const plan = [
  { title: 'lowerA', items: [item(304,2,12),item(177,2,12),item(272,2,12),item(307,2,15,'reps',true),item(172,2,15)] },
  { title: 'upperA', items: [item(205,3,12),item(220,3,12),item(251,2,15),item(261,2,12),item(252,2,15),item(309,2,30,'seconds'),item(147,2,12)] },
  { title: 'recovery', note: 'recoveryNote', items: [] },
  { title: 'lowerB', items: [item(184,2,12),item(273,2,12),item(280,2,10,'reps',true),item(306,2,12,'reps',true),item(172,2,15)] },
  { title: 'upperB', items: [item(314,3,12),item(215,3,12,'reps',true),item(251,2,15),item(128,2,12),item(233,2,12,'reps',true),item(138,2,15),item(163,2,30,'seconds',true)] },
  { title: 'cardio', note: 'cardioNote', items: [] },
  { title: 'restDay', note: 'restNote', items: [] },
];

// FORJA2 uses ordered muscle groups and a beginner-first pool for each group.
const trainingZones = {
  lower: [[18],[5],[14],[18],[5],[19],[14],[19]],
  upper: [[16],[8],[12],[9],[0],[10],[16],[8]],
  full: [[5],[16],[8],[18],[12],[14],[3],[19]],
  core: [[3],[13],[3],[13],[3],[13],[3],[13]],
  mobility: [],
};
export const focuses = Object.keys(trainingZones);
export const durations = [20, 30, 45, 60];

export function generateRoutine(focus, duration, rest, random = Math.random) {
  const size = {20:3,30:4,45:6,60:8}[duration];
  if (!size || !focuses.includes(focus)) return [];
  const selected = [];
  for (let index = 0; index < size; index++) {
    const group = trainingZones[focus][index];
    const pool = catalog.filter(exercise => (
      !exercise.review && exercise.level <= 2 && !selected.some(entry => entry.id === exercise.id)
      && (focus === 'mobility' ? exercise.block === 2 : exercise.block !== 2 && group.includes(exercise.zone))
    ));
    const basic = pool.filter(exercise => exercise.level === 1);
    const candidates = basic.length ? basic : pool;
    const exercise = candidates[Math.floor(random() * candidates.length)];
    if (!exercise) continue;
    const timed = focus === 'mobility' || [156,158,160,161,163,309].includes(exercise.id);
    // Allow time for warm-up, transitions, and extra work on unilateral exercises.
    const sets = focus === 'mobility' ? 1 : (duration >= 45 && rest <= 105 && index < 3 ? 3 : 2);
    selected.push(item(exercise.id, sets, timed ? 30 : 12, timed ? 'seconds' : 'reps',
      [161,163,174,175,188,189,190,215,219,221,233,238,249,253,255,274,280,282,299,303,306,307,313].includes(exercise.id)));
  }
  return selected;
}

export function localDay(date = new Date()) {
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY);
}
export function dayIndex(date = new Date()) {
  return (date.getDay() + 6) % 7;
}
export function createState(date = new Date()) {
  return { revision: 0, lang: 'es', weekStart: localDay(date),
    rest: 105, routines: [], overrides: {}, active: null, history: [], weights: {} };
}
export function weekNumber(state, date = new Date()) {
  return Math.max(1, 1 + Math.floor((localDay(date) - state.weekStart) / 7));
}
export function routineForDay(state, index) {
  return state.overrides[index] ?? plan[index];
}

export function startSession(state, routine) {
  if (state.active || !routine.items.length) return false;
  state.active = {
    id: crypto.randomUUID(), title: routine.title, custom: !!routine.custom,
    started: Date.now(), index: 0, deadline: 0,
    items: routine.items.map(entry => ({ ...entry, logs: [] })),
  };
  return true;
}
export function pendingIndex(session) {
  for (let offset = 0; offset < session.items.length; offset++) {
    const index = (session.index + offset) % session.items.length;
    const { logs, sets } = session.items[index];
    if (logs.length < sets) return index;
  }
  return -1;
}

// The original VFIT PRO timer uses a wall-clock deadline, rounded up to seconds.
export function remainingRest(deadline, now = Date.now()) {
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}
export function recordSet(state, index, input, now = Date.now()) {
  const session = state.active;
  const exercise = session?.items[index];
  if (!exercise || exercise.logs.length >= exercise.sets
      || !Number.isInteger(input.amount) || input.amount < 1 || input.amount > 3600
      || (input.weight !== null && (!Number.isFinite(input.weight) || input.weight < 0 || input.weight > 1000))) return false;
  const weight = input.weight;
  exercise.logs.push({ amount: input.amount, weight, at: now });
  if (weight !== null) state.weights[exercise.id] = weight;
  const next = pendingIndex(session);
  if (next !== -1) session.index = next;
  session.deadline = next === -1 ? 0 : now + state.rest * 1000;
  return true;
}
export function finishSession(state, now = Date.now()) {
  const session = state.active;
  if (!session) return false;
  if (session.items.some(entry => entry.logs.length)) {
    const { deadline, index, ...archive } = session;
    state.history.unshift({ ...archive, finished: now, complete: pendingIndex(session) === -1 });
  }
  state.active = null;
  return true;
}
