import { describe, expect, it } from "vitest";
import { check } from "../src/index.js";
import { project } from "./helpers.js";

/**
 * Test files in languages that are read as text, not parsed: the ids, classes, names and text
 * their calls ask for.
 */
const SRC = {
  "package.json": "{}",
  "src/index.html": `
    <main id="present" class="shown">
      <label for="email">Email address</label>
      <input id="email" name="email" placeholder="you@example.com" />
      <button class="btn btn-primary">Sign in</button>
      <a href="/help">Read more</a>
    </main>
  `,
};

const run = async (file: string, lines: string[]) => {
  const result = await check({
    cwd: project({ ...SRC, [file]: lines.join("\n") }),
    cache: false,
    tests: [file],
  });
  return {
    missing: result.missing.map((f) => `${f.line} ${f.selector}`),
    warnings: result.warnings.map((f) => `${f.line} ${f.selector}`),
  };
};

describe("ids, classes, names and text in other languages", () => {
  it("reads selenium and selenide in java", async () => {
    expect(
      await run("e2e/LoginTest.java", [
        'driver.findElement(By.id("present")).click();',
        'driver.findElement(By.id("gone-id")).click();',
        'driver.findElement(By.className("gone-class"));',
        'driver.findElement(By.name("gone-name")).sendKeys("Typed by the test");',
        'driver.findElement(By.cssSelector("main.shown input[name=\\"gone-css-name\\"]"));',
        "driver.findElement(By.xpath(\"//button[@id='gone-xpath']\"));",
        'driver.findElement(By.linkText("Read more"));',
        'driver.findElement(By.partialLinkText("Gone link"));',
        '$("#gone-selenide").shouldHave(cssClass("gone-condition"));',
        '$$(".btn").findBy(text("Typed by the test"));',
        '$(byText("Gone by text")).click();',
        "$x(\"//*[@id='gone-selenide-xpath']\");",
        'driver.findElement(By.id("row-" + id));',
        'driver.findElement(By.tagName("main"));',
      ]),
    ).toEqual({
      missing: [
        "2 #gone-id",
        "3 .gone-class",
        '4 [name="gone-name"]',
        '5 [name="gone-css-name"]',
        "6 #gone-xpath",
        "9 #gone-selenide",
        "9 .gone-condition",
        "12 #gone-selenide-xpath",
        "13 #row-*",
      ],
      warnings: ['8 "Gone link"', '11 "Gone by text"'],
    });
  });

  it("reads selenium and playwright in python", async () => {
    expect(
      await run("tests/test_login.py", [
        'LOGIN = (By.ID, "gone-tuple")',
        'driver.find_element(By.ID, "present").click()',
        "driver.find_element(By.CLASS_NAME, 'gone-class')",
        'driver.find_element(By.CSS_SELECTOR, f"#row-{row_id} .gone-in-f-string")',
        'driver.find_element(By.XPATH, \'//input[@name="gone-xpath-name"]\').send_keys("Typed by the test")',
        'driver.find_element(By.LINK_TEXT, "Gone link")',
        'page.locator("#gone-locator").click()',
        'page.click("button.gone-clicked")',
        'page.fill("#email", "Typed by the test")',
        'page.get_by_role("button", name="Sign in").click()',
        'page.get_by_role("button", name="Sign out").click()',
        'page.get_by_label("Email address").fill("Also typed")',
        'page.get_by_placeholder("gone placeholder")',
        'page.get_by_text("Typed by the test")',
        'expect(page.locator("main")).to_have_class("gone-asserted")',
        'expect(page.locator("main")).not_to_have_class("never-there")',
        'expect(page.locator("input")).to_have_attribute("name", "gone-attribute")',
        'page.locator("li").filter(has_text="Gone filter")',
        'response = client.get("/users.json")',
      ]),
    ).toEqual({
      missing: [
        "1 #gone-tuple",
        "3 .gone-class",
        "4 #row-*",
        "4 .gone-in-f-string",
        '5 [name="gone-xpath-name"]',
        "7 #gone-locator",
        "8 .gone-clicked",
        "15 .gone-asserted",
        '17 [name="gone-attribute"]',
      ],
      warnings: [
        '6 "Gone link"',
        '11 "Sign out"',
        '13 "gone placeholder"',
        '18 "Gone filter"',
      ],
    });
  });

  it("reads selenium and playwright in c#", async () => {
    expect(
      await run("tests/LoginTests.cs", [
        'driver.FindElement(By.Id("present")).Click();',
        'driver.FindElement(By.Id("gone-id")).SendKeys("Typed by the test");',
        'driver.FindElement(By.ClassName("gone-class"));',
        'driver.FindElement(By.CssSelector(".shown .gone-css"));',
        'driver.FindElement(By.XPath(@"//input[@name=""gone-verbatim""]"));',
        'driver.FindElement(By.Name($"field-{index}"));',
        'await Page.Locator("#gone-locator").ClickAsync();',
        'await Page.ClickAsync(".gone-clicked");',
        'await Page.FillAsync("#email", "Typed by the test");',
        'await Page.GetByRole(AriaRole.Button, new() { Name = "Sign in" }).ClickAsync();',
        'await Page.GetByRole(AriaRole.Button, new() { Name = "Sign out" }).ClickAsync();',
        'await Page.GetByLabel("Gone label").FillAsync("Also typed");',
        'await Expect(Page.Locator("main")).ToHaveClassAsync("gone-asserted");',
        'await Expect(Page.Locator("main")).Not.ToHaveClassAsync("never-there");',
        'await Expect(Page.Locator("input")).ToHaveAttributeAsync("name", "gone-attribute");',
        'Page.Locator("li", new() { HasText = "Gone filter" });',
      ]),
    ).toEqual({
      missing: [
        "2 #gone-id",
        "3 .gone-class",
        "4 .gone-css",
        '5 [name="gone-verbatim"]',
        '6 [name="field-*"]',
        "7 #gone-locator",
        "8 .gone-clicked",
        "13 .gone-asserted",
        '15 [name="gone-attribute"]',
      ],
      warnings: ['11 "Sign out"', '12 "Gone label"', '16 "Gone filter"'],
    });
  });

  it("reads playwright in java", async () => {
    expect(
      await run("e2e/LoginPlaywrightTest.java", [
        'page.locator("#gone-locator").click();',
        'page.getByRole(AriaRole.BUTTON, new Page.GetByRoleOptions().setName("Sign out")).click();',
        'page.getByText("Sign in").click();',
        'assertThat(page.locator("main")).hasClass("gone-asserted");',
        'assertThat(page.locator("main")).not().hasClass("never-there");',
        'page.locator("li", new Page.LocatorOptions().setHasText("Gone filter"));',
      ]),
    ).toEqual({
      missing: ["1 #gone-locator", "4 .gone-asserted"],
      warnings: ['2 "Sign out"', '6 "Gone filter"'],
    });
  });

  it("reads capybara in ruby", async () => {
    expect(
      await run("spec/system/login_spec.rb", [
        "find('#present').click",
        'find("#gone-find").click',
        "within '.gone-within' do",
        "  fill_in 'Email address', with: 'Typed by the test'",
        "  click_button 'Sign in'",
        "  click_on 'Gone button'",
        "end",
        "expect(page).to have_css('.gone-expected')",
        "expect(page).to have_no_selector(:xpath, '//*[@id=\"gone-xpath\"]')",
        "find(:id, 'gone-by-kind')",
        "find_by_id('gone-by-id')",
        'find("#row-#{row.id}")',
        "expect(page).to have_content('Typed by the test')",
        "User.find('not-a-selector.rb')",
      ]),
    ).toEqual({
      missing: [
        "2 #gone-find",
        "3 .gone-within",
        "8 .gone-expected",
        "9 #gone-xpath",
        "10 #gone-by-kind",
        "11 #gone-by-id",
        "12 #row-*",
      ],
      warnings: ['6 "Gone button"'],
    });
  });

  it("reads selenium in ruby, and a strategy given by name", async () => {
    expect(
      await run("spec/login_spec.rb", [
        "driver.find_element(id: 'present')",
        "driver.find_element(id: 'gone-id')",
        "driver.find_elements(class: 'gone-class')",
        "driver.find_element(:css, '.shown .gone-css')",
        "driver.find_element(:xpath, \"//*[@id='gone-xpath']\")",
        "wait.until { driver.find_element(name: 'gone-name') }",
        "driver.find_element(link_text: 'Gone link')",
        "driver.find_element(tag_name: 'main')",
        "User.find_by(id: 'not-a-selector')",
      ]),
    ).toEqual({
      missing: [
        "2 #gone-id",
        "3 .gone-class",
        "4 .gone-css",
        "5 #gone-xpath",
        '6 [name="gone-name"]',
      ],
      warnings: ['7 "Gone link"'],
    });
    expect(
      await run("tests/test_by_name.py", [
        'driver.find_element("id", "gone-id")',
        'driver.find_elements("css selector", ".gone-css")',
        'driver.find_element(by=By.CLASS_NAME, value="gone-class")',
        'driver.find_element("tag name", "main")',
      ]),
    ).toEqual({
      missing: ["1 #gone-id", "2 .gone-css", "3 .gone-class"],
      warnings: [],
    });
  });

  it("finds a python project's tests and templates without a config", async () => {
    const result = await check({
      cache: false,
      cwd: project({
        "package.json": "{}",
        "templates/login.html": `
          {% extends "base.html" %}
          <form id="login" class="card {% if error %}has-error{% endif %}">
            <input name="email" data-testid="login-email" />
            <button type="submit">{% trans "Sign in" %}</button>
          </form>
        `,
        "tests/test_login.py": [
          "def test_login(page):",
          '    page.locator("#login.card").wait_for()',
          '    page.locator(".has-error").wait_for()',
          '    page.get_by_test_id("login-email").fill("me@example.com")',
          '    page.get_by_role("button", name="Sign in").click()',
          '    page.locator("#gone-form").wait_for()',
          '    page.get_by_test_id("gone-test-id").click()',
        ].join("\n"),
      }),
    });
    expect(result.detected).toEqual({ tests: "default", source: "default" });
    expect(result.missing.map((f) => `${f.line} ${f.selector}`)).toEqual([
      "6 #gone-form",
      "7 gone-test-id",
    ]);
    expect(result.warnings).toEqual([]);
  });

  it("finds a rails project's specs and views, haml included", async () => {
    const result = await check({
      cache: false,
      strict: true,
      cwd: project({
        "package.json": "{}",
        "app/views/sessions/new.html.haml": [
          "%main#session.layout",
          "  %form.card{ action: sessions_path }",
          '    %input(name="email" type="email")',
          "    .actions",
          "      %button.btn.btn-primary= t('.sign_in')",
        ].join("\n"),
        "config/locales/en.yml":
          "en:\n  sessions:\n    new:\n      sign_in: Sign in\n",
        "spec/system/login_spec.rb": [
          "find('#session.layout')",
          "find('form.card .actions .btn-primary')",
          "find('input[name=\"email\"]')",
          "click_button 'Sign in'",
          "find('.gone-class')",
          "click_on 'Gone button'",
        ].join("\n"),
      }),
    });
    expect(result.missing.map((f) => `${f.line} ${f.selector}`)).toEqual([
      "5 .gone-class",
    ]);
    expect(result.warnings.map((f) => `${f.line} ${f.selector}`)).toEqual([
      '6 "Gone button"',
    ]);
  });

  it("still reads test attributes, and says nothing of other strings", async () => {
    expect(
      await run("tests/test_mixed.py", [
        "page.locator(\"[data-test='gone-test-id'] .gone-beside-it\")",
        'logger.info("Loaded #main in .5s")',
        'requests.get("https://example.com/a.b#c")',
        'config = {"id": "x", "name": "y"}',
      ]),
    ).toEqual({
      missing: ["1 .gone-beside-it", "1 gone-test-id"],
      warnings: [],
    });
  });

  it("reads the test id attribute a python suite sets, and other template languages", async () => {
    const result = await check({
      cache: false,
      strict: true,
      cwd: project({
        "package.json": "{}",
        "templates/login.html.twig": `<button data-pw="in-twig" class="{{ kind }} btn">{{ 'Sign in'|trans }}</button>`,
        "src/views/login.ejs": `<button data-pw="in-ejs" id="<%= prefix %>-save"><%= label %></button>`,
        "tests/conftest.py": [
          "@pytest.fixture(scope='session', autouse=True)",
          "def test_id_attribute(playwright):",
          '    playwright.selectors.set_test_id_attribute("data-pw")',
        ].join("\n"),
        "tests/test_login.py": [
          'page.get_by_test_id("in-twig")',
          'page.get_by_test_id("in-ejs")',
          'page.get_by_test_id("gone")',
          'page.locator(".btn")',
        ].join("\n"),
      }),
    });
    expect(result.missing.map((f) => `${f.line} ${f.selector}`)).toEqual([
      "3 gone",
    ]);
  });

  it("checks a value filled in at runtime by its static part", async () => {
    expect(
      await run("tests/RowTests.cs", [
        'Page.Locator($"#row-{id}");',
        'Page.GetByTestId($"card-{id}");',
        'Page.GetByTestId("cell-" + id);',
      ]),
    ).toEqual({ missing: ["1 #row-*", "2 card-*", "3 cell-*"], warnings: [] });
    expect(
      await run("tests/test_rows.py", [
        'page.locator(f"#row-{row_id}")',
        'page.get_by_test_id(f"card-{row_id}")',
        'page.locator("#item-{}".format(n))',
        "page.locator(\"[data-test='tile-%s']\" % name)",
      ]),
    ).toEqual({
      missing: ["1 #row-*", "2 card-*", "3 #item-*", "4 tile-*"],
      warnings: [],
    });
    expect(
      await run("src/test/kotlin/RowTest.kt", [
        'driver.findElement(By.id("row-$id"))',
        'driver.findElement(By.id("item-${n}"))',
      ]),
    ).toEqual({ missing: ["1 #row-*", "2 #item-*"], warnings: [] });
  });
});
