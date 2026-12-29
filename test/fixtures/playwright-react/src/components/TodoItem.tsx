export function TodoItem({ todo }: { todo: { id: number; title: string; done: boolean } }) {
  return (
    <li data-testid={`todo-${todo.id}`}>
      <input type="checkbox" data-testid="todo-toggle" checked={todo.done} />
      <span data-testid={todo.done ? 'status-done' : 'status-pending'}>{todo.title}</span>
    </li>
  )
}
