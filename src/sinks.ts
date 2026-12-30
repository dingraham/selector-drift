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
   * unknown), "d" text the test types in.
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
  $x: "x",
  Selector: "s", // TestCafe
  element: "s", // Nightwatch
};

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
  // Vue Test Utils, TestCafe
  "findAll",
  "child",
  "sibling",
  "nextSibling",
  "prevSibling",
]);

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
function textQueries(call: Node): Query[] {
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
  if (bare) return [];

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

function classify(call: Node): Query[] {
  const args: Node[] = call.arguments;
  const callee = unwrap(call.callee);
  const first = args[0];

  if (callee.type === "Identifier") {
    const as = Object.hasOwn(BARE, callee.name) ? BARE[callee.name] : undefined;
    return as ? [{ arg: first, as }] : [];
  }
  if (callee.type !== "MemberExpression" || callee.computed) return [];
  const name: string = callee.property.name;
  const receiver = unwrap(callee.object);

  if (
    receiver.type === "Identifier" &&
    (receiver.name === "By" || receiver.name === "by")
  ) {
    return Object.hasOwn(BY, name) ? [{ arg: first, as: BY[name]! }] : [];
  }
  if (Object.hasOwn(DOM_VALUES, name)) {
    return [{ arg: first, as: DOM_VALUES[name]! }];
  }
  if (name === "xpath" || name === "$x" || name === "waitForXPath") {
    return [{ arg: first, as: "x" }];
  }

  // --- Assertions -----------------------------------------------------------
  if (Object.hasOwn(ASSERTIONS, name)) {
    if (isNegated(receiver)) return [];
    // toHaveClass('a', 'b') names several classes
    return args.map((arg) => ({ arg, as: ASSERTIONS[name]! }));
  }
  if (name === "toHaveAttribute" || name === "withAttribute") {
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
    return root !== undefined && NOT_A_DOM_LIBRARY.has(root)
      ? []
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
      : [{ arg: first, as: "s" }];
  }
  return [];
}

/** The selectors, ids, class names and text this call passes to a test framework. */
export function queriesOf(call: Node): Query[] {
  if (!call.arguments.length) return [];
  return [...classify(call), ...textQueries(call)].filter(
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
