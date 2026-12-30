import { expect, test } from './fixtures'
import { TEST_IDS } from './testIds'
// `todo` is the page object, handed in as a fixture: see ./fixtures.ts

test('adds a todo', async ({ page, todo }) => {
  await expect(todo.heading).toBeVisible()
  await expect(page.getByTestId('new-todo-form')).toBeVisible()
  await todo.input.fill('milk')
  await page.getByTestId('add-todo').click()
  await page.getByTestId('add-todo-btn').click() // drift: renamed to add-todo
  await expect(todo.item(1)).toBeVisible()
  await expect(page.getByTestId('status-done')).toHaveCount(0)
  await expect(page.getByTestId('status-archived')).toHaveCount(0) // no such status
  await expect(page.getByTestId(/todo-\d+/)).toHaveCount(1) // a RegExp is checked as the pattern *todo-*
})

test('filters and layout', async ({ page, todo }) => {
  await expect(page.getByRole('button', { name: 'Clear completed' })).toBeVisible()
  await todo.filterButton('active').click()
  await todo.filterButton('completed').click() // no such filter
  await expect(todo.card('stats')).toBeVisible()
  await expect(page.getByTestId('stats-card-title')).toHaveText('Stats')
  await expect(page.locator('[data-testid="app-footer"]')).toBeVisible()
  await page.locator('[data-testid="clear-completed"]').filter({ hasText: 'Clear' }).click()
  await expect(page.locator('[data-testid="sidebar"]')).toBeHidden() // removed
  await expect(page.getByTestId(TEST_IDS.emptyState)).toBeVisible()
  await expect(page.getByTestId(TEST_IDS.banner)).toBeHidden() // removed
})
