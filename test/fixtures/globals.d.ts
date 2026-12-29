/**
 * Minimal stand-ins for the test-framework globals the fixtures use. Deliberately loose:
 * the fixtures exist to be read by selector-drift, not to be run.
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

// Playwright
declare module '@playwright/test' {
  export type Page = any
  export type Locator = any
  export const test: (name: string, fn: (fixtures: { page: Page }) => Promise<void>) => void
  export const expect: (actual: unknown) => any
  export const defineConfig: (config: object) => object
}

// React
declare module 'react' {
  export type ReactNode = unknown
}
declare namespace JSX {
  interface Element {}
  interface ElementChildrenAttribute {
    children: {}
  }
  interface IntrinsicAttributes {
    key?: string | number
  }
  interface IntrinsicElements {
    [element: string]: any
  }
}

// Mocha hooks
declare function before(fn: () => void | Promise<void>): void

// Selenium
declare module 'selenium-webdriver' {
  export type WebDriver = any
  export const Builder: any
  export const By: any
  export const until: any
}

// Angular
declare module '@angular/core' {
  export const Component: any
  export const Input: any
  export const HostBinding: any
}
