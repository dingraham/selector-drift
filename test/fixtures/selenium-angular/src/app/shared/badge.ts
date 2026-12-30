import { Component } from '@angular/core'

@Component({
  selector: 'app-badge',
  template: '<ng-content />',
  // What goes on the host element is declared here, not with @HostBinding
  host: { 'data-test': 'status-badge' },
})
export class Badge {}
