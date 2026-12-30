/**
 * Classes and ids that come with the project's dependencies.
 *
 * A test that clicks `.el-dialog__close` or waits for `.swiper-slide-active` selects on
 * markup a component library renders: no file of the app spells those names out, and they
 * are not drift. They are looked for in two places:
 *
 *   - the stylesheets the project's direct dependencies ship (`node_modules/<name>/**.css`)
 *   - a short table of class prefixes, for libraries that inject their styles from script
 *     and so ship no stylesheet to read
 *
 * Reading stylesheets only happens when a class or id is not found in the app's own source,
 * and the answers are remembered until `package.json` or the lockfile changes.
 * `--strict` turns this tier off.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { CLASS, ID, bare } from "./kinds.js";
import { WILD } from "./sym.js";

export interface VendorState {
  /** Changes when the installed dependencies may have. */
  stamp: string;
  answers: Record<string, boolean>;
}

/** Class prefixes of libraries whose styles are generated at runtime. */
const CLASS_PREFIXES: Record<string, string[]> = {
  "@mui/material": ["Mui"],
  "@mui/x-data-grid": ["Mui"],
  "@mui/x-date-pickers": ["Mui"],
  "@mui/lab": ["Mui"],
  antd: ["ant-", "anticon"],
  "ant-design-vue": ["ant-", "anticon"],
  "@chakra-ui/react": ["chakra-"],
  "@mantine/core": ["mantine-"],
  "@angular/material": ["mat-", "mdc-", "cdk-"],
  "@angular/cdk": ["cdk-"],
  // Angular marks every form control with its state
  "@angular/forms": ["ng-"],
  "vue-router": ["router-link-"],
  primevue: ["p-"],
  primereact: ["p-"],
  primeng: ["p-"],
  "naive-ui": ["n-"],
  "@headlessui/react": ["headlessui-"],
  "@headlessui/vue": ["headlessui-"],
  "@fullcalendar/core": ["fc-"],
  "@codemirror/view": ["cm-"],
  codemirror: ["cm-", "CodeMirror"],
  "prosemirror-view": ["ProseMirror"],
  "@tiptap/core": ["ProseMirror", "tiptap"],
  "monaco-editor": ["monaco-"],
  "react-select": ["react-select"],
  "react-modal": ["ReactModal"],
  sonner: ["sonner-"],
};

/** Ids of the element a framework mounts the app in. */
const ROOT_IDS: Record<string, string[]> = {
  next: ["__next"],
  nuxt: ["__nuxt", "__layout"],
  gatsby: ["___gatsby", "gatsby-focus-wrapper"],
  "@docusaurus/core": ["__docusaurus"],
  storybook: ["storybook-root", "storybook-docs"],
};

const STYLESHEET = /\.(?:css|scss|sass|less|styl)$/;
const LOCKFILES = [
  "package-lock.json",
  "npm-shrinkwrap.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
];
const CSS_NAME = /([.#])(-?[_a-zA-Z][\w-]*)/g;

const MAX_DEPTH = 5;
const MAX_FILES_PER_PACKAGE = 300;
const MAX_FILE_SIZE = 3_000_000;

const mtime = (file: string) => {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};

/** Looks in `dir` and its parents, the way Node resolves `node_modules`. */
function upwards<T>(dir: string, find: (dir: string) => T | undefined) {
  for (let current = dir; ; current = path.dirname(current)) {
    const found = find(current);
    if (found !== undefined) return found;
    if (current === path.dirname(current)) return undefined;
  }
}

export class Vendor {
  readonly state: VendorState;
  /** The state holds answers the stored one did not. */
  dirty = false;
  private prefixes: string[];
  private ids: Set<string>;
  private names: Set<string> | undefined;

  constructor(
    private cwd: string,
    private dependencies: string[],
    stored: VendorState | undefined,
  ) {
    const lockfile = upwards(cwd, (dir) =>
      LOCKFILES.map((name) => mtime(path.join(dir, name))).find(Boolean),
    );
    const stamp = `${mtime(path.join(cwd, "package.json"))}|${lockfile ?? 0}`;
    this.state =
      stored?.stamp === stamp
        ? { stamp, answers: { ...stored.answers } }
        : { stamp, answers: {} };
    const installed = new Set(dependencies);
    this.prefixes = Object.entries(CLASS_PREFIXES)
      .filter(([name]) => installed.has(name))
      .flatMap(([, prefixes]) => prefixes);
    this.ids = new Set(
      Object.entries(ROOT_IDS)
        .filter(([name]) => installed.has(name))
        .flatMap(([, ids]) => ids),
    );
  }

  /** Does a dependency render this class or id? Takes a value with its kind prefix. */
  has(value: string): boolean {
    const kind = value[0];
    if (kind !== CLASS && kind !== ID) return false;
    const name = bare(value);
    if (kind === ID && this.ids.has(name)) return true;
    if (kind === CLASS) {
      const start = name.startsWith(WILD) ? name.slice(1) : name;
      if (this.prefixes.some((prefix) => start.startsWith(prefix))) return true;
    }
    const known = this.state.answers[value];
    if (known !== undefined) return known;
    const answer = this.lookup(value);
    this.state.answers[value] = answer;
    this.dirty = true;
    return answer;
  }

  private lookup(value: string): boolean {
    const names = (this.names ??= this.readStylesheets());
    if (!value.includes(WILD)) return names.has(value);
    const regex = new RegExp(
      `^${value
        .split(WILD)
        .map((run) => run.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join(".*")}$`,
    );
    for (const name of names) if (regex.test(name)) return true;
    return false;
  }

  /** Every class and id the dependencies' stylesheets style, with kind prefixes. */
  private readStylesheets(): Set<string> {
    const names = new Set<string>();
    for (const dependency of this.dependencies) {
      const root = upwards(this.cwd, (dir) => {
        const candidate = path.join(dir, "node_modules", dependency);
        return mtime(path.join(candidate, "package.json"))
          ? candidate
          : undefined;
      });
      if (!root) continue;
      let budget = MAX_FILES_PER_PACKAGE;
      const walk = (dir: string, depth: number) => {
        let dirents;
        try {
          dirents = readdirSync(dir, { withFileTypes: true });
        } catch {
          return;
        }
        const here = new Set(dirents.map((dirent) => dirent.name));
        for (const dirent of dirents) {
          if (budget <= 0) return;
          const file = path.join(dir, dirent.name);
          if (dirent.isDirectory()) {
            if (dirent.name !== "node_modules" && depth < MAX_DEPTH) {
              walk(file, depth + 1);
            }
          } else if (STYLESHEET.test(dirent.name)) {
            // `x.min.css` next to `x.css` says the same thing twice
            if (here.has(dirent.name.replace(/\.min\./, "."))) {
              if (dirent.name.includes(".min.")) continue;
            }
            budget--;
            try {
              if (statSync(file).size > MAX_FILE_SIZE) continue;
              for (const match of readFileSync(file, "utf8").matchAll(
                CSS_NAME,
              )) {
                names.add((match[1] === "." ? CLASS : ID) + match[2]!);
              }
            } catch {
              // Unreadable: skip it
            }
          }
        }
      };
      walk(root, 0);
    }
    return names;
  }
}
