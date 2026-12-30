/**
 * The other packages of a workspace that the package being checked is built from.
 *
 * In a monorepo the app under `apps/web` renders components kept in `packages/ui`, and names
 * that package in its `package.json`. Its markup is as much the app's source as what is under
 * `apps/web/src`, so when no `source` is configured those packages are read too: the ones the
 * project depends on, and the ones they depend on in turn.
 *
 * The workspace is read from where it is declared (`workspaces` in a `package.json`, or
 * `pnpm-workspace.yaml`), not from `node_modules`, so nothing has to be installed.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { globToRegex } from "./files.js";

type Manifest = Record<string, unknown>;

export interface WorkspaceLinks {
  /** The project is the root of a workspace: its packages are where the apps are. */
  isRoot: boolean;
  /**
   * Packages of the workspace whose source is the project's: those it depends on, or all of
   * them at the root. Relative to the project, with forward slashes.
   */
  dirs: string[];
}

const MAGIC = /[*?{[]/;
/** How far below a `**` a package is looked for. */
const MAX_DEPTH = 5;

const isRecord = (value: unknown): value is Manifest =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function readManifest(dir: string): Manifest | undefined {
  try {
    const json: unknown = JSON.parse(
      readFileSync(path.join(dir, "package.json"), "utf8"),
    );
    return isRecord(json) ? json : undefined;
  } catch {
    return undefined;
  }
}

const unquote = (item: string) =>
  item
    .replace(/\s+#.*$/, "")
    .trim()
    .replace(/^(['"])(.*)\1$/, "$2");

/** The `packages` list of a `pnpm-workspace.yaml`, in either of the ways YAML writes one. */
export function pnpmPackages(text: string): string[] | undefined {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /^packages\s*:/.test(line));
  if (start === -1) return undefined;
  const inline = /^packages\s*:\s*\[(.*)\]/.exec(lines[start]!);
  if (inline) return inline[1]!.split(",").map(unquote).filter(Boolean);
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\s*(?:#|$)/.test(line)) continue;
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (!item) break; // the next key
    out.push(unquote(item[1]!));
  }
  return out;
}

/** The globs a directory declares its packages with, when it is the root of a workspace. */
function declared(dir: string, manifest: Manifest | undefined) {
  let globs: unknown;
  try {
    globs = pnpmPackages(
      readFileSync(path.join(dir, "pnpm-workspace.yaml"), "utf8"),
    );
  } catch {
    // Not a pnpm workspace
  }
  if (!globs) {
    const workspaces = manifest?.workspaces;
    globs = isRecord(workspaces) ? workspaces.packages : workspaces;
  }
  if (!Array.isArray(globs)) return undefined;
  return globs
    .filter((glob): glob is string => typeof glob === "string")
    .map((glob) => glob.replace(/^\.\//, "").replace(/\/+$/, ""));
}

function subdirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter(
        (dirent) =>
          dirent.isDirectory() &&
          dirent.name !== "node_modules" &&
          !dirent.name.startsWith("."),
      )
      .map((dirent) => dirent.name);
  } catch {
    return [];
  }
}

/** The directories under `root` a workspace glob stands for. Only those it names are read. */
function expand(root: string, glob: string): string[] {
  let dirs = [""];
  for (const segment of glob.split("/")) {
    const next: string[] = [];
    const below = (dir: string, name: string) =>
      dir ? `${dir}/${name}` : name;
    for (const dir of dirs) {
      if (segment === "**") {
        const walk = (at: string, depth: number) => {
          next.push(at);
          if (depth === MAX_DEPTH) return;
          for (const name of subdirs(path.join(root, at))) {
            walk(below(at, name), depth + 1);
          }
        };
        walk(dir, 0);
      } else if (MAGIC.test(segment)) {
        const regex = globToRegex(segment);
        for (const name of subdirs(path.join(root, dir))) {
          if (regex.test(name)) next.push(below(dir, name));
        }
      } else {
        next.push(below(dir, segment));
      }
    }
    dirs = next;
  }
  return dirs;
}

const dependencyNames = (manifest: Manifest | undefined, fields: string[]) =>
  fields.flatMap((field) => {
    const listed = manifest?.[field];
    return isRecord(listed) ? Object.keys(listed) : [];
  });

/** Finds the workspace `cwd` belongs to, and the packages of it that `cwd` is built from. */
export function workspaceLinks(
  cwd: string,
  manifest: Manifest | undefined,
): WorkspaceLinks {
  const none: WorkspaceLinks = { isRoot: false, dirs: [] };
  for (let root = cwd; ; root = path.dirname(root)) {
    const globs = declared(root, root === cwd ? manifest : readManifest(root));
    if (globs) {
      const isRoot = root === cwd;
      const left = globs
        .filter((glob) => glob.startsWith("!"))
        .map((glob) => globToRegex(glob.slice(1)));
      const members = new Set(
        globs
          .filter((glob) => !glob.startsWith("!"))
          .flatMap((glob) => expand(root, glob))
          .filter((rel) => rel && !left.some((regex) => regex.test(rel))),
      );
      const here = path.relative(root, cwd).split(path.sep).join("/");
      // A workspace further up that this project is not part of says nothing about it
      if (!isRoot && !members.has(here)) return none;

      const packages = new Map<string, { dir: string; manifest: Manifest }>();
      for (const rel of members) {
        const dir = path.join(root, rel);
        const found = dir === cwd ? manifest : readManifest(dir);
        if (found && typeof found.name === "string") {
          packages.set(found.name, { dir, manifest: found });
        }
      }

      const dirs: string[] = [];
      const seen = new Set<string>();
      // The root is not built from its packages: it is them, apps and libraries alike
      const queue = isRoot
        ? [...packages.keys()]
        : dependencyNames(manifest, [
            "dependencies",
            "devDependencies",
            "peerDependencies",
          ]);
      for (let name = queue.pop(); name !== undefined; name = queue.pop()) {
        if (seen.has(name)) continue;
        seen.add(name);
        const linked = packages.get(name);
        if (!linked || linked.dir === cwd) continue;
        dirs.push(path.relative(cwd, linked.dir).split(path.sep).join("/"));
        // What a package needs to build or test itself is not what it renders
        queue.push(
          ...dependencyNames(linked.manifest, [
            "dependencies",
            "peerDependencies",
          ]),
        );
      }
      return { isRoot, dirs: dirs.sort() };
    }
    if (root === path.dirname(root)) return none;
  }
}
