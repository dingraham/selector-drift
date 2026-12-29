import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { check, type CheckOptions } from "../src/index.js";

/** Writes a throwaway project to a temp directory and returns its path. */
export function project(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "selector-drift-test-"));
  write(dir, {
    "package.json": '{"devDependencies":{"cypress":"*","vue":"*"}}',
    ...files,
  });
  return dir;
}

export function write(dir: string, files: Record<string, string>) {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(dir, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
}

/** The helper most tests select through. */
export const EL = `export const el = (s: string) => cy.get(\`[data-test="\${s}"]\`)\n`;

/** Runs the check on a throwaway project and returns the missing selectors, sorted. */
export async function missing(
  files: Record<string, string>,
  options: CheckOptions = {},
) {
  const result = await check({ cwd: project(files), cache: false, ...options });
  return result.missing.map((finding) => finding.selector).sort();
}
