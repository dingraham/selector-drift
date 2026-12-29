/**
 * Minimal stand-ins for the test-framework globals the fixtures use. Deliberately loose:
 * the fixtures exist to be read by selector-check, not to be run.
 */

// Mocha (bundled with Cypress)
declare function describe(name: string, fn: () => void): void;
declare function it(name: string, fn: () => void): void;

// Cypress
declare const cy: any;
declare const Cypress: any;
declare namespace Cypress {
  interface Timeoutable {
    timeout: number;
  }
}
