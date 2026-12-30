/**
 * Symbolic values.
 *
 * Each test file is reduced, on its own, to a set of symbolic expressions (`Sym`) describing
 * what its selector arguments can evaluate to. Nothing here refers to an AST, so the result
 * is plain JSON: it can be cached per file and linked across files later without re-parsing.
 */
import path from "node:path";

/** Internal wildcard marker ("some text we can't know statically"). Displayed as `*`. */
export const WILD = "\uE000";

export type Sym = string | SymNode;

export type SymNode =
  /** Concatenation (template literals, `a + b`). */
  | { k: "cat"; p: Sym[] }
  /** Any one of (ternaries, multiple returns). */
  | { k: "alt"; o: Sym[] }
  /** An array written out: any one of its items, or the one at an index. */
  | { k: "arr"; e: Sym[] }
  /** `a + b` where neither side is known to be text: a sum when both are numbers. */
  | { k: "add"; l: Sym; r: Sym }
  /** A regular expression, as the pattern of the text it matches. */
  | { k: "re"; p: string }
  /** Reference to a module-scope name: a local declaration, an import, or a global. */
  | { k: "ref"; n: string }
  /** Member access. `p === '*'` means "any member" (dynamic index, Object.values). */
  | { k: "mem"; o: Sym; p: string }
  | { k: "call"; f: Sym; a: Sym[] }
  /** A parameter of an enclosing function, optionally with its default value. */
  | { k: "par"; n: string; d?: Sym }
  | { k: "fn"; ps: Param[]; b: Sym }
  /** `sp` holds what is spread into the object: `{ ...base, save: 'save' }`. */
  | { k: "obj"; ps: Record<string, Sym>; sp?: Sym[] }
  /** `new C()`: an instance of the class `c`. */
  | { k: "new"; c: Sym }
  /** The current item of a loop over `c`. `s` identifies the loop within its file. */
  | { k: "row"; s: string; c: Sym }
  /** Not statically knowable. */
  | { k: "dyn" };

export type Param =
  | { n: string; d?: Sym }
  /** Destructured object parameter: `({ key: name = default })`. */
  | { pat: { k: string; n: string; d?: Sym }[] }
  | null;

export const DYN: Sym = { k: "dyn" };

/** The per-file facts the linker needs to resolve names across files. */
/**
 * What `const x = require('./x')` imports: whatever the module set `module.exports` to, or
 * the module's exports as a whole when it never did.
 */
export const COMMONJS = "=";

export interface ModuleFacts {
  /** local name -> [module specifier, imported name | 'default' | '*' | COMMONJS] */
  imports: Record<string, [string, string]>;
  /** `export * from '...'` specifiers */
  stars: string[];
  /** Modules imported for what they do, under no name: `import './commands'`. */
  bare?: string[];
  /** module-scope declarations */
  decls: Record<string, Sym>;
  /** What each class declared here extends, by class name. */
  supers?: Record<string, Sym>;
}

/** What a parameter is bound to: an argument still to be evaluated, or values already known. */
interface Bound {
  sym?: Sym;
  ctx?: Ctx;
  heads?: Head[];
  values?: string[];
}

export interface Ctx {
  file: string;
  env: Map<string, Bound> | null;
  /** The item each enclosing loop is at, by the loop's id. Only holds within `file`. */
  rows?: Map<string, { file: string; head: Head }>;
}

interface Head {
  sym: Sym | { k: "ns" };
  ctx: Ctx;
}

/** A class or an object, as the file and the name it is declared under. */
export interface Owner {
  file: string;
  name: string;
  sym: Sym | { k: "ns" };
}

/** Finds and reads modules that are not among the files handed to the linker. */
export interface ModuleSource {
  /** The file an import refers to, relative to the project root. */
  resolve(from: string, specifier: string): string | undefined;
  load(file: string): ModuleFacts | undefined;
}

interface Found {
  sym: Sym | { k: "ns" };
  file: string;
  /** The name the value is declared under in `file`; "*" for a namespace. */
  name: string;
}

