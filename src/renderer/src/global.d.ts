import type { AtmosBridgeApi } from '../../shared/ipc';

declare global {
  interface Window {
    atmosBridge?: AtmosBridgeApi;
  }
}

export {};
