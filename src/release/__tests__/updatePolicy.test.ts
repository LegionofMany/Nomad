import {
  compareVersions,
  decideUpdate,
  fetchUpdatePolicy,
  parseUpdatePolicy,
  type FetchLike,
} from '../updatePolicy';

const reply = (body: string, ok = true): FetchLike => async () => ({ ok, status: ok ? 200 : 404, text: async () => body });

describe('compareVersions', () => {
  it('orders versions numerically, not as text', () => {
    expect(compareVersions('1.2.0', '1.10.0')).toBeLessThan(0);
    expect(compareVersions('2.0.0', '1.9.9')).toBeGreaterThan(0);
  });

  it('treats missing parts as zero', () => {
    expect(compareVersions('1.2', '1.2.0')).toBe(0);
    expect(compareVersions('1', '1.0.0.0')).toBe(0);
  });
});

describe('parseUpdatePolicy', () => {
  it('accepts a normal file', () => {
    expect(parseUpdatePolicy({
      minimumVersion: '1.0.0',
      latestVersion: '1.2.0',
      message: '  Please   update  ',
      updateUrl: 'https://play.google.com/store/apps/details?id=x',
    })).toEqual({
      minimumVersion: '1.0.0',
      latestVersion: '1.2.0',
      message: 'Please update',
      updateUrl: 'https://play.google.com/store/apps/details?id=x',
    });
  });

  it('accepts empty optional fields', () => {
    expect(parseUpdatePolicy({ minimumVersion: '', latestVersion: '1.0.0', message: '', updateUrl: '' })).toEqual({ latestVersion: '1.0.0' });
  });

  it('rejects files that are not objects or have a broken version', () => {
    expect(parseUpdatePolicy(null)).toBeNull();
    expect(parseUpdatePolicy([])).toBeNull();
    expect(parseUpdatePolicy('1.0.0')).toBeNull();
    expect(parseUpdatePolicy({ minimumVersion: 'latest' })).toBeNull();
    expect(parseUpdatePolicy({ latestVersion: '1.0.0-beta' })).toBeNull();
  });

  it('drops links that are not https and cuts long messages', () => {
    const parsed = parseUpdatePolicy({ updateUrl: 'http://example.com', message: 'x'.repeat(1000) });
    expect(parsed?.updateUrl).toBeUndefined();
    expect(parsed?.message?.length).toBe(300);
    expect(parseUpdatePolicy({ updateUrl: 'javascript:alert(1)' })?.updateUrl).toBeUndefined();
  });
});

describe('decideUpdate', () => {
  it('says nothing without a policy or with a broken installed version', () => {
    expect(decideUpdate('1.0.0', null).level).toBe('none');
    expect(decideUpdate('dev', { minimumVersion: '1.0.0' }).level).toBe('none');
  });

  it('says nothing when up to date', () => {
    expect(decideUpdate('1.2.0', { minimumVersion: '1.0.0', latestVersion: '1.2.0' }).level).toBe('none');
  });

  it('recommends an update when behind the latest version', () => {
    const decision = decideUpdate('1.0.0', { minimumVersion: '1.0.0', latestVersion: '1.2.0', updateUrl: 'https://example.com/u' });
    expect(decision.level).toBe('recommended');
    expect(decision.message).toContain('1.2.0');
    expect(decision.updateUrl).toBe('https://example.com/u');
  });

  it('marks the build as required when under the minimum, and prefers the custom message', () => {
    expect(decideUpdate('0.9.0', { minimumVersion: '1.0.0' }).level).toBe('required');
    expect(decideUpdate('0.9.0', { minimumVersion: '1.0.0', message: 'Old wallets cannot be rebuilt' }).message).toBe('Old wallets cannot be rebuilt');
  });
});

describe('fetchUpdatePolicy', () => {
  it('returns the parsed file', async () => {
    const policy = await fetchUpdatePolicy('https://example.com/app-version.json', reply('{"latestVersion":"2.0.0"}'));
    expect(policy).toEqual({ latestVersion: '2.0.0' });
  });

  it('fails quietly on every kind of problem', async () => {
    expect(await fetchUpdatePolicy('http://example.com/a.json', reply('{}'))).toBeNull();
    expect(await fetchUpdatePolicy('https://example.com/a.json', reply('{}', false))).toBeNull();
    expect(await fetchUpdatePolicy('https://example.com/a.json', reply('not json'))).toBeNull();
    expect(await fetchUpdatePolicy('https://example.com/a.json', async () => { throw new Error('offline'); })).toBeNull();
  });

  it('gives up when the server is too slow', async () => {
    const never: FetchLike = () => new Promise(() => {});
    expect(await fetchUpdatePolicy('https://example.com/a.json', never, 20)).toBeNull();
  });
});
