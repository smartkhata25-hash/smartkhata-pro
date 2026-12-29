import { useCallback, useEffect, useRef, useState } from 'react';
import { getOfflineSessionKey } from '../../offline/client';
import { createNotebookStore, notebookId } from './notebookStore';

const blank = { notes: {}, pending: {} };
const endpoint = (process.env.REACT_APP_API_BASE_URL || '').replace(/\/$/, '') + '/api/personal-notebook';
const REFRESH_INTERVAL = 30000;
const MAX_RETRIES = 4;

export default function useNotebook(sessionKey, active, open) {
  const [state, setState] = useState(blank);
  const [status, setStatus] = useState('loading');
  const [ready, setReady] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [optimistic, setOptimistic] = useState({});
  const worker = useRef(null);
  const writer = useRef(null);
  const visible = useRef(open);
  visible.current = open;

  useEffect(() => {
    if (!active) return undefined;
    const [token, actor, tenant] = JSON.parse(sessionKey);
    const store = createNotebookStore(sessionKey, JSON.stringify([tenant, actor]));
    let alive = true;
    let running = false;
    let timer;
    let queued = false;
    let dirty = 0;
    const failed = new Map();
    const latestAttempts = new Map();
    let initialized = false;
    let refreshRequested = true;
    let version;
    let refreshedAt = 0;
    let retries = 0;
    let retryAt = 0;
    let cache = blank;
    const current = () => alive && getOfflineSessionKey() === sessionKey;
    const publish = (next) => {
      cache = next;
      if (current()) setState(next);
    };
    const change = async (transform) => publish(await store.change(transform));
    const pendingStatus = () => navigator.onLine
      ? (store.durable ? 'pending' : 'saving') : (store.durable ? 'offline' : 'failed');
    const queueNext = () => { queued = true; };
    function schedule() {
      if (!current()) return;
      clearTimeout(timer);
      timer = setTimeout(sync, Math.max(650, retryAt - Date.now()));
    }
    async function request(path, method, body) {
      if (!current()) throw new Error('Session changed');
      const response = await fetch(endpoint + path, {
        method, cache: 'no-store', signal: window.AbortSignal?.timeout?.(15000),
        headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
        ...(body && { body: JSON.stringify(body) }),
      });
      if (response.status === 401 || response.status === 403) {
        throw Object.assign(new Error('Notebook session unavailable'), { unauthorized: true });
      }
      if (!response.ok && response.status !== 409) {
        throw Object.assign(new Error('Notebook unavailable'), { permanent: response.status < 500 && response.status !== 429 });
      }
      return { collision: response.status === 409, data: await response.json() };
    }
    async function sync() {
      if (!current()) return;
      if (running) { queued = true; return; }
      if (dirty || failed.size) return;
      if (!navigator.onLine) { setStatus(store.durable ? 'offline' : 'failed'); return; }
      running = true;
      try {
        await store.synchronize(async () => {
          if (!current()) return;
          publish(await store.read());
          if (Object.keys(cache.pending).length) setStatus('saving');
          if (refreshRequested || !initialized) {
            const { data } = !initialized || store.needsKey
              ? await request('/open', 'POST')
              : await request(version === undefined ? '/' : `/?version=${version}`, 'GET');
            if (!current()) return;
            try { if (data.deviceKey) await store.unlock(data.deviceKey); } catch { /* Online edits can still reach the server. */ }
            if (!current()) return;
            if (data.notes) await change(saved => {
              const notes = { ...saved.notes };
              for (const note of data.notes) {
                const previous = notes[note.id];
                if (!saved.pending[note.id] && (!previous || previous.revision < note.revision)) notes[note.id] = note;
              }
              return { ...saved, notes };
            });
            version = data.version;
            refreshedAt = Date.now();
            refreshRequested = false;
          }
          if (!current()) return;
          initialized = true;
          setReady(true);
          for (const [id, operation] of Object.entries(cache.pending)) {
            const response = await request('/' + id, 'PUT', operation);
            if (!current()) return;
            const { version: serverVersion, ...savedNote } = response.data;
            if (!response.collision && serverVersion === version + 1) version = serverVersion;
            await change(saved => {
              const latest = saved.pending[id];
              if (!latest) return saved;
              const pending = { ...saved.pending };
              const notes = { ...saved.notes };
              if (!response.collision) {
                if (latest.operation === operation.operation) {
                  delete pending[id];
                  notes[id] = { ...savedNote, writer: latest.writer };
                } else {
                  const revision = Math.max(latest.revision, response.data.revision);
                  pending[id] = { ...latest, revision };
                  notes[id] = { ...notes[id], revision };
                  queueNext();
                }
              } else {
                const remote = response.data.current;
                const same = remote && remote.deleted === latest.deleted &&
                  (remote.deleted || (remote.title === latest.title && remote.text === latest.text));
                if (!same && !latest.deleted) {
                  const copy = notebookId();
                  pending[copy] = { ...latest, revision: 0 };
                  notes[copy] = { id: copy, ...pending[copy] };
                  queueNext();
                }
                delete pending[id];
                if (remote) notes[id] = remote;
                else delete notes[id];
                if (!same && current()) setConflict(true);
              }
              return { notes, pending };
            });
          }
          if (current()) setStatus(failed.size ? 'failed' : dirty ? 'saving'
            : Object.keys(cache.pending).length ? pendingStatus() : 'saved');
          retries = 0;
          retryAt = 0;
        });
      } catch (error) {
        if (current()) {
          if (error.unauthorized) {
            initialized = false;
            setReady(false);
            setState(blank);
            setOptimistic({});
          }
          const offline = !navigator.onLine && store.durable;
          setStatus(offline ? 'offline' : store.durable && Object.keys(cache.pending).length ? 'pending' : 'failed');
          if (navigator.onLine && !error.unauthorized && !error.permanent && retries < MAX_RETRIES &&
              (visible.current || Object.keys(cache.pending).length)) {
            retryAt = Date.now() + 1500 * 2 ** retries++;
            queued = true;
          }
        }
      } finally {
        running = false;
        if (queued) { queued = false; schedule(); }
      }
    }
    async function edit(note) {
      if (!current() || (!initialized && !store.durable)) return;
      latestAttempts.set(note.id, note.operation);
      failed.delete(note.id);
      setOptimistic(old => ({ ...old, [note.id]: note }));
      setStatus('saving');
      dirty += 1;
      try {
        await change(saved => {
          const old = saved.pending[note.id];
          const target = saved.notes[note.id];
          if (target && Boolean(target.deleted) === Boolean(note.deleted) &&
              (note.deleted || (target.title === note.title && target.text === note.text))) return saved;
          const revision = old?.revision ?? target?.revision ?? 0;
          const stale = (target?.writer !== note.writer && revision !== (note.revision ?? revision)) ||
            (old && old.operation !== note.baseOperation && old.writer !== note.writer);
          const id = !note.deleted && (stale || target?.deleted) ? note.operation : note.id;
          if (stale || (target?.deleted && !note.deleted)) {
            if (current()) setConflict(true);
            if (note.deleted) return saved;
          }
          const operation = { operation: note.operation, title: note.deleted ? '' : note.title, text: note.deleted ? '' : note.text,
            deleted: Boolean(note.deleted), revision: id === note.id ? revision : 0, writer: note.writer };
          return { notes: { ...saved.notes, [id]: { ...operation, id } },
            pending: { ...saved.pending, [id]: operation } };
        });
        if (failed.get(note.id)?.operation === note.operation) failed.delete(note.id);
        if (current()) {
          setOptimistic(old => {
            if (old[note.id]?.operation !== note.operation) return old;
            const next = { ...old };
            delete next[note.id];
            return next;
          });
          setStatus(pendingStatus());
        }
        schedule();
      } catch {
        if (latestAttempts.get(note.id) === note.operation) {
          failed.set(note.id, note);
          if (current()) setStatus('failed');
        }
      } finally { dirty -= 1; }
    }
    const retry = () => {
      retries = 0;
      retryAt = 0;
      for (const note of failed.values()) void edit(note);
      schedule();
    };
    const refresh = () => {
      if (!visible.current || Date.now() - refreshedAt < REFRESH_INTERVAL) return;
      refreshRequested = true;
      schedule();
    };
    const disconnected = () => {
      if (current() && !dirty && !failed.size) setStatus(store.durable ? 'offline' : 'failed');
    };
    const beforeUnload = (event) => {
      if (dirty || failed.size || (!store.durable && Object.keys(cache.pending).length)) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    worker.current = { edit, retry, refresh };
    (async () => {
      try {
        publish(await store.read());
        if (current() && store.durable) {
          setReady(true);
          setStatus(Object.keys(cache.pending).length ? pendingStatus() : navigator.onLine ? 'saved' : 'offline');
        }
      } catch {
        if (current()) setStatus('failed');
      }
      void sync();
    })();
    window.addEventListener('online', retry);
    window.addEventListener('offline', disconnected);
    window.addEventListener('focus', refresh);
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      alive = false;
      clearTimeout(timer);
      window.removeEventListener('online', retry);
      window.removeEventListener('offline', disconnected);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('beforeunload', beforeUnload);
      worker.current = null;
    };
  }, [active, sessionKey]);

  useEffect(() => { if (open) worker.current?.refresh(); }, [open]);

  const edit = useCallback((note) => {
    if (!writer.current) writer.current = notebookId();
    void worker.current?.edit({ ...note, baseOperation: note.operation, operation: notebookId(), writer: writer.current });
  }, []);
  return {
    notes: Object.values({ ...state.notes, ...optimistic }).filter(note => !note.deleted),
    hasHistory: Boolean(Object.keys(state.notes).length || Object.keys(optimistic).length),
    ready, status, conflict,
    retry: () => worker.current?.retry(),
    edit,
  };
}
