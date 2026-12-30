import { Builder, By, type WebDriver } from 'selenium-webdriver'

export let driver: WebDriver

before(async () => {
  driver = await new Builder().forBrowser('chrome').build()
})

after(async () => {
  await driver.quit()
})

/** The project's locator helpers: detected automatically. */
export const byTest = (name: string) => By.css(`[data-test="${name}"]`)
export const byTestXpath = (name: string) => By.xpath(`//*[@data-test="${name}"]`)
export const card = (name: string) => byTest(`${name}-card`)
