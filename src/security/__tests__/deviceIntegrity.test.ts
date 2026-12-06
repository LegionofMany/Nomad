import { deviceLooksCompromised, interpretDeviceIntegrity } from '../deviceIntegrity';

describe('interpretDeviceIntegrity', () => {
  it('reports unknown when the module is missing', async () => {
    expect(await interpretDeviceIntegrity(null)).toEqual({ physicalDevice: null, rooted: null });
  });

  it('reads a clean real phone', async () => {
    const report = await interpretDeviceIntegrity({ isDevice: true, isRootedExperimentalAsync: async () => false });
    expect(report).toEqual({ physicalDevice: true, rooted: false });
    expect(deviceLooksCompromised(report)).toBe(false);
  });

  it('flags a rooted phone', async () => {
    const report = await interpretDeviceIntegrity({ isDevice: true, isRootedExperimentalAsync: async () => true });
    expect(report.rooted).toBe(true);
    expect(deviceLooksCompromised(report)).toBe(true);
  });

  it('flags an emulator', async () => {
    const report = await interpretDeviceIntegrity({ isDevice: false, isRootedExperimentalAsync: async () => false });
    expect(report.physicalDevice).toBe(false);
    expect(deviceLooksCompromised(report)).toBe(true);
  });

  it('treats a throwing root check as unknown, not as clean', async () => {
    const report = await interpretDeviceIntegrity({
      isDevice: true,
      isRootedExperimentalAsync: async () => { throw new Error('unsupported'); },
    });
    expect(report.rooted).toBeNull();
    expect(deviceLooksCompromised(report)).toBe(false);
  });

  it('ignores values of the wrong type', async () => {
    const report = await interpretDeviceIntegrity({ isDevice: 'yes', isRootedExperimentalAsync: 'no' });
    expect(report).toEqual({ physicalDevice: null, rooted: null });
  });
});
