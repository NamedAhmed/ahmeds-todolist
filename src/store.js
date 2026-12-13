// store.js = the ONE place where all your data (tasks, dailies, notes...) lives.
//
// How it works, in plain words:
//   - "state" is one big object holding everything.
//   - To change anything you call commit(). Nothing else is allowed to change the state.
//   - commit() also remembers how to undo the change, saves to your browser,
//     and marks the changed items as "_dirty" so sync.js knows to upload them.
//   - Components call useStore() and re-draw automatically when the state changes.

import { useSyncExternalStore } from 'react';


// ======================================================================
// SETUP
// ======================================================================

// The kinds of data we keep. Each one is a "table": an object of items, keyed by id.
// state looks like: { tasks: { "id1": {...}, "id2": {...} }, dailies: {...}, notes: {...} ... }
export const TABLES = ['tasks', 'dailies', 'completions', 'reminders', 'notes', 'settings'];

// The name we save under in the browser's localStorage.
const KEY = 'todolist:v2';

// A fresh state with every table empty.
function empty() {
  const result = {};
  for (const table of TABLES) {
    result[table] = {};
  }
  return result;
}

// Read the saved data from the browser when the app starts.
function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (saved) return { ...empty(), ...saved };
  } catch {
    // The save was corrupt. Ignore it and start clean.
  }
  // Nothing saved yet: check for data from the very first version of the app.
  return migrateV1(empty());
}

// Bring over tasks and notes made in the first version of the app (stored under 'todolist:v1').
function migrateV1(state) {
  try {
    const old = JSON.parse(localStorage.getItem('todolist:v1'));
    if (!old) return state;

    const oldTasks = old.tasks || [];
    oldTasks.forEach((task, index) => {
      state.tasks[task.id] = {
        id: task.id,
        title: task.title,
        due: task.due,
        done: !!task.done,
        progress: 0,
        kind: 'task',
        position: index,
        created_at: task.createdAt,
        _dirty: true,
      };
    });

    const oldNotes = old.notes || [];
    oldNotes.forEach((note) => {
      state.notes[note.id] = {
        id: note.id,
        title: note.title,
        body: note.body,
        edited_at: note.updatedAt,
        _dirty: true,
      };
    });
  } catch {
    // Nothing to bring over.
  }
  return state;
}

// ---- the live variables ----
let state = load();             // all the data
const listeners = new Set();    // functions to call whenever the state changes (React components)
const undoStack = [];           // past changes, so Ctrl+Z works
const redoStack = [];           // undone changes, so Ctrl+Shift+Z works


// ======================================================================
// READING THE DATA
// ======================================================================

export function getState() {
  return state;
}

// Lets a component say "tell me when the state changes". Returns a function to stop listening.
export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// What components use: gives back the current state and re-draws when it changes.
export function useStore() {
  return useSyncExternalStore(subscribe, getState);
}

// Make a new random unique id for a new item.
export function uid() {
  return crypto.randomUUID();
}

// Active items in a table. Recoverable items stay in the store, but don't appear in the app's normal lists.
export function all(currentState, table) {
  return allIncludingTrashed(currentState, table).filter((item) => !item.trashed);
}

// All records that haven't been permanently deleted, including Recently Deleted items.
export function allIncludingTrashed(currentState, table) {
  return Object.values(currentState[table]).filter((item) => !item._deleted);
}

export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

function trashedTimestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return null;
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return numeric;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

const MINUTE_MS = 60000;

function timestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return null;
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return numeric;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function missingTaskDates(currentState) {
  const tasks = all(currentState, 'tasks');
  const used = new Set(
    tasks.map((task) => timestamp(task.created) ?? timestamp(task.created_at)).filter((value) => value !== null)
  );
  const mainTasks = tasks.filter((task) => !task.parent).sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const patches = [];
  const missing = [];

  for (const task of mainTasks) {
    if (timestamp(task.created) !== null) continue;
    const legacyCreated = timestamp(task.created_at);
    if (legacyCreated !== null) patches.push({ id: task.id, created: legacyCreated });
    else missing.push(task);
  }

  let created = new Date(2000, 0, 1).getTime();
  for (let index = missing.length - 1; index >= 0; index--) {
    while (used.has(created)) created += MINUTE_MS;
    patches.push({ id: missing[index].id, created });
    used.add(created);
    created += MINUTE_MS;
  }

  return patches;
}

