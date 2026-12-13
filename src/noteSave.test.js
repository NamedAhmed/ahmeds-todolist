import { beforeEach, expect, it } from 'vitest';
import { flushNoteSaves, pendingText, queueNoteSave, saveBeforeLeaving } from './noteSave.js';
import { all, commit, getState, resetAll, undo } from './store.js';

beforeEach(() => {
  resetAll();
  commit('new note', [{ t: 'notes', id: 'n', patch: { title: 'Draft', md: '' } }]);
});

it('keeps the last typed title and body through trash and Undo', () => {
  queueNoteSave('n', { title: 'New title' });
  queueNoteSave('n', { md: 'Still typing' });
  flushNoteSaves();
  commit('note trashed', [{ t: 'notes', id: 'n', patch: { trashed: Date.now() } }]);
  expect(pendingText('n')).toBeUndefined();
  expect(flushNoteSaves()).toBe(false);
  expect(all(getState(), 'notes')).toHaveLength(0);
  expect(undo()).toBe('note trashed');
  expect(getState().notes.n).toMatchObject({ title: 'New title', md: 'Still typing' });
});

it('never resurrects a permanently removed note during autosave', () => {
  queueNoteSave('n', { md: 'pending' });
  commit('delete', [{ t: 'notes', id: 'n', set: null }]);
  expect(flushNoteSaves()).toBe(false);
  expect(getState().notes.n._deleted).toBe(true);
});

it('writes pending edits through both debounces immediately on page hide', () => {
  queueNoteSave('n', { title: 'Closing', md: 'Just typed' });
  saveBeforeLeaving();
  expect(JSON.parse(localStorage.getItem('todolist:v2')).notes.n).toMatchObject({ title: 'Closing', md: 'Just typed' });
});
