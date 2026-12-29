export const formatDataTest = (value: string) =>
  value
    .trim()
    .replace(/[&(),?%^]/g, "")
    .replace(/[\s_./]/g, "-")
    .replace(/-{2,}/g, "-")
    .toLowerCase();

/** The project's selector helper: detected automatically, no config needed. */
export const el = (selector: string, options?: Partial<Cypress.Timeoutable>) =>
  cy.get(`[data-test="${selector}"]`, options);

/** A helper built on a helper. */
export const card = (name: string) => el(`${name}-card`);

export enum Tab {
  Overview = "tab-overview",
  Settings = "tab-settings",
  Billing = "tab-billing",
}

export const SELECTORS = {
  login: {
    form: "login-form",
    email: "login-email",
  },
} as const;
