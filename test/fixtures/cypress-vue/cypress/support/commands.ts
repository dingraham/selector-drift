Cypress.Commands.add("getBySel", (selector: string, ...args: unknown[]) => {
  return cy.get(`[data-test=${selector}]`, ...args);
});

Cypress.Commands.add(
  "findBySel",
  { prevSubject: true },
  (subject: HTMLElement, selector: string) => {
    return cy.wrap(subject).find(`[data-test="${selector}"]`);
  },
);
