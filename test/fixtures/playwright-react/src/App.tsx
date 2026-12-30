import { Button } from './components/Button'
import { Card } from './components/Card'
import { Filters } from './components/Filters'
import { TodoItem } from './components/TodoItem'
import { TEST_IDS } from './testIds'

const EMPTY_STATE = 'empty-state'

export function App({ todos }: { todos: { id: number; title: string; done: boolean }[] }) {
  return (
    <main>
      <Card testId="stats" title="Stats" />
      <form data-testid="new-todo-form">
        <input data-testid="new-todo-input" aria-label="New todo" />
        <Button testId="add-todo">Add</Button>
      </form>
      <Filters onChange={() => {}} />
      {todos.length === 0 && <p data-testid={EMPTY_STATE}>Nothing to do</p>}
      <ul id="todo-list">
        {todos.map((todo) => (
          <TodoItem key={todo.id} todo={todo} />
        ))}
      </ul>
      <footer data-testid={TEST_IDS.footer}>
        <Button testId={TEST_IDS.clear}>Clear completed</Button>
      </footer>
    </main>
  )
}
