import { test as base } from '@playwright/test'
import { TodoPage } from './pages/TodoPage'

// Page objects reach the tests as fixtures: no test constructs one, and each starts on the page
export const test = base.extend<{ todo: TodoPage }>({
  todo: async ({ page }, use) => {
    const todo = new TodoPage(page)
    await todo.goto()
    await use(todo)
  },
})

export { expect } from '@playwright/test'
