/**
 * Selector sinks: the calls in a test file that take a selector, an id, a class name or the
 * text an element shows.
 *
 * Test attributes can be spotted anywhere, because `[data-test="x"]` looks like nothing else.
 * `#save` and `.menu` do not: the same text is a colour, a file extension or a property path
 * somewhere else. So ids and classes are only read from the arguments of calls that are known
 * to take a selector, and this module is the list of those calls for each test framework.
 *
 * When a name is shared with something unrelated (`map.get('user.name')`, `locator.fill('a.b')`),
 * the call only counts when its receiver shows which API it belongs to.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;

export interface Query {
  /** The argument that holds the selector or value. */
  arg: Node;
  /**
   * What the argument is: "s" a selector, "x" an XPath, "i" an id, "c" class names,
   * "a:name" the value of that attribute, "t" text the page shows ("ti" when its case is
   * unknown), "d" text the test types in, "n" an id that is a test id in a native app.
   */
  as: string;
  /** When the attribute is named by another argument: `toHaveAttribute(name, value)`. */
  on?: Node;
}

function unwrap(node: Node): Node {
  while (
    node &&
    (node.type === "ParenthesizedExpression" ||
      node.type === "TSAsExpression" ||
      node.type === "TSSatisfiesExpression" ||
      node.type === "TSNonNullExpression" ||
      node.type === "TSTypeAssertion" ||
      node.type === "ChainExpression" ||
      node.type === "AwaitExpression")
  ) {
    node = node.type === "AwaitExpression" ? node.argument : node.expression;
  }
  return node;
}

const isRegex = (node: Node) =>
  node?.type === "Literal" && node.regex !== undefined && node.regex !== null;

/** Arguments that cannot be a string are not worth lowering. */
function canBeString(node: Node): boolean {
  const inner = unwrap(node);
  switch (inner?.type) {
    case "Literal":
      // A regular expression stands for the text it matches: getByText(/sign in/i)
      return typeof inner.value === "string" || isRegex(inner);
    case "ObjectExpression":
    case "ArrowFunctionExpression":
    case "FunctionExpression":
    case "ClassExpression":
    case "ThisExpression":
    case "SpreadElement":
    case "NewExpression":
    case undefined:
      return false;
    default:
      return true;
  }
}

/** The identifier a call chain starts from: `cy` for `cy.get('a').find('b')`. */
function rootOf(node: Node): string | undefined {
  let current = unwrap(node);
  while (current) {
    if (current.type === "MemberExpression") current = unwrap(current.object);
    else if (current.type === "CallExpression")
      current = unwrap(current.callee);
    else break;
  }
  return current?.type === "Identifier" ? current.name : undefined;
}

/** Does the chain pass through `.not`? Then it asserts an absence. */
function isNegated(node: Node): boolean {
  let current = unwrap(node);
  while (current) {
    if (current.type === "MemberExpression") {
      if (!current.computed && current.property.name === "not") return true;
      current = unwrap(current.object);
    } else if (current.type === "CallExpression") {
      current = unwrap(current.callee);
    } else {
      break;
    }
  }
  return false;
}

/** Functions called on their own with a selector. */
const BARE: Record<string, string> = {
  $: "s", // WebdriverIO, jQuery
  $$: "s",
  jQuery: "s",
  $x: "x",
  Selector: "s", // TestCafe
  element: "s", // Nightwatch
};

/**
 * `@ember/test-helpers`: functions called on their own with a selector. Their names are too
 * plain to trust anywhere else, so they only count in a file that imports the package.
 */
const EMBER: Record<string, string> = {
  click: "s",
  doubleClick: "s",
  tap: "s",
  focus: "s",
  blur: "s",
  fillIn: "s",
  typeIn: "s",
  select: "s",
  triggerEvent: "s",
  triggerKeyEvent: "s",
  scrollTo: "s",
  find: "s",
  findAll: "s",
  waitFor: "s",
};

/** What is known about the file a call sits in. */
export interface FileFlags {
  /** It imports `@ember/test-helpers`. */
  ember?: boolean;
  /** It imports `@vue/test-utils`. */
  vue?: boolean;
  /** It works with a page or a DOM: see `TOUCHES_A_PAGE`. */
  dom?: boolean;
}

