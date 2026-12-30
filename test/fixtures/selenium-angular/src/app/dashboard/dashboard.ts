import { Component, signal } from '@angular/core'
import { Badge } from '../shared/badge'
import { Card } from '../shared/card'

@Component({
  selector: 'app-dashboard',
  imports: [Badge, Card],
  templateUrl: './dashboard.html',
})
export class Dashboard {
  protected readonly active = signal(true)
  protected readonly rows = [{ id: 1 }, { id: 2 }]
  protected readonly widgets = [{ id: 'sales' }, { id: 'traffic' }]
  protected readonly tabs = [
    { id: 'overview', testId: 'tab-overview' },
    { id: 'settings', testId: 'tab-settings' },
  ]
  // Bound in the template, which lives in another file: a loose match
  protected readonly saveId = 'save-dashboard'
}
