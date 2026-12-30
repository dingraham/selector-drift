import { expect, test } from './fixtures'

// Locators a user would recognise come first: role, label, text. They are checked too.
test('shows the list', async ({ page }) => {
  await expect(page.getByRole('navigation')).toBeVisible()
  await expect(page.getByLabel('New todo')).toBeFocused()
  await expect(page.locator('#todo-list')).toBeVisible()
  await expect(page.locator('.todo-item.done')).toHaveCount(0) // drift: the class is is-done
  await expect(page.getByRole('button', { name: 'Archive all' })).toBeHidden() // written nowhere: a warning
})
