// Test attributes are the first choice, but not every selector is one. Ids, classes, `name`
// attributes and text are checked against the source as well.
describe("navigation", () => {
  beforeEach(() => {
    cy.visit("/");
  });

  it("shows the menu", () => {
    cy.get("#main-nav").should("be.visible");
    cy.get(".nav-item.is-active").should("have.length", 1);
    cy.get(".nav-item--pinned").should("not.exist"); // no such class
    cy.contains("button", "Sign in").should("be.visible");
    cy.contains("Sign up").should("not.exist"); // written nowhere: a warning
  });

  it("searches", () => {
    cy.get('input[name="query"]').type("overdue");
    cy.get('[placeholder="Search invoices"]').should("have.value", "overdue");
    cy.get('input[name="scope"]').check(); // no field has this name
    cy.get("#search-results").should("exist"); // drift: the id is results
  });
});
