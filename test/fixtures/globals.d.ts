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
  interface TestType<Fixtures> {
    (name: string, fn: (fixtures: Fixtures) => Promise<void>): void
    extend<Added>(fixtures: {
      [Name in keyof Added]: (
        fixtures: Fixtures & Added,
        use: (value: Added[Name]) => Promise<void>,
      ) => Promise<void>
    }): TestType<Fixtures & Added>
  }
  export const test: TestType<{ page: Page }>
  export const expect: (actual: unknown) => any
  export const defineConfig: (config: object) => object
  export const devices: Record<string, object>
}

// Cypress's config helper
declare module 'cypress' {
  export const defineConfig: (config: object) => object
}

// Node, as far as the config files use it
declare const process: { env: Record<string, string | undefined> }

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
declare function beforeEach(fn: () => void | Promise<void>): void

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
