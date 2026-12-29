import type { Locator, Page } from '@playwright/test'

export class TodoPage {
  readonly input: Locator

  constructor(private readonly page: Page) {
    this.input = page.getByTestId('new-todo-input')
  }

  item(id: number) {
    return this.page.getByTestId(`todo-${id}`)
  }

  card(name: string) {
    return this.page.getByTestId(`${name}-card`)
  }

  filterButton(name: string) {
    return this.page.locator(`[data-testid="filter-${name}"]`)
  }
}
