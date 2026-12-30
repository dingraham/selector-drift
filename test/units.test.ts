import { describe, expect, it } from "vitest";
import { cssMatchers, extractAttrValues } from "../src/css.js";
import { globBase, globToRegex } from "../src/files.js";
import { editDistance, intersects, patternsOverlap } from "../src/match.js";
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
    // Matched whatever its casing, so how it is spelt in source is not known
    expect(values('[data-test$="-d" i]')).toEqual([WILD]);
    expect(values('[data-test$="-d" s]')).toEqual([`${WILD}-d`]);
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
    // Knowing the same end is not enough when the other ends rule each other out
    expect(patternsOverlap(`a-${WILD}-z`, `b-${WILD}-z`)).toBe(false);
    expect(patternsOverlap(`row-${WILD}-name`, `row-${WILD}-email`)).toBe(
      false,
    );
    expect(patternsOverlap(`row-${WILD}-cell`, `row-1-${WILD}-cell`)).toBe(
      true,
    );
    expect(intersects(`row-${WILD}`, `${WILD}-cell`)).toBe(true);
    expect(intersects(`a${WILD}b${WILD}c`, `a${WILD}c${WILD}b`)).toBe(false);
    expect(intersects(WILD, "")).toBe(true);
  });

  it("measures edit distance with a cutoff", () => {
    expect(editDistance("login-btn", "login-button", 5)).toBe(3);
    expect(editDistance("abc", "abc", 0)).toBe(0);
    expect(editDistance("abc", "xyz", 2)).toBeUndefined();
  });
});