/**
 * What tells a test that works with a page from one that doesn't: a library that renders or
 * drives one, or the DOM itself. `className` and `getAttribute()` are names a syntax tree, an
 * XML document or a token has too, so a value read off them is only an element's in such a
 * file.
 */
export const TOUCHES_A_PAGE = new RegExp(
  [
    // Imported or required
    `["'](?:${[
      "@testing-library/",
      "@vue/test-utils",
      "@ember/test-helpers",
      "@angular/",
      "@playwright/",
      "@wdio/",
      "@vitest/browser",
      "vitest-browser-",
      "vitest/browser",
      "@solidjs/testing-library",
      "@noma\\.to/qwik-testing-library",
      "@open-wc/",
      "@web/test-runner",
      "@stencil/core/testing",
      "@nuxt/test-utils",
      "@storybook/",
      "@cypress/",
      "(?:playwright|puppeteer|cypress|webdriverio|selenium-webdriver|testcafe|nightwatch|detox|enzyme|jsdom|happy-dom|linkedom|jquery|cheerio|qunit-dom|chai-dom|react-dom|preact|svelte|solid-js|lit|lit-html|lit-element)(?:[/\"']|-core)",
    ].join("|")})`,
    // Globals of a browser, and of the runners that hand one over
    "\\b(?:document|window|cy|browser|page|screen|wrapper|fixture|container|shadowRoot)\\s*[.[]",
    // The DOM, called on whatever holds it
    "\\.(?:querySelector(?:All)?|getElementBy\\w+|getElementsBy\\w+|nativeElement|debugElement|innerHTML|outerHTML|classList)\\b",
    "\\b(?:render|mount|shallowMount|renderComponent|createElement|setContent)\\s*\\(",
    "\\bHTML\\w*Element\\b",
  ].join("|"),
);

/** Methods that take a selector whatever they are called on. */
const ANYWHERE = new Set([
  // Playwright, Puppeteer
  "locator",
  "frameLocator",
  "waitForSelector",
  "$",
  "$$",
  "$eval",
  "$$eval",
  // WebdriverIO
  "shadow$",
  "shadow$$",
  // DOM, as used from Testing Library and unit tests
  "querySelector",
  "querySelectorAll",
  "closest",
  // jQuery traversal, as used by Cypress
  "find",
  "filter",
  "children",
  "parent",
  "parents",
  "parentsUntil",
  "siblings",
  "nextAll",
  "nextUntil",
  "prevAll",
  "prevUntil",
  // Vue Test Utils, which takes a component or a selector
  "findComponent",
  "findAllComponents",
  "getComponent",
  // Vue Test Utils, TestCafe
  "findAll",
  "child",
  "sibling",
  "nextSibling",
  "prevSibling",
]);

const UNTIL = new Set(["nextUntil", "prevUntil", "parentsUntil"]);

/** ...except on these, where the same names take property paths. */
const NOT_A_DOM_LIBRARY = new Set([
  "_",
  "lodash",
  "R",
  "Object",
  "Array",
  "JSON",
]);

/** Names too common to trust on their own: only on a Cypress chain, a jQuery object or a wrapper. */
const ON_A_CHAIN = new Set(["get", "next", "prev", "is", "has"]);
const isChainRoot = (root: string | undefined) =>
  root !== undefined &&
  (root === "cy" ||
    root === "Cypress" ||
    root === "jQuery" ||
    root.startsWith("$") ||
    /wrapper$/i.test(root));

/**
 * Page-level actions that take a selector first: Playwright and Puppeteer's older API,
 * TestCafe's `t`, Nightwatch's `browser`. On a locator the same names take a value instead
 * (`locator.fill('a.b')`), so the receiver has to be the page.
 */
