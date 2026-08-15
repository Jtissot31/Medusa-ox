/**
 * Resolve react-native / expo-crypto to Node stubs before ObfuscatedTransport loads.
 * Must be imported first in wagon/decoy unit tests.
 */
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const stubsDir = path.join(process.cwd(), '__tests__', 'stubs');

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'react-native') {
      return {
        shortCircuit: true,
        url: pathToFileURL(path.join(stubsDir, 'react-native.mjs')).href,
      };
    }
    if (specifier === 'expo-crypto') {
      return {
        shortCircuit: true,
        url: pathToFileURL(path.join(stubsDir, 'expo-crypto.mjs')).href,
      };
    }
    return nextResolve(specifier, context);
  },
});
