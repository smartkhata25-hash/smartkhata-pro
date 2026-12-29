import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FaBook, FaEraser, FaPen, FaPlus, FaRedo, FaSearch, FaSyncAlt, FaTimes, FaTrash, FaUndo } from 'react-icons/fa';
import { getCurrentLanguage, t } from '../../i18n/i18n';
import { notebookId } from './notebookStore';
import useNotebook from './useNotebook';
import './PersonalNotepad.css';

function Tool({ icon: Icon, label, action, disabled }) {
  return <button type="button" className="notepad-tool" aria-label={label} title={label}
    disabled={disabled} onClick={action}><Icon aria-hidden="true" /></button>;
}

function Editor({ note, save }) {
  const title = useRef(null);
  const history = useRef({ past: [], future: [] });
  const [renaming, setRenaming] = useState(false);
  const [confirm, setConfirm] = useState('');
  const { past, future } = history.current;
  const tr = key => t('notepad.' + key);
  useEffect(() => { if (renaming) title.current?.focus(); }, [renaming]);

  const changeText = (text) => {
    if (text === note.text) return;
    past.push(note.text);
    if (past.length > 100) past.shift();
    future.length = 0;
    save({ ...note, text });
  };
  const move = (from, to) => {
    if (!from.length) return;
    to.push(note.text);
    save({ ...note, text: from.pop() });
  };
  const undo = () => move(past, future);
  const redo = () => move(future, past);
  const onEditKey = (event) => {
    if ((!event.ctrlKey && !event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    if (key === 'y' || event.shiftKey) redo();
    else undo();
  };
  return (
    <section className="notepad-editor">
      <div className="notepad-editor-toolbar">
        {renaming ? <input ref={title} className="notepad-title-input" aria-label={tr('rename')}
          dir="auto" maxLength={120} value={note.title} onChange={e => save({ ...note, title: e.target.value })}
          onBlur={() => setRenaming(false)} onKeyDown={e => {
            if (e.key === 'Enter') setRenaming(false);
          }} /> : <h3 dir="auto">{note.title || tr('untitled')}</h3>}
        <div className="notepad-tools">
          <Tool icon={FaPen} label={tr('rename')} action={() => setRenaming(true)} />
          <Tool icon={FaUndo} label={tr('undo')} disabled={!past.length} action={undo} />
          <Tool icon={FaRedo} label={tr('redo')} disabled={!future.length} action={redo} />
          <Tool icon={FaEraser} label={tr('clear')} disabled={!note.text} action={() => setConfirm('clear')} />
          <Tool icon={FaTrash} label={tr('delete')} action={() => setConfirm('delete')} />
        </div>
      </div>
      {confirm && <div className="notepad-confirm" role="group" aria-label={tr(confirm)}>
        <span>{tr(confirm + 'Confirm')}</span>
        <button type="button" onClick={() => setConfirm('')}>{tr('cancel')}</button>
        <button type="button" onClick={() => {
          if (confirm === 'clear') changeText('');
          else save({ ...note, deleted: true });
          setConfirm('');
        }}>{tr(confirm)}</button>
      </div>}
      <textarea className="notepad-paper" value={note.text} dir="auto" maxLength={30000}
        aria-label={tr('writingArea')} placeholder={tr('placeholder')}
        onChange={e => changeText(e.target.value)} onKeyDown={onEditKey} />
    </section>
  );
}

export default function PersonalNotepad({ open, onClose, sessionKey }) {
  const [started, setStarted] = useState(open);
  const [selected, setSelected] = useState(null);
  const [query, setQuery] = useState('');
  const dialog = useRef(null);
  const { notes, hasHistory, ready, status, conflict, retry, edit } = useNotebook(sessionKey, started || open, open);
  const tr = key => t('notepad.' + key);
  const defaultTitle = tr('defaultTitle');
  const first = useMemo(() => ({ id: '00000000000000000000000000000001',
    title: defaultTitle, text: '', revision: 0 }), [defaultTitle]);

  useEffect(() => {
    if (open) setStarted(true);
    const panel = dialog.current;
    if (open && panel && !panel.open) panel.showModal();
    if (!open && panel?.open) panel.close();
  }, [open]);

  if (!started && !open) return null;
  const pages = hasHistory ? notes : [first];
  const note = pages.find(page => page.id === selected) || pages[0];
  const search = query.trim().toLowerCase();
  const visible = pages.filter(page => (page.title + '\n' + page.text).toLowerCase().includes(search));

  return (
    <dialog ref={dialog} className="personal-notepad" aria-labelledby="notepad-heading"
      dir={getCurrentLanguage() === 'ur' ? 'rtl' : 'ltr'}
      onCancel={event => { event.preventDefault(); onClose(); }}>
      <div className="notepad-frame">
        <header className="notepad-header">
          <span className="notepad-mark"><FaBook aria-hidden="true" /></span>
          <h2 id="notepad-heading">{tr('title')}</h2>
          <div className="notepad-status">
            <span role="status">{tr(status)}</span>
            {['failed', 'pending'].includes(status) &&
              <Tool icon={FaSyncAlt} label={tr('retry')} action={retry} />}
          </div>
          <Tool icon={FaTimes} label={tr('close')} action={onClose} />
        </header>
        {conflict && <p className="notepad-notice" role="status">{tr('conflict')}</p>}
        {!ready ? <p className="notepad-notice">{tr(status === 'failed' ? 'connect' : 'loading')}</p> :
          <div className="notepad-workspace">
            <aside className="notepad-pages">
              <button type="button" className="notepad-new" onClick={() => {
                const id = notebookId();
                edit({ id, title: '', text: '', revision: 0 });
                setSelected(id);
                setQuery('');
              }}><FaPlus aria-hidden="true" />{tr('new')}</button>
              <label className="notepad-search"><FaSearch aria-hidden="true" />
                <input type="search" value={query} onChange={event => setQuery(event.target.value)}
                  aria-label={tr('search')} dir="auto" placeholder={tr('search')} />
              </label>
              <ul aria-label={tr('pages')}>
                {visible.map(page => <li key={page.id}>
                  <button type="button" aria-current={page.id === note?.id ? 'true' : undefined}
                    onClick={() => setSelected(page.id)} dir="auto">{page.title || tr('untitled')}</button>
                </li>)}
                {!visible.length && <li className="notepad-no-results">{tr('noResults')}</li>}
              </ul>
            </aside>
            {note ? <Editor key={note.id} note={note} save={edit} /> :
              <p className="notepad-empty">{tr('empty')}</p>}
          </div>}
      </div>
    </dialog>
  );
}
