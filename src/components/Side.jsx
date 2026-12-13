// Side.jsx = the Notes column on the right.
//   <Notes>      the whole column: a list of notes you can drag into any order, plus the editor for the selected one.
//   <NoteItem>   one note in the list.
//   <Editor>     the title and the block editor (BlockEditor.jsx) for one note.
//
// A note is saved as { title, blocks, body, position, edited_at }:
//   blocks    the content (headings, lists, to-dos...), see BlockEditor.jsx
//   body      the same content as plain text, kept so older copies of the app can still show it
//   position  where the note is in the list (you drag notes to change it)

import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { DndContext, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { all, commit, getState, uid, useStore } from '../store.js';
import { useAppearance } from '../appearance.js';
import { noteMd, noteSavePatch } from '../notes.js';
import { flushNoteSaves, pendingText, queueNoteSave } from '../noteSave.js';
import { quip, shortDate, ymd } from '../lib.js';
import { sass, toast } from './Fire.jsx';
import { newBlock } from './BlockEditor.jsx';
import { BlocksEditor, MarkdownEditor } from './NoteEditors.jsx';

// The Rich editor library is big: it is only downloaded when a note is opened in Rich.
const RichEditor = lazy(() => import('./RichEditor.jsx'));
import { Modal } from './Modals.jsx';
import DragLayer from './DragLayer.jsx';
import Icon from './Icons.jsx';


// ======================================================================
// EDITOR: the title + the text of ONE note
// ======================================================================
// The text is edited by whichever editor Settings > General > Notes editor says (NoteEditors.jsx). Saving goes through
// noteSave.js, which keeps what is waiting outside this component so leaving the note, switching editor or closing the
// page can never lose it.
function Editor({ note }) {
  const { noteEditor } = useAppearance();

  // What is currently in the editor (an unsaved change from a moment ago wins over what is stored).
  const waiting = pendingText(note.id);
  const [title, setTitle] = useState(waiting?.title ?? note.title ?? '');
  const md = waiting?.md ?? noteMd(note);
  const currentText = useRef(md);
  const [saved, setSaved] = useState('');
  const [history, setHistory] = useState(false);
  const [revision, setRevision] = useState(0); // bumped to open the editor again on restored text
  const blockArea = useRef(null);
  const savedLabel = useRef();

  useEffect(() => () => {
    clearTimeout(savedLabel.current);
    flushNoteSaves();
  }, []);

  // Undo, History and remote changes can replace the open document. Only reset the
  // editor for external edits, never for the user's own autosave (it moves the caret).
  useEffect(() => {
    setTitle(waiting?.title ?? note.title ?? '');
    if (md !== currentText.current) {
      currentText.current = md;
      setRevision(n => n + 1);
    }
  }, [md, note.title, waiting]);

  function queue(change) {
    setSaved('Saving…');
    queueNoteSave(note.id, change);
    clearTimeout(savedLabel.current);
    savedLabel.current = setTimeout(() => setSaved('Saved'), 600);
  }

  function onMd(text) {
    currentText.current = text;
    queue({ md: text });
  }

  function onTitleChange(event) {
    setTitle(event.target.value);
    queue({ title: event.target.value });
  }

  // Enter in the title jumps into the text.
  function onTitleKeyDown(event) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    blockArea.current?.querySelector('.block-text, .rich, textarea')?.focus();
  }

  // A note stays recoverable in Recently Deleted for 30 days.
  function trashNote() {
    flushNoteSaves();
    commit('note trashed', [{ t: 'notes', id: note.id, patch: { trashed: Date.now() } }]);
    toast(quip('noteDeleted', title), { undoable: true });
  }

  // Bring back an earlier copy. The text as it is now is kept in the history first.
  function restoreVersion(version) {
    flushNoteSaves();
    const latest = getState().notes[note.id];
    const now = Date.now();
    const patch = noteSavePatch(latest, version.md, now);
    patch.versions = [{ at: now, md: noteMd(latest) }, ...(latest.versions || []).filter((v) => v !== version)].slice(0, 10);
    commit('note restored', [{ t: 'notes', id: note.id, patch }]);
    setHistory(false);
  }

  const Body = { rich: RichEditor, blocks: BlocksEditor, markdown: MarkdownEditor }[noteEditor] ?? BlocksEditor;

  return (
    <motion.div className="note-editor" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.1 }}>
      <input
        id="note-title"
        type="text"
        placeholder="Untitled"
        aria-label="Note title"
        value={title}
        onChange={onTitleChange}
        onKeyDown={onTitleKeyDown}
      />
      <div className="note-scroll" ref={blockArea}>
        <Suspense fallback={<p className="hint">Loading…</p>}>
          <Body key={revision} md={md} onMd={onMd} />
        </Suspense>
      </div>
      <footer className="note-foot">
        <span role="status" className="mono">{saved}</span>
        {(note.versions?.length ?? 0) > 0 && (
          <button className="btn-ghost" type="button" onClick={() => setHistory(true)} title="Earlier versions of this note">
            History
          </button>
        )}
        <button className="btn-ghost danger" type="button" onClick={trashNote} aria-label="Move note to Recently Deleted" title="Move note to Recently Deleted">
          <Icon name="trash" size={16} />
        </button>
      </footer>

      <AnimatePresence>
        {history && (
          <Modal title="History" onClose={() => setHistory(false)}>
            <p className="hint">Earlier copies of this note, saved as you wrote. Restoring one keeps the current text in the history, so nothing is lost.</p>
            <ul className="plain-list">
              {(note.versions || []).map((version) => (
                <li key={version.at}>
                  <span className="mono">{new Date(version.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span>
                  <span className="grow">{version.md.replace(/\s+/g, ' ').slice(0, 80) || '(empty)'}</span>
                  <button className="btn-ghost" type="button" onClick={() => restoreVersion(version)}>
                    Restore
                  </button>
                </li>
              ))}
            </ul>
          </Modal>
        )}
      </AnimatePresence>
    </motion.div>
  );
}


