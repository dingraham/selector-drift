import { DashboardPage } from "../pages/DashboardPage";
import { Tab, card, el, formatDataTest } from "../support/selectors";

const page = new DashboardPage();
const tabSelector = (name: string) => `tab-${name}`;

describe("dashboard", () => {
  beforeEach(() => {
    cy.visit("/dashboard");
  });

  it("shows cards", () => {
    card("revenue").should("be.visible");
    page.widget("traffic").should("be.visible");
    page.closeWidget("sales");
  });

  it("shows rows", () => {
    cy.wrap(42).then((id: number) => {
      el(`row-${id}`).should("exist");
    });
    cy.get('[data-test^="row-"]').should("have.length", 3);
    cy.get('[data-test$="-drawer"]').should("not.exist"); // nothing renders *-drawer
  });

  it("shows status", () => {
    const statuses = ["status-active", "status-inactive", "status-archived"];
    statuses.forEach((status) => {
      el(status).should("exist"); // status-archived was removed
    });
  });

  it("switches tabs", () => {
    el(Tab.Overview).click();
    el(Tab.Billing).click(); // no such tab
    el(tabSelector("settings")).click();
    el(tabSelector("profile")).click(); // no such tab
    el(formatDataTest("Menu Item Home")).click();
  });

  it("handles runtime values", () => {
    cy.wrap([{ selector: "unknown" }]).each((item: { selector: string }) => {
      el(item.selector).should("exist"); // fully dynamic: reported as skipped
    });
  });
});