const ON_A_PAGE = new Set([
  "click",
  "dblclick",
  "tap",
  "hover",
  "focus",
  "check",
  "uncheck",
  "setChecked",
  "fill",
  "type",
  "press",
  "select",
  "selectOption",
  "setInputFiles",
  "textContent",
  "innerText",
  "innerHTML",
  "inputValue",
  "getAttribute",
  "dispatchEvent",
  "isVisible",
  "isHidden",
  "isEnabled",
  "isDisabled",
  "isChecked",
  "isEditable",
  "dragAndDrop",
  // TestCafe
  "doubleClick",
  "rightClick",
  "typeText",
  "selectText",
  "scrollIntoView",
  "drag",
  "dragToElement",
  "setFilesToUpload",
  "switchToIframe",
  // Nightwatch
  "setValue",
  "clearValue",
  "getText",
  "getValue",
  "moveToElement",
  "waitForElementVisible",
  "waitForElementPresent",
  "waitForElementNotVisible",
  "waitForElementNotPresent",
]);
/** The ones whose second argument is a selector too. */
const TWO_SELECTORS = new Set(["dragAndDrop", "dragToElement"]);
const PAGE =
  /^(?:page|frame|iframe|popup|newPage|mainFrame|browser|client|driver)$/;

function isPage(receiver: Node): boolean {
  if (receiver?.type === "Identifier") {
    return PAGE.test(receiver.name) || receiver.name === "t";
  }
  // this.page.click(...), fixtures.page.fill(...)
  if (receiver?.type === "MemberExpression" && !receiver.computed) {
    return PAGE.test(receiver.property.name);
  }
  // TestCafe chains: t.click('#a').typeText('#b', 'text')
  return receiver?.type === "CallExpression" && rootOf(receiver) === "t";
}

/**
 * Nightwatch's assertions, with the number of arguments each takes on `browser`, where the
 * selector comes first: browser.assert.hasClass('#menu', 'open'). On an element there is one
 * argument fewer and no selector: menu.assert.hasClass('open').
 */
const NIGHTWATCH_ASSERTIONS: Record<string, number> = {
  visible: 1,
  hidden: 1,
  elementPresent: 1,
  elementNotPresent: 1,
  present: 1,
  enabled: 1,
  selected: 1,
  hasDescendants: 1,
  hasClass: 2,
  cssClassPresent: 2,
  cssClassNotPresent: 2,
  hasAttribute: 2,
  elementsCount: 2,
  textContains: 2,
  textEquals: 2,
  textMatches: 2,
  containsText: 2,
  valueEquals: 2,
  valueContains: 2,
  value: 2,
  attributeEquals: 3,
  attributeContains: 3,
  attributeMatches: 3,
  cssProperty: 3,
  domPropertyEquals: 3,
  domPropertyContains: 3,
  domPropertyMatches: 3,
};
const CLASS_ASSERTION = /^(?:hasClass|cssClassPresent)$/;

const isNamed = (node: Node, names: RegExp) =>
  node?.type === "MemberExpression" &&
  !node.computed &&
  names.test(node.property.name);

/** `browser.assert` and `browser.verify`, or the `.not` of either. */
function isAssertNamespace(receiver: Node): boolean {
  const namespace = isNamed(receiver, /^not$/)
    ? unwrap(receiver.object)
    : receiver;
  return isNamed(namespace, /^(?:assert|verify)$/);
}

/**
 * The WebDriver locator strategies, for the calls that take one before the selector:
 * browser.click('css selector', '#save'), browser.element('xpath', '//main').
 */
const STRATEGIES: Record<string, string | undefined> = {
  "css selector": "s",
  xpath: "x",
  id: "i",
  "class name": "c",
  name: "a:name",
  "link text": "t",
  "partial link text": "t",
  "tag name": undefined,
};

/** The selector of a call that may name its strategy first. */
function located(args: Node[]): Query[] {
  const strategy = stringValue(args[0]);
  if (
    args.length >= 2 &&
    strategy !== undefined &&
    Object.hasOwn(STRATEGIES, strategy)
  ) {
    const as = STRATEGIES[strategy];
    return as ? [{ arg: args[1], as }] : [];
  }
  return [{ arg: args[0], as: "s" }];
}

/** Selenium's `By` and Protractor's `by`, in the spelling of each language binding. */
const BY: Record<string, string> = {
  css: "s",
  cssSelector: "s",
  CssSelector: "s",
  cssContainingText: "s",
  deepCss: "s",
  xpath: "x",
  XPath: "x",
  id: "i",
  Id: "i",
  className: "c",
  ClassName: "c",
  name: "a:name",
  Name: "a:name",
};

