import { beforeEach, describe, expect, it } from 'vitest';
import { all, applyRemote, commit, getState, resetAll, undo } from './store.js';
import { duplicateTask, rescheduleTasks } from './taskActions.js';
import { subtasksOf } from './lib.js';

describe('task actions', () => {
  beforeEach(() => {
    resetAll();
    applyRemote([
      { id: 'p', tbl: 'tasks', updated_at: 'old', data: { kind: 'project', title: 'Submit', note: 'Details', done: true, done_at: 123, due: '2026-12-12', due_time: '09:30' } },
      { id: 's', tbl: 'tasks', data: { title: 'Print', parent: 'p', done: true, done_at: 123 } },
      { id: 'z', tbl: 'tasks', data: { title: 'Old', parent: 'p', trashed: 1 } },
    ]);
    commit('add', [{ t: 'tasks', id: 'a', patch: { kind: 'task', title: 'A', due: null } }]);
  });

  it('duplicates a project with fresh IDs and unchecked steps as one undo action', () => {
    const id = duplicateTask('p');
    const copy = getState().tasks[id];
    expect(copy).toMatchObject({ title: 'Submit (copy)', kind: 'project', note: 'Details', done: false, due_time: '09:30' });
    expect(copy._base).toBeUndefined();
    expect(copy.done_at).toBeUndefined();
    const steps = subtasksOf(getState(), id);
    expect(steps).toMatchObject([{ title: 'Print', done: false }]);
    expect(steps[0].id).not.toBe('s');
    expect(getState().tasks.s.done).toBe(true);
    undo();
    expect(all(getState(), 'tasks')).toHaveLength(3);
  });

  it('duplicates ordinary tasks and ignores deleted steps', () => {
    const id = duplicateTask('a');
    expect(getState().tasks[id].title).toBe('A (copy)');
    expect(duplicateTask('z')).toBeUndefined();
  });

  it('moves selected tasks together, preserving times unless the date is cleared', () => {
    const ids = new Set(['a', 'p', 's', 'missing']);
    expect(rescheduleTasks(ids, '2026-12-20')).toBe(2);
    expect(getState().tasks.p.due_time).toBe('09:30');
    expect(getState().tasks.s.due).toBeUndefined();
    expect(rescheduleTasks(ids, '2026-12-20')).toBe(0);
    expect(rescheduleTasks(ids, null)).toBe(2);
    expect(getState().tasks.p.due_time).toBeNull();
    undo();
    expect(getState().tasks.p.due_time).toBe('09:30');
    undo();
    expect(getState().tasks.a.due).toBeNull();
    expect(getState().tasks.p.due).toBe('2026-12-12');
  });
});
