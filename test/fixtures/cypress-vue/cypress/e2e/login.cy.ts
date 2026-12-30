import { SELECTORS, el } from "../support/selectors";

describe("login", () => {
  beforeEach(() => {
    cy.visit("/login");
  });

  it("signs in", () => {
    el("login-form").should("be.visible");
    el(SELECTORS.login.email).type("user@example.com");
    cy.getBySel("login-password").type("hunter2");
    el("login-submit-btn").click(); // drift: renamed to login-submit-button
  });

  it("validates", () => {
    cy.getBySel("login-pasword").clear(); // typo
    cy.get('[data-test="login-form"]')
      .find('[data-test="login-remember"]')
      .check(); // removed
    cy.get('[data-test="login-form"]').findBySel("login-email").should("exist");
    // Asserting absence of something that can never exist is vacuous: also drift
    el("legacy-banner").should("not.exist");
    // selector-drift-ignore
    el("feature-flagged-thing").should("not.exist");
  });
});
