// src/utils/__tests__/secureStorage.test.js
import { describe, it, expect, beforeEach } from 'vitest';
import { deriveKey } from '../crypto.js';
import {
  setActiveKey,
  clearActiveKey,
  warmCache,
  secureStorage,
  getAuthEpoch,
  subscribeAuthEpoch,
  isKeyReadyFor,
} from '../secureStorage.js';

beforeEach(() => {
  localStorage.clear();
  clearActiveKey();
});

describe('secureStorage — no active key (anonymous)', () => {
  it('getItem returns raw localStorage value', async () => {
    localStorage.setItem('swiss-tracker-u1-test', 'hello');
    // no key set — should passthrough
    const result = await secureStorage.getItem('swiss-tracker-u1-test');
    expect(result).toBeNull(); // fail closed without this account's key
  });

  it('setItem fails closed for user-scoped keys without a key', async () => {
    // Restored-login window: auth exists, key not yet derived. Writing
    // plaintext here is exactly the PR #312 leak.
    const written = await secureStorage.setItem('swiss-tracker-u1-test', 'plain');
    expect(written).toBe(false);
    expect(localStorage.getItem('swiss-tracker-u1-test')).toBeNull();
    expect(secureStorage.getItemSync('swiss-tracker-u1-test')).toBeNull();
    expect(isKeyReadyFor(1)).toBe(false);
  });

  it('getItemSync returns raw value for non-encrypted keys', () => {
    localStorage.setItem('swiss-tracker-auth', '{"jwt":"abc"}');
    expect(secureStorage.getItemSync('swiss-tracker-auth')).toBe('{"jwt":"abc"}');
  });
});

describe('secureStorage — with active key (logged in)', () => {
  async function login(sub = 'test-sub') {
    const key = await deriveKey(sub);
    setActiveKey(key, 1);
    return key;
  }

  it('setItem writes ciphertext, getItem decrypts it', async () => {
    await login();
    const value = JSON.stringify(['ch-ag', 'ch-zh']);
    await secureStorage.setItem('swiss-tracker-u1-visited-ch', value);

    const raw = localStorage.getItem('swiss-tracker-u1-visited-ch');
    expect(raw).not.toBe(value); // ciphertext ≠ plaintext

    const decrypted = await secureStorage.getItem('swiss-tracker-u1-visited-ch');
    expect(decrypted).toBe(value);
  });

  it('getItemSync returns plaintext from cache after setItem', async () => {
    await login();
    await secureStorage.setItem('swiss-tracker-u1-visited-ch', '["ch-ag"]');
    expect(secureStorage.getItemSync('swiss-tracker-u1-visited-ch')).toBe('["ch-ag"]');
  });

  it('getItemSync returns null for encrypted key not yet in cache', async () => {
    await login();
    localStorage.setItem('swiss-tracker-u1-some-key', 'encrypted-blob-not-in-cache');
    expect(secureStorage.getItemSync('swiss-tracker-u1-some-key')).toBeNull();
  });

  it('getItemSync falls through to localStorage for non-encrypted keys', async () => {
    await login();
    localStorage.setItem('swiss-tracker-auth', '{"jwt":"abc"}');
    expect(secureStorage.getItemSync('swiss-tracker-auth')).toBe('{"jwt":"abc"}');
  });

  it('removeItem clears both cache and localStorage', async () => {
    await login();
    await secureStorage.setItem('swiss-tracker-u1-visited-ch', '["ch-ag"]');
    secureStorage.removeItem('swiss-tracker-u1-visited-ch');
    expect(localStorage.getItem('swiss-tracker-u1-visited-ch')).toBeNull();
    expect(secureStorage.getItemSync('swiss-tracker-u1-visited-ch')).toBeNull();
  });

  it('clearActiveKey wipes cache', async () => {
    await login();
    await secureStorage.setItem('swiss-tracker-u1-visited-ch', '["ch-ag"]');
    clearActiveKey();
    expect(secureStorage.getItemSync('swiss-tracker-u1-visited-ch')).toBeNull();
  });

  it('decrypt fallback: pre-encryption plaintext is returned as-is', async () => {
    await login();
    // Simulate pre-existing plaintext (before encryption was added)
    localStorage.setItem('swiss-tracker-u1-visited-ch', '["ch-ag"]');
    const result = await secureStorage.getItem('swiss-tracker-u1-visited-ch');
    expect(result).toBe('["ch-ag"]'); // fallback, not a throw
  });

  it('warmCache decrypts all user keys into cache', async () => {
    const key = await login('warm-sub');
    // Write encrypted data directly
    const { encrypt } = await import('../crypto.js');
    const enc = await encrypt(key, '["ch-ag"]');
    localStorage.setItem('swiss-tracker-u99-visited-ch', enc);

    clearActiveKey();
    setActiveKey(key, 99);
    await warmCache(99);

    expect(secureStorage.getItemSync('swiss-tracker-u99-visited-ch')).toBe('["ch-ag"]');
  });
});

