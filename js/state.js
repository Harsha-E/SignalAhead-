/**
 * Signal Ahead! — Centralized Global State Store
 * Single source of truth for network signal health, RBAC portal role,
 * Firebase auth snapshot, selection state, counters, and RTT history.
 */

import { ROLES, ROLE_LIST } from './rbac.js';

export const SIGNAL_STATES = Object.freeze({
  HEALTHY: 'healthy',
  PREDICTED: 'predicted',
  DEGRADED: 'degraded',
});

export const SIGNAL_LABELS = Object.freeze({
  [SIGNAL_STATES.HEALTHY]: 'Healthy · Stable Link',
  [SIGNAL_STATES.PREDICTED]: 'Predicted Drop · Pre-adapting',
  [SIGNAL_STATES.DEGRADED]: 'Degraded · Offline-First Active',
});

export const APP_MODES = Object.freeze({
  WEBPULSE: 'webpulse',
  STANDARD: 'standard',
});

const ROLE_STORAGE_KEY = 'signal_ahead_role_v1';
const VALID_SIGNALS = new Set(Object.values(SIGNAL_STATES));
const VALID_MODES = new Set(Object.values(APP_MODES));
const VALID_ROLES = new Set(ROLE_LIST);

function loadSavedRole() {
  try {
    const saved = localStorage.getItem(ROLE_STORAGE_KEY);
    if (saved && VALID_ROLES.has(saved)) return saved;
  } catch {
    // Ignore storage restriction
  }
  return ROLES.DISPATCHER;
}

const initialState = {
  signal: SIGNAL_STATES.HEALTHY,
  mode: APP_MODES.WEBPULSE,
  preset: 'stable-5g',
  route: 'home',
  selectedOrderId: 'SA-8401',
  selectedTruckId: 'TRK-04',
  user: {
    role: loadSavedRole(),
    authMode: 'demo',
    uid: null,
    email: null,
    displayName: 'Judge Quick-Explore',
    firebaseStatus: 'Connecting to signalahead-8498a…',
    firebaseSdkLoaded: false,
  },
  toast: null,
  counters: {
    kbSaved: 0,
    requestsOffloaded: 0,
    precision: null,
    recall: null,
    falsePositives: 0,
    missedEvents: 0,
    avgLeadTimeSec: null,
  },
  rtt: {
    actual: null,
    predicted: null,
    history: [],
  },
};

let currentState = structuredClone(initialState);
const listeners = new Set();
let toastTimer = null;

function applyDomBindings(prevSignal, nextState) {
  const root = document.documentElement;
  if (root.dataset.signal !== nextState.signal) {
    root.dataset.signal = nextState.signal;
  }
  if (root.dataset.mode !== nextState.mode) {
    root.dataset.mode = nextState.mode;
  }
  if (root.dataset.role !== nextState.user.role) {
    root.dataset.role = nextState.user.role;
  }

  if (prevSignal !== nextState.signal) {
    const liveEl = document.getElementById('signal-live-region');
    if (liveEl) {
      liveEl.textContent = `Network signal changed to ${SIGNAL_LABELS[nextState.signal]}`;
    }
  }
}

export function syncServiceWorkerState() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  const controller = navigator.serviceWorker.controller;
  if (!controller) return;
  controller.postMessage({
    type: 'SIGNAL_STATE',
    signal: currentState.signal,
    mode: currentState.mode,
  });
}

function notify(prevState) {
  applyDomBindings(prevState.signal, currentState);
  if (prevState.signal !== currentState.signal || prevState.mode !== currentState.mode) {
    syncServiceWorkerState();
  }
  for (const listener of listeners) {
    try {
      listener(currentState, prevState);
    } catch (err) {
      console.error('[state] subscriber error:', err);
    }
  }
}

export function getState() {
  return currentState;
}

export function subscribe(listener) {
  listeners.add(listener);
  listener(currentState, currentState);
  return () => listeners.delete(listener);
}