const DOM_VALUES: Record<string, string> = {
  getElementById: "i",
  getElementsByClassName: "c",
  getElementsByName: "a:name",
};

/** Assertions that name a class or an id. */
const ASSERTIONS: Record<string, string> = {
  toHaveClass: "c", // Playwright, jest-dom
  toContainClass: "c", // Playwright
  toHaveElementClass: "c", // WebdriverIO
  hasClass: "c", // jQuery, TestCafe
  toHaveId: "i", // Playwright
};

/** Chai chainers, as written in Cypress's `.should('have.class', 'x')`. */
const CHAINERS: Record<string, string> = {
  "have.class": "c",
  "have.id": "i",
  "have.descendants": "s",
  "contain.descendants": "s",
  match: "s",
};

/** Matchers that compare a value read off an element. */
const VALUE_MATCHER = /^(?:toContain|toBe|toEqual|toStrictEqual)$/;

/**
 * Assertions on a value read off an element, where no matcher names the class:
 *
 *   expect(wrapper.classes()).toContain('open')          Vue Test Utils
 *   expect(wrapper.attributes('name')).toBe('email')
 *   expect(el.classList).toContain('open')               the DOM, as Angular's specs use it
 *   expect(el.classList.contains('open')).toBe(true)
 *   expect(el.getAttribute('name')).toBe('email')
 *
 * Only when the matcher hangs straight off `expect()`: after `.not` it asserts an absence.
 * `classes()` and `attributes()` are ordinary names, a `course.classes()` being as likely as a
 * wrapper's, so those two only count in a file that imports Vue Test Utils or on something
 * called `wrapper`. `className` and `getAttribute()` are as ordinary, and only count in a file
 * that works with a page.
 */
function valueAssertion(
  name: string,
  receiver: Node,
  args: Node[],
  flags: FileFlags,
): Query[] {
  if (
    receiver.type !== "CallExpression" ||
    unwrap(receiver.callee).type !== "Identifier" ||
    unwrap(receiver.callee).name !== "expect"
  ) {
    return [];
  }
  const subject = unwrap(receiver.arguments[0]);
  const called = subject?.type === "CallExpression";
  const member = called ? unwrap(subject.callee) : subject;
  if (member?.type !== "MemberExpression" || member.computed) return [];
  const property: string = member.property.name;
  const first = args[0];
  // Only the DOM has a `classList`. The other two are anything's, outside a test of a page
  if ((property === "className" || property === "getAttribute") && !flags.dom) {
    return [];
  }
  if (!called) {
    return name === "toContain" &&
      (property === "classList" || property === "className")
      ? [{ arg: first, as: "c" }]
      : [];
  }
  const given: Node[] = subject.arguments;
  if (
    (property === "classes" || property === "attributes") &&
    !flags.vue &&
    rootOf(member.object) !== "wrapper"
  ) {
    return [];
  }
  if (property === "classes") {
    return name === "toContain" && !given.length
      ? [{ arg: first, as: "c" }]
      : [];
  }
  if (property === "attributes" || property === "getAttribute") {
    return name !== "toContain" && given.length === 1
      ? [{ arg: first, as: "a", on: given[0] }]
      : [];
  }
  if (property === "contains" && given.length === 1) {
    const list = unwrap(member.object);
    const holds = unwrap(first);
    return list?.type === "MemberExpression" &&
      !list.computed &&
      list.property.name === "classList" &&
      holds?.type === "Literal" &&
      holds.value === true
      ? [{ arg: given[0], as: "c" }]
      : [];
  }
  return [];
}

const stringValue = (node: Node): string | undefined => {
  const inner = unwrap(node);
  return inner?.type === "Literal" && typeof inner.value === "string"
    ? inner.value
    : undefined;
};

/** A literal that is certainly content rather than options: `contains('li', 'Save')`. */
const isContent = (node: Node) => {
  const inner = unwrap(node);
  return (
    inner?.type === "TemplateLiteral" ||
    (inner?.type === "Literal" &&
      (typeof inner.value === "string" ||
        typeof inner.value === "number" ||
        isRegex(inner)))
  );
};

