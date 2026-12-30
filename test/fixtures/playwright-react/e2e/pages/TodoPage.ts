import type { Locator, Page } from '@playwright/test'

export class TodoPage {
  readonly input: Locator
  readonly heading: Locator

  // Locators are made in the constructor: a field initialiser would run before `page` is set
  constructor(private readonly page: Page) {
    this.input = page.getByTestId('new-todo-input')
    this.heading = page.getByRole('heading', { name: 'Stats' })
  }

  async goto() {
    await this.page.goto('/')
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
