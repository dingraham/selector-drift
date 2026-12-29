import type { ReactNode } from 'react'

// Shared component: passes the test id straight through
export function Button({ testId, children }: { testId: string; children?: ReactNode }) {
  return <button data-testid={testId}>{children}</button>
}
