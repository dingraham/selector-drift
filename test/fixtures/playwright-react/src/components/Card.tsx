import type { ReactNode } from 'react'

// Shared component: appends its own suffixes to the test id it receives
export function Card({ testId, title, children }: { testId: string; title: string; children?: ReactNode }) {
  return (
    <section data-testid={`${testId}-card`}>
      <h2 data-testid={`${testId}-card-title`}>{title}</h2>
      {children}
    </section>
  )
}
