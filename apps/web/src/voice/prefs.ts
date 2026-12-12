import { useSyncExternalStore } from 'react';

/** "Hands-free" (listen for "Hey <name>") is a choice per device: it uses this device's microphone. */
const KEY = 'delegate.handsFree';
const listeners = new Set<() => void>();
let memory: boolean | null = null;

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === 'on';
  } catch {
    return false;
  }
}

export function setHandsFree(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    /* storage blocked: lasts until the page reloads */
  }
  memory = on;
  listeners.forEach((l) => l());
}

/** Turn on "Hey <name>" for this device, asking for the microphone while the person is clicking. */
export async function enableHandsFree() {
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
  } catch {
    return false;
  }
  setHandsFree(true);
  return true;
}

export function useHandsFree() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => memory ?? read(),
    () => false,
  );
}

/** Lets the menu start a conversation without owning the assistant's state. */
const talkListeners = new Set<() => void>();
export const onTalkRequest = (cb: () => void) => {
  talkListeners.add(cb);
  return () => {
    talkListeners.delete(cb);
  };
};
export const requestTalk = () => talkListeners.forEach((l) => l());