describe('shouldEncrypt rule', () => {
  it('encrypts user-scoped keys', async () => {
    const key = await deriveKey('rule-sub');
    setActiveKey(key, 1);
    await secureStorage.setItem('swiss-tracker-u1-visited-ch', 'data');
    const raw = localStorage.getItem('swiss-tracker-u1-visited-ch');
    expect(raw).not.toBe('data'); // encrypted
  });

  it('does NOT encrypt auth key', async () => {
    const key = await deriveKey('rule-sub-2');
    setActiveKey(key, 1);
    await secureStorage.setItem('swiss-tracker-auth', '{"jwt":"tok"}');
    const raw = localStorage.getItem('swiss-tracker-auth');
    expect(raw).toBe('{"jwt":"tok"}'); // plain
  });
});

describe('secureStorage — key ownership', () => {
  it('isKeyReadyFor only for the owning account; foreign writes drop', async () => {
    const key = await deriveKey('owner-sub');
    setActiveKey(key, 1);
    expect(isKeyReadyFor(1)).toBe(true);
    expect(isKeyReadyFor('1')).toBe(true);
    expect(isKeyReadyFor(2)).toBe(false);
    expect(isKeyReadyFor(null)).toBe(false);
    const written = await secureStorage.setItem('swiss-tracker-u2-visited-peaks', '["everest"]');
    expect(written).toBe(false);
    expect(localStorage.getItem('swiss-tracker-u2-visited-peaks')).toBeNull();
    clearActiveKey();
    expect(isKeyReadyFor(1)).toBe(false);
  });
});

describe('secureStorage — auth epoch signal', () => {
  it('set/clear bump the epoch and notify listeners synchronously', async () => {
    const seen = [];
    const unsubscribe = subscribeAuthEpoch((epoch, kind) => seen.push([epoch, kind]));
    const start = getAuthEpoch();
    const key = await deriveKey('epoch-sub');
    setActiveKey(key);
    // Notified during the call itself, before any await/render.
    expect(seen).toEqual([[start + 1, 'set']]);
    clearActiveKey();
    expect(seen).toEqual([[start + 1, 'set'], [start + 2, 'clear']]);
    expect(getAuthEpoch()).toBe(start + 2);
    unsubscribe();
    setActiveKey(key);
    expect(seen).toHaveLength(2);
  });

  it('late decrypt after clearActiveKey does not repopulate the cache', async () => {
    const key = await deriveKey('late-decrypt-sub');
    setActiveKey(key, 1);
    await secureStorage.setItem('swiss-tracker-u1-visited-ch', '["ch-ag"]');
    clearActiveKey();
    setActiveKey(key, 1);
    // Start an async read (cache miss -> decrypt), then logout before
    // it resolves: plaintext must not land back in the wiped cache.
    const pending = secureStorage.getItem('swiss-tracker-u1-visited-ch');
    clearActiveKey();
    await pending;
    expect(secureStorage.getItemSync('swiss-tracker-u1-visited-ch')).toBeNull();
  });
});

