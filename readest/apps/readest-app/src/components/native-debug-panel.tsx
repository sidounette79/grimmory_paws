'use client';

import { useEffect, useState } from 'react';
import { isCapacitorNative } from '@/services/environment';
import { useLibraryStore } from '@/store/libraryStore';
import { getLastLibraryLoadStats } from '@/services/libraryService';

/**
 * "La coccinelle" — same mechanism as Meelo's native-debug-panel.tsx, ported
 * for the Boubou Books Capacitor shell (25.08, Sid: "tu peux mettre le log
 * coccinelle dedans ? comme on a fait pour meelo"). No ADB access to her
 * devices from here — this is the only way to see a real error, memory
 * reading, or store state in the wild without her having to plug the phone
 * in. Bouton 🐞, no-op everywhere except the native shell.
 */
const ERROR_LOG_KEY = 'native-debug-error-log';
const MAX_ERRORS = 8;

type CapturedError = {
  time: string;
  message: string;
  source: string;
  stack?: string;
};

const readErrorLog = (): CapturedError[] => {
  try {
    const raw = localStorage.getItem(ERROR_LOG_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

const pushError = (entry: CapturedError) => {
  try {
    const log = readErrorLog();
    log.push(entry);
    while (log.length > MAX_ERRORS) {
      log.shift();
    }
    localStorage.setItem(ERROR_LOG_KEY, JSON.stringify(log));
  } catch {
    // localStorage unavailable — nothing more we can do to persist this
  }
};

// Installed once at module load, not inside the component: an error can
// happen on any screen, whether or not the coccinelle has ever been opened
// this session. `isCapacitorNative()` reads `window.Capacitor` directly
// (no React state needed here — this runs once, outside render).
if (typeof window !== 'undefined' && isCapacitorNative()) {
  window.addEventListener('error', (event) => {
    pushError({
      time: new Date().toISOString(),
      message: event.message || '(sans message)',
      source: event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : 'window.onerror',
      stack: event.error?.stack,
    });
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    pushError({
      time: new Date().toISOString(),
      message:
        reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : JSON.stringify(reason),
      source: 'unhandledrejection',
      stack: reason instanceof Error ? reason.stack : undefined,
    });
  });
}

type MemorySnapshot = { usedMB: number; totalMB: number; limitMB: number } | undefined;

// Chrome/Android WebView-only, non-standard API — absent on iOS/desktop
// Safari and in strict TS lib types, hence the local declare.
declare global {
  interface Performance {
    memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number };
  }
}

const readMemory = (): MemorySnapshot => {
  const m = typeof performance !== 'undefined' ? performance.memory : undefined;
  if (!m) return undefined;
  return {
    usedMB: Math.round(m.usedJSHeapSize / 1024 / 1024),
    totalMB: Math.round(m.totalJSHeapSize / 1024 / 1024),
    limitMB: Math.round(m.jsHeapSizeLimit / 1024 / 1024),
  };
};

const readOrientation = () => ({
  width: window.innerWidth,
  height: window.innerHeight,
  type: (screen.orientation && screen.orientation.type) || 'inconnu',
});

/**
 * Native-shell-only debug badge — see the SSR/hydration-race note on
 * `isNative`'s useEffect below, the exact bug already hit and fixed in
 * Meelo's version of this component (Minified React error #418 on cold
 * launch): `window.Capacitor` can already answer `true` on the client's
 * very first render, before hydration reconciles against the server HTML
 * (always `false` server-side). Reading it in the render body makes the
 * two trees diverge structurally. Deferred to useEffect here from the
 * start instead of repeating that mistake.
 */
export const NativeDebugPanel = () => {
  const [open, setOpen] = useState(false);
  const [mountedAtMs, setMountedAtMs] = useState<number | null>(null);
  const [errorLog, setErrorLog] = useState<CapturedError[]>([]);
  const [isNative, setIsNative] = useState(false);
  const [memory, setMemory] = useState<MemorySnapshot>(undefined);
  const [orientation, setOrientation] = useState(() => ({ width: 0, height: 0, type: 'inconnu' }));
  const [loadStats, setLoadStats] = useState(() => getLastLibraryLoadStats());
  const library = useLibraryStore((s) => s.library);
  const libraryLoaded = useLibraryStore((s) => s.libraryLoaded);
  const grimmoryImportLock = useLibraryStore((s) => s.grimmoryImportLock);

  useEffect(() => {
    setIsNative(isCapacitorNative());
    setMountedAtMs(Math.round(performance.now()));
    // Re-read on every mount, not just once: a native process restart
    // remounts this component from scratch, and the errors captured right
    // before that restart are exactly what we're after — an empty log
    // here right after a repro points at a native/process-level crash
    // (OOM-kill, WebView killed) rather than a JS exception.
    setErrorLog(readErrorLog());
  }, []);

  // Live-updated while open, not just on open: memory/orientation are
  // meant to be watched *during* a reproduction (e.g. an import in
  // progress), not just snapshotted once.
  useEffect(() => {
    if (!open) return;
    const tick = () => {
      setMemory(readMemory());
      setOrientation(readOrientation());
      setLoadStats(getLastLibraryLoadStats());
    };
    tick();
    const id = setInterval(tick, 2000);
    return () => clearInterval(id);
  }, [open]);

  if (!isNative) {
    return null;
  }

  if (!open) {
    return (
      <button
        type='button'
        onClick={() => setOpen(true)}
        style={{
          position: 'fixed',
          bottom: 90,
          right: 8,
          zIndex: 9999,
          width: 36,
          height: 36,
          borderRadius: '50%',
          background: errorLog.length > 0 ? 'rgba(180,0,0,0.85)' : 'rgba(0,0,0,0.6)',
          color: 'white',
          border: 'none',
          fontSize: 18,
        }}
      >
        🐞{errorLog.length > 0 ? ` ${errorLog.length}` : ''}
      </button>
    );
  }

  return (
    <div
      style={{
        position: 'fixed',
        bottom: 8,
        right: 8,
        left: 8,
        maxHeight: '70vh',
        overflow: 'auto',
        zIndex: 9999,
        background: 'rgba(0,0,0,0.92)',
        color: '#7CFC00',
        fontFamily: 'monospace',
        fontSize: 12,
        lineHeight: 1.5,
        padding: 12,
        borderRadius: 8,
      }}
    >
      <div style={{ marginBottom: 8 }}>
        <b>Prêt à l'écran après :</b> {mountedAtMs !== null ? `${(mountedAtMs / 1000).toFixed(1)}s` : '…'}
      </div>
      <div style={{ marginBottom: 8, wordBreak: 'break-all' }}>
        <b>User-Agent :</b> {navigator.userAgent}
      </div>
      <div style={{ marginBottom: 8 }}>
        <b>Mémoire JS (heap) :</b>{' '}
        {memory === undefined ? (
          <span style={{ opacity: 0.6 }}>Indisponible sur ce WebView</span>
        ) : (
          <span style={{ color: memory.usedMB / memory.limitMB > 0.8 ? '#ff6666' : '#7CFC00' }}>
            {memory.usedMB} Mo utilisés / {memory.totalMB} Mo alloués (limite {memory.limitMB} Mo)
          </span>
        )}
      </div>
      <div style={{ marginBottom: 8 }}>
        <b>Écran :</b> {orientation.width}×{orientation.height} ({orientation.type})
      </div>
      <div style={{ marginBottom: 8 }}>
        <b>Chargement bibliothèque :</b>{' '}
        {loadStats === null ? (
          <span style={{ opacity: 0.6 }}>Pas encore mesuré (attends le prochain démarrage)</span>
        ) : (
          <span>
            {loadStats.totalMs} ms pour {loadStats.bookCount} livre(s) — JSON : {loadStats.jsonMs} ms, couvertures :{' '}
            <span style={{ color: loadStats.coverMs > loadStats.jsonMs * 3 ? '#ff6666' : '#7CFC00' }}>
              {loadStats.coverMs} ms
            </span>
          </span>
        )}
      </div>
      <div style={{ marginBottom: 8 }}>
        <b>Bibliothèque :</b> {libraryLoaded ? `${library.length} livre(s) chargé(s)` : 'pas encore chargée'}
        {', import Nala Biblio '}
        <span style={{ color: grimmoryImportLock ? '#ffaa00' : '#7CFC00' }}>
          {grimmoryImportLock ? 'en cours' : 'inactif'}
        </span>
      </div>
      <div style={{ marginBottom: 8 }}>
        <b>Erreurs capturées ({errorLog.length}/{MAX_ERRORS}) :</b>
        {errorLog.length === 0 ? (
          <div style={{ opacity: 0.6 }}>
            Aucune — si un plantage vient d'avoir lieu, ça pointe plutôt vers un crash natif (process/WebView tué,
            souvent manque de mémoire) qu'une erreur JS.
          </div>
        ) : (
          errorLog
            .slice()
            .reverse()
            .map((e, i) => (
              <div
                key={`${e.time}-${i}`}
                style={{
                  marginTop: 6,
                  paddingTop: 6,
                  borderTop: '1px solid rgba(124,252,0,0.3)',
                  wordBreak: 'break-all',
                }}
              >
                <div style={{ opacity: 0.6 }}>
                  {new Date(e.time).toLocaleTimeString()} — {e.source}
                </div>
                <div style={{ color: '#ff6666' }}>{e.message}</div>
                {e.stack && <div style={{ opacity: 0.5, fontSize: 11 }}>{e.stack}</div>}
              </div>
            ))
        )}
      </div>
      <button type='button' onClick={() => setOpen(false)}>
        Fermer
      </button>{' '}
      <button
        type='button'
        onClick={() => {
          localStorage.removeItem(ERROR_LOG_KEY);
          setErrorLog([]);
        }}
        disabled={errorLog.length === 0}
      >
        Vider le journal
      </button>
    </div>
  );
};
