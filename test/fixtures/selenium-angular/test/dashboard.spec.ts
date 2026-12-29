import { By } from 'selenium-webdriver'
import { byTest, card, driver } from './helpers'

describe('dashboard', () => {
  it('shows cards and rows', async () => {
    await driver.findElement(card('revenue'))
    await driver.findElement(card('sales'))
    await driver.findElements(By.css('[data-test^="row-"]'))
    await driver.findElements(By.xpath('//li[starts-with(@data-test, "row-")]'))
    await driver.findElements(By.xpath('//*[contains(@data-test, "drawer")]')) // nothing renders *drawer*
  })

  it('shows status and tabs', async () => {
    await driver.findElement(byTest('status-active'))
    await driver.findElement(byTest('status-badge'))
    await driver.findElement(byTest('tab-overview')).click()
    await driver.findElement(byTest('tab-billing')).click() // no such tab
    await driver.findElement(byTest('save-dashboard')).click()
  })

  it('handles runtime values', async () => {
    const label = await driver.findElement(byTest('status-active')).getText()
    await driver.findElement(byTest(label)) // fully dynamic: reported as skipped
  })
})