export function setSignal(nextSignal) {
  if (!VALID_SIGNALS.has(nextSignal) || currentState.signal === nextSignal) return;
  const prev = currentState;
  currentState = { ...currentState, signal: nextSignal };
  notify(prev);
}

export function setMode(nextMode) {
  if (!VALID_MODES.has(nextMode) || currentState.mode === nextMode) return;
  const prev = currentState;
  currentState = { ...currentState, mode: nextMode };
  notify(prev);
}

export function setPreset(nextPreset) {
  if (!nextPreset || currentState.preset === nextPreset) return;
  const prev = currentState;
  currentState = { ...currentState, preset: nextPreset };
  notify(prev);
}

export function setRoute(nextRoute) {
  if (!nextRoute || currentState.route === nextRoute) return;
  const prev = currentState;
  currentState = { ...currentState, route: nextRoute };
  notify(prev);
}

export function setSelectedOrder(orderId) {
  if (!orderId || currentState.selectedOrderId === orderId) return;
  const prev = currentState;
  currentState = { ...currentState, selectedOrderId: orderId };
  notify(prev);
}

export function setSelectedTruck(truckId) {
  if (!truckId || currentState.selectedTruckId === truckId) return;
  const prev = currentState;
  currentState = { ...currentState, selectedTruckId: truckId };
  notify(prev);
}

export function setUserRole(role) {
  if (!VALID_ROLES.has(role) || currentState.user.role === role) return;
  try {
    localStorage.setItem(ROLE_STORAGE_KEY, role);
  } catch {
    // Ignore storage error
  }
  const prev = currentState;
  currentState = {
    ...currentState,
    user: {
      ...currentState.user,
      role,
    },
  };
  notify(prev);
}

export function setFirebaseAuthState(snapshot) {
  if (!snapshot) return;
  const prev = currentState;
  const fbUser = snapshot.user;
  currentState = {
    ...currentState,
    user: {
      ...currentState.user,
      authMode: fbUser ? 'firebase' : 'demo',
      uid: fbUser?.uid || null,
      email: fbUser?.email || null,
      displayName: fbUser?.displayName || 'Judge Quick-Explore',
      firebaseStatus: snapshot.statusText || currentState.user.firebaseStatus,
      firebaseSdkLoaded: Boolean(snapshot.sdkLoaded),
    },
  };
  notify(prev);
}

export function showToast(message, tone = 'info') {
  if (!message) return;
  if (toastTimer) clearTimeout(toastTimer);
  const prev = currentState;
  currentState = {
    ...currentState,
    toast: { id: Date.now(), message, tone },
  };
  notify(prev);
  toastTimer = setTimeout(() => {
    const p = currentState;
    currentState = { ...currentState, toast: null };
    notify(p);
  }, 4200);
}

export function updateCounters(patch) {
  if (!patch || typeof patch !== 'object') return;
  const prev = currentState;
  currentState = {
    ...currentState,
    counters: { ...currentState.counters, ...patch },
  };
  notify(prev);
}

export function pushRttSample(sample) {
  if (!sample || typeof sample !== 'object') return;
  const prev = currentState;
  const nextHistory = [...currentState.rtt.history, sample].slice(-90);
  currentState = {
    ...currentState,
    rtt: {
      actual: typeof sample.actual === 'number' ? sample.actual : currentState.rtt.actual,
      predicted: typeof sample.predicted === 'number' ? sample.predicted : currentState.rtt.predicted,
      history: nextHistory,
    },
  };
  notify(prev);
}

export function resetTelemetry() {
  const prev = currentState;
  currentState = {
    ...currentState,
    signal: SIGNAL_STATES.HEALTHY,
    counters: structuredClone(initialState.counters),
    rtt: structuredClone(initialState.rtt),
  };
  notify(prev);
}

// Initialize DOM bindings immediately on module load
applyDomBindings(null, currentState);

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', syncServiceWorkerState);
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      syncServiceWorkerState();
    }
  });
}
