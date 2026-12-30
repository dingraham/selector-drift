export function TodoItem({ todo }: { todo: { id: number; title: string; done: boolean } }) {
  return (
    <li data-testid={`todo-${todo.id}`} className={todo.done ? 'todo-item is-done' : 'todo-item'}>
      <input type="checkbox" data-testid="todo-toggle" checked={todo.done} readOnly />
      <span data-testid={todo.done ? 'status-done' : 'status-pending'}>{todo.title}</span>
    </li>
  )
}
