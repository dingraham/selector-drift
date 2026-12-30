import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SourceFacts } from "./extract-source.js";
import type { TestFacts } from "./extract-tests.js";
import type { FileEntry } from "./files.js";
import type { ModuleFacts } from "./sym.js";

/** Bump when the shape or meaning of cached facts changes. */
const FORMAT = 2;

interface Entry {
  m: number;
  s: number;
  t?: TestFacts;
  src?: SourceFacts;
  /** The declarations of a file that is only read to follow an import into. */
  mod?: ModuleFacts;
}

interface CacheFile {
  key: string;
  files: Record<string, Entry>;
  /** Answers that belong to the project as a whole, by name. */
  extras?: Record<string, unknown>;
}

/**
 * Per-file facts keyed by mtime + size. An unchanged file is never read or parsed again,
 * which is what keeps a pre-commit run down to a directory walk plus the link step.
 */
export class Cache {
  private entries: Record<string, Entry> = {};
  private extras: Record<string, unknown> = {};
  private seen = new Set<string>();
  private dirty = false;
  hits = 0;
  misses = 0;

  private constructor(
    private file: string | undefined,
    private key: string,
  ) {}

  /** `settings` is everything that changes what a file's facts look like. */
  static open(
    cwd: string,
    version: string,
    settings: string[],
    enabled: boolean,
  ): Cache {
    const key = `${FORMAT}|${version}|${settings.join(",")}`;
    if (!enabled) return new Cache(undefined, key);
    const id = createHash("sha1").update(cwd).digest("hex").slice(0, 12);
    const dir = existsSync(path.join(cwd, "node_modules"))
      ? path.join(cwd, "node_modules", ".cache", "selector-drift")
      : path.join(os.tmpdir(), "selector-drift");
    const cache = new Cache(path.join(dir, `${id}.json`), key);
    try {
      const stored = JSON.parse(readFileSync(cache.file!, "utf8")) as CacheFile;
      if (stored.key === key) {
        cache.entries = stored.files;
        cache.extras = stored.extras ?? {};
      }
    } catch {
      // No cache yet, or an unreadable one: start fresh
    }
    return cache;
  }

  private current(entry: FileEntry): Entry | undefined {
    const stored = this.entries[entry.rel];
    return stored && stored.m === entry.mtime && stored.s === entry.size
      ? stored
      : undefined;
  }

  getTest(entry: FileEntry): TestFacts | undefined {
    this.seen.add(entry.rel);
    const facts = this.current(entry)?.t;
    if (facts) this.hits++;
    else this.misses++;
    return facts;
  }

  getSource(entry: FileEntry): SourceFacts | undefined {
    this.seen.add(entry.rel);
    const facts = this.current(entry)?.src;
    if (facts) this.hits++;
    else this.misses++;
    return facts;
  }

  setTest(entry: FileEntry, facts: TestFacts) {
    this.entries[entry.rel] = { m: entry.mtime, s: entry.size, t: facts };
    this.dirty = true;
  }

  setSource(entry: FileEntry, facts: SourceFacts) {
    // What an import learned of the same file stays with it
    const mod = this.current(entry)?.mod;
    this.entries[entry.rel] = {
      m: entry.mtime,
      s: entry.size,
      src: facts,
      ...(mod && { mod }),
    };
    this.dirty = true;
  }

  /** The declarations of a file an import led to. It may be a source file as well. */
  getModule(entry: FileEntry): ModuleFacts | undefined {
    this.seen.add(entry.rel);
    return this.current(entry)?.mod;
  }

  setModule(entry: FileEntry, facts: ModuleFacts) {
    const stored = this.current(entry);
    if (stored) stored.mod = facts;
    else
      this.entries[entry.rel] = { m: entry.mtime, s: entry.size, mod: facts };
    this.dirty = true;
  }

  /**
   * Notes a file that is read on demand and has no facts of its own.
   * Returns whether it is unchanged since the last run.
   */
  track(entry: FileEntry): boolean {
    this.seen.add(entry.rel);
    if (this.current(entry)) return true;
    this.entries[entry.rel] = { m: entry.mtime, s: entry.size };
    this.dirty = true;
    return false;
  }

  /** A stored answer that isn't about one file: text lookups, dependency lookups. */
  extra<T>(name: string): T | undefined {
    return this.extras[name] as T | undefined;
  }

  setExtra(name: string, value: unknown) {
    this.extras[name] = value;
    this.dirty = true;
  }

  /** Facts were updated in place (phase B results added to a cached entry). */
  touch() {
    this.dirty = true;
  }

  /**
   * `complete` says every file of the project was looked at, so an entry for a file that
   * wasn't is of a file that is gone. A run that was cut short keeps them all.
   */
  save(complete = true) {
    if (!this.file) return;
    if (complete) {
      for (const rel of Object.keys(this.entries)) {
        if (!this.seen.has(rel)) {
          delete this.entries[rel];
          this.dirty = true;
        }
      }
    }
    if (!this.dirty) return;
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      const temporary = `${this.file}.${process.pid}.tmp`;
      writeFileSync(
        temporary,
        JSON.stringify({
          key: this.key,
          files: this.entries,
          extras: this.extras,
        } satisfies CacheFile),
      );
      renameSync(temporary, this.file);
    } catch {
      // A cache we can't write is only a slower next run
    }
  }
}