describe('secureStorage — durable write fencing (PR #312)', () => {
  it('concurrent writes commit in issue order, newer receipt wins', async () => {
    const key = await deriveKey('fence-sub');
    setActiveKey(key, 1);
    // Older write is huge (slow to encrypt), newer is tiny: without
    // per-key fencing the older ciphertext can land last and
    // overwrite the newer pending receipt.
    const older = secureStorage.setItem(
      'swiss-tracker-u1-visited-peaks-pending',
      JSON.stringify({ k1: 'x'.repeat(400000) }),
    );
    const newer = secureStorage.setItem(
      'swiss-tracker-u1-visited-peaks-pending',
      '{"k2":true}',
    );
    await expect(older).resolves.toBe(true);
    await expect(newer).resolves.toBe(true);
    clearActiveKey();
    setActiveKey(key, 1);
    await warmCache(1);
    expect(secureStorage.getItemSync('swiss-tracker-u1-visited-peaks-pending'))
      .toBe('{"k2":true}');
  });

  it('accepted write survives immediate logout as ciphertext under captured owner', async () => {
    const key = await deriveKey('logout-sub');
    setActiveKey(key, 1);
    const pending = secureStorage.setItem(
      'swiss-tracker-u1-visited-peaks-pending',
      '{"everest":true}',
    );
    // Logout before encryption completes: receipt must not be lost,
    // must not be plaintext, and must not repopulate the cache.
    clearActiveKey();
    await expect(pending).resolves.toBe(true);
    const raw = localStorage.getItem('swiss-tracker-u1-visited-peaks-pending');
    expect(raw).not.toBeNull();
    expect(raw).not.toContain('everest');
    expect(secureStorage.getItemSync('swiss-tracker-u1-visited-peaks-pending'))
      .toBeNull();
    // Next same-account login can read the receipt back.
    setActiveKey(key, 1);
    await warmCache(1);
    expect(secureStorage.getItemSync('swiss-tracker-u1-visited-peaks-pending'))
      .toBe('{"everest":true}');
  });

  it('write accepted before account switch commits only in old namespace', async () => {
    const key1 = await deriveKey('switch-sub-1');
    const key2 = await deriveKey('switch-sub-2');
    setActiveKey(key1, 1);
    const pending = secureStorage.setItem(
      'swiss-tracker-u1-visited-peaks-pending',
      '{"k2":true}',
    );
    setActiveKey(key2, 2);
    await expect(pending).resolves.toBe(true);
    const raw = localStorage.getItem('swiss-tracker-u1-visited-peaks-pending');
    expect(raw).not.toContain('k2');
    expect(localStorage.getItem('swiss-tracker-u2-visited-peaks-pending'))
      .toBeNull();
    expect(secureStorage.getItemSync('swiss-tracker-u1-visited-peaks-pending'))
      .toBeNull();
  });

  it('removeItem fences a queued write so it cannot resurrect the key', async () => {
    const key = await deriveKey('remove-sub');
    setActiveKey(key, 1);
    const pending = secureStorage.setItem(
      'swiss-tracker-u1-visited-peaks-pending',
      '{"everest":true}',
    );
    secureStorage.removeItem('swiss-tracker-u1-visited-peaks-pending');
    await expect(pending).resolves.toBe(false);
    expect(localStorage.getItem('swiss-tracker-u1-visited-peaks-pending'))
      .toBeNull();
    // A write issued after the remove still lands.
    await expect(secureStorage.setItem(
      'swiss-tracker-u1-visited-peaks-pending',
      '{"hermon":true}',
    )).resolves.toBe(true);
    expect(localStorage.getItem('swiss-tracker-u1-visited-peaks-pending'))
      .not.toBeNull();
  });

  it('older commit does not reset cache while a newer write is queued', async () => {
    const key = await deriveKey('stale-cache-sub');
    setActiveKey(key, 1);
    const k = 'swiss-tracker-u1-visited-peaks-pending';
    const older = secureStorage.setItem(k, JSON.stringify({ k1: 'x'.repeat(400000) }));
    const newer = secureStorage.setItem(k, '{"k1":true,"k2":true}');
    await expect(older).resolves.toBe(true);
    expect(secureStorage.getItemSync(k)).toBe('{"k1":true,"k2":true}');
    await expect(newer).resolves.toBe(true);
    expect(secureStorage.getItemSync(k)).toBe('{"k1":true,"k2":true}');
  });

  it('warmCache waits for accepted same-owner writes before reading', async () => {
    const key = await deriveKey('warm-wait-sub');
    setActiveKey(key, 1);
    const k = 'swiss-tracker-u1-visited-peaks-pending';
    const value = JSON.stringify({ everest: 'x'.repeat(400000) });
    const pending = secureStorage.setItem(k, value);
    clearActiveKey();
    setActiveKey(key, 1);
    await warmCache(1);
    await expect(pending).resolves.toBe(true);
    expect(secureStorage.getItemSync(k)).toBe(value);
  });
});
