import { Component } from '@angular/core'

@Component({ selector: 'app-dashboard', templateUrl: './dashboard.component.html' })
export class DashboardComponent {
  active = true
  rows = [{ id: 1 }, { id: 2 }]
  widgets = [{ id: 'sales' }, { id: 'traffic' }]
  tabs = [
    { id: 'overview', testId: 'tab-overview' },
    { id: 'settings', testId: 'tab-settings' },
  ]
  // Bound in the template, which lives in another file: a loose match
  saveId = 'save-dashboard'
}
