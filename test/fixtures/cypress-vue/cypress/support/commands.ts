Cypress.Commands.add("getBySel", (selector: string, ...args: unknown[]) => {
  return cy.get(`[data-test=${selector}]`, ...args);
});

Cypress.Commands.add(
  "findBySel",
  { prevSubject: "element" },
  (subject: JQuery<HTMLElement>, selector: string) => {
    return cy.wrap(subject).find(`[data-test="${selector}"]`);
  },
);

// Types for the commands above, so specs get completion and checking
declare global {
  namespace Cypress {
    interface Chainable {
      /** Gets the element whose `data-test` is `selector`. */
      getBySel(
        selector: string,
        ...args: unknown[]
      ): Chainable<JQuery<HTMLElement>>;
      /** Finds, inside the subject, the element whose `data-test` is `selector`. */
      findBySel(selector: string): Chainable<JQuery<HTMLElement>>;
    }
  }
}

export {};