const MAX_DEPTH = 24;
const MAX_PRODUCT = 256;
const MAX_VALUES = 5000;
/** How many combinations of loop items one use is evaluated for. */
const MAX_ROWS = 512;
export const EXTENSIONS = [
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".mts",
  ".cts",
];

// Both run once per class name in a source file, so the usual case (no wildcard at all) must
// not allocate.
const WILD_RUN = WILD + WILD;
export const collapse = (value: string) =>
  value.includes(WILD_RUN) ? value.replace(/\uE000{2,}/g, WILD) : value;
export const isPureWildcard = (value: string) => {
  for (let i = 0; i < value.length; i++) if (value[i] !== WILD) return false;
  return true;
};
export const display = (value: string) => value.replaceAll(WILD, "*");

const NUMBER = /^-?\d+(?:\.\d+)?$/;
/** Could this operand of `+` be a number? Then the result is a sum we don't work out. */
const maybeNumber = (value: string) =>
  value !== "" && (isPureWildcard(value) || NUMBER.test(value));

/** The file name an import ends in, without extension: what a module is usually called. */
const moduleName = (specifier: string) =>
  specifier
    .replace(/\/index(?:\.[cm]?[jt]sx?)?$/, "")
    .replace(/\.[cm]?[jt]sx?$/, "")
    .split("/")
    .pop()!
    .replace(/^[@~#]/, "")
    .toLowerCase();

/** Could `specifier`, which we failed to follow, be an import of `file`? */
export const couldImport = (specifier: string, file: string) =>
  moduleName(specifier) === moduleName(file);

const isNode = (sym: Sym | { k: "ns" }, kind: string): boolean =>
  typeof sym === "object" && sym.k === kind;

export type Transform = (value: string) => string;

export class Linker {
  private moduleCache = new Map<string, string | null>();
  private globals: Map<string, { sym: Sym; file: string } | null> | undefined;
  private loops = new WeakMap<object, boolean>();
  /** Whether a regular expression stands for the text it matches, or for nothing known. */
  private regexes = true;

  constructor(
    private files: Map<string, ModuleFacts>,
    private transforms: Record<string, Transform> = {},
    private modules?: ModuleSource,
  ) {}

  /**
   * Every string the expression can evaluate to. Unknown spans are WILD.
   * `regexes: false` is for places where a regular expression is not a description of the
   * value: a selector is never one.
   */
  strings(sym: Sym, ctx: Ctx, depth = 0, regexes = this.regexes): string[] {
    const before = this.regexes;
    this.regexes = regexes;
    try {
      return [...new Set(this.eval(sym, ctx, depth).map(collapse))];
    } finally {
      this.regexes = before;
    }
  }

  /** The declaration `name` refers to as seen from `file`, following imports and aliases. */
  origin(
    file: string,
    name: string,
  ): { file: string; name: string } | undefined {
    let found = this.lookup(file, name, 0, false);
    // `export default el`, `const byTest = el`: the name is another name for something else
    for (let hops = 0; found && hops < 8; hops++) {
      const sym = found.sym;
      if (typeof sym !== "object" || sym.k !== "ref") break;
      const next = this.lookup(found.file, sym.n, 0, false);
      if (!next) break;
      found = next;
    }
    return found && { file: found.file, name: found.name };
  }

  /** The import `name` comes from in `file`, when that import could not be followed. */
  unfollowed(file: string, name: string): [string, string] | undefined {
    const imported = this.facts(file)?.imports[name];
    if (!imported) return undefined;
    return this.resolveModule(file, imported[0]) ? undefined : imported;
  }

  /**
   * The classes and objects a receiver may be, as far as that can be told: `billing` in
   * `billing.field('x')`, when it is `new BillingPage()` or an object written out somewhere.
   */
  owners(sym: Sym, ctx: Ctx, depth = 0): Owner[] {
    if (depth > 8 || typeof sym !== "object") return [];
    switch (sym.k) {
      case "ref": {
        const found = this.lookup(ctx.file, sym.n, 0, false);
        if (!found) return [];
        const target = found.sym;
        if (typeof target !== "object") return [];
        if (target.k === "obj" || target.k === "ns") {
          return [{ file: found.file, name: found.name, sym: target }];
        }
        return this.owners(
          target as Sym,
          { file: found.file, env: null },
          depth + 1,
        );
      }
      case "new":
        return this.owners(sym.c, ctx, depth + 1);
      case "alt":
        return sym.o.flatMap((option) => this.owners(option, ctx, depth + 1));
      case "par": {
        const bound = ctx.env?.get(sym.n);
        return bound?.sym !== undefined
          ? this.owners(bound.sym, bound.ctx!, depth + 1)
          : [];
      }
      case "mem": {
        // pages.billing, where `pages` is an object or a namespace
        const out: Owner[] = [];
        for (const owner of this.owners(sym.o, ctx, depth + 1)) {
          const target = owner.sym;
          if (typeof target !== "object") continue;
          if (target.k === "ns") {
            const found = this.lookupExport(owner.file, sym.p, 0);
            if (!found || typeof found.sym !== "object") continue;
            if (found.sym.k === "obj" || found.sym.k === "ns") {
              out.push({ file: found.file, name: found.name, sym: found.sym });
            } else {
              out.push(
                ...this.owners(
                  found.sym as Sym,
                  { file: found.file, env: null },
                  depth + 1,
                ),
              );
            }
          } else if (target.k === "obj" && Object.hasOwn(target.ps, sym.p)) {
            out.push(
              ...this.owners(
                target.ps[sym.p]!,
                { file: owner.file, env: null },
                depth + 1,
              ),
            );
          }
        }
        return out;
      }
      default:
        return [];
    }
  }

  /** What the class an owner is declared as extends. */
  superOf(owner: Owner): Owner[] {
    const parent = this.facts(owner.file)?.supers?.[owner.name];
    return parent === undefined
      ? []
      : this.owners(parent, { file: owner.file, env: null }, 1);
  }

  /** The declaration behind `owner.name`, when the owner holds a reference there: `{ el }`. */
  member(
    owner: Owner,
    name: string,
  ): { file: string; name: string } | undefined {
    const target = owner.sym;
    if (typeof target !== "object") return undefined;
    if (target.k === "ns") {
      const found = this.lookupExport(owner.file, name, 0);
      if (!found) return undefined;
      const sym = found.sym;
      return typeof sym === "object" && sym.k === "ref"
        ? (this.origin(found.file, sym.n) ?? found)
        : { file: found.file, name: found.name };
    }
    if (target.k !== "obj" || !Object.hasOwn(target.ps, name)) return undefined;
    const value = target.ps[name]!;
    return typeof value === "object" && value.k === "ref"
      ? this.origin(owner.file, value.n)
      : undefined;
  }

  /** Does any of these expressions read the item of a loop? */
  loopsOver(syms: Sym[]): boolean {
    const visit = (sym: Sym): boolean => {
      if (typeof sym !== "object") return false;
      const known = this.loops.get(sym);
      if (known !== undefined) return known;
      const result = sym.k === "row" || children(sym).some(visit);
      this.loops.set(sym, result);
      return result;
    };
    return syms.some(visit);
  }

  /**
   * Calls `run` once for every combination of items the loops these expressions read are at,
   * so values taken from one item stay together: `${row.page}-${row.button}` is one value
   * per row, not every page with every button. Returns false when there are too many.
   */
  each(syms: Sym[], ctx: Ctx, run: (ctx: Ctx) => void): boolean {
    const sources: { s: string; c: Sym }[] = [];
    const seen = new Set<string>(ctx.rows?.keys());
    const visit = (sym: Sym) => {
      if (typeof sym !== "object") return;
      for (const child of children(sym)) visit(child);
      // After its collection, so a loop nested in another comes after the one it is in
      if (sym.k === "row" && !seen.has(sym.s)) {
        seen.add(sym.s);
        sources.push(sym);
      }
    };
    for (const sym of syms) visit(sym);
    if (!sources.length) {
      run(ctx);
      return true;
    }
    let budget = MAX_ROWS;
    const step = (index: number, rows: NonNullable<Ctx["rows"]>): boolean => {
      if (index === sources.length) {
        if (budget-- <= 0) return false;
        run({ ...ctx, rows });
        return true;
      }
      const source = sources[index]!;
      const items = this.items(source.c, { ...ctx, rows }, 0);
      // Nothing known about the collection: the item stays unknown too
      if (!items.length) return step(index + 1, rows);
      for (const head of items) {
        const next = new Map(rows);
        next.set(source.s, { file: ctx.file, head });
        if (!step(index + 1, next)) return false;
      }
      return true;
    };
    return step(0, new Map(ctx.rows));
  }

  /** Binds call arguments to a function's parameters. `own` is where the function is written. */
  bind(
    params: Param[],
    args: Sym[],
    ctx: Ctx,
    depth: number,
    own: Ctx = ctx,
  ): Map<string, Bound> {
    const env = new Map<string, Bound>();
    params.forEach((param, index) => {
      if (!param) return;
      const arg = args[index];
      if ("n" in param) {
        env.set(
          param.n,
          arg !== undefined
            ? { sym: arg, ctx }
            : param.d !== undefined
              ? { sym: param.d, ctx: own }
              : { values: [WILD] },
        );
        return;
      }
      const heads =
        arg !== undefined ? this.heads(arg, ctx, depth + 1, true) : [];
      for (const element of param.pat) {
        const found = heads.flatMap((head) =>
          isNode(head.sym, "obj")
            ? this.property(head, element.k, depth + 1, true)
            : [],
        );
        env.set(
          element.n,
          found.length
            ? { heads: found }
            : element.d !== undefined
              ? { sym: element.d, ctx: own }
              : { values: [WILD] },
        );
      }
    });
    return env;
  }

  private facts(file: string): ModuleFacts | undefined {
    return this.files.get(file) ?? this.modules?.load(file);
  }

  private boundStrings(bound: Bound, depth: number): string[] {
    if (bound.values) return bound.values;
    if (bound.heads) {
      return bound.heads.flatMap((head) => this.headStrings(head, depth + 1));
    }
    return this.eval(bound.sym!, bound.ctx!, depth + 1);
  }

  private boundHeads(bound: Bound, depth: number, keep: boolean): Head[] {
    if (bound.heads) {
      return keep
        ? bound.heads
        : bound.heads.flatMap((head) => this.spread(head, depth));
    }
    return bound.sym !== undefined
      ? this.heads(bound.sym, bound.ctx!, depth + 1, keep)
      : [];
  }

  private eval(sym: Sym, ctx: Ctx, depth: number): string[] {
    if (depth > MAX_DEPTH) return [WILD];
    if (typeof sym === "string") return [sym];
    switch (sym.k) {
      case "cat": {
        let acc = [""];
        for (const part of sym.p) {
          const values = this.eval(part, ctx, depth + 1);
          if (acc.length * values.length > MAX_PRODUCT) return [WILD];
          acc = acc.flatMap((prefix) => values.map((value) => prefix + value));
        }
        return acc;
      }
      case "add": {
        const left = this.eval(sym.l, ctx, depth + 1);
        const right = this.eval(sym.r, ctx, depth + 1);
        if (left.length * right.length > MAX_PRODUCT) return [WILD];
        return left.flatMap((a) =>
          right.map((b) => (maybeNumber(a) && maybeNumber(b) ? WILD : a + b)),
        );
      }
      case "re":
        return [this.regexes ? sym.p : WILD];
      case "alt":
      case "arr": {
        const out: string[] = [];
        for (const option of sym.k === "alt" ? sym.o : sym.e) {
          out.push(...this.eval(option, ctx, depth + 1));
          if (out.length > MAX_VALUES) return [WILD];
        }
        return out.length ? out : [WILD];
      }
      case "par": {
        const bound = ctx.env?.get(sym.n);
        if (bound) return this.boundStrings(bound, depth);
        // Unbound: the default is one value the parameter takes; other call sites stay dynamic
        return sym.d !== undefined
          ? [...this.eval(sym.d, ctx, depth + 1), WILD]
          : [WILD];
      }
      case "ref":
      case "mem":
      case "row": {
        const heads = this.heads(sym, ctx, depth);
        if (!heads.length) return [WILD];
        return heads.flatMap((head) => this.headStrings(head, depth + 1));
      }
      case "call": {
        const transform = this.transformFor(sym.f);
        if (transform && sym.a.length) {
          return this.eval(sym.a[0]!, ctx, depth + 1).map((value) =>
            value.includes(WILD) ? WILD : transform(value),
          );
        }
        const out: string[] = [];
        for (const head of this.heads(sym.f, ctx, depth)) {
          const fn = head.sym;
          if (typeof fn !== "object" || fn.k !== "fn") continue;
          const own = { file: head.ctx.file, env: null, rows: ctx.rows };
          const env = this.bind(fn.ps, sym.a, ctx, depth, own);
          out.push(...this.eval(fn.b, { ...own, env }, depth + 1));
        }
        return out.length ? out : [WILD];
      }
      default:
        return [WILD];
    }
  }

  private headStrings(head: Head, depth: number): string[] {
    const sym = head.sym;
    if (typeof sym === "string") return [sym];
    if (
      sym.k === "ns" ||
      sym.k === "fn" ||
      sym.k === "obj" ||
      sym.k === "new" ||
      sym.k === "dyn" ||
      // A call nothing is known about, left as it was found
      sym.k === "call"
    ) {
      return sym.k === "call" && this.transformFor(sym.f)
        ? this.eval(sym, head.ctx, depth)
        : [WILD];
    }
    return this.eval(sym, head.ctx, depth);
  }

  private transformFor(callee: Sym): Transform | undefined {
    if (typeof callee !== "object") return undefined;
    const name =
      callee.k === "ref" ? callee.n : callee.k === "mem" ? callee.p : undefined;
    return name !== undefined && Object.hasOwn(this.transforms, name)
      ? this.transforms[name]
      : undefined;
  }

  /** An array as its items; anything else as it is. */
  private spread(head: Head, depth: number): Head[] {
    const sym = head.sym;
    return typeof sym === "object" && sym.k === "arr"
      ? sym.e.flatMap((item) => this.heads(item, head.ctx, depth + 1))
      : [head];
  }

  /** The items of a collection, each kept whole: a row that is an array stays one row. */
  private items(collection: Sym, ctx: Ctx, depth: number): Head[] {
    const out: Head[] = [];
    for (const head of this.heads(collection, ctx, depth, true)) {
      const sym = head.sym;
      if (typeof sym === "object" && sym.k === "arr") {
        for (const item of sym.e) {
          out.push(...this.heads(item, head.ctx, depth + 1, true));
        }
      } else {
        out.push(head);
      }
    }
    return out;
  }

  /** What `head.name` is. */
  private property(
    head: Head,
    name: string,
    depth: number,
    keep: boolean,
  ): Head[] {
    const target = head.sym;
    if (typeof target !== "object") return name === "*" ? [head] : [];
    switch (target.k) {
      case "ns": {
        const found = this.lookupExport(head.ctx.file, name, 0);
        return found
          ? this.heads(
              found.sym as Sym,
              { file: found.file, env: null },
              depth + 1,
              keep,
            )
          : [];
      }
      case "obj": {
        const out: Head[] = [];
        if (name === "*") {
          for (const value of Object.values(target.ps)) {
            out.push(...this.heads(value, head.ctx, depth + 1, keep));
          }
        } else if (Object.hasOwn(target.ps, name)) {
          return this.heads(target.ps[name]!, head.ctx, depth + 1, keep);
        }
        for (const spread of target.sp ?? []) {
          out.push(
            ...this.heads(
              { k: "mem", o: spread, p: name },
              head.ctx,
              depth + 1,
              keep,
            ),
          );
        }
        return out;
      }
      case "arr": {
        if (/^\d+$/.test(name)) {
          const item = target.e[Number(name)];
          return item === undefined
            ? []
            : this.heads(item, head.ctx, depth + 1, keep);
        }
        // Any item, or the same property of each
        return target.e.flatMap((item) =>
          this.heads(
            name === "*" ? item : { k: "mem", o: item, p: name },
            head.ctx,
            depth + 1,
            keep,
          ),
        );
      }
      default:
        return name === "*" ? [head] : [];
    }
  }

  /**
   * Resolves refs and member accesses down to the values they point at. With `keep`, an
   * array comes back as one value instead of as each of its items.
   */
  private heads(sym: Sym, ctx: Ctx, depth: number, keep = false): Head[] {
    if (depth > MAX_DEPTH) return [];
    if (typeof sym === "string") return [{ sym, ctx }];
    switch (sym.k) {
      case "ref": {
        const found = this.lookup(ctx.file, sym.n, 0, true);
        if (!found) return [];
        return this.heads(
          found.sym as Sym,
          { file: found.file, env: null },
          depth + 1,
          keep,
        );
      }
      case "alt":
        return sym.o.flatMap((option) =>
          this.heads(option, ctx, depth + 1, keep),
        );
      case "arr":
        return keep
          ? [{ sym, ctx }]
          : sym.e.flatMap((item) => this.heads(item, ctx, depth + 1));
      case "par": {
        const bound = ctx.env?.get(sym.n);
        return bound ? this.boundHeads(bound, depth, keep) : [{ sym, ctx }];
      }
      case "row": {
        const bound = ctx.rows?.get(sym.s);
        const rows =
          bound && bound.file === ctx.file
            ? [bound.head]
            : this.items(sym.c, ctx, depth + 1);
        return keep ? rows : rows.flatMap((row) => this.spread(row, depth));
      }
      case "mem": {
        const out: Head[] = [];
        for (const head of this.heads(sym.o, ctx, depth + 1, true)) {
          out.push(...this.property(head, sym.p, depth + 1, keep));
        }
        return out;
      }
      case "call": {
        if (this.transformFor(sym.f)) return [{ sym, ctx }];
        // What the function returns, so its result can be read into: ids().save
        const out: Head[] = [];
        for (const head of this.heads(sym.f, ctx, depth + 1)) {
          const fn = head.sym;
          if (typeof fn !== "object" || fn.k !== "fn") continue;
          const own = { file: head.ctx.file, env: null, rows: ctx.rows };
          const env = this.bind(fn.ps, sym.a, ctx, depth, own);
          out.push(...this.heads(fn.b, { ...own, env }, depth + 1, keep));
        }
        return out.length ? out : [{ sym, ctx }];
      }
      default:
        return [{ sym, ctx }];
    }
  }

  private lookup(
    file: string,
    name: string,
    depth: number,
    allowGlobal: boolean,
  ): Found | undefined {
    if (depth > MAX_DEPTH) return undefined;
    const facts = this.facts(file);
    if (facts) {
      if (Object.hasOwn(facts.decls, name))
        return { sym: facts.decls[name]!, file, name };
      if (Object.hasOwn(facts.imports, name)) {
        const [specifier, imported] = facts.imports[name]!;
        const target = this.resolveModule(file, specifier);
        if (target) {
          if (imported === "*")
            return { sym: { k: "ns" }, file: target, name: "*" };
          if (imported === COMMONJS) {
            return (
              this.lookupExport(target, "default", depth + 1) ?? {
                sym: { k: "ns" },
                file: target,
                name: "*",
              }
            );
          }
          return this.lookupExport(target, imported, depth + 1);
        }
        // A module we can't follow (a package, an alias nothing explains): accept a name
        // that only one file declares, as long as that file could be what is imported
        if (!allowGlobal) return undefined;
        const found = this.global(
          imported === "*" || imported === "default" ? name : imported,
        );
        return found && couldImport(specifier, found.file) ? found : undefined;
      }
    }
    return allowGlobal ? this.global(name) : undefined;
  }

  private lookupExport(
    file: string,
    name: string,
    depth: number,
  ): Found | undefined {
    if (depth > MAX_DEPTH) return undefined;
    const facts = this.facts(file);
    if (!facts) return undefined;
    if (
      Object.hasOwn(facts.decls, name) ||
      Object.hasOwn(facts.imports, name)
    ) {
      return this.lookup(file, name, depth + 1, false);
    }
    for (const specifier of facts.stars) {
      const target = this.resolveModule(file, specifier);
      const found = target && this.lookupExport(target, name, depth + 1);
      if (found) return found;
    }
    return undefined;
  }

  /** A module-scope declaration with this name, if exactly one file declares it. */
  private global(name: string): Found | undefined {
    if (!this.globals) {
      this.globals = new Map();
      for (const [file, facts] of this.files) {
        for (const [declName, sym] of Object.entries(facts.decls)) {
          if (declName === "default") continue;
          this.globals.set(
            declName,
            this.globals.has(declName) ? null : { sym, file },
          );
        }
      }
    }
    const found = this.globals.get(name);
    return found ? { ...found, name } : undefined;
  }

  private resolveModule(from: string, specifier: string): string | undefined {
    const key = `${from}\0${specifier}`;
    const cached = this.moduleCache.get(key);
    if (cached !== undefined) return cached ?? undefined;

    let found: string | undefined;
    if (specifier.startsWith(".")) {
      const base = path.posix.normalize(
        path.posix.join(path.posix.dirname(from), specifier),
      );
      const candidates = [base];
      // `./x.js` in TypeScript ESM projects refers to `./x.ts`
      const stripped = base.replace(/\.[cm]?jsx?$/, "");
      for (const stem of stripped === base ? [base] : [base, stripped]) {
        for (const ext of EXTENSIONS) candidates.push(stem + ext);
        for (const ext of EXTENSIONS) candidates.push(`${stem}/index${ext}`);
      }
      found = candidates.find((candidate) => this.files.has(candidate));
    }
    // Outside the files we were given: an alias, or a module kept somewhere else
    found ??= this.modules?.resolve(from, specifier);
    this.moduleCache.set(key, found ?? null);
    return found;
  }
}

/** The expressions an expression is made of. */
function children(sym: SymNode): Sym[] {
  switch (sym.k) {
    case "cat":
      return sym.p;
    case "alt":
      return sym.o;
    case "arr":
      return sym.e;
    case "add":
      return [sym.l, sym.r];
    case "mem":
      return [sym.o];
    case "call":
      return [sym.f, ...sym.a];
    case "par":
      return sym.d === undefined ? [] : [sym.d];
    case "fn":
      return [sym.b];
    case "obj":
      return [...Object.values(sym.ps), ...(sym.sp ?? [])];
    case "new":
    case "row":
      return [sym.c];
    default:
      return [];
  }
}

/** Builders that keep the stored form small. */
export function cat(parts: Sym[]): Sym {
  const merged: Sym[] = [];
  for (const part of parts) {
    const inner =
      typeof part === "object" && part.k === "cat" ? part.p : [part];
    for (const piece of inner) {
      const last = merged[merged.length - 1];
      if (typeof piece === "string" && typeof last === "string") {
        merged[merged.length - 1] = last + piece;
      } else if (piece !== "") {
        merged.push(piece);
      }
    }
  }
  if (!merged.length) return "";
  return merged.length === 1 ? merged[0]! : { k: "cat", p: merged };
}

export function alt(options: Sym[]): Sym {
  const flat = options.flatMap((option) =>
    typeof option === "object" && option.k === "alt" ? option.o : [option],
  );
  if (!flat.length) return DYN;
  return flat.length === 1 ? flat[0]! : { k: "alt", o: flat };
}
