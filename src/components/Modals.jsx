// Modals.jsx = the pop-up windows (a "modal" is a window that appears over the page).
//
//   (Settings is not here: it is a sheet that slides up from the bottom, see Settings.jsx.)
//   Modal           the empty window frame the others use (exported: DatePicker.jsx uses it too) (dark backdrop, Close button, Esc to close)
//   RemindersModal  list and add repeating reminders
//   DailyEditModal  rename a daily and change its colour
//   KeysModal       the keyboard shortcut cheat sheet
//
// App.jsx decides which one is open.

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { all, commit, uid, useStore } from '../store.js';
import { DAILY_COLORS, DOW, MON, addDays, empties, formatTime, occursOn, pendingOccurrence, quip, ruleText, shortDate, toDate } from '../lib.js';
import { sass, toast } from './Fire.jsx';
import Icon from './Icons.jsx';

// A CSS selector that finds everything you can Tab to inside the window.
const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select, textarea, [tabindex]:not([tabindex="-1"])';


// ======================================================================
// THE WINDOW FRAME
// ======================================================================
// Props: title (shown at the top), onClose (function to close it), wide (a bigger window), children (what goes inside).
// The windows that are open, topmost last: Escape closes only the topmost, and while any is open the page behind it is
// `inert` (a screen reader and the Tab key stay inside the window).
const openWindows = [];