/** The value of `name` in an options object: `{ name: 'Save' }`. */
function option(node: Node, name: string): Node | undefined {
  const inner = unwrap(node);
  if (inner?.type !== "ObjectExpression") return undefined;
  for (const prop of inner.properties) {
    if (
      prop.type === "Property" &&
      !prop.computed &&
      (prop.key.name === name || prop.key.value === name)
    ) {
      return prop.value;
    }
  }
  return undefined;
}

/** "t" for text, "ti" when it comes from a case-insensitive regular expression. */
const textQuery = (arg: Node): Query => {
  const inner = unwrap(arg);
  return {
    arg,
    as: isRegex(inner) && inner.regex.flags.includes("i") ? "ti" : "t",
  };
};

/**
 * Queries by the text an element shows, in Testing Library's spelling, which Playwright,
 * Cypress, Vitest and Nightwatch share: getByText, findByLabelText, queryAllByPlaceholderText...
 * `ByDisplayValue` is left out: the value of a field is what the test typed.
 */
const TEXT_QUERY =
  /^(?:get|getAll|query|queryAll|find|findAll)By(?:Text|Label|LabelText|Placeholder|PlaceholderText|AltText|Title)$/;
const ROLE_QUERY = /^(?:get|getAll|query|queryAll|find|findAll)ByRole$/;

/** Selenium's `By`, Protractor's and Detox's `by`: locators that take text. */
const BY_TEXT = new Set([
  "linkText",
  "LinkText",
  "partialLinkText",
  "PartialLinkText",
  "buttonText",
  "partialButtonText",
  "text",
  "label",
]);

/** Methods that put text into the page. What they type is data, not something to look for. */
const TYPING = new Set([
  "type",
  "fill",
  "typeText",
  "setValue",
  "addValue",
  "sendKeys",
  "pressSequentially",
  "paste",
]);

/** Queries for text the page shows, and the text a test types. */
function textQueries(call: Node, flags: FileFlags): Query[] {
  const args: Node[] = call.arguments;
  const callee = unwrap(call.callee);
  const bare = callee.type === "Identifier";
  if (!bare && (callee.type !== "MemberExpression" || callee.computed))
    return [];
  const name: string = bare ? callee.name : callee.property.name;
  const receiver = bare ? undefined : unwrap(callee.object);
  // Testing Library's standalone form passes the container first: getByText(container, 'Save')
  const lead = bare && args.length > 1 && !isContent(args[0]) ? 1 : 0;

  if (TEXT_QUERY.test(name)) return [textQuery(args[lead])];
  if (ROLE_QUERY.test(name)) {
    const accessibleName = option(args[lead + 1], "name");
    return accessibleName ? [textQuery(accessibleName)] : [];
  }
  if (bare) {
    // fillIn('#email', 'me@example.com'): what is typed is data
    return flags.ember &&
      (name === "fillIn" || name === "typeIn") &&
      args[1] &&
      isContent(args[1])
      ? [{ arg: args[1], as: "d" }]
      : [];
  }

  if (name === "locator" || name === "filter") {
    // Playwright: locator('li', { hasText: 'Milk' }), .filter({ hasText: 'Milk' })
    const hasText = option(args[name === "filter" ? 0 : 1], "hasText");
    return hasText ? [textQuery(hasText)] : [];
  }
  if (name === "contains") {
    if (!isChainRoot(rootOf(receiver))) return [];
    const content =
      args.length >= 3 || (args.length === 2 && isContent(args[1])) ? 1 : 0;
    return [textQuery(args[content])];
  }
  if (name === "withText" || name === "withExactText") {
    return [textQuery(args[0])]; // TestCafe
  }
  if (
    receiver.type === "Identifier" &&
    (receiver.name === "By" || receiver.name === "by")
  ) {
    if (BY_TEXT.has(name)) return [textQuery(args[0])];
    return name === "cssContainingText" && args.length > 1
      ? [textQuery(args[1])]
      : [];
  }
  if (TYPING.has(name)) {
    return args.filter(isContent).map((arg) => ({ arg, as: "d" }));
  }
  return [];
}

