import { catalog } from './catalog.mjs';
import { equipment, languages, strings, zones } from './i18n.mjs?v=3';
import {
  createState, dayIndex, durations, exerciseById, finishSession, focuses, generateRoutine,
  key, localDay, pendingIndex, plan, recordSet, remainingRest, restChoices, routineForDay, startSession, weekNumber,
} from './model.mjs';

const $ = selector => document.querySelector(selector);
const main = $('#main');
const dialog = $('#dialog');
const status = $('#status');
const language = $('#language');
const own = (object, property) => Object.hasOwn(object, property);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
})[char]);
const textKey = (id, value) => esc(t(id) + (value === undefined ? '' : ' ' + value));
let state = createState();
let storageIssue = false;
let noticeTimer;
let filter = {};
let draft = null;
let returnFocus;
let dialogMode;
let commitInFlight = false;
let lastRest = 0;
const greetingKey = 'vfit-noir/greeting';
let greetingName = '';
try { greetingName = localStorage.getItem(greetingKey) ?? ''; } catch { /* Optional preference. */ }

const iconPaths = {
  home: '<path d="m3 10 9-7 9 7v10H3z"/><path d="M9 20v-6h6v6"/>',
  routine: '<path d="M5 8v8m14-8v8M2 10v4m20-4v4M5 12h14"/>',
  progress: '<path d="M3 3v18h18M7 16l4-5 4 2 6-7"/>',
  play: '<path d="m9 5 11 7-11 7z"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  prev: '<path d="m15 6-6 6 6 6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
};
const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPaths[name]}</svg>`;


function readState() {
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  const value = JSON.parse(raw);
  if (!Number.isInteger(value.revision) || !languages.includes(value.lang) || !Array.isArray(value.history)) {
    throw new Error('Invalid saved state');
  }
  return value;
}

try {
  const saved = readState();
  if (saved) state = saved;
  else localStorage.setItem(key, JSON.stringify(state));
  navigator.storage?.persist?.().catch(() => {});
} catch {
  storageIssue = true;
}

const langIndex = () => languages.indexOf(state.lang);
const t = name => strings[name]?.[langIndex()] ?? name;
const local = values => values[langIndex()];
const nameOf = id => local(exerciseById.get(id).names);
const locale = () => ({es:'es-ES',en:'en-GB',fr:'fr-FR',it:'it-IT',pt:'pt-PT'})[state.lang];
const dateLabel = (time, options) => new Intl.DateTimeFormat(locale(), options).format(time);
const number = value => new Intl.NumberFormat(locale(), { maximumFractionDigits: 2 }).format(value);
const weekday = index => dateLabel(new Date(2024, 0, index + 1), { weekday:'long' });
const heading = routine => routine.custom ? routine.title : t(routine.title);
const route = () => ['home','routine','progress','workout'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'home';
const go = page => {
  if (route() === page) render(true);
  else location.hash = page;
};

function notify(message) {
  status.replaceChildren();
  if (['logged','finishSaved','personalBest'].includes(message)) status.insertAdjacentHTML('beforeend', icon('check'));
  status.append(t(message));
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { status.textContent = ''; }, 3300);
}

async function commit(change) {
  if (commitInFlight) return false;
  commitInFlight = true;
  const revise = () => {
    const current = readState();
    if (current && current.revision !== state.revision) {
      state = current;
      if (dialog.open) dialog.close();
      render();
      notify('storageConflict');
      return false;
    }
    const next = structuredClone(state);
    if (!change(next)) return false;
    next.revision++;
    localStorage.setItem(key, JSON.stringify(next));
    state = next;
    return true;
  };
  try {
    return navigator.locks ? await navigator.locks.request(key, revise) : revise();
  } catch {
    notify('storageError');
    return false;
  } finally {
    commitInFlight = false;
  }
}

const action = (label, event, value = '', className = 'text-action', suffix = '') =>
  `<button type="button" class="${className}" data-action="${event}" data-value="${esc(value)}">${textKey(label)}${suffix}</button>`;
const arrow = icon('next');
const link = (label, page, style = 'text-action', suffix = '') =>
  `<a href="#${page}" class="${style}">${textKey(label)}${suffix}</a>`;
const empty = label => `<p class="empty">${textKey(label)}</p>`;
const video = exercise => `<a class="video" href="${esc(exercise.url)}" target="_blank" rel="noopener noreferrer"
  aria-label="${textKey('video')}, ${esc(local(exercise.names))} (YouTube)">${icon('play')} ${textKey('video')}</a>`;
const dose = entry => `${entry.sets} × ${entry.amount} ${entry.unit === 'seconds' ? 's' : esc(t('reps').toLocaleLowerCase(locale()))}${entry.side ? ' · ' + esc(t('side')) : ''}`;

function exerciseRows(items) {
  return `<ol class="list exercise-list">${items.map((entry, index) => {
    const exercise = exerciseById.get(entry.id);
    return `<li class="list-row"><span class="order" aria-hidden="true">${String(index + 1).padStart(2, '0')}</span><span class="exercise-label">
      <strong>${esc(local(exercise.names))}</strong><span class="meta">${dose(entry)} · ${esc(local(equipment[exercise.equipment]))}</span>
      </span>${video(exercise)}</li>`;
  }).join('')}</ol>`;
}

function weekActivity(now = new Date()) {
  const start = localDay(now) - dayIndex(now);
  const completed = state.history.filter(session => session.complete);
  const counts = Array(7).fill(0);
  for (const session of completed) {
    const day = localDay(new Date(session.finished)) - start;
    if (day >= 0 && day < counts.length) counts[day]++;
  }
  return { counts, total: counts.reduce((total, count) => total + count, 0) };
}

function weekStrip(counts, today) {
  return `<ol class="week-strip">${counts.map((count, i) => `<li class="${count ? 'trained' : ''}" ${i === today ? 'aria-current="date"' : ''}>
    <span class="day-mark" aria-hidden="true">${count ? icon('check') : '·'}</span>
    <abbr title="${esc(weekday(i))}">${esc(dateLabel(new Date(2024, 0, i + 1), { weekday:'short' }))}</abbr>
    <span class="sr-only"> ${number(count)} ${textKey('completedSessions').toLocaleLowerCase(locale())}</span>
    </li>`).join('')}</ol>`;
}

function estimateMinutes(routine) {
  if (routine.duration) return routine.duration;
  const sets = routine.items.reduce((total, entry) => total + entry.sets, 0);
  const work = routine.items.reduce((total, entry) =>
    total + entry.sets * entry.amount * (entry.unit === 'seconds' ? 1 : 3) * (entry.side ? 2 : 1), 0);
  return Math.max(5, 5 * Math.round((300 + work + Math.max(0, sets - 1) * state.rest) / 300));
}

function home() {
  const today = new Date();
  const day = dayIndex(today);
  const routine = routineForDay(state, day);
  const week = weekNumber(state, today);
  const activity = weekActivity(today);
  const hasWorkout = routine.items.length > 0;
  const greeting = greetingName ? `${t('hello')}, ${greetingName}` : t('welcome');
  return `
    <div class="edition-line">
      <span>${esc(dateLabel(today, { weekday:'long', day:'numeric', month:'long' }))}</span>
      <button type="button" class="plain-btn greeting" data-action="profile" aria-label="${textKey('greetingName')}">${esc(greeting)}${icon('next')}</button>
    </div>
    <section class="hero editorial hero-with-portrait">
      <div class="hero-copy">
        <p class="eyebrow">${textKey(hasWorkout ? 'today' : 'todayPlan')}</p>
        <h1>${esc(heading(routine))}</h1>
        ${hasWorkout ? `<dl class="facts">
          <div><dt>${textKey('exercises')}</dt><dd>${number(routine.items.length)}</dd></div>
          <div><dt>${textKey('durationEstimate')}</dt><dd>≈ ${number(estimateMinutes(routine))} <small>min</small></dd></div>
          </dl>` : `<p class="description">${textKey(routine.note)}</p>`}
        ${state.active ? link('resume','workout','btn',arrow) : hasWorkout ? action('start','start-day',day,'btn',arrow) : ''}
      </div>
      <figure class="hero-portrait">
        <img src="./assets/noir-portada.webp" width="2048" height="1536" alt="" fetchpriority="high" decoding="async">
      </figure>
      <aside class="programme" aria-label="${textKey('programme')}">
        <p class="kicker">${textKey(week > 8 ? 'cycleDone' : 'week')}</p>
        <p class="numeral">${String(Math.min(week, 8)).padStart(2, '0')}<small> / 08</small></p>
        <div class="week-marks" aria-hidden="true">${Array.from({ length: 8 }, (_, i) => `<span class="${i < week ? 'on' : ''}"></span>`).join('')}</div>
        <div class="weekly">
          <p><strong>${number(activity.total)}</strong> ${textKey('completedSessions').toLocaleLowerCase(locale())}</p>
          ${weekStrip(activity.counts, day)}
        </div>
        ${link('weekView','routine','text-action',arrow)}
      </aside>
    </section>
    <section class="home-body">
      <div class="section-line"><h2>${textKey(hasWorkout ? 'exercises' : 'routine')}</h2>${action('create','create','','text-action',arrow)}</div>
      ${hasWorkout ? exerciseRows(routine.items) : (day === 2 ? action('catalog','catalog') : link('weekView','routine','text-action',arrow))}
    </section>`;
}

function weekView(openDay = dayIndex()) {
  const saved = state.routines;
  return `
    <div class="heading-row"><div><p class="eyebrow">${textKey('programme')}</p><h1>${textKey('routine')}</h1></div>
      <div class="actions">${action('catalog','catalog')}${action('create','create','','btn')}</div></div>
    <section class="week">${plan.map((_, day) => {
      const current = routineForDay(state, day);
      return `<details data-day="${day}" ${day === openDay ? 'open' : ''}>
        <summary><span><span class="day-name">${esc(weekday(day))}</span><strong>${esc(heading(current))}</strong></span></summary>
        <div class="details-body">${current.items.length ? exerciseRows(current.items) : `<p class="muted">${textKey(current.note)}</p>`}
          ${current.items.length ? `<div class="actions">${state.active ? link('resume','workout','btn secondary') : action('start','start-day',day,'btn secondary')}
            ${action('personalize','edit-day',day)}
            ${own(state.overrides, day) ? action('restore','restore-day',day) : ''}</div>` : ''}
        </div></details>`;
    }).join('')}</section>
    <section><h2 class="rule-heading">${textKey('savedRoutines')}</h2>
      ${saved.length ? saved.map(routine => `<details>
        <summary><span><strong>${esc(heading(routine))}</strong><br><span class="meta">${routine.items.length} · ${routine.duration} ${textKey('minutes')}</span></span></summary>
        <div class="details-body">${exerciseRows(routine.items)}
          <div class="actions">${state.active ? link('resume','workout','btn secondary') : action('start','start-saved',routine.id,'btn secondary')}
            ${action('edit','edit-saved',routine.id)}</div></div></details>`).join('') : empty('noRoutines')}
    </section>`;
}

const exerciseStep = (index, label, direction) =>
  `<button type="button" class="plain-btn step-btn" data-action="exercise" data-value="${index}" aria-label="${textKey(label)}">${icon(direction)}</button>`;

function workout() {
  const session = state.active;
  const { index, items } = session;
  const loggedSets = items.reduce((total, item) => total + item.logs.length, 0);
  const totalSets = items.reduce((total, item) => total + item.sets, 0);
  const entry = items[index];
  const exercise = exerciseById.get(entry.id);
  const done = pendingIndex(session) === -1;
  const hasWeight = exercise.equipment !== 16 && entry.unit === 'reps';
  const recent = state.weights[exercise.id];
  const later = items.findIndex((other, i) => i > index && other.logs.length < other.sets);
  const next = later >= 0 ? later : items.findIndex((other, i) => i < index && other.logs.length < other.sets);
  if (done) return `
    <section class="workout-finish">
      <span class="finish-mark">${icon('check')}</span>
      <p class="eyebrow">${esc(heading(session))}</p><h1>${textKey('completed')}</h1>
      <p class="meta">${number(loggedSets)} ${textKey('seriesLogged').toLocaleLowerCase(locale())}</p>
      <div class="fields">${action('finish','finish','','btn',arrow)}</div>
    </section>`;
  return `
    <div class="workout">
      <div class="exercise-focus">
        <div class="session-progress">
          <p class="eyebrow">${esc(heading(session))}</p>
          <p class="meta">${number(loggedSets)} / ${number(totalSets)} ${textKey('sets').toLocaleLowerCase(locale())}</p>
          <progress value="${loggedSets}" max="${totalSets}" aria-label="${textKey('progress')}"></progress>
        </div>
        <div class="exercise-step">
          ${index > 0 ? exerciseStep(index - 1, 'previousExercise', 'prev') : '<span></span>'}
          <span>${textKey('exercise')} ${index + 1} / ${items.length}</span>
          ${index < items.length - 1 ? exerciseStep(index + 1, 'next', 'next') : '<span></span>'}
        </div>
        <h1 id="current-exercise" tabindex="-1">${esc(local(exercise.names))}</h1>
        <p class="muscle">${esc(local(zones[exercise.zone]))} <span>·</span> ${esc(local(equipment[exercise.equipment]))}</p>
        <div class="exercise-intro"><span class="meta">${dose(entry)}</span>${video(exercise)}</div>
        ${entry.logs.length < entry.sets ? `
        <form id="series" data-index="${index}">
          <p class="goal"><strong>${textKey('set')} ${entry.logs.length + 1} / ${entry.sets}</strong>
            <span class="set-marks" aria-hidden="true">${Array.from({ length: entry.sets }, (_, i) => `<i class="${i < entry.logs.length ? 'done' : i === entry.logs.length ? 'active' : ''}"></i>`).join('')}</span>
          </p>
          <div class="fields">
            <label class="field">${textKey(entry.unit)}<input name="amount" type="number" inputmode="numeric" min="1" max="${entry.unit === 'seconds' ? 3600 : 999}" step="1" required value="${entry.amount}"></label>
            ${hasWeight ? `<label class="field">${textKey('weight')}<input name="weight" type="number" inputmode="decimal" min="0" max="1000" step="0.01"
              value="${recent ?? ''}" placeholder="0"></label>` : ''}
          </div>
          <button type="submit" class="btn record-btn">${icon('check')}${textKey('record')}</button>
        </form>` : `<p class="empty">${textKey('complete')}</p>`}
        ${hasWeight && recent !== undefined ? `<p class="meta">${textKey('lastWeight')} · ${number(recent)} kg</p>` : ''}
        <p class="meta">${textKey('effort')}</p>
      </div>
      <aside>
        <div class="timer ${session.deadline ? 'has-deadline' : ''}">
          <p class="kicker muted">${textKey('restTimer')}</p>
          <p id="clock" class="clock" role="timer" aria-label="${textKey('restTimer')}"></p>
          <div class="actions">${session.deadline ? action('skipRest','skip-rest') + action('addRest','add-rest') : ''}</div>
        </div>
        ${next >= 0 ? `<div class="next">
          <p class="eyebrow">${textKey('next')}</p><h3>${esc(nameOf(items[next].id))}</h3>
          <div class="actions">${action('view','exercise',next)}${video(exerciseById.get(items[next].id))}</div>
        </div>` : ''}
        <details class="after">
          <summary>${textKey('allExercises')}</summary>
          <ul class="list">${items.map((other, i) => `<li class="list-row">
            <button type="button" class="plain-btn ${i === index ? 'current-row' : ''}" data-action="exercise" data-value="${i}">${esc(nameOf(other.id))}</button>
            <span class="meta">${other.logs.length}/${other.sets}</span></li>`).join('')}</ul>
        </details>
        <details><summary>${textKey('restSetting')}</summary>
          <label class="field">${textKey('seconds')}
            <select id="rest-setting">${restChoices.map(seconds => `<option value="${seconds}" ${state.rest === seconds ? 'selected' : ''}>${seconds} s</option>`).join('')}</select>
          </label>
        </details>
        ${action('leave','leave')}
      </aside>
    </div>`;
}

function paintClock() {
  const clock = $('#clock');
  if (!clock || !state.active) return;
  const seconds = remainingRest(state.active.deadline);
  const elapsed = state.active.deadline && !seconds;
  const display = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  if (clock.textContent !== display) clock.textContent = display;
  const timer = clock.closest('.timer');
  const label = elapsed ? 'restReady' : 'restTimer';
  if (clock.getAttribute('aria-label') !== t(label)) clock.setAttribute('aria-label', t(label));
  if (timer.firstElementChild.textContent !== t(label)) timer.firstElementChild.textContent = t(label);
  timer.classList.toggle('counting', seconds > 0);
  if (lastRest > 0 && elapsed) notify('restReady');
  lastRest = seconds;
}

function loadTrend(weights) {
  const history = weights.series.slice(-8);
  if (history.length < 2) return '';
  const low = Math.min(...history);
  const span = Math.max(1, Math.max(...history) - low);
  const points = history.map((weight, i) => [
    (4 + 112 * i / (history.length - 1)).toFixed(2), (36 - 28 * (weight - low) / span).toFixed(2),
  ]);
  const [x,y] = points.at(-1);
  return `<svg class="load-trend" viewBox="0 0 120 44" role="img"
    aria-label="${textKey('recentWeights')} · ${esc(history.map(number).join(' → '))} kg">
    <path d="M 4 40 H 116" class="chart-axis"/><polyline points="${points.map(point => point.join(',')).join(' ')}"/>
    <circle cx="${x}" cy="${y}" r="2.5"/></svg>`;
}

function progress() {
  const loads = new Map();
  let setCount = 0;
  let volume = 0;
  const activity = weekActivity();
  const completed = state.history.filter(session => session.complete).length;
  for (const session of [...state.history].reverse()) {
    const perSession = new Map();
    for (const entry of session.items) {
      setCount += entry.logs.length;
      for (const log of entry.logs) {
        if (log.weight === null || log.weight <= 0) continue;
        if (entry.unit === 'reps') volume += log.weight * log.amount;
        perSession.set(entry.id, Math.max(perSession.get(entry.id) ?? 0, log.weight));
      }
    }
    for (const [id, weight] of perSession) {
      const previous = loads.get(id);
      if (previous) {
        previous.last = weight;
        previous.best = Math.max(previous.best, weight);
        previous.series.push(weight);
      } else loads.set(id, { first: weight, last: weight, best: weight, series: [weight] });
    }
  }
  return `
    <div class="heading-row"><h1>${textKey('progress')}</h1>${state.active ? link('resume','workout','btn secondary') : ''}</div>
    <div class="stats">
      <div class="stat"><strong>${number(completed)}</strong><span class="meta">${textKey('completedSessions')}</span></div>
      <div class="stat"><strong>${number(setCount)}</strong><span class="meta">${textKey('seriesLogged')}</span></div>
      ${volume > 0 ? `<div class="stat"><strong>${number(volume)} <small>kg</small></strong><span class="meta">${textKey('recordedVolume')}</span></div>` : ''}
    </div>
    <section class="consistency"><div><h2>${textKey('weeklyConsistency')}</h2>
      <p class="meta">${number(activity.total)} ${textKey('completedSessions').toLocaleLowerCase(locale())}</p></div>
      ${weekStrip(activity.counts, dayIndex())}
    </section>
    <section class="after"><h2 class="rule-heading">${textKey('loadProgress')}</h2>
      ${loads.size ? `<ul class="list">${[...loads].map(([id, weights]) => `<li class="list-row">
        <span class="exercise-label"><strong>${esc(nameOf(id))}</strong>
          <span class="meta">${textKey('firstLoad')} ${number(weights.first)} kg · ${textKey('recentLoad')} ${number(weights.last)} kg</span></span>
        <div class="record-line">${loadTrend(weights)}<span class="meta">${textKey('bestLoad')} <strong>${number(weights.best)} kg</strong></span></div></li>`).join('')}</ul>` : empty('noLoads')}
    </section>
    <section><h2 class="rule-heading">${textKey('history')}</h2>${state.history.length ? state.history.map(session => `
      <details><summary><span><strong>${esc(heading(session))}</strong><br>
        <span class="meta">${esc(dateLabel(session.finished, { dateStyle:'medium', timeStyle:'short' }))} · ${textKey(session.complete ? 'complete' : 'incomplete')}</span></span></summary>
        <ul class="list details-body">${session.items.filter(entry => entry.logs.length).map(entry => `<li class="list-row">
          <span class="exercise-label"><strong>${esc(nameOf(entry.id))}</strong>
          <span class="meta">${entry.logs.map(log => `${number(log.amount)} ${entry.unit === 'seconds' ? 's' : esc(t('reps').toLocaleLowerCase(locale()))}${log.weight === null ? '' : ' · ' + number(log.weight) + ' kg'}`).join(' / ')}${entry.side ? ' · ' + textKey('side') : ''}</span></span>
          ${video(exerciseById.get(entry.id))}</li>`).join('')}</ul></details>`).join('') : empty('noHistory')}</section>
    <p class="empty">${textKey('localData')}</p>`;
}

function render(focus = false, day = dayIndex()) {
  const page = route();
  document.documentElement.lang = state.lang;
  document.body.dataset.page = page;
  language.value = state.lang;
  language.setAttribute('aria-label', t('language'));
  $('#nav').setAttribute('aria-label', t('nav'));
  $('#nav').innerHTML = ['home','routine','progress'].map(name =>
    `<a href="#${name}" ${page === name || (page === 'workout' && name === 'routine') ? 'aria-current="page"' : ''}>${icon(name)}<span>${textKey(name)}</span></a>`).join('');
  if (page === 'workout' && !state.active) {
    history.replaceState(null, '', '#home');
    return render(focus);
  }
  main.innerHTML = ({home, routine: () => weekView(day), progress, workout})[page]();
  paintClock();
  if (focus) {
    main.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}

function openDialog(mode, title, markup) {
  if (!dialog.open) returnFocus = document.activeElement;
  dialogMode = mode;
  dialog.setAttribute('aria-labelledby', 'dialog-title');
  dialog.innerHTML = `<div class="dialog-top"><h2 id="dialog-title">${textKey(title)}</h2>
    <button type="button" class="plain-btn close" data-action="close" aria-label="${textKey('close')}">×</button></div>${markup}`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  (dialog.querySelector('[autofocus]') ?? dialog.querySelector('.close')).focus();
}

const normalized = value => String(value).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

function catalogResults() {
  const section = $('#catalog-results');
  if (!section) return;
  const query = normalized(filter.query);
  const hits = catalog.filter(exercise =>
    (filter.level === '' || exercise.level === Number(filter.level))
    && (filter.zone === '' || exercise.zone === Number(filter.zone))
    && normalized(`${exercise.id} ${local(exercise.names)} ${exercise.names[0]} ${local(zones[exercise.zone])} ${local(equipment[exercise.equipment])}`).includes(query));
  $('#result-count').textContent = number(hits.length) + ' · ' + t('exercises');
  section.innerHTML = hits.length ? hits.map(exercise => `<li class="list-row">
    <span class="exercise-label"><strong>${esc(local(exercise.names))}</strong>
      <span class="meta">${esc(local(zones[exercise.zone]))} · ${esc(local(equipment[exercise.equipment]))} · ${textKey('level' + exercise.level)}</span>
      ${exercise.review ? `<small>${textKey('reviewSource')}</small>` : ''}</span>
    <div class="actions">${video(exercise)}${dialogMode === 'pick' ? action('add','add-exercise',exercise.id,'btn secondary') : ''}</div></li>`).join('')
    : `<li>${empty('noResults')}</li>`;
}

function openCatalog(pick = false) {
  filter = { query:'', level:'', zone:'' };
  openDialog(pick ? 'pick' : 'catalog', pick ? 'addExercise' : 'catalog', `
    ${pick ? action('back','back-editor') : ''}
    <p class="meta">${textKey('onlineVideo')}</p>
    <div class="catalog-toolbar">
      <label class="field">${textKey('search')}<input type="search" data-filter="query" autofocus></label>
      <label class="field">${textKey('level')}<select data-filter="level">
        <option value="">${textKey('allLevels')}</option>
        ${[1,2,3].map(level => `<option value="${level}">${textKey('level' + level)}</option>`).join('')}</select></label>
    </div>
    <label class="field">${textKey('allZones')}<select data-filter="zone">
      <option value="">${textKey('allZones')}</option>
      ${zones.map((zone, i) => `<option value="${i}">${esc(local(zone))}</option>`).join('')}</select></label>
    <p id="result-count" class="empty" aria-live="polite"></p>
    <ul class="list catalog" id="catalog-results"></ul>`);
  catalogResults();
}

const pill = (group, value, label, checked) => `<label class="pill">
  <input type="radio" name="${group}" value="${value}" ${checked ? 'checked' : ''}><span>${esc(label)}</span></label>`;

function createWizard() {
  openDialog('create','create', `
    <form id="wizard">
      <fieldset><legend>${textKey('focus')}</legend>
        ${focuses.map((focus, i) => pill('focus',focus,t(focus),!i)).join('')}
      </fieldset>
      <fieldset><legend>${textKey('duration')}</legend>
        ${durations.map(duration => pill('duration',duration,`${duration} min`,duration === 30)).join('')}
      </fieldset>
      <button type="submit" class="btn">${textKey('createWorkout')}</button>
    </form>`);
}

function startEditor(routine, day = null) {
  draft = { ...structuredClone(routine), day, name: heading(routine) };
  showEditor();
}

function showEditor(focusAction) {
  openDialog('edit','edit', `
    <form id="editor">
      <label class="field">${textKey('name')}<input name="name" maxlength="80" required value="${esc(draft.name)}"></label>
      <div>${draft.items.map((entry, index) => {
        const input = (field, label, low, high) =>
          `<label class="field">${textKey(label)}<input type="number" step="1" min="${low}" max="${high}" required value="${entry[field]}"
            data-item="${index}" data-field="${field}"></label>`;
        return `<div class="editor-row">
          <div class="list-row"><strong>${esc(nameOf(entry.id))}</strong>${video(exerciseById.get(entry.id))}</div>
          <div class="fields">
            ${input('sets','sets',1,12)}${input('amount',entry.unit,1,entry.unit === 'seconds' ? 3600 : 999)}
            <label class="field">${textKey('unit')}<select data-item="${index}" data-field="unit">
              ${['reps','seconds'].map(unit => `<option value="${unit}" ${unit === entry.unit ? 'selected' : ''}>${textKey(unit)}</option>`).join('')}</select></label>
            <label class="field">${textKey('side')}<input type="checkbox" data-item="${index}" data-field="side" ${entry.side ? 'checked' : ''}></label>
          </div>
          <div class="actions">
            <button type="button" class="plain-btn" data-action="move-up" data-value="${index}"
              aria-label="${textKey('up')} · ${esc(nameOf(entry.id))}" ${index ? '' : 'disabled'}>↑</button>
            <button type="button" class="plain-btn" data-action="move-down" data-value="${index}"
              aria-label="${textKey('down')} · ${esc(nameOf(entry.id))}" ${index < draft.items.length - 1 ? '' : 'disabled'}>↓</button>
            ${action('remove','remove-exercise',index,'plain-btn')}
          </div></div>`;
      }).join('')}</div>
      <div class="fields">
        ${action('addExercise','pick','','btn secondary')}
        <button type="submit" class="btn">${textKey('save')}</button>
      </div>
    </form>`);
  if (focusAction) dialog.querySelector(focusAction)?.focus();
}

async function begin(routine) {
  if (state.active) return go('workout');
  if (routine && await commit(next => startSession(next, routine))) go('workout');
}

async function finish() {
  if (!await commit(next => finishSession(next))) return;
  if (dialog.open) dialog.close();
  go('progress');
  notify('finishSaved');
}

const actions = {
  profile: () => openDialog('profile','greetingName', `
    <form id="profile">
      <label class="field">${textKey('firstName')}<input name="name" maxlength="35" autocomplete="given-name" value="${esc(greetingName)}" autofocus></label>
      <div class="fields"><button type="submit" class="btn">${textKey('savePreference')}</button></div>
    </form>`),
  catalog: () => openCatalog(),
  create: createWizard,
  close: () => dialog.close(),
  pick: () => openCatalog(true),
  'back-editor': () => showEditor('[data-action="pick"]'),
  'start-day': day => begin(routineForDay(state, Number(day))),
  'start-saved': id => begin(state.routines.find(routine => routine.id === id)),
  'edit-day': day => startEditor(routineForDay(state, Number(day)), Number(day)),
  'edit-saved': id => {
    const routine = state.routines.find(item => item.id === id);
    if (routine) startEditor(routine);
  },
  'restore-day': async day => {
    if (await commit(next => delete next.overrides[day])) {
      render(false, Number(day));
      notify('restored');
    }
  },
  'add-exercise': id => {
    const exercise = exerciseById.get(Number(id));
    if (!exercise) return;
    const timed = exercise.block === 2 || [156,158,160,161,163,309].includes(exercise.id);
    draft.items.push({ id:exercise.id, sets:2, amount:timed ? 30 : 12, unit:timed ? 'seconds' : 'reps', side:[161,163].includes(exercise.id) });
    showEditor('[data-action="pick"]');
  },
  'remove-exercise': index => {
    draft.items.splice(Number(index), 1);
    showEditor(`[data-action="remove-exercise"][data-value="${index}"],[data-action="pick"]`);
  },
  'move-up': index => moveItem(Number(index), -1),
  'move-down': index => moveItem(Number(index), 1),
  exercise: async index => {
    if (await commit(next => {
      if (!next.active?.items[index]) return false;
      next.active.index = Number(index);
      return true;
    })) render(true);
  },
  'skip-rest': async () => {
    if (await commit(next => {
      if (!next.active) return false;
      next.active.deadline = 0;
      return true;
    })) render();
  },
  'add-rest': async () => {
    if (await commit(next => {
      if (!next.active?.deadline) return false;
      next.active.deadline = Math.max(Date.now(), next.active.deadline) + 30_000;
      return true;
    })) paintClock();
  },
  leave: () => openDialog('leave','leave', `<p class="muted">${textKey('partialNote')}</p><div class="fields">
    ${action('back','close','','btn secondary')}${action('finishPartial','finish','','btn')}</div>`),
  finish,
};

function moveItem(index, direction) {
  const next = index + direction;
  if (next < 0 || next >= draft.items.length) return;
  [draft.items[index], draft.items[next]] = [draft.items[next], draft.items[index]];
  showEditor(`[data-action="move-${direction < 0 ? 'up' : 'down'}"][data-value="${next}"]:enabled`);
}

document.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (button && own(actions, button.dataset.action)) actions[button.dataset.action](button.dataset.value);
});

document.addEventListener('input', ({ target }) => {
  if (target.dataset.filter) {
    filter[target.dataset.filter] = target.value;
    catalogResults();
  }
  if (target.form?.id !== 'editor') return;
  if (target.name === 'name') draft.name = target.value;
  const { field, item } = target.dataset;
  if (field) {
    draft.items[item][field] = target.type === 'checkbox' ? target.checked :
      target.type === 'number' ? target.valueAsNumber : target.value;
    if (field === 'unit') {
      const amount = target.form.querySelector(`[data-item="${item}"][data-field="amount"]`);
      amount.max = target.value === 'seconds' ? 3600 : 999;
      amount.parentNode.firstChild.textContent = t(target.value);
    }
  }
});

document.addEventListener('submit', async event => {
  const form = event.target;
  const data = new FormData(form);
  event.preventDefault();
  if (form.id === 'profile') {
    try {
      const value = String(data.get('name') ?? '').trim().slice(0,35);
      if (value) localStorage.setItem(greetingKey, value);
      else localStorage.removeItem(greetingKey);
      greetingName = value;
      dialog.close();
      render();
      $('.greeting')?.focus();
    } catch { notify('storageError'); }
    return;
  }
  if (form.id === 'wizard') {
    const focus = data.get('focus');
    const duration = Number(data.get('duration'));
    return startEditor({ title:focus, duration, items:generateRoutine(focus,duration,state.rest) });
  }
  if (form.id === 'editor') {
    const trimmed = draft.name.trim();
    if (!trimmed) return form.elements.name.focus();
    if (!draft.items.length) return notify('mustAdd');
    const { day, name, ...routine } = draft;
    if (trimmed !== heading(routine)) {
      routine.title = trimmed;
      routine.custom = true;
    }
    const saved = await commit(next => {
      if (day !== null) next.overrides[day] = routine;
      else {
        routine.id ??= crypto.randomUUID();
        const index = next.routines.findIndex(item => item.id === routine.id);
        if (index >= 0) next.routines[index] = routine;
        else next.routines.push(routine);
      }
      return true;
    });
    if (saved) {
      dialog.close();
      if (route() === 'routine') render(false, day ?? dayIndex());
      else go('routine');
      notify('saved');
    }
  }
  if (form.id === 'series') {
    const input = { amount:Number(data.get('amount')), weight:data.get('weight') ? Number(data.get('weight')) : null };
    const index = Number(form.dataset.index);
    let isRecord = false;
    if (await commit(next => {
      if (input.weight > 0) {
        const id = next.active?.items[index]?.id;
        let best = 0;
        for (const session of [next.active, ...next.history]) {
          for (const entry of session?.items ?? []) {
            if (entry.id === id) for (const log of entry.logs) best = Math.max(best, log.weight ?? 0);
          }
        }
        isRecord = best > 0 && input.weight > best;
      }
      return recordSet(next, index, input);
    })) {
      render();
      const focus = $('#current-exercise') ?? $('[data-action="finish"]');
      focus?.focus({ preventScroll:true });
      notify(isRecord ? 'personalBest' : 'logged');
    }
  }
});

document.addEventListener('change', async ({ target }) => {
  if (target === language) {
    if (languages.includes(target.value)) await commit(next => { next.lang = target.value; return true; });
    render();
  }
  if (target.id === 'rest-setting') {
    const seconds = Number(target.value);
    if (restChoices.includes(seconds)) await commit(next => { next.rest = seconds; return true; });
    target.value = state.rest;
  }
});

dialog.addEventListener('close', () => {
  if (returnFocus?.isConnected) returnFocus.focus();
  draft = null;
});
window.addEventListener('hashchange', () => {
  if (dialog.open) dialog.close();
  render(true);
});
window.addEventListener('storage', event => {
  if (event.key !== key) return;
  try {
    const latest = readState();
    if (!latest || latest.revision === state.revision) return;
    if (dialog.open) dialog.close();
    state = latest;
    render();
    notify('storageConflict');
  } catch {
    notify('storageError');
  }
});
window.addEventListener('pageshow', paintClock);
document.addEventListener('visibilitychange', paintClock);
setInterval(paintClock, 250);
render();
if (storageIssue) notify('storageError');
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  navigator.serviceWorker.register('./sw.js', { updateViaCache:'none' }).catch(error => console.warn('VFIT NOIR offline cache:', error));
}
