import { describe, expect, it } from "vitest";
import { attributePrefix, encode, show } from "../src/kinds.js";
import {
  selectorParts,
  textParts,
  valueParts,
  type Wanted,
} from "../src/selector.js";
import { WILD } from "../src/sym.js";

const want: Wanted = {
  ids: true,
  classes: true,
  text: false,
  loose: true,
  attributes: new Map([
    ["data-test", ""],
    ["data-testid", ""],
    ["name", attributePrefix("name")],
  ]),
  named: new Map(),
};
/** The same, with text: what a selector says the page must show. */
const withText: Wanted = { ...want, text: true };
const says = (selector: string, xpath = false) =>
  selectorParts(selector, xpath, withText).values.map(show).sort();

/** What a selector asks for, in the notation reports use. */
const asks = (selector: string, xpath = false) =>
  selectorParts(selector, xpath, want).values.map(show).sort();
const dynamic = (selector: string, xpath = false) =>
  selectorParts(selector, xpath, want).dynamic;

describe("css selectors", () => {
  it("reads ids, classes and attributes from every compound", () => {
    expect(asks("#save")).toEqual(["#save"]);
    expect(asks(".menu")).toEqual([".menu"]);
    expect(asks("ul.nav > li.item.active a#home")).toEqual([
      "#home",
      ".active",
      ".item",
      ".nav",
    ]);
    expect(asks('form#login input[name="email"]')).toEqual([
      "#login",
      '[name="email"]',
    ]);
    // A list is satisfied by either side: the first asks for two things, the second for one
    expect(asks('[data-test="save"].primary, [data-testid=cancel]')).toEqual([
      "save + .primary | cancel",
    ]);
  });

  it("asks for nothing when a selector only names tags, states or positions", () => {
    expect(asks("button")).toEqual([]);
    expect(asks("ul > li:first-child")).toEqual([]);
    expect(asks('input[type="text"]:visible')).toEqual([]);
    expect(asks("[disabled]")).toEqual([]);
    expect(asks("*")).toEqual([]);
    expect(asks("")).toEqual([]);
    expect(dynamic("button")).toBe(false);
  });

  it("treats id and class attribute selectors like their shorthands", () => {
    expect(asks('[id="save"]')).toEqual(["#save"]);
    expect(asks('[id^="row-"]')).toEqual(["#row-*"]);
    expect(asks('[class="btn btn-primary"]')).toEqual([".btn", ".btn-primary"]);
    expect(asks('[class~="btn"]')).toEqual([".btn"]);
    expect(asks('[class*="btn-"]')).toEqual([".*btn-*"]);
    expect(asks('[class^="icon"]')).toEqual([".icon*"]);
    expect(asks('[class$="--open"]')).toEqual([".*--open"]);
    expect(asks('[class|="col"]')).toEqual([".col*"]);
  });

  it("applies attribute operators", () => {
    expect(asks('[data-test^="row-"]')).toEqual(["row-*"]);
    expect(asks('[data-test$="-cell"]')).toEqual(["*-cell"]);
    expect(asks('[data-test*="row"]')).toEqual(["*row*"]);
    expect(asks('[name$="[]"]')).toEqual(['[name="*[]"]']);
  });

  it("resolves escapes", () => {
    expect(asks(".md\\:flex")).toEqual([".md:flex"]);
    expect(asks(".w-1\\/2.hover\\:bg-\\[\\#fff\\]")).toEqual([
      ".hover:bg-[#fff]",
      ".w-1/2",
    ]);
    expect(asks("#\\31 23")).toEqual(["#123"]);
    expect(asks('[data-test="say \\"hi\\""]')).toEqual(['say "hi"']);
  });

  it("does not take numbers, text or pseudo-class arguments for classes", () => {
    expect(asks("li:nth-child(2n+1)")).toEqual([]);
    expect(asks("div:eq(0.5)")).toEqual([]);
    expect(asks('a:contains("v1.2 #beta")')).toEqual([]);
    expect(asks('button:has-text("Save.now")')).toEqual([]);
    expect(asks('[title="a.b #c"]')).toEqual([]);
    expect(asks("#123")).toEqual(["#123"]);
  });

  it("looks inside pseudo-classes that take selectors, but not inside negations", () => {
    expect(asks(".card:has(.badge)")).toEqual([".badge", ".card"]);
    // Of a list, one alternative is enough
    expect(asks(":is(.a, .b) > :where(#c)")).toEqual(["#c", ".a | .b"]);
    expect(asks(".row:not(.hidden):not([data-test='gone'])")).toEqual([".row"]);
    expect(asks("li:nth-child(2 of .item)")).toEqual([".item"]);
    expect(asks('.a[data-test!="x"]')).toEqual([".a"]);
  });

  it("skips what it cannot compare", () => {
    expect(asks('[data-test="Save" i]')).toEqual([]);
    expect(asks("@alias")).toEqual([]);
    expect(asks("@alias.all")).toEqual([]);
  });
});

