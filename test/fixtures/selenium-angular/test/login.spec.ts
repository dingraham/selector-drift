import { By, until } from 'selenium-webdriver'
import { byTest, byTestXpath, driver } from './helpers'

describe('login', () => {
  it('signs in', async () => {
    await driver.findElement(byTest('login-form'))
    await driver.findElement(By.css('[data-test="login-email"]')).sendKeys('user@example.com')
    await driver.findElement(By.xpath('//input[@data-test="login-password"]')).sendKeys('hunter2')
    await driver.findElement(byTest('login-submit-btn')).click() // drift: renamed
    await driver.findElement(By.xpath('//p[@data-test="login-eror"]')) // typo
    await driver.wait(until.elementLocated(byTestXpath('login-welcome'))) // removed
  })
})