// ======================================================================
// ONE NOTE IN THE LIST (drag it to move it)
// ======================================================================
function NoteItem({ note, active, picked, onPick, onKey, selecting }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: note.id, disabled: selecting });

  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} className={isDragging ? 'dragging' : undefined}>
      <button
        type="button"
        className={'note-item' + (active && !selecting ? ' active' : '') + (picked ? ' selected' : '')}
        onClick={onPick}
        {...attributes}
        {...listeners}
        aria-disabled={undefined}
        aria-pressed={selecting ? picked : active}
        title={note.title || 'Untitled'}
        onKeyDownCapture={event => onKey(event, note.id)}
      >
        {selecting && <span className="note-check" aria-hidden="true">{picked && <Icon name="check" size={14} />}</span>}
        <span className="t">{note.title || 'Untitled'}</span>
        <span className="d">{note.edited_at ? shortDate(ymd(new Date(note.edited_at))) : ''}</span>
      </button>
    </li>
  );
}

// The notes in the order you put them in. Notes you haven't moved yet are ordered newest first, after the moved ones.
function orderNotes(notes) {
  return [...notes].sort((a, b) => {
    const first = a.position ?? Infinity;
    const second = b.position ?? Infinity;
    if (first !== second) return first < second ? -1 : 1;
    return (b.edited_at || 0) - (a.edited_at || 0);
  });
}


