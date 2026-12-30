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

  it("knows the ids and names a rails form helper writes", async () => {
    const result = await check({
      cache: false,
      strict: true,
      cwd: project({
        "package.json": "{}",
        "app/views/users/new.html.erb": [
          "<%= form_for @user do |f| %>",
          "  <%= f.label :email %>",
          "  <%= f.text_field :email %>",
          "  <%= f.radio_button :plan, 'pro' %>",
          "  <%= f.check_box :role_ids %>",
          "  <%= f.submit 'Sign up' %>",
          "<% end %>",
          "<%= text_field_tag :q %>",
          "<%= check_box_tag 'filters[open]' %>",
        ].join("\n"),
        "spec/system/signup_spec.rb": [
          "within('#new_user') do",
          "  find('#user_email')",
          "  find('input[name=\"user[email]\"]')",
          "  find('#user_plan_pro')",
          "  find('input[name=\"user[role_ids][]\"]')",
          "end",
          "find('form.new_user')",
          "find('#q')",
          "find('#filters_open')",
          "find('input[name=\"filters[open]\"]')",
          "find('#user_gone')",
          "find('input[name=\"user[gone]\"]')",
          "find('#edit_account_7')",
        ].join("\n"),
      }),
    });
    expect(result.missing.map((f) => `${f.line} ${f.selector}`)).toEqual([
      "11 #user_gone",
      '12 [name="user[gone]"]',
      "13 #edit_account_7",
    ]);
  });

  it("knows the ids and names a django, flask or symfony form field gets", async () => {
    const result = await check({
      cache: false,
      strict: true,
      cwd: project({
        "package.json": "{}",
        "templates/login.html": [
          "<form method='post'>{% csrf_token %}",
          "  {{ form.email.label_tag }} {{ form.email }}",
          '  {% render_field login_form.password class="form-control" %}',
          "  {{ form.non_field_errors }}",
          "  <p>{{ user.nickname }}</p>",
          "</form>",
        ].join("\n"),
        "templates/signup.html.twig": "{{ form_row(signupForm.company) }}",
        "tests/test_login.py": [
          "from selenium.webdriver.common.by import By",
          'driver.find_element(By.ID, "id_email")',
          'driver.find_element(By.NAME, "email")',
          'driver.find_element(By.ID, "id_password")',
          'driver.find_element(By.ID, "email")',
          'driver.find_element(By.ID, "signup_company")',
          'driver.find_element(By.NAME, "signup[company]")',
          'driver.find_element(By.ID, "id_gone")',
          'driver.find_element(By.ID, "id_nickname")',
          'driver.find_element(By.ID, "id_non_field_errors")',
        ].join("\n"),
      }),
    });
    expect(result.missing.map((f) => `${f.line} ${f.selector}`)).toEqual([
      "8 #id_gone",
      "9 #id_nickname",
      "10 #id_non_field_errors",
    ]);
  });

  it("takes a form written out whole to have fields it cannot name", async () => {
    const files = {
      "package.json": "{}",
      "templates/login.html": "<form method='post'>{{ form.as_p }}</form>",
      "tests/test_login.py": [
        "from selenium.webdriver.common.by import By",
        'driver.find_element(By.ID, "id_email")',
        'driver.find_element(By.ID, "gone-id")',
      ].join("\n"),
    };
    const lines = async (strict: boolean) =>
      (await check({ cache: false, strict, cwd: project(files) })).missing.map(
        (f) => `${f.line} ${f.selector}`,
      );
    // Django starts the id of every field with `id_`: which fields there are, it can't see
    expect(await lines(false)).toEqual(["3 #gone-id"]);
    expect(await lines(true)).toEqual(["2 #id_email", "3 #gone-id"]);
  });

  it("knows the ids and names asp.net and laravel helpers write", async () => {
    const result = await check({
      cache: false,
      strict: true,
      cwd: project({
        "package.json": "{}",
        "Views/Account/Login.cshtml": [
          '<input asp-for="Input.Email" class="form-control" />',
          '<label asp-for="Password"></label>',
          "@Html.TextBoxFor(m => m.Address.City)",
          '@Html.CheckBox("RememberMe")',
        ].join("\n"),
        "resources/views/login.blade.php": "{!! Form::text('nickname') !!}",
        "tests/LoginTests.cs": [
          'driver.FindElement(By.Id("Input_Email"));',
          'driver.FindElement(By.Name("Input.Email"));',
          'driver.FindElement(By.Id("Password"));',
          'driver.FindElement(By.Id("Address_City"));',
          'driver.FindElement(By.Name("RememberMe"));',
          'driver.FindElement(By.Name("nickname"));',
          'driver.FindElement(By.Id("Input_Gone"));',
        ].join("\n"),
      }),
    });
    expect(result.missing.map((f) => `${f.line} ${f.selector}`)).toEqual([
      "7 #Input_Gone",
    ]);
  });

  it("leaves the plain names of a test that drives no browser alone", async () => {
    const nothing = { missing: [], warnings: [] };
    expect(
      await run("src/test/java/com/example/OrderTest.java", [
        "import static org.assertj.core.api.Assertions.assertThat;",
        'assertThat(order).hasId("ORD-1");',
        'Country country = Country.byName("France");',
        'Locale locale = Locales.byId("en-GB");',
        'Object service = registry.locator("com.example.Foo");',
        'assertThat(node).hasClass("leaf");',
        'String title = Titles.byText("Mr");',
        'assertThat(element).hasAttribute("name", "root");',
      ]),
    ).toEqual(nothing);
    expect(
      await run("tests/test_models.py", [
        'country = Country.by_name("France")',
        'assert order.has_id("ORD-1")',
        'assert widget.get_by_text("Mr")',
      ]),
    ).toEqual(nothing);
    expect(
      await run("tests/ModelTests.cs", [
        'var country = Countries.ByName("France");',
        'Assert.True(order.HasId("ORD-1"));',
      ]),
    ).toEqual(nothing);
    expect(
      await run("spec/models/user_spec.rb", [
        "first('a.b')",
        "all('x.y')",
        "check 'Remember me'",
        "choose 'Blue'",
        "expect(list).to have_selector('li.item')",
      ]),
    ).toEqual(nothing);
  });

  it("knows a browser test by what it imports, calls or is filed under", async () => {
    // Selenide, named by its import
    expect(
      await run("src/test/java/com/example/SaveTest.java", [
        "import static com.codeborne.selenide.Selenide.*;",
        '$(byId("gone-id")).click();',
        '$("#present").shouldHave(cssClass("gone-class"));',
      ]),
    ).toEqual({ missing: ["2 #gone-id", "3 .gone-class"], warnings: [] });
    // The page pytest hands to a test, and the driver a fixture hands over: no import
    expect(
      await run("tests/test_page.py", [
        "def test_login(page):",
        '    page.goto("/login")',
        '    page.locator("#present").locator(".gone-chained").click()',
        '    page.get_by_text("Gone text").click()',
      ]),
    ).toEqual({ missing: ["3 .gone-chained"], warnings: ['4 "Gone text"'] });
    expect(
      await run("tests/test_driver.py", [
        "def test_login(driver):",
        '    driver.find_element("id", "gone-id").click()',
      ]),
    ).toEqual({ missing: ["2 #gone-id"], warnings: [] });
    // A page object that is only ever handed its page
    expect(
      await run("tests/pages/login.py", [
        "class LoginPage:",
        "    def __init__(self, page):",
        '        self.save = page.click(".gone-clicked")',
      ]),
    ).toEqual({ missing: ["3 .gone-clicked"], warnings: [] });
    // Capybara is required once for the suite: its specs are known by their folder or by visit
    expect(
      await run("spec/features/login_spec.rb", ["find('.gone-in-feature')"]),
    ).toEqual({ missing: ["1 .gone-in-feature"], warnings: [] });
    expect(
      await run("spec/login_spec.rb", [
        "visit '/login'",
        "find('.gone-after-visit')",
      ]),
    ).toEqual({ missing: ["2 .gone-after-visit"], warnings: [] });
  });

  it("does not look for what is asserted to be absent", async () => {
    expect(
      await run("src/test/java/com/example/StateTest.java", [
        "import static com.codeborne.selenide.Selenide.*;",
        '$("#present").shouldNotHave(cssClass("disabled"));',
        '$("#present").shouldNot(have(cssClass("hidden")));',
        '$("#present").shouldNotBe(cssClass("busy"));',
        '$("#present").shouldNotHave(text("Typed"), cssClass("stale"));',
        '$("#present").shouldHave(not(cssClass("loading")));',
        'assertThat(page.locator("#present")).not().hasAttribute("name", "x");',
        'assertThat(page.locator("#present")).not().hasClass("y");',
        '$("#present").shouldHave(cssClass("really-gone"));',
        '$("#present").shouldNotBe(visible); $("#gone-after").shouldHave(cssClass("also-gone"));',
      ]),
    ).toEqual({
      missing: ["9 .really-gone", "10 #gone-after", "10 .also-gone"],
      warnings: [],
    });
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
