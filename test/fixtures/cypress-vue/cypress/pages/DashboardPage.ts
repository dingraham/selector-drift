export class DashboardPage {
  widget(name: string) {
    return cy.get(`[data-test="${name}-card"]`);
  }

  closeWidget(name: string) {
    return this.widget(name).find(`[data-test="${name}-card-close"]`).click();
  }
}
