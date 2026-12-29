const FILTERS = [
  { id: 'all', testId: 'filter-all' },
  { id: 'active', testId: 'filter-active' },
]

export function Filters({ onChange }: { onChange: (id: string) => void }) {
  return (
    <nav>
      {FILTERS.map((filter) => (
        <button key={filter.id} data-testid={filter.testId} onClick={() => onChange(filter.id)}>
          {filter.id}
        </button>
      ))}
    </nav>
  )
}