describe("partly dynamic selectors", () => {
  it("keeps the static part as a pattern", () => {
    expect(asks(`#row-${WILD}`)).toEqual(["#row-*"]);
    expect(asks(`.btn-${WILD}.active`)).toEqual([".active", ".btn-*"]);
    expect(asks(`[data-test="row-${WILD}-cell"]`)).toEqual(["row-*-cell"]);
    expect(asks(`${WILD} .child`)).toEqual([".child"]);
  });

  it("says so when the part that matters is unknown", () => {
    expect(dynamic(`#${WILD}`)).toBe(true);
    expect(dynamic(`.${WILD}`)).toBe(true);
    expect(dynamic(`[data-test="${WILD}"]`)).toBe(true);
    expect(dynamic(`[${WILD}="x"]`)).toBe(true);
    // Unknown text in a place that is never checked changes nothing
    expect(dynamic(`button:contains("${WILD}")`)).toBe(false);
    expect(dynamic(`[title="${WILD}"]`)).toBe(false);
    // Nor does a selector that is unknown as a whole: it may not name an id or class at all
    expect(dynamic(WILD)).toBe(false);
    expect(dynamic(`${WILD} > li`)).toBe(false);
  });
});

describe("xpath", () => {
  it("reads attribute tests", () => {
    expect(asks('//*[@id="save"]')).toEqual(["#save"]);
    expect(asks("//div[@class='card wide']//input[@name='email']")).toEqual([
      ".card",
      ".wide",
      '[name="email"]',
    ]);
    expect(asks('(//li[@data-test="row"])[2]')).toEqual(["row"]);
    expect(asks('id("main")//a')).toEqual([]); // not recognisably XPath without a hint
    expect(asks('id("main")//a', true)).toEqual(["#main"]);
    expect(asks("div[@id='x']", true)).toEqual(["#x"]);
  });

  it("reads string functions", () => {
    expect(asks('//*[contains(@class, "btn")]')).toEqual([".*btn*"]);
    expect(asks('//*[contains(@class, " btn ")]')).toEqual([".btn"]);
    expect(asks("//*[starts-with(@id, 'row-')]")).toEqual(["#row-*"]);
    expect(asks("//*[ends-with(@data-test, '-cell')]")).toEqual(["*-cell"]);
    expect(
      asks(
        "//*[contains(concat(' ', normalize-space(@class), ' '), ' active ')]",
      ),
    ).toEqual([".active"]);
  });

  it("leaves out negations and text", () => {
    expect(asks('//li[not(@id="x")][@class="row"]')).toEqual([".row"]);
    expect(asks('//li[not(contains(@class, "hidden"))]')).toEqual([]);
    expect(asks('//a[@id != "x"]')).toEqual([]);
    expect(asks('//button[text()="Save.now #1"]')).toEqual([]);
    expect(asks('//*[@id="a" or @id="b"]')).toEqual(["#a | #b"]);
  });
});

