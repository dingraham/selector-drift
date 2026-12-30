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

  // Ids, classes, field names and text are checked like test attributes
  it('validates', async () => {
    await driver.findElement(By.id('email')).sendKeys('not-an-address')
    await driver.findElement(By.css('input[formcontrolname="password"]')).sendKeys('hunter2')
    await driver.findElement(By.xpath('//button[normalize-space()="Sign in"]')).click()
    await driver.wait(until.elementLocated(By.className('form-error')))
    await driver.findElement(By.css('.form-hint')) // drift: the class is form-error
    await driver.findElement(By.name('remember')) // no field has this name
    await driver.findElement(By.linkText('Forgot password?')) // written nowhere: a warning
  })
})