function classify(call: Node, flags: FileFlags): Query[] {
  const args: Node[] = call.arguments;
  const callee = unwrap(call.callee);
  const first = args[0];

  if (callee.type === "Identifier") {
    const as = Object.hasOwn(BARE, callee.name)
      ? BARE[callee.name]
      : flags.ember && Object.hasOwn(EMBER, callee.name)
        ? EMBER[callee.name]
        : undefined;
    return as ? [{ arg: first, as }] : [];
  }
  if (callee.type !== "MemberExpression" || callee.computed) return [];
  const name: string = callee.property.name;
  const receiver = unwrap(callee.object);

  if (
    receiver.type === "Identifier" &&
    (receiver.name === "By" || receiver.name === "by")
  ) {
    // Detox shares Protractor's spelling, but its by.id() is the testID of a native view
    if (receiver.name === "by" && name === "id")
      return [{ arg: first, as: "n" }];
    return Object.hasOwn(BY, name) ? [{ arg: first, as: BY[name]! }] : [];
  }
  if (Object.hasOwn(DOM_VALUES, name)) {
    return [{ arg: first, as: DOM_VALUES[name]! }];
  }
  if (name === "xpath" || name === "$x" || name === "waitForXPath") {
    return [{ arg: first, as: "x" }];
  }

  // --- Assertions -----------------------------------------------------------
  if (isAssertNamespace(receiver)) {
    if (!Object.hasOwn(NIGHTWATCH_ASSERTIONS, name)) return [];
    const onPage = args.length >= NIGHTWATCH_ASSERTIONS[name]!;
    const queries: Query[] = onPage ? [{ arg: first, as: "s" }] : [];
    const value = args[onPage ? 1 : 0];
    // Asserting that a class is absent says nothing about where it is written
    if (isNamed(receiver, /^not$/) || !value) return queries;
    if (CLASS_ASSERTION.test(name)) queries.push({ arg: value, as: "c" });
    if (name === "attributeEquals" && onPage) {
      queries.push({ arg: args[2], as: "a", on: value });
    }
    return queries;
  }
  if (Object.hasOwn(ASSERTIONS, name)) {
    if (isNegated(receiver)) return [];
    // toHaveClass('a', 'b') names several classes; hasClass('a', 'why') one, and a message
    return (name === "hasClass" ? [first] : args).map((arg) => ({
      arg,
      as: ASSERTIONS[name]!,
    }));
  }
  if (VALUE_MATCHER.test(name)) {
    return valueAssertion(name, receiver, args, flags);
  }
  // qunit-dom: assert.dom('#save').hasClass('primary')
  if (
    name === "dom" &&
    receiver.type === "Identifier" &&
    receiver.name === "assert"
  ) {
    return [{ arg: first, as: "s" }];
  }
  if (
    name === "toHaveAttribute" ||
    name === "withAttribute" ||
    name === "hasAttribute"
  ) {
    return args.length >= 2 && !isNegated(receiver)
      ? [{ arg: args[1], as: "a", on: first }]
      : [];
  }
  if (name === "should" || name === "and") {
    const chainer = stringValue(first);
    if (chainer === undefined || args.length < 2) return [];
    if (Object.hasOwn(CHAINERS, chainer)) {
      return [{ arg: args[1], as: CHAINERS[chainer]! }];
    }
    return chainer === "have.attr" && args.length >= 3
      ? [{ arg: args[2], as: "a", on: args[1] }]
      : [];
  }
  // expect($el).to.have.class('x')
  if (
    receiver.type === "MemberExpression" &&
    !receiver.computed &&
    receiver.property.name === "have" &&
    !isNegated(receiver)
  ) {
    if (name === "class") return [{ arg: first, as: "c" }];
    if (name === "id") return [{ arg: first, as: "i" }];
    if (name === "attr" && args.length >= 2) {
      return [{ arg: args[1], as: "a", on: first }];
    }
    return [];
  }

  // --- Queries --------------------------------------------------------------
  if (name === "contains") {
    // cy.contains(selector, content): with one argument, or options second, it is content
    return isChainRoot(rootOf(receiver)) &&
      (args.length >= 3 || (args.length === 2 && isContent(args[1])))
      ? [{ arg: first, as: "s" }]
      : [];
  }
  if (ANYWHERE.has(name)) {
    const root = rootOf(receiver);
    if (root !== undefined && NOT_A_DOM_LIBRARY.has(root)) return [];
    // jQuery's "until" traversals take the selector to stop at, then one to filter by
    return UNTIL.has(name) && args.length >= 2
      ? [
          { arg: first, as: "s" },
          { arg: args[1], as: "s" },
        ]
      : [{ arg: first, as: "s" }];
  }
  if (ON_A_CHAIN.has(name)) {
    return isChainRoot(rootOf(receiver)) ? [{ arg: first, as: "s" }] : [];
  }
  if (ON_A_PAGE.has(name) && isPage(receiver)) {
    return TWO_SELECTORS.has(name) && args.length >= 2
      ? [
          { arg: first, as: "s" },
          { arg: args[1], as: "s" },
        ]
      : located(args);
  }
  // Nightwatch: browser.element('#menu'), browser.expect.element('#menu').to.be.visible
  if (FIND_ELEMENT.test(name)) {
    return isPage(receiver) || isNamed(receiver, /^expect$/)
      ? located(args)
      : [];
  }
  return [];
}

