import { all, commit, getState, uid } from './store.js';
import { subtasksOf } from './lib.js';

// Copy user content only. Sync stamps, completion, trash and old parent IDs belong to the original.
export function duplicateTask(id) {
  const state = getState();
  const task = state.tasks[id];
  if (!task || task._deleted || task.trashed || task.parent) return;
  const copyId = uid();
  const created = Date.now();
  const position = Math.min(0, ...all(state, 'tasks').filter(t => !t.parent).map(t => t.position ?? 0)) - 1;
  const copy = ({ title, kind, note, due, due_time, position }) => ({
    title, kind, note, due, due_time, position, created, done: false,
  });
  commit('task duplicated', [
    { t: 'tasks', id: copyId, patch: { ...copy(task), title: task.title + ' (copy)', position } },
    ...subtasksOf(state, id).map(step => ({ t: 'tasks', id: uid(), patch: { ...copy(step), parent: copyId } })),
  ]);
  return copyId;
}

export function rescheduleTasks(ids, due) {
  const changes = all(getState(), 'tasks')
    .filter(task => !task.parent && ids.has(task.id) && (task.due !== due || (!due && task.due_time)))
    .map(task => ({ t: 'tasks', id: task.id, patch: due ? { due } : { due: null, due_time: null } }));
  commit('tasks rescheduled', changes);
  return changes.length;
}