// ======================================================================
// NOTES: the whole column
// ======================================================================
// Props: onSearch (opens the search window, Ctrl+K).
export function Notes({ onSearch }) {
  const state = useStore(); // all the app's data
  const { noteEditor } = useAppearance(); // switching editor opens the note again, so the new editor starts from the text as it is now
  const notes = orderNotes(all(state, 'notes'));

  // Which note is selected. If none is chosen yet, we show the first one.
  const [activeId, setActiveId] = useState(null);
  const active = notes.find((note) => note.id === activeId) ?? notes[0];
  const [dragId, setDragId] = useState(null); // the note being dragged, or null

  // Selecting several notes: Ctrl/Cmd+click, then click more. Delete removes them all.
  const [picked, setPicked] = useState(() => new Set());
  const [selectMode, setSelectMode] = useState(false);
  const selecting = selectMode || picked.size > 0;
  function clearPicked() {
    setPicked(new Set());
    setSelectMode(false);
  }
  useEffect(() => {
    if (!selecting) document.querySelector('.note-item.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active?.id, selecting]);
  function pick(event, id) {
    if (!(selecting || event.ctrlKey || event.metaKey)) return setActiveId(id);
    setPicked((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function trashPicked(ids = picked) {
    const targets = notes.filter(note => ids.has(note.id));
    if (!targets.length) return;
    flushNoteSaves();
    const trashed = Date.now();
    commit('notes trashed', targets.map(({ id }) => ({ t: 'notes', id, patch: { trashed } })));
    toast(targets.length === 1 ? quip('noteDeleted', getState().notes[targets[0].id].title)
      : `${targets.length} notes moved to Recently Deleted.`, { undoable: true });
    clearPicked();
  }
  function listKey(event, id) {
    if (event.key === 'Escape' && !dragId) clearPicked();
    if (event.key !== 'Delete' || (selecting && !picked.size) || dragId || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    const index = notes.findIndex(note => note.id === id);
    trashPicked(picked.size ? picked : new Set([id]));
    requestAnimationFrame(() => {
      const remaining = document.querySelectorAll('.note-item');
      (remaining[Math.min(index, remaining.length - 1)] ?? document.querySelector('[aria-label="New note"]'))?.focus();
    });
  }

  // A note picked in the search (see App.jsx).
  useEffect(() => {
    function open(event) {
      clearPicked();
      setActiveId(event.detail);
    }
    window.addEventListener('todolist:open-note', open);
    return () => window.removeEventListener('todolist:open-note', open);
  }, []);
  const dragged = notes.find((note) => note.id === dragId);

  // A short swipe scrolls the note strip. Hold to reorder on touch screens.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  // Dropped in a new place: give every note its new position number (0, 1, 2...) and save the ones that changed.
  function onDragEnd({ active: moving, over }) {
    setDragId(null);
    if (!over || moving.id === over.id) return;
    const from = notes.findIndex((note) => note.id === moving.id);
    const to = notes.findIndex((note) => note.id === over.id);
    if (from < 0 || to < 0) return;
    const moved = arrayMove(notes, from, to);

    const changes = [];
    moved.forEach((note, index) => {
      if (note.position !== index) changes.push({ t: 'notes', id: note.id, patch: { position: index } });
    });
    commit('notes reordered', changes);
    sass('reordered', [], { chance: 0.2 });
  }

  // The "+ New" button: make an empty note at the top of the list and select it.
  function addNote() {
    const id = uid();
    const top = Math.min(0, ...notes.map((note) => note.position ?? 0)) - 1;
    commit('note added', [
      { t: 'notes', id, patch: { title: '', md: '', md_at: Date.now(), body: '', blocks: [newBlock()], position: top, edited_at: Date.now() } },
    ]);
    clearPicked();
    setActiveId(id);
    requestAnimationFrame(() => document.getElementById('note-title')?.focus());
    sass('noteAdded', [], { chance: 0.5 }); // a rude comment, half the time
  }

  return (
    <div className="pane pane-notes">
      <header className="col-head">
        <h2>Notes</h2>
        <span className="head-actions">
          {notes.length > 0 && <button className="btn-ghost select-toggle" type="button" aria-pressed={selecting}
            onClick={() => selecting ? clearPicked() : setSelectMode(true)}>{selecting ? 'Cancel' : 'Select'}</button>}
          <button className="btn-ghost" type="button" onClick={onSearch} aria-label="Search (Ctrl+K)" title="Search (Ctrl+K)">
            <Icon name="search" size={16} />
          </button>
          <button className="btn-ghost" type="button" onClick={addNote} aria-label="New note" title="New note">
            <Icon name="plus" size={16} />
          </button>
        </span>
      </header>

      <div className={'notes' + (selecting ? ' selecting' : '')}>
        {/* The list of notes on the left of the column */}
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={({ active: moving }) => setDragId(moving.id)}
          onDragCancel={() => setDragId(null)}
          onDragEnd={onDragEnd}
        >
          <div className="note-side">
          <SortableContext items={notes.map((note) => note.id)} strategy={rectSortingStrategy}>
            <ul className="note-list">
              {notes.map((note) => (
                <NoteItem key={note.id} note={note} selecting={selecting} onKey={listKey} active={note.id === active?.id} picked={picked.has(note.id)} onPick={(event) => pick(event, note.id)} />
              ))}
            </ul>
          </SortableContext>

          {selecting && (
            <div className="bulk-bar" role="toolbar" aria-label="Selected notes">
              <span className="mono bulk-count" aria-live="polite">{picked.size} <span>selected</span></span>
              <button className="btn-ghost danger" type="button" disabled={!picked.size} onClick={() => trashPicked()}>
                <Icon name="trash" size={15} /> Delete
              </button>
            </div>
          )}
          </div>
          <DragLayer>
            {dragged && (
              <div className="drag-card note-card">
                <Icon name="note" size={16} />
                <span className="drag-title">{dragged.title || 'Untitled'}</span>
              </div>
            )}
          </DragLayer>
        </DndContext>

        {/* The editor for the selected note. With no notes the column stays clear: the + button says what to do. */}
        {active && <Editor key={active.id + ':' + noteEditor} note={active} />}
      </div>
    </div>
  );
}
