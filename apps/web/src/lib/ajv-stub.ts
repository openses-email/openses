/**
 * Stand-in for ajv/dist/2020.js, used only by @bible-strong/avatar-core.
 *
 * Ajv compiles its validators with `new Function`, which the dashboard's Content-Security-Policy
 * (script-src 'self' https:, no 'unsafe-eval') blocks, so the avatar crashed the page. The only
 * character we load is our own sesi.avatar.json, checked in Avatar Lab, so its validator can
 * accept everything. See vite.config.ts.
 */
type Validator = ((data: unknown) => boolean) & { errors: null };

export class Ajv2020 {
  constructor(_options?: unknown) {}
  compile(_schema: unknown): Validator {
    return Object.assign(() => true, { errors: null });
  }
}

export default Ajv2020;
