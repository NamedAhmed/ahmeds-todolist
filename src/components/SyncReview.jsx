import { useState } from 'react';
import { chooseVersion, pendingConflicts, useStore } from '../store.js';
import { noteMd } from '../notes.js';
import { flushNoteSaves } from '../noteSave.js';
import { ruleText } from '../lib.js';
import { Modal } from './Modals.jsx';

function Version({ label, table, item, onChoose }) {
  const deleted = !item || item._deleted;
  return (
    <section className="sync-version">
      <h3>{label}</h3>
      {deleted ? <p>Deleted permanently</p> : (
        <>
          <strong>{item.title || item.name || 'Untitled'}</strong>
          {item.trashed && <p>In Recently Deleted</p>}
          {table === 'notes' && <pre>{noteMd(item) || '(empty)'}</pre>}
          {table === 'tasks' && <p>{item.done ? 'Done' : 'Open'} · {item.due || 'No date'} {item.due_time} {item.note}</p>}
          {item.rule && <p>{ruleText(item.rule)} {item.time}</p>}
          {table === 'dailies' && <p>{item.archived ? 'Archived' : 'Active'} · {item.color}</p>}
        </>
      )}
      <button className="btn-ghost" onClick={onChoose}>Use {label.toLowerCase()}</button>
    </section>
  );
}

export default function SyncReview() {
  const conflicts = pendingConflicts(useStore());
  const [open, setOpen] = useState(false);
  if (!conflicts.length) return null;
  const { t, item } = conflicts[0];
  const row = item._conflict;
  function choose(choice) {
    flushNoteSaves();
    if (chooseVersion(t, item, choice) && conflicts.length === 1) setOpen(false);
  }
  return (
    <>
      <button className="btn-add sync-review" onClick={() => { flushNoteSaves(); setOpen(true); }}>
        Review sync changes ({conflicts.length})
      </button>
      {open && (
        <Modal title="Sync changes" onClose={() => setOpen(false)}>
          <p className="hint">Two devices changed this {t.slice(0, -1)}. Sync for this item is paused until you choose a version.</p>
          <Version label="This device" table={t} item={item} onChoose={() => choose('local')} />
          <Version label="Other device" table={t} item={row.deleted ? null : row.data} onChoose={() => choose('server')} />
          {['tasks', 'notes'].includes(t) && !row.deleted && !item._deleted && (
            <button className="btn-add" onClick={() => choose('both')}>Keep both</button>
          )}
        </Modal>
      )}
    </>
  );
}