const FIND_ELEMENT = /^(?:element|elements|findElement|findElements)$/;
/** The calls that take a Selenium locator. */
const LOCATED =
  /^(?:findElements?|elements?Located|locateWith|above|below|toLeftOf|toRightOf|near)$/;

const keyOf = (property: Node): string | undefined =>
  property?.type === "Property" && !property.computed
    ? (property.key.name ?? property.key.value)
    : undefined;

/**
 * Selectors kept as data instead of passed to a call: `{ selector: '#menu' }`, and the
 * `elements` of a Nightwatch page object, which may be plain strings.
 */
export function queryOfProperty(property: Node): Query | undefined {
  const key = keyOf(property);
  if (key === undefined || !property.value) return undefined;
  const arg = property.value;
  if (key === "selector") {
    if (!canBeString(arg)) return undefined;
    const strategy = property.parent?.properties?.find(
      (sibling: Node) => keyOf(sibling) === "locateStrategy",
    );
    return { arg, as: stringValue(strategy?.value) === "xpath" ? "x" : "s" };
  }
  // Selenium's locator written as an object: driver.findElement({ css: '#save' })
  const call = property.parent?.parent;
  if (
    Object.hasOwn(BY, key) &&
    call?.type === "CallExpression" &&
    property.parent.properties.length === 1 &&
    canBeString(arg)
  ) {
    const callee = unwrap(call.callee);
    const name =
      callee?.type === "MemberExpression" && !callee.computed
        ? callee.property.name
        : callee?.name;
    if (LOCATED.test(name ?? "")) return { arg, as: BY[key]! };
  }
  if (stringValue(arg) === undefined) return undefined;
  // elements: { logo: '#logo' }, or the same inside an array
  let owner = property.parent?.parent;
  if (owner?.type === "ArrayExpression") owner = owner.parent;
  return keyOf(owner) === "elements" ? { arg, as: "s" } : undefined;
}

/** The selectors, ids, class names and text this call passes to a test framework. */
export function queriesOf(call: Node, flags: FileFlags = {}): Query[] {
  if (!call.arguments.length) return [];
  return [...classify(call, flags), ...textQueries(call, flags)].filter(
    (query) =>
      canBeString(query.arg) &&
      (query.on === undefined || canBeString(query.on)),
  );
}

/** Where to point when reporting the call: the method name, not the start of the chain. */
export function startOf(call: Node): number {
  const callee = unwrap(call.callee);
  return callee.type === "MemberExpression"
    ? callee.property.start
    : callee.start;
}

/**
 * Is there anything in this text that could be an id, a class, an attribute test or text?
 * Lets `cy.get('button')` and friends be dropped before they are stored.
 */
export const worthKeeping = (text: string) => /[#.[@=:"'/~]/.test(text);