describe("playwright selector strings", () => {
  it("reads engines and chains", () => {
    expect(asks("css=.menu >> text=Save")).toEqual([".menu"]);
    expect(asks("#form >> .field >> nth=0")).toEqual(["#form", ".field"]);
    expect(asks("id=save")).toEqual(["#save"]);
    expect(asks("data-testid=save")).toEqual(["save"]);
    expect(asks('data-test="quoted"')).toEqual(["quoted"]);
    expect(asks("css:light=.shadow")).toEqual([".shadow"]);
    expect(asks('xpath=//*[@id="x"]')).toEqual(["#x"]);
    expect(asks('internal:testid=[data-testid="save"s]')).toEqual(["save"]);
  });

  it("ignores engines that select by text, role or position", () => {
    expect(asks("text=Save.now")).toEqual([]);
    expect(asks('role=button[name="Save.now"]')).toEqual([]);
    expect(asks('"Save.now"')).toEqual([]);
    expect(asks("'#not-an-id'")).toEqual([]);
    expect(asks("_react=Button.primary")).toEqual([]);
    expect(asks('.card:has-text("a.b") >> visible=true')).toEqual([".card"]);
  });

  it("takes a leading // or .. for XPath, as Playwright does", () => {
    expect(asks('//div[@id="x"]')).toEqual(["#x"]);
    expect(asks('(//div[@id="x"])[1]')).toEqual(["#x"]);
    expect(asks("..")).toEqual([]);
  });
});

describe("webdriverio and puppeteer selector strings", () => {
  it("reads the element part of text selectors", () => {
    expect(asks(".btn=Save")).toEqual([".btn"]);
    // WebdriverIO matches the id and the attribute of these as substrings
    expect(asks("#title*=Intro.duction")).toEqual(["#*title*"]);
    expect(asks("h1=Welcome.back")).toEqual([]);
    expect(asks('div[name="row"]=Item.one')).toEqual(['[name="*row*"]']);
    expect(asks(".header.=welcome")).toEqual([".header"]);
  });

  it("ignores text, accessibility and tag strategies", () => {
    expect(asks("=Sign.in")).toEqual([]);
    expect(asks("*=Sign.in")).toEqual([]);
    expect(asks("aria/Close.dialog")).toEqual([]);
    expect(asks("text/Close.dialog")).toEqual([]);
    expect(asks("~accessibility.id")).toEqual([]);
    expect(asks("<my-element />")).toEqual([]);
  });

  it("reads deep and pierce selectors", () => {
    expect(asks(">>>.inside-shadow")).toEqual([".inside-shadow"]);
    expect(asks("#host >>> .inner >>>> .deep")).toEqual([
      "#host",
      ".deep",
      ".inner",
    ]);
    expect(asks("pierce/.inside")).toEqual([".inside"]);
    expect(asks('xpath/.//*[@id="x"]')).toEqual(["#x"]);
  });
});

describe("values passed on their own", () => {
  const value = (attribute: string, text: string) =>
    valueParts(attribute, text, want).values.map(show).sort();

  it("puts each under its kind", () => {
    expect(value("id", "user.name")).toEqual(["#user.name"]);
    expect(value("class", "btn btn-primary")).toEqual([".btn", ".btn-primary"]);
    expect(value("name", "email")).toEqual(['[name="email"]']);
    expect(value("data-test", "save")).toEqual(["save"]);
    expect(value("title", "ignored")).toEqual([]);
  });

  it("only reads the kinds that are wanted", () => {
    const none: Wanted = {
      ids: false,
      classes: false,
      text: false,
      loose: true,
      attributes: new Map(),
      named: new Map(),
    };
    expect(selectorParts('#a.b[name="c"][data-test="d"]', false, none)).toEqual(
      { values: [], dynamic: false },
    );
  });
});

