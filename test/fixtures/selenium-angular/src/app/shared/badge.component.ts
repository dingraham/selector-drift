import { Component, HostBinding } from '@angular/core'

@Component({ selector: 'app-badge', template: '<ng-content />' })
export class BadgeComponent {
  @HostBinding('attr.data-test') testId = 'status-badge'
}
