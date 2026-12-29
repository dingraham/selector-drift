import { describe, expect, it } from "vitest";
import { cssMatchers, extractAttrValues } from "../src/css.js";
import { globBase, globToRegex } from "../src/files.js";
import { editDistance, patternsOverlap } from "../src/match.js";
import { WILD } from "../src/sym.js";

describe("globs", () => {
  it("matches the usual shapes", () => {
    const regex = globToRegex("src/**/*.{vue,ts}");
    expect(regex.test("src/a.vue")).toBe(true);
    expect(regex.test("src/deep/er/a.ts")).toBe(true);
    expect(regex.test("src/a.tsx")).toBe(false);
    expect(regex.test("lib/a.ts")).toBe(false);
    expect(globToRegex("**/*.d.ts").test("src/types.d.ts")).toBe(true);
    expect(globToRegex("**/__tests__/**").test("src/__tests__/a.ts")).toBe(
      true,
    );
    expect(globToRegex("{cypress,e2e}/**/*.ts").test("e2e/x/a.ts")).toBe(true);
  });

  it("finds the directory to start walking from", () => {
    expect(globBase("src/**/*.ts")).toBe("src");
    expect(globBase("apps/web/src/*.ts")).toBe("apps/web/src");
    expect(globBase("**/*.cy.ts")).toBe("");
    expect(globBase("{a,b}/**")).toBe("");
  });
});

describe("attribute selectors", () => {
  const matchers = cssMatchers(["data-test", "data-testid"]);
  const values = (css: string) => extractAttrValues(css, matchers);

  it("extracts values with their operators", () => {
    expect(values('[data-test="a"]')).toEqual(["a"]);
    expect(values('ul > li[data-testid=b] [data-test^="c-"]')).toEqual([
      "b",
      `c-${WILD}`,
    ]);
    expect(values('[data-test$="-d" i]')).toEqual([`${WILD}-d`]);
    expect(values('[data-test*="e"]')).toEqual([`${WILD}e${WILD}`]);
    expect(values("[data-test]")).toEqual([]);
    expect(values('[data-other="x"]')).toEqual([]);
  });
});

describe("matching", () => {
  it("only overlaps patterns whose static ends line up", () => {
    expect(patternsOverlap(`${WILD}-card`, `${WILD}-card`)).toBe(true);
    expect(patternsOverlap(`row-${WILD}`, `row-${WILD}-cell`)).toBe(true);
    expect(patternsOverlap(`bg-${WILD}`, `${WILD}-anything`)).toBe(false);
  });

  it("measures edit distance with a cutoff", () => {
    expect(editDistance("login-btn", "login-button", 5)).toBe(3);
    expect(editDistance("abc", "abc", 0)).toBe(0);
    expect(editDistance("abc", "xyz", 2)).toBeUndefined();
  });
});
