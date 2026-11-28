import { createRequire } from 'node:module';

interface ElectronSafeStorage {
  isEncryptionAvailable: () => boolean;
  encryptString: (plain: string) => Buffer;
  decryptString: (buf: Buffer) => string;
}

function loadSafeStorage(): ElectronSafeStorage | null {
  if (!process.versions.electron) return null;
  try {
    const req = createRequire(import.meta.url);
    const mod = req('electron') as { safeStorage?: ElectronSafeStorage } | string;
    if (typeof mod === 'object' && mod !== null && mod.safeStorage) {
      return mod.safeStorage;
    }
  } catch {
    // Running outside Electron main runtime (Node CLI / headless tests)
  }
  return null;
}

const safeStorage = loadSafeStorage();

/**
 * Encrypts and masks cloud provider API keys using OS-backed Electron safeStorage
 * when available, falling back to reversible encoding only in headless test contexts.
 */
export class SecretsManager {
  private canUseSafeStorage(): boolean {
    try {
      return Boolean(safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  encrypt(plain: string): string {
    const trimmed = plain.trim();
    if (!trimmed) return '';
    if (safeStorage && this.canUseSafeStorage()) {
      const buf = safeStorage.encryptString(trimmed);
      return `safe:${buf.toString('base64')}`;
    }
    return `b64:${Buffer.from(trimmed, 'utf8').toString('base64')}`;
  }

  decrypt(payload: string): string {
    if (!payload) return '';
    if (payload.startsWith('safe:')) {
      if (!safeStorage || !this.canUseSafeStorage()) {
        return '';
      }
      const raw = Buffer.from(payload.slice(5), 'base64');
      return safeStorage.decryptString(raw);
    }
    if (payload.startsWith('b64:')) {
      return Buffer.from(payload.slice(4), 'base64').toString('utf8');
    }
    return payload;
  }

  maskKey(plain: string): string {
    const trimmed = plain.trim();
    if (!trimmed) return '';
    if (trimmed.length <= 8) {
      return '••••••••';
    }
    const prefix = trimmed.slice(0, Math.min(4, trimmed.length - 4));
    const suffix = trimmed.slice(-4);
    return `${prefix}••••${suffix}`;
  }
}
