import { Component, input } from '@angular/core'

// Shared component with an inline template: appends its own suffixes to the id it receives
@Component({
  selector: 'app-card',
  template: `
    <section [attr.data-test]="dataTest() + '-card'">
      <h2 [attr.data-test]="dataTest() + '-card-title'">{{ title() }}</h2>
      <ng-content />
    </section>
  `,
})
export class Card {
  readonly dataTest = input.required<string>()
  readonly title = input('')
}