// Fill legacy tasks' missing dates without putting this one-time migration on the undo stack.
export function ensureTaskCreatedDates() {
  const patches = missingTaskDates(state);
  if (!patches.length) return;
  apply(patches.map(({ id, created }) => ({ t: 'tasks', id, patch: { created } })));
  emit();
}


// ======================================================================
// CHANGING THE DATA
// ======================================================================

// Tell everyone the state changed, and save to the browser shortly after.
// We wait 400ms so lots of quick changes only cause one save (writing everything is the slow part on an old phone), and
// anything still waiting is written the moment the page is hidden or closed, so the wait never costs a change.
let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch (error) {
    console.warn('Could not save locally', error);
  }
}
function emit() {
  listeners.forEach((listener) => listener());
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 400);
}
export function flushStore() {
  if (saveTimer != null) save();
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushStore);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flushStore());
}

// Apply a list of changes to the state, and return the list of changes that would reverse them.
// A change is one of:
//   { t: tableName, id, patch: {...} }   add/update only these fields (creates the item if missing)
//   { t: tableName, id, set: {...} }     replace the whole item
//   { t: tableName, id, set: null }      delete the item
function apply(changes) {
  const inverse = [];
  const next = { ...state }; // copy, so we never edit the old state directly

  for (const change of changes) {
    const previous = next[change.t][change.id];
    const previousExists = previous && !previous._deleted;

    // Remember how to put things back. (unshift = add to the front, so undo runs in reverse order)
    inverse.unshift({
      t: change.t,
      id: change.id,
      set: previousExists ? previous : null,
    });

    // Work out the new version of the item.
    let item;
    if ('set' in change) {
      if (change.set) item = { ...change.set };
      else item = { id: change.id, _deleted: true }; // deleting keeps a marker so sync can tell the server
    } else {
      const base = previousExists ? previous : { id: change.id };
      item = { ...base, ...change.patch };
    }

    // Undo and subsequent edits must not bypass a pending sync decision.
    if (previous?._conflict) item._conflict = previous._conflict;
    else delete item._conflict;
    item._dirty = true; // "this needs uploading"
    // _base = the server's stamp on the version this edit started from (see sync.js). It always comes from what is stored
    // now, never from the change: an undo puts back an old copy of the item, but the server has moved on since.
    if (previous?._base) item._base = previous._base;
    else delete item._base;
    next[change.t] = { ...next[change.t], [change.id]: item };
  }

  state = next;
  return inverse;
}

// THE way to change data. `label` is the name shown in the undo message.
export function commit(label, changes) {
  if (changes.length === 0) return;

  undoStack.push({ label, changes: apply(changes) });
  if (undoStack.length > 200) undoStack.shift(); // only remember the last 200 actions
  redoStack.length = 0;                          // a new change wipes the redo list
  emit();
}

// Apply changes without creating an Undo that could bring expired items back.
export function deletePermanently(changes) {
  if (!changes.length) return;

  forgetHistory(changes);
  apply(changes);
  emit();
}

function forgetHistory(changes) {
  const keys = new Set(changes.map(({ t, id }) => `${t}:${id}`));
  for (const stack of [undoStack, redoStack]) {
    for (const action of stack) {
      action.changes = action.changes.filter(({ t, id }) => !keys.has(`${t}:${id}`));
    }
    const remaining = stack.filter((action) => action.changes.length > 0);
    stack.length = 0;
    stack.push(...remaining);
  }
}

// Expire recoverable items after 30 days. Daily records and completions remain as history.
// Expiry is permanent and is synced like any other change.
export function purgeExpiredTrash(now = Date.now()) {
  const expired = [];
  for (const table of ['tasks', 'dailies', 'reminders', 'notes']) {
    for (const item of allIncludingTrashed(state, table)) {
      const removedAt = trashedTimestamp(item.trashed);
      if (!item._conflict && removedAt !== null && removedAt <= now - TRASH_RETENTION_MS) expired.push({ t: table, id: item.id, removedAt });
    }
  }
  if (!expired.length) return 0;

  const expiredReminders = new Set(expired.filter(({ t }) => t === 'reminders').map(({ id }) => id));
  const changes = expired.map(({ t, id, removedAt }) => {
    if (t !== 'dailies') return { t, id, set: null };
    const daily = state.dailies[id];
    return {
      t,
      id,
      patch: { trashed: null, archived: daily.archived || dateForTimestamp(removedAt) },
    };
  });
  for (const completion of allIncludingTrashed(state, 'completions')) {
    if (expiredReminders.has(completion.ref)) changes.push({ t: 'completions', id: completion.id, set: null });
  }
  deletePermanently(changes);
  return expired.length;
}

