/** The version number of the installed app, as set in app.json. */
export function getAppVersion(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return String(require('../app.json').expo?.version ?? 'unknown');
  } catch {
    return 'unknown';
  }
}
