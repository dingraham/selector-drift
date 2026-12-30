/**
 * Modules outside the files a run was pointed at.
 *
 * A test imports its selectors from wherever they are kept: `@/support/selectors` through an
 * alias, `../../shared/page-objects` outside the test directory, `@acme/test-utils` from
 * another package of the workspace. Unless the import is followed, the value it brings is
 * unknown and the selector goes unchecked. This finds the file such an import refers to, the
 * way TypeScript and bundlers do, and reads it when it is asked for.
 *
 * Paths are relative to the project root and use forward slashes, like everywhere else.
 */
import { readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { EXTENSIONS, type ModuleFacts, type ModuleSource } from "./sym.js";

const posix = path.posix;

/** The `paths` of one tsconfig, each as what comes before and after its `*`. */
interface Aliases {
  /** `baseUrl`, when set: other imports are looked for under it too. */
  baseUrl: string | undefined;
  paths: { prefix: string; suffix: string | undefined; targets: string[] }[];
}

/** Prefixes that by convention stand for the source directory when nothing says otherwise. */
const CONVENTIONAL = /^(?:@@?|~~?|#)\/(.+)$/;
const CONVENTIONAL_ROOTS = ["src", "", "app"];
const CONFIG_FILES = ["tsconfig.json", "jsconfig.json"];
const SCRIPT = /\.[cm]?[jt]sx?$/;
const MAX_EXTENDS = 5;

/** Reads JSON that may have comments and trailing commas, as tsconfig files do. */
export function parseJsonc(text: string): unknown {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"') {
      const start = i;
      for (i++; i < text.length && text[i] !== '"'; i++) {
        if (text[i] === "\\") i++;
      }
      out += text.slice(start, i + 1);
    } else if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 1;
    } else {
      out += ch;
    }
  }
  try {
    return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
  } catch {
    return undefined;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export class Modules implements ModuleSource {
  private exists = new Map<string, boolean>();
  private resolved = new Map<string, string | null>();
  private loaded = new Map<string, ModuleFacts | null>();
  private aliases = new Map<string, Aliases[]>();
  private packages = new Map<string, string | null>();

  constructor(
    private cwd: string,
    /** Reads the declarations of a file, or nothing when it can't be read as code. */
    private read: (file: string) => ModuleFacts | undefined,
  ) {}

  load(file: string): ModuleFacts | undefined {
    let facts = this.loaded.get(file);
    if (facts === undefined) {
      try {
        facts = this.read(file) ?? null;
      } catch {
        facts = null;
      }
      this.loaded.set(file, facts);
    }
    return facts ?? undefined;
  }

  resolve(from: string, specifier: string): string | undefined {
    const dir = posix.dirname(from);
    const key = `${dir}\0${specifier}`;
    let found = this.resolved.get(key);
    if (found === undefined) {
      found = this.find(dir === "." ? "" : dir, specifier) ?? null;
      this.resolved.set(key, found);
    }
    return found ?? undefined;
  }

  private find(dir: string, specifier: string): string | undefined {
    if (specifier.startsWith(".")) {
      return this.probe(posix.normalize(posix.join(dir, specifier)));
    }
    // A path on this machine, `node:fs`, `https://...`: nothing of the project's
    if (specifier.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(specifier)) {
      return undefined;
    }
    for (const aliases of this.aliasesFor(dir)) {
      for (const candidate of candidates(aliases, specifier)) {
        const found = this.probe(candidate);
        if (found) return found;
      }
    }
    const conventional = CONVENTIONAL.exec(specifier);
    if (conventional) {
      for (const root of CONVENTIONAL_ROOTS) {
        const found = this.probe(posix.join(root, conventional[1]!));
        if (found) return found;
      }
    }
    return this.workspace(dir, specifier);
  }

  private isFile(file: string): boolean {
    let known = this.exists.get(file);
    if (known === undefined) {
      try {
        known = statSync(path.join(this.cwd, file)).isFile();
      } catch {
        known = false;
      }
      this.exists.set(file, known);
    }
    return known;
  }

  /** The script a path without (or with another) extension refers to. */
  private probe(base: string): string | undefined {
    if (base === "" || base === "." || base.startsWith("..")) return undefined;
    if (base.split("/").includes("node_modules")) return undefined;
    if (SCRIPT.test(base) && this.isFile(base)) return base;
    // `./x.js` in TypeScript ESM projects refers to `./x.ts`
    const stripped = base.replace(/\.[cm]?jsx?$/, "");
    for (const stem of stripped === base ? [base] : [stripped]) {
      for (const extension of EXTENSIONS) {
        if (this.isFile(stem + extension)) return stem + extension;
      }
      for (const extension of EXTENSIONS) {
        const index = `${stem}/index${extension}`;
        if (this.isFile(index)) return index;
      }
    }
    return undefined;
  }

  /** The aliases that hold in a directory: those of the nearest config first. */
  private aliasesFor(dir: string): Aliases[] {
    let found = this.aliases.get(dir);
    if (!found) {
      found = [];
      for (const name of CONFIG_FILES) {
        found.push(...this.readConfig(posix.join(dir, name), 0, true));
      }
      // A bundler resolves the root's aliases in every directory, whatever a nested
      // tsconfig says
      if (dir !== "") {
        const parent = posix.dirname(dir);
        found.push(...this.aliasesFor(parent === "." ? "" : parent));
      }
      this.aliases.set(dir, found);
    }
    return found;
  }

  private readConfig(
    file: string,
    depth: number,
    references: boolean,
  ): Aliases[] {
    if (depth > MAX_EXTENDS || !this.isFile(file)) return [];
    let json: unknown;
    try {
      json = parseJsonc(readFileSync(path.join(this.cwd, file), "utf8"));
    } catch {
      return [];
    }
    if (!isRecord(json)) return [];
    const dir = posix.dirname(file) === "." ? "" : posix.dirname(file);
    const within = (target: string) => posix.normalize(posix.join(dir, target));
    const configFile = (target: string) => {
      const base = within(target);
      return base.endsWith(".json")
        ? base
        : this.isFile(`${base}.json`)
          ? `${base}.json`
          : posix.join(base, "tsconfig.json");
    };

    // What the config inherits; its own `baseUrl` and `paths` each replace the inherited one
    let inherited: Aliases = { baseUrl: undefined, paths: [] };
    const parents = Array.isArray(json.extends) ? json.extends : [json.extends];
    for (const parent of parents) {
      if (typeof parent !== "string" || !parent.startsWith(".")) continue;
      const [first] = this.readConfig(configFile(parent), depth + 1, false);
      if (first) {
        inherited = {
          baseUrl: first.baseUrl ?? inherited.baseUrl,
          paths: first.paths.length ? first.paths : inherited.paths,
        };
      }
    }
    const options = isRecord(json.compilerOptions) ? json.compilerOptions : {};
    const baseUrl =
      typeof options.baseUrl === "string"
        ? within(options.baseUrl)
        : inherited.baseUrl;
    let paths = inherited.paths;
    if (isRecord(options.paths)) {
      // Relative to `baseUrl`, or to the config itself when there is none
      const root = typeof options.baseUrl === "string" ? baseUrl! : dir;
      paths = [];
      for (const [pattern, targets] of Object.entries(options.paths)) {
        if (!Array.isArray(targets)) continue;
        const star = pattern.indexOf("*");
        paths.push({
          prefix: star === -1 ? pattern : pattern.slice(0, star),
          suffix: star === -1 ? undefined : pattern.slice(star + 1),
          targets: targets
            .filter((target): target is string => typeof target === "string")
            .map((target) => posix.normalize(posix.join(root, target))),
        });
      }
      // The most specific pattern wins, as it does for TypeScript
      paths.sort((a, b) => b.prefix.length - a.prefix.length);
    }
    const all: Aliases[] = [{ baseUrl, paths }];
    // A config that only points at others (`tsconfig.app.json`) keeps its aliases there
    if (references && Array.isArray(json.references)) {
      for (const reference of json.references) {
        if (isRecord(reference) && typeof reference.path === "string") {
          all.push(
            ...this.readConfig(configFile(reference.path), depth + 1, false),
          );
        }
      }
    }
    return all;
  }

  /** A package of the same workspace, which a package manager links into node_modules. */
  private workspace(dir: string, specifier: string): string | undefined {
    const parts = specifier.split("/");
    const name = specifier.startsWith("@")
      ? parts.slice(0, 2).join("/")
      : parts[0]!;
    if (!name || (specifier.startsWith("@") && parts.length < 2)) {
      return undefined;
    }
    const inside = parts.slice(name.split("/").length).join("/");
    for (let from = dir; ; from = posix.dirname(from)) {
      const here = from === "." ? "" : from;
      const key = `${here}\0${name}`;
      let real = this.packages.get(key);
      if (real === undefined) {
        try {
          real = realpathSync(path.join(this.cwd, here, "node_modules", name));
        } catch {
          real = null;
        }
        this.packages.set(key, real);
      }
      if (real === null) {
        if (here === "") return undefined;
        continue;
      }
      const root = path
        .relative(realpathSync(this.cwd), real)
        .split(path.sep)
        .join("/");
      // Installed from a registry: not code of this project
      if (root.startsWith("..") || root.split("/").includes("node_modules")) {
        return undefined;
      }
      if (inside) {
        return (
          this.probe(posix.join(root, inside)) ??
          this.probe(posix.join(root, "src", inside))
        );
      }
      let manifest: unknown;
      try {
        manifest = JSON.parse(
          readFileSync(path.join(real, "package.json"), "utf8"),
        );
      } catch {
        manifest = undefined;
      }
      const entries = isRecord(manifest)
        ? [
            manifest.source,
            "src/index",
            "index",
            manifest.module,
            manifest.main,
          ]
        : ["src/index", "index"];
      for (const entry of entries) {
        if (typeof entry !== "string") continue;
        const found = this.probe(posix.normalize(posix.join(root, entry)));
        if (found) return found;
      }
      return undefined;
    }
  }
}

/** The paths an import may stand for under a set of aliases, the likeliest first. */
function candidates(aliases: Aliases, specifier: string): string[] {
  const out: string[] = [];
  for (const { prefix, suffix, targets } of aliases.paths) {
    if (suffix === undefined) {
      if (specifier === prefix) out.push(...targets);
      continue;
    }
    if (
      specifier.length < prefix.length + suffix.length ||
      !specifier.startsWith(prefix) ||
      !specifier.endsWith(suffix)
    ) {
      continue;
    }
    const matched = specifier.slice(
      prefix.length,
      specifier.length - suffix.length,
    );
    for (const target of targets) out.push(target.replace("*", matched));
  }
  if (aliases.baseUrl !== undefined) {
    out.push(posix.normalize(posix.join(aliases.baseUrl, specifier)));
  }
  return out;
}