export function Modal({ title, onClose, wide, children }) {
  const box = useRef(null); // points at the window's HTML element
  const close = useRef(onClose); // the latest onClose, so the effect below runs once per window, not on every re-draw
  close.current = onClose;

  // Keyboard behaviour for accessibility:
  //  - when it opens, the cursor moves inside it
  //  - Tab stays inside the window (it loops around)
  //  - Escape closes it
  //  - when it closes, the cursor goes back to where it was before
  useEffect(() => {
    const opener = document.activeElement; // what had focus before the window opened
    const me = {};
    openWindows.push(me);
    document.querySelector('.app')?.setAttribute('inert', '');
    document.querySelector('.tabbar')?.setAttribute('inert', '');

    // Focus the first text box if there is one, otherwise the window itself. (Not a time or date box: on a phone
    // focusing one opens the phone's own picker.)
    const firstInput = box.current.querySelector('input:not([type=time]):not([type=date]):not([type=checkbox]), select, textarea');
    const target = window.matchMedia('(max-width: 900px)').matches || title === 'Reminders'
      ? box.current : firstInput ?? box.current;
    target.focus({ preventScroll: true });

    function onKey(event) {
      if (event.key === 'Escape') {
        if (openWindows[openWindows.length - 1] !== me) return; // a window above this one gets the key
        event.preventDefault();
        close.current();
        return;
      }
      if (event.key !== 'Tab' || openWindows.at(-1) !== me) return;

      // Make Tab loop: from the last item back to the first, and Shift+Tab the other way.
      const items = [...box.current.querySelectorAll(FOCUSABLE)].filter(el => el.getClientRects().length);
      const first = items[0];
      const last = items[items.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    window.addEventListener('keydown', onKey);

    // Cleanup when the window closes.
    return () => {
      window.removeEventListener('keydown', onKey);
      openWindows.splice(openWindows.indexOf(me), 1);
      if (!openWindows.length) {
        document.querySelector('.app')?.removeAttribute('inert');
        document.querySelector('.tabbar')?.removeAttribute('inert');
      }
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  // Clicking the dark area OUTSIDE the window closes it.
  function clickBackdrop(event) {
    if (event.target === event.currentTarget) onClose();
  }

  // Rendered into <body>: the page behind is made `inert`, and a window left inside it would be frozen too.
  return createPortal(
    <motion.div
      className="scrim"
      onMouseDown={clickBackdrop}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
    >
      <motion.div
        ref={box}
        tabIndex={-1}
        className={'modal' + (wide ? ' wide' : '')}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        initial={{ opacity: 0, y: 24, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 12, scale: 0.98 }}
        transition={{ type: 'spring', stiffness: 380, damping: 32 }}
      >
        <header className="col-head">
          <h2>{title}</h2>
          <button className="btn-ghost" onClick={onClose}>
            Close
          </button>
        </header>
        {children}
      </motion.div>
    </motion.div>,
    document.body
  );
}


// ======================================================================
// REMINDERS WINDOW
// ======================================================================
export function RemindersModal({ today, onClose }) {
  const s = useStore();

  // Existing reminders in the order they come up: by next date, then time of day, then title.
  const nextDate = new Map(all(s, 'reminders').map((r) => [r.id, pendingOccurrence(s, r, today) || '9999-12-31'])); // worked out once each
  const next = (r) => nextDate.get(r.id);
  const reminders = all(s, 'reminders').sort((a, b) =>
    next(a).localeCompare(next(b)) ||
    (a.time || '99:99').localeCompare(b.time || '99:99') ||
    a.title.localeCompare(b.title));

  const [editing, setEditing] = useState(null);

  function deleteReminder(reminder) {
    commit('reminder deleted', [{ t: 'reminders', id: reminder.id, patch: { trashed: Date.now() } }]);
    toast(quip('reminderDeleted', reminder.title), { undoable: true });
  }

  return (
    <Modal title={editing ? 'Edit reminder' : 'Reminders'} onClose={editing ? () => setEditing(null) : onClose}>
      {!editing && (
        <>
          <ul className="plain-list reminders-list">
            {reminders.map(reminder => (
              <li key={reminder.id}>
                <button className="reminder-edit" aria-label={`Edit ${reminder.title}`} onClick={() => setEditing(reminder)}>
                  <span className="grow">{reminder.title}
                    <small>{ruleText(reminder.rule)}{reminder.time && ' · ' + formatTime(reminder.time)}</small>
                  </span>
                  <Icon name="pencil" size={16} />
                </button>
                <button className="btn-ghost danger" aria-label={`Delete ${reminder.title}`} onClick={() => deleteReminder(reminder)}>
                  <Icon name="trash" size={16} />
                </button>
              </li>
            ))}
          </ul>
          {!reminders.length && <p className="empty small">{empties.reminders}</p>}
        </>
      )}
      <div hidden={!!editing}>
        <ReminderForm today={today} />
      </div>
      {editing && <ReminderForm today={today} editing={editing} onCancel={() => setEditing(null)} />}
    </Modal>
  );
}

function ReminderForm({ today, editing, onCancel }) {
  const state = useStore();
  const original = editing?.rule;
  const [title, setTitle] = useState(editing?.title ?? '');
  const [type, setType] = useState(original?.type ?? 'once');
  const [date, setDate] = useState(original?.date ?? today);
  const [time, setTime] = useState(editing?.time ?? '');
  const [days, setDays] = useState(original?.days ?? [toDate(today).getDay()]);
  const [biweeklyWeek, setBiweeklyWeek] = useState(original?.start ? null : 0);
  const [day, setDay] = useState(original?.day ?? 1);
  const [month, setMonth] = useState(original?.month ?? toDate(today).getMonth());
  const [error, setError] = useState('');
  const form = useRef(null);
  useEffect(() => {
    if (!editing) return;
    const modal = form.current.closest('.modal');
    modal.scrollTop = 0;
    modal.focus({ preventScroll: true });
  }, [editing]);

  const weekly = type === 'weekly' || type === 'biweekly';
  const weekdays = [...days].sort((a, b) => a - b);
  const offset = Math.min(...days.map(d => (d - toDate(today).getDay() + 7) % 7));
  const rule = type === 'once' ? { type, date }
    : weekly ? { type, days: weekdays }
    : type === 'monthly' ? { type, day: Number(day) }
    : { type, month, day: Number(day) };
  if (type === 'biweekly' && days.length) {
    rule.start = biweeklyWeek === null ? original.start : addDays(today, offset + biweeklyWeek * 7);
  }
  const valid = title.trim() && (!weekly || days.length) && (type !== 'once' || date) &&
    (!['monthly', 'yearly'].includes(type) || day);
  const next = [];
  if (type === 'biweekly' && days.length) {
    for (let i = 0; i < 42 && next.length < 3; i++) {
      const candidate = addDays(today, i);
      if (occursOn(rule, candidate)) next.push(shortDate(candidate));
    }
  }

  function save(event) {
    event.preventDefault();
    if (!valid) return;
    const patch = { title: title.trim(), rule, time: time || null };
    if (editing) {
      const current = state.reminders[editing.id];
      if (!current || current.trashed || current._deleted || current.title !== editing.title ||
          current.time !== editing.time || JSON.stringify(current.rule) !== JSON.stringify(original)) {
        setError('This reminder changed elsewhere. Cancel and reopen it to see the latest version.');
        return;
      }
      // A new schedule starts today. Keep the original creation date and all past checks.
      if (Object.keys(rule).some(key => String(rule[key]) !== String(original[key]))) patch.scheduleFrom = today;
      commit('reminder updated', [{ t: 'reminders', id: editing.id, patch }]);
      onCancel();
      toast('Reminder updated', { undoable: true });
    } else {
      commit('reminder added', [{ t: 'reminders', id: uid(), patch: { ...patch, created: today } }]);
      setTitle('');
      sass('reminderAdded', [], { chance: 0.6 });
    }
  }

  // Click a weekday button: add it to the list, or remove it if it was already chosen.
  function toggleWeekday(index) {
    if (days.includes(index)) setDays(days.filter((d) => d !== index));
    else setDays([...days, index]);
  }

  return (
    <form ref={form} className="stack reminder-form" onSubmit={save}>
        <input
          className="field"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Take out the trash…"
          aria-label="Reminder"
        />

        {/* Choose once / weekly / every other week / monthly / yearly */}
        <div className="seg-row" role="group" aria-label="How often">
          {[['once', 'Just once'], ['weekly', 'Weekly'], ['biweekly', 'Biweekly'], ['monthly', 'Monthly'], ['yearly', 'Yearly']].map(([kind, label]) => (
            <button
              type="button"
              key={kind}
              className={'chip' + (type === kind ? ' solid' : '')}
              aria-pressed={type === kind}
              onClick={() => setType(kind)}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Once: pick the day */}
        {type === 'once' && (
          <div className="seg-row">
            <label className="target">
              On <input aria-label="Reminder date" type="date" min={date === original?.date && date < today ? date : today} value={date} onChange={(event) => setDate(event.target.value)} />
            </label>
          </div>
        )}

        {/* Weekly and biweekly: pick weekdays */}
        {(type === 'weekly' || type === 'biweekly') && (
          <div className="seg-row reminder-days" role="group" aria-label="Weekdays">
            {DOW.map((name, index) => (
              <button
                type="button"
                key={name}
                className={'chip' + (days.includes(index) ? ' solid' : '')}
                aria-pressed={days.includes(index)}
                onClick={() => toggleWeekday(index)}
              >
                {name}
              </button>
            ))}
          </div>
        )}

        {type === 'biweekly' && (
          <div className="seg-row" role="group" aria-label="First biweekly week">
            <span className="target">First run</span>
            {[...(original?.start ? [['Keep cycle', null]] : []), ['Soonest', 0], ['One week later', 1]].map(([label, week]) => (
              <button
                type="button"
                key={label}
                className={'chip' + (biweeklyWeek === week ? ' solid' : '')}
                aria-pressed={biweeklyWeek === week}
                onClick={() => setBiweeklyWeek(week)}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {weekly && !days.length && <p className="hint">Choose at least one weekday.</p>}
        {next.length > 0 && <p className="hint">Scheduled · {next.join(' · ')}</p>}

        {/* Monthly / yearly: pick a day (and a month for yearly) */}
        {(type === 'monthly' || type === 'yearly') && (
          <div className="seg-row">
            {type === 'yearly' && (
              <select
                className="field"
                value={month}
                onChange={(event) => setMonth(+event.target.value)}
                aria-label="Month"
              >
                {MON.map((name, index) => (
                  <option key={name} value={index}>
                    {name}
                  </option>
                ))}
              </select>
            )}
            <label className="target">
              Day <input aria-label="Day of month" type="number" min="1" max="31" value={day} onChange={event => setDay(event.target.value)} />
            </label>
          </div>
        )}

        {/* The time of day to be notified at (optional) */}
        <div className="seg-row">
          <label className="target">
            Notify at <input aria-label="Reminder time" type="time" value={time} onChange={(event) => setTime(event.target.value)} />
          </label>
          {time && (
            <button type="button" className="btn-ghost" onClick={() => setTime('')}>
              No time
            </button>
          )}
        </div>

        <p className="hint">Notifications use your device settings. Without a time, the day-only setting applies.</p>
        <div className="seg-row">
          {error && <p role="alert">{error}</p>}
          {editing && <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>}
          <button className="btn-add" disabled={!valid} type="submit">
            {editing ? 'Save changes' : 'Add reminder'}
          </button>
        </div>
    </form>
  );
}


// ======================================================================
// EDIT A DAILY WINDOW
// ======================================================================
// Opened by clicking a daily's name in the Calendar column. You can rename it and pick its colour:
// one of the ten palette colours, or any colour from the colour picker at the end of the row.
// Props: id (which daily), onClose.
export function DailyEditModal({ id, onClose }) {
  const s = useStore();
  const daily = s.dailies[id];
  const missing = !daily || daily._deleted; // for example it was removed on another device

  const [name, setName] = useState(daily?.name ?? '');
  const [color, setColor] = useState(daily?.color ?? DAILY_COLORS[0]);

  useEffect(() => {
    if (missing) onClose();
  }, [missing, onClose]);
  if (missing) return null;

  function save(event) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return; // a daily needs a name
    commit('daily edited', [{ t: 'dailies', id, patch: { name: trimmed, color } }]);
    onClose();
  }

  return (
    <Modal title="Edit daily" onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <input
          className="field"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Name"
          aria-label="Daily name"
        />

        <h3 className="mono">Colour</h3>
        <div className="palette">
          {DAILY_COLORS.map((swatch) => (
            <button
              type="button"
              key={swatch}
              className={'palette-swatch' + (color === swatch ? ' picked' : '')}
              style={{ background: swatch }}
              aria-label={`Colour ${swatch}`}
              aria-pressed={color === swatch}
              onClick={() => setColor(swatch)}
            />
          ))}
          <input type="color" value={color} onChange={(event) => setColor(event.target.value)} aria-label="Custom colour" />
        </div>

        <div className="seg-row">
          <button className="btn-add" type="submit" disabled={!name.trim()}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}


// ======================================================================
// KEYBOARD SHORTCUTS WINDOW
// ======================================================================
// This is only the TEXT shown in the cheat sheet. The shortcuts themselves are coded in
// App.jsx (anywhere), Tasks.jsx (on a task) and Calendar.jsx (on the calendar).
// Each group is [group name, list of [key, what it does]].
const KEYS = [
  [
    'Anywhere',
    [
      ['n', 'Add a task'],
      ['t', 'Today only, on or off'],
      ['c', 'Calendar'],
      ['l', 'Task list'],
      ['o', 'Notes'],
      ['r', 'Reminders'],
      ['Ctrl K', 'Search everything'],
      ['Ctrl Z', 'Undo (Shift: redo)'],
      ['?', 'This list'],
    ],
  ],
  [
    'On a task',
    [
      ['↑ ↓', 'Move between tasks'],
      ['Space', 'Done, or not done'],
      ['Enter', 'Open a project, or rename a task'],
      ['e', 'Rename'],
      ['d', 'Pick a date'],
      ['[  ]', 'Due a day earlier or later'],
      ['Alt ↑ ↓', 'Reorder'],
      ['m', 'Menu'],
      ['Delete', 'Delete (Ctrl Z brings it back)'],
    ],
  ],
  [
    'On the calendar',
    [
      ['← → ↑ ↓', 'Move between days'],
      ['Enter', 'Show that day only'],
    ],
  ],
];

export function KeysModal({ onClose }) {
  return (
    <Modal title="Keyboard" onClose={onClose}>
      <div className="keys">
        {KEYS.map(([group, rows]) => (
          <section key={group}>
            <h3 className="mono">{group}</h3>
            <dl>
              {rows.map(([key, what]) => (
                <div key={key}>
                  <dt>
                    <kbd>{key}</kbd>
                  </dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Modal>
  );
}
