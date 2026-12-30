import { readdirSync, statSync } from "node:fs";
import path from "node:path";

/** Directories that are never worth walking into. */
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  ".nuxt",
  ".output",
  ".angular",
  ".cache",
  ".turbo",
  // Python's: what was installed, what was compiled, and what its tools keep
  "site-packages",
  "__pycache__",
  ".venv",
  ".tox",
  ".nox",
  ".eggs",
  ".mypy_cache",
  ".pytest_cache",
  ".ruff_cache",
]);
/** What marks a directory as a Python virtual environment, whatever it is called. */
const VIRTUAL_ENV = "pyvenv.cfg";

/**
 * What a build leaves behind, or a package manager brings in. These are only skipped where
 * either would put them: at the root, or next to the file that makes a directory a package. Further down the same names are
 * the app's own (`src/features/build`, `src/pages/coverage`), and skipping those would hide
 * what they render.
 */
const OUTPUT_DIRS = new Set(["dist", "build", "coverage", "target", "vendor"]);
const PACKAGE_FILES = new Set([
  "package.json",
  "angular.json",
  "project.json",
  "build.gradle",
  "build.gradle.kts",
  "pom.xml",
  "pyproject.toml",
  "setup.py",
  "Cargo.toml",
  "pubspec.yaml",
  "composer.json",
  "Gemfile",
  "go.mod",
]);

export interface FileEntry {
  /** Path relative to cwd, always with forward slashes. */
  rel: string;
  abs: string;
  mtime: number;
  size: number;
}

const MAGIC = /[*?{[]/;

/** Converts a glob (`**`, `*`, `?`, `{a,b}`) to an anchored RegExp over posix paths. */
export function globToRegex(glob: string): RegExp {
  const g = glob.replace(/^\.\//, "");
  let out = "";
  let depth = 0;
  for (let i = 0; i < g.length; i++) {
    const ch = g[i]!;
    if (ch === "*") {
      if (g[i + 1] === "*") {
        if (g[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else if (ch === "{") {
      out += "(?:";
      depth++;
    } else if (ch === "}" && depth > 0) {
      out += ")";
      depth--;
    } else if (ch === "," && depth > 0) {
      out += "|";
    } else {
      out += ch.replace(/[.+^$()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${out}$`);
}

/** The static directory prefix of a glob: the deepest directory we can start walking from. */
export function globBase(glob: string): string {
  const segments = glob.replace(/^\.\//, "").split("/");
  const base: string[] = [];
  for (const segment of segments.slice(0, -1)) {
    if (MAGIC.test(segment)) break;
    base.push(segment);
  }
  return base.join("/");
}

export function matcher(globs: string[]): (rel: string) => boolean {
  const regexes = globs.map(globToRegex);
  return (rel) => regexes.some((regex) => regex.test(rel));
}

/**
 * Lists files matching any `include` glob and no `exclude` glob. Only the static base
 * directories of the globs are walked, so `src/**` never touches the rest of the repo.
 */
export function listFiles(
  cwd: string,
  include: string[],
  exclude: string[] = [],
): FileEntry[] {
  const isIncluded = matcher(include);
  const isExcluded = exclude.length ? matcher(exclude) : () => false;

  // Drop bases nested inside another base so nothing is walked twice. The project root is
  // the base of `**/*.ts` and `{a,b}/**`, and holds every base but those that leave it
  const bases = [...new Set(include.map(globBase))].sort(
    (a, b) => a.length - b.length,
  );
  const leavesRoot = (base: string) => base === ".." || base.startsWith("../");
  const roots = bases.filter(
    (base, index) =>
      !bases
        .slice(0, index)
        .some((other) =>
          other === "" ? !leavesRoot(base) : base.startsWith(`${other}/`),
        ),
  );

  const entries: FileEntry[] = [];
  const walk = (relDir: string) => {
    let dirents;
    try {
      dirents = readdirSync(path.join(cwd, relDir), { withFileTypes: true });
    } catch {
      return; // base directory doesn't exist in this project
    }
    if (dirents.some((dirent) => dirent.name === VIRTUAL_ENV)) return;
    const isPackage =
      relDir === "" || dirents.some((dirent) => PACKAGE_FILES.has(dirent.name));
    for (const dirent of dirents) {
      const rel = relDir ? `${relDir}/${dirent.name}` : dirent.name;
      if (dirent.isDirectory()) {
        const skipped =
          SKIP_DIRS.has(dirent.name) ||
          (isPackage && OUTPUT_DIRS.has(dirent.name));
        if (!skipped) walk(rel);
      } else if (dirent.isFile() && isIncluded(rel) && !isExcluded(rel)) {
        const abs = path.join(cwd, rel);
        const stat = statSync(abs);
        entries.push({ rel, abs, mtime: stat.mtimeMs, size: stat.size });
      }
    }
  };
  for (const root of roots) walk(root);
  return entries.sort((a, b) => (a.rel < b.rel ? -1 : 1));
}
