/** Minimal stub so Node unit tests can import ObfuscatedTransport. */
export const Platform = { OS: 'web' };

export const AppState = {
  currentState: 'active',
  addEventListener() {
    return { remove() {} };
  },
};

export default { Platform, AppState };