describe("attributes named outside of brackets", () => {
  const named: Wanted = {
    ...want,
    attributes: new Map(),
    named: new Map([["data-testid", ""]]),
  };
  const asksNamed = (selector: string) =>
    selectorParts(selector, false, named).values.map(show).sort();

  it("reads the engine form and a separately named attribute", () => {
    expect(asksNamed("data-testid=save")).toEqual(["save"]);
    expect(valueParts("data-testid", "save", named).values).toEqual(["save"]);
  });

  it("leaves bracket selectors to the scan that finds them anywhere", () => {
    expect(asksNamed('[data-testid="save"]')).toEqual([]);
    expect(asksNamed('//*[@data-testid="save"]')).toEqual([]);
  });
});

describe("text", () => {
  it("reads text pseudo-classes and engines", () => {
    expect(says('button:has-text("Save changes")')).toEqual(['"Save changes"']);
    expect(says("a:contains('Sign in')")).toEqual(['"Sign in"']);
    expect(says("text=Log out")).toEqual(['"Log out"']);
    expect(says('"Log out"')).toEqual(['"Log out"']);
    expect(says('role=button[name="Add to cart"]')).toEqual(['"Add to cart"']);
    expect(says(".menu >> text=Settings")).toEqual(['"Settings"', ".menu"]);
    expect(says("::-p-text(Checkout)")).toEqual(['"Checkout"']);
  });

  it("reads webdriverio and puppeteer text forms", () => {
    expect(says("=Sign in")).toEqual(['"Sign in"']);
    expect(says("*=Sign")).toEqual(['"Sign"']);
    expect(says("button=Save")).toEqual(['"Save"']);
    expect(says(".btn=Save")).toEqual(['"Save"', ".btn"]);
    expect(says("aria/Close dialog")).toEqual(['"Close dialog"']);
    expect(says('role/button[name="Add to cart"]')).toEqual(['"Add to cart"']);
    expect(says("text/Close dialog")).toEqual(['"Close dialog"']);
  });

  it("reads text tests in xpath", () => {
    expect(says('//button[text()="Save"]')).toEqual(['"Save"']);
    expect(says("//a[contains(text(), 'Sign in')]")).toEqual(['"Sign in"']);
    expect(says('//h1[normalize-space()="Your cart"]')).toEqual([
      '"Your cart"',
    ]);
    expect(says('//span[contains(., "items left")]')).toEqual(['"items left"']);
    expect(says('//li[not(text()="Gone")]')).toEqual([]);
  });

  it("treats attributes a user reads as text", () => {
    expect(says('[placeholder="Search products"]')).toEqual([
      '"Search products"',
    ]);
    expect(says('[aria-label="Close"]')).toEqual(['"Close"']);
    expect(says('//img[@alt="Company logo"]')).toEqual(['"Company logo"']);
  });

  it("collapses whitespace and keeps unknown spans", () => {
    expect(says("text=Save   changes ")).toEqual(['"Save changes"']);
    expect(says(`text=Welcome, ${WILD}`)).toEqual(['"Welcome, *"']);
    expect(textParts("  Hello\n  world ", withText).values.map(show)).toEqual([
      '"Hello world"',
    ]);
  });

  it("skips text with no words in it, and regular expressions", () => {
    expect(says("text=3")).toEqual([]);
    expect(says("text=$")).toEqual([]);
    expect(says("text=/Log\\s*in/i")).toEqual([]);
    expect(textParts(WILD, withText).values).toEqual([]);
  });
});

describe("notation", () => {
  it("round-trips between config and reports", () => {
    for (const text of [
      "#app",
      ".el-*",
      '[name="email"]',
      '"Sign in"',
      "row-*",
      "save",
    ]) {
      expect(show(encode(text))).toBe(text);
    }
    expect(encode("[name=email]")).toBe(encode('[name="email"]'));
    expect(encode(".el-*")).toContain(WILD);
  });
});
