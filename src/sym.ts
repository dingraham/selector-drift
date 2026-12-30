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
  /** Any one of (ternaries, arrays, multiple returns). */
  | { k: "alt"; o: Sym[] }
  /** Reference to a module-scope name: a local declaration, an import, or a global. */
  | { k: "ref"; n: string }
  /** Member access. `p === '*'` means "any member" (dynamic index, Object.values). */
  | { k: "mem"; o: Sym; p: string }
  | { k: "call"; f: Sym; a: Sym[] }
  /** A parameter of an enclosing function, optionally with its default value. */
  | { k: "par"; n: string; d?: Sym }
  | { k: "fn"; ps: Param[]; b: Sym }
  | { k: "obj"; ps: Record<string, Sym> }
  /** Not statically knowable. */
  | { k: "dyn" };

export type Param =
  | { n: string; d?: Sym }
  /** Destructured object parameter: `({ key: name = default })`. */
  | { pat: { k: string; n: string; d?: Sym }[] }
  | null;

export const DYN: Sym = { k: "dyn" };

/** The per-file facts the linker needs to resolve names across files. */
export interface ModuleFacts {
  /** local name -> [module specifier, imported name | 'default' | '*'] */
  imports: Record<string, [string, string]>;
  /** `export * from '...'` specifiers */
  stars: string[];
  /** module-scope declarations */
  decls: Record<string, Sym>;
}

export interface Ctx {
  file: string;
  env: Map<string, string[]> | null;
}

interface Head {
  sym: Sym | { k: "ns" };
  ctx: Ctx;
}

const MAX_DEPTH = 24;
const MAX_PRODUCT = 256;
const MAX_VALUES = 5000;
const EXTENSIONS = [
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

export type Transform = (value: string) => string;

export class Linker {
  private moduleCache = new Map<string, string | null>();
  private globals: Map<string, { sym: Sym; file: string } | null> | undefined;

  constructor(
    private files: Map<string, ModuleFacts>,
    private transforms: Record<string, Transform> = {},
  ) {}

  /** Every string the expression can evaluate to. Unknown spans are WILD. */
  strings(sym: Sym, ctx: Ctx, depth = 0): string[] {
    return [...new Set(this.eval(sym, ctx, depth).map(collapse))];
  }

  /** The file that declares `name` as seen from `file`, following imports and re-exports. */
  origin(file: string, name: string): string | undefined {
    return this.lookup(file, name, 0, false)?.file;
  }

  /** Binds call arguments to a function's parameters. */
  bind(
    params: Param[],
    args: Sym[],
    ctx: Ctx,
    depth: number,
  ): Map<string, string[]> {
    const env = new Map<string, string[]>();
    params.forEach((param, index) => {
      if (!param) return;
      const arg = args[index];
      if ("n" in param) {
        const value =
          arg !== undefined
            ? this.strings(arg, ctx, depth + 1)
            : param.d !== undefined
              ? this.strings(param.d, ctx, depth + 1)
              : [WILD];
        env.set(param.n, value);
        return;
      }
      const heads = arg !== undefined ? this.heads(arg, ctx, depth + 1) : [];
      for (const element of param.pat) {
        const values: string[] = [];
        for (const head of heads) {
          const sym = head.sym;
          if (
            typeof sym === "object" &&
            sym.k === "obj" &&
            Object.hasOwn(sym.ps, element.k)
          ) {
            values.push(
              ...this.strings(sym.ps[element.k]!, head.ctx, depth + 1),
            );
          }
        }
        if (values.length) env.set(element.n, values);
        else if (element.d !== undefined)
          env.set(element.n, this.strings(element.d, ctx, depth + 1));
        else env.set(element.n, [WILD]);
      }
    });
    return env;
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
      case "alt": {
        const out: string[] = [];
        for (const option of sym.o) {
          out.push(...this.eval(option, ctx, depth + 1));
          if (out.length > MAX_VALUES) return [WILD];
        }
        return out.length ? out : [WILD];
      }
      case "par": {
        const bound = ctx.env?.get(sym.n);
        if (bound) return bound;
        // Unbound: the default is one value the parameter takes; other call sites stay dynamic
        return sym.d !== undefined
          ? [...this.eval(sym.d, ctx, depth + 1), WILD]
          : [WILD];
      }
      case "ref":
      case "mem": {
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
          const env = this.bind(fn.ps, sym.a, ctx, depth);
          out.push(...this.eval(fn.b, { file: head.ctx.file, env }, depth + 1));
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
    if (sym.k === "ns" || sym.k === "fn" || sym.k === "obj" || sym.k === "dyn")
      return [WILD];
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

  /** Resolves refs and member accesses down to the values they point at. */
  private heads(sym: Sym, ctx: Ctx, depth: number): Head[] {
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
        );
      }
      case "alt":
        return sym.o.flatMap((option) => this.heads(option, ctx, depth + 1));
      case "mem": {
        const out: Head[] = [];
        for (const head of this.heads(sym.o, ctx, depth + 1)) {
          const target = head.sym;
          if (typeof target === "object" && target.k === "ns") {
            const found = this.lookupExport(head.ctx.file, sym.p, 0);
            if (found) {
              out.push(
                ...this.heads(
                  found.sym as Sym,
                  { file: found.file, env: null },
                  depth + 1,
                ),
              );
            }
          } else if (typeof target === "object" && target.k === "obj") {
            if (sym.p === "*") {
              for (const value of Object.values(target.ps)) {
                out.push(...this.heads(value, head.ctx, depth + 1));
              }
            } else if (Object.hasOwn(target.ps, sym.p)) {
              out.push(...this.heads(target.ps[sym.p]!, head.ctx, depth + 1));
            }
          } else if (sym.p === "*") {
            out.push(head); // indexing into an array: arrays are already "any of"
          }
        }
        return out;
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
  ): { sym: Sym | { k: "ns" }; file: string } | undefined {
    if (depth > MAX_DEPTH) return undefined;
    const facts = this.files.get(file);
    if (facts) {
      if (Object.hasOwn(facts.decls, name))
        return { sym: facts.decls[name]!, file };
      if (Object.hasOwn(facts.imports, name)) {
        const [specifier, imported] = facts.imports[name]!;
        const target = this.resolveModule(file, specifier);
        if (target) {
          if (imported === "*") return { sym: { k: "ns" }, file: target };
          return this.lookupExport(target, imported, depth + 1);
        }
        // Unresolvable module (path alias, package): fall back to a unique global name
        if (!allowGlobal) return undefined;
        return this.global(
          imported === "*" || imported === "default" ? name : imported,
        );
      }
    }
    return allowGlobal ? this.global(name) : undefined;
  }

  private lookupExport(
    file: string,
    name: string,
    depth: number,
  ): { sym: Sym | { k: "ns" }; file: string } | undefined {
    if (depth > MAX_DEPTH) return undefined;
    const facts = this.files.get(file);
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
  private global(name: string): { sym: Sym; file: string } | undefined {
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
    return this.globals.get(name) ?? undefined;
  }

  private resolveModule(from: string, specifier: string): string | undefined {
    if (!specifier.startsWith(".")) return undefined;
    const key = `${from}\0${specifier}`;
    const cached = this.moduleCache.get(key);
    if (cached !== undefined) return cached ?? undefined;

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
    const found = candidates.find((candidate) => this.files.has(candidate));
    this.moduleCache.set(key, found ?? null);
    return found;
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
