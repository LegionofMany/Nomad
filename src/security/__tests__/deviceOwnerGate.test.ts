import { runDeviceOwnerGate, type LocalAuthLike } from '../deviceOwnerGate';

function fakeAuth(overrides: Partial<LocalAuthLike> = {}): LocalAuthLike {
  return {
    hasHardwareAsync: async () => true,
    isEnrolledAsync: async () => true,
    authenticateAsync: async () => ({ success: true }),
    ...overrides,
  };
}

describe('runDeviceOwnerGate', () => {
  it('lets the person through when the module is missing', async () => {
    expect(await runDeviceOwnerGate(null, 'x')).toEqual({ ok: true, method: 'not_available' });
  });

  it('lets the person through when there is no biometric hardware', async () => {
    const auth = fakeAuth({ hasHardwareAsync: async () => false });
    expect(await runDeviceOwnerGate(auth, 'x')).toEqual({ ok: true, method: 'not_available' });
  });

  it('lets the person through when nothing is enrolled', async () => {
    const auth = fakeAuth({ isEnrolledAsync: async () => false });
    expect(await runDeviceOwnerGate(auth, 'x')).toEqual({ ok: true, method: 'not_available' });
  });

  it('does not lock the person out if the capability check itself throws', async () => {
    const auth = fakeAuth({ hasHardwareAsync: async () => { throw new Error('boom'); } });
    expect(await runDeviceOwnerGate(auth, 'x')).toEqual({ ok: true, method: 'not_available' });
  });

  it('passes on a successful check and sends the prompt', async () => {
    const calls: string[] = [];
    const auth = fakeAuth({
      authenticateAsync: async (options) => { calls.push(options.promptMessage); return { success: true }; },
    });
    expect(await runDeviceOwnerGate(auth, 'Confirm it is you')).toEqual({ ok: true, method: 'biometric' });
    expect(calls).toEqual(['Confirm it is you']);
  });

  it('blocks and reports cancellation', async () => {
    const auth = fakeAuth({ authenticateAsync: async () => ({ success: false, error: 'user_cancel' }) });
    expect(await runDeviceOwnerGate(auth, 'x')).toEqual({ ok: false, reason: 'cancelled' });
  });

  it('blocks on a failed check', async () => {
    const auth = fakeAuth({ authenticateAsync: async () => ({ success: false, error: 'authentication_failed' }) });
    expect(await runDeviceOwnerGate(auth, 'x')).toEqual({ ok: false, reason: 'failed' });
  });

  it('blocks if the prompt itself throws', async () => {
    const auth = fakeAuth({ authenticateAsync: async () => { throw new Error('native crash'); } });
    expect(await runDeviceOwnerGate(auth, 'x')).toEqual({ ok: false, reason: 'failed' });
  });
});