function dateForTimestamp(timestamp) {
  const date = new Date(timestamp);
  const pad = (part) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Save a preference (theme, wallpaper...) in the `settings` table. Unlike commit(), this is NOT
// added to the undo list, so Ctrl+Z never flips your theme back. It still syncs like everything else.
export function saveSetting(id, patch) {
  apply([{ t: 'settings', id, patch }]);
  emit();
}

// Reverse the last change. Returns its label, or null if there was nothing to undo.
export function latestAction() {
  return undoStack.at(-1);
}

export function undo() {
  const last = undoStack.pop();
  if (!last) return null;

  redoStack.push({ label: last.label, changes: apply(last.changes) });
  emit();
  return last.label;
}

// Re-do the change that was just undone. Returns its label, or null if there was nothing.
export function redo() {
  const last = redoStack.pop();
  if (!last) return null;

  undoStack.push({ label: last.label, changes: apply(last.changes) });
  emit();
  return last.label;
}


// ======================================================================
// USED ONLY BY sync.js (uploading and downloading)
// ======================================================================

// Every item that has changed since the last upload.
export function dirtyRecords() {
  const result = [];
  for (const table of TABLES) {
    for (const item of Object.values(state[table])) {
      if (item._dirty && !item._conflict) result.push({ t: table, rec: item });
    }
  }
  return result;
}

// After a successful upload: remove the _dirty flag, and remember the server's new stamp on each item (_base).
// `stamps` is { 'table:id': updated_at } from the server. If an item was edited again while uploading, it stays dirty so
// it uploads next time, but still gets the new stamp: that next upload starts from this version.
export function markClean(pushed, stamps = {}) {
  const next = { ...state };

  for (const { t, rec } of pushed) {
    const current = next[t][rec.id];
    const stamp = stamps[t + ':' + rec.id];
    if (current !== rec) {
      if (current && stamp) next[t] = { ...next[t], [rec.id]: { ...current, _base: stamp } };
      continue;
    }

    const { _dirty, ...clean } = rec; // copy without the _dirty field
    if (stamp) clean._base = stamp;
    next[t] = { ...next[t], [rec.id]: clean };
  }

  state = next;
  emit();
}

// Rows downloaded from the server. A local change that hasn't uploaded yet wins over the server.
export function applyRemote(rows) {
  const next = { ...state };
  let changed = false;

  for (const row of rows) {
    if (!next[row.tbl]) continue;                  // unknown table, ignore
    const current = next[row.tbl][row.id];
    if (current?._conflict && current._conflict.updated_at !== row.updated_at) {
      next[row.tbl] = { ...next[row.tbl], [row.id]: { ...current, _conflict: row } };
      changed = true;
    }
    if (current?._dirty) continue;   // we have a newer local edit, keep it

    let item;
    if (row.deleted) item = { id: row.id, _deleted: true };
    else item = { ...row.data, id: row.id };
    if (row.updated_at) item._base = row.updated_at; // the server's stamp: the next upload of this item checks it

    next[row.tbl] = { ...next[row.tbl], [row.id]: item };
    changed = true;
  }

  if (changed) {
    for (const { id, created } of missingTaskDates(next)) {
      next.tasks[id] = { ...next.tasks[id], created, _dirty: true };
    }
    state = next;
    emit();
  }
}

// Keep both versions locally until the user decides. In particular, a trashed note
// stays in Recently Deleted. Only the disputed record is held back from uploads.
const REVIEW_TABLES = ['notes', 'tasks', 'reminders', 'dailies'];
export function pendingConflicts(s) {
  return REVIEW_TABLES.flatMap(t => Object.values(s[t]).filter(item => item._conflict).map(item => ({ t, item })));
}

// Postgres JSON may reorder keys. Identical values (including a retried upload
// whose response was lost) need no user decision.
function canonical(data) {
  return JSON.stringify(data, (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
      : value);
}

export function resolveConflicts(conflicts) {
  const next = { ...state };
  let pending = 0;
  for (const { t, id, row } of conflicts) {
    const local = next[t][id];
    if (!local?._dirty) continue;
    const { _base, _dirty, _deleted, _conflict, id: localId, ...fields } = local;
    const same = row.deleted ? _deleted : !_deleted && canonical(fields) === canonical(row.data);
    if (REVIEW_TABLES.includes(t) && !same) {
      next[t] = { ...next[t], [id]: { ...local, _conflict: row } };
      pending++;
    } else {
      // Completion markers have a fixed identity and cannot be duplicated.
      const server = row.deleted ? { _deleted: true } : row.data;
      next[t] = { ...next[t], [id]: { ...server, id, _base: row.updated_at } };
    }
  }
  state = next;
  emit();
  return pending;
}

export function chooseVersion(t, item, choice) {
  const { id, _conflict: row, _base, _dirty, ...local } = item;
  if (!row || state[t][id] !== item || !['local', 'server', 'both'].includes(choice)) return false;
  if (choice === 'both' && (row.deleted || item._deleted || !['notes', 'tasks'].includes(t))) return false;
  const server = row.deleted ? { _deleted: true } : row.data;
  const data = choice === 'local' ? { ...local, _dirty: true } : server;
  const table = { ...state[t], [id]: { ...data, id, _base: row.updated_at } };
  if (choice === 'both') {
    const copyId = uid();
    table[copyId] = { ...local, id: copyId, title: (local.title || 'Untitled') + ' (copy)', _dirty: true };
  }
  state = { ...state, [t]: table };
  // A previous Undo must never silently overwrite the version just chosen.
  forgetHistory([{ t, id }]);
  emit();
  return true;
}

// Mark everything as needing upload (used the first time you sign in).
export function markAllDirty() {
  const next = {};
  for (const table of TABLES) {
    next[table] = {};
    for (const [id, item] of Object.entries(state[table])) {
      next[table][id] = { ...item, _dirty: true };
    }
  }
  state = next;
  emit();
}

// Wipe everything (used when a different account signs in on this browser).
export function resetAll() {
  state = empty();
  undoStack.length = 0;
  redoStack.length = 0;
  emit();
}

// All your data as a nicely formatted JSON text (used by the export button).
export function exportJson() {
  const out = {};
  for (const table of TABLES) {
    out[table] = allIncludingTrashed(state, table).map((item) => {
      const { _dirty, _base, _conflict, ...clean } = item; // leave out the internal fields
      return clean;
    });
  }

  try {
    const savedFilter = localStorage.getItem('todolist:task-filter');
    out.preferences = {
      taskFilter: savedFilter || (localStorage.getItem('todolist:today-only') === '1' ? 'today' : 'all'),
      taskSort: localStorage.getItem('todolist:task-sort') || 'due',
    };
  } catch {
    out.preferences = { taskFilter: 'all', taskSort: 'due' };
  }

  return JSON.stringify(out, null, 2);
}

// Put a backup (the text from exportJson) back into the app. Everything in the file is added, and an item that
// already exists (same id) is replaced by the file's copy; nothing else is touched, so importing never deletes
// anything. It is ONE undo step, and the items are marked for upload like any other change.
// Returns { added, replaced } counts, or throws an Error with a message that can be shown to the user.
export function importJson(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('That file is not a backup: it is not valid JSON.');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('That file is not a backup.');
  if (!TABLES.some((table) => Array.isArray(data[table]))) throw new Error('That file has no tasks, notes or dailies in it.');

  const changes = [];
  let added = 0;
  let replaced = 0;
  for (const table of TABLES) {
    if (!Array.isArray(data[table])) continue;
    for (const item of data[table]) {
      // Only real items: an object with a text id, not already deleted.
      if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id || item._deleted) continue;
      const { _dirty, _base, _conflict, ...clean } = item;
      const existing = state[table][item.id];
      if (existing && !existing._deleted) replaced++;
      else added++;
      changes.push({ t: table, id: item.id, set: clean });
    }
  }
  if (changes.length === 0) throw new Error('That backup is empty.');
  commit('backup imported', changes);

  // The task view (filter and sort) is not data in the tables: it lives in the browser, and applies on the next load.
  try {
    const { taskFilter, taskSort } = data.preferences ?? {};
    if (typeof taskFilter === 'string') localStorage.setItem('todolist:task-filter', taskFilter);
    if (typeof taskSort === 'string') localStorage.setItem('todolist:task-sort', taskSort);
  } catch {
    // storage unavailable: the view just stays as it is
  }
  return { added, replaced };
}


// ======================================================================
// MULTIPLE TABS
// ======================================================================
// If you have the app open in two browser tabs and one saves, the other
// picks up the new data so the two never fight each other.
window.addEventListener('storage', (event) => {
  if (event.key !== KEY || !event.newValue) return;
  try {
    state = { ...empty(), ...JSON.parse(event.newValue) };
    listeners.forEach((listener) => listener());
  } catch {
    // Ignore a broken save.
  }
});
