import { parseArgs } from "node:util";
import { TimeBudgetError, VERSION, check } from "./check.js";
import { ConfigError } from "./config.js";
import { formatReport } from "./report.js";

const HELP = `selector-drift ${VERSION}
Checks that the selectors your UI tests use still exist in your frontend source.

Usage
  selector-drift [options]

Options
  -c, --config <file>   Config file (default: selector-drift.config.{mjs,js,cjs,json})
      --cwd <dir>       Project root (default: current directory)
      --strict          Only accept values written on an element, not strings elsewhere
      --unused <mode>   Test attributes no test selects: warn (default), error or off
      --verbose         List skipped (fully dynamic) selectors, every warning and unused attributes
      --json            Print the result as JSON
      --no-cache        Analyse every file again
      --max-time <ms>   Give up after this long and exit 0 (for pre-commit hooks)
  -h, --help            Show this help
  -v, --version         Show the version

Exit codes
  0  every selector was found (or --max-time ran out)
  1  at least one selector is missing from source (or unused, with --unused error),
     or a test file has a syntax error and could not be read;
     kinds set to "warn" in the config, as text is by default, never fail
  2  configuration or usage error`;

/** Runs the CLI and returns the process exit code. */
export async function main(argv: string[]): Promise<number> {
  let flags;
  try {
    flags = parseArgs({
      args: argv,
      // lint-staged appends staged file names; the check always covers the whole project
      allowPositionals: true,
      options: {
        config: { type: "string", short: "c" },
        cwd: { type: "string" },
        strict: { type: "boolean" },
        unused: { type: "string" },
        verbose: { type: "boolean" },
        json: { type: "boolean" },
        "no-cache": { type: "boolean" },
        "max-time": { type: "string" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
    }).values;
  } catch (error) {
    console.error(`${(error as Error).message}\n\n${HELP}`);
    return 2;
  }

  if (flags.help) {
    console.log(HELP);
    return 0;
  }
  if (flags.version) {
    console.log(VERSION);
    return 0;
  }

  let maxTime: number | undefined;
  if (flags["max-time"] !== undefined) {
    maxTime = Number(flags["max-time"]);
    if (!Number.isFinite(maxTime) || maxTime <= 0) {
      console.error("--max-time takes a positive number of milliseconds");
      return 2;
    }
  }

  try {
    const result = await check({
      cwd: flags.cwd,
      config: flags.config,
      cache: !flags["no-cache"],
      maxTime,
      // Only override the config file when the flag is actually given
      strict: flags.strict || undefined,
      unused: flags.unused as "off" | "warn" | "error" | undefined,
    });
    if (flags.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      const color = process.stdout.isTTY && !process.env.NO_COLOR;
      console.log(formatReport(result, { verbose: flags.verbose, color }));
    }
    return result.ok ? 0 : 1;
  } catch (error) {
    if (error instanceof TimeBudgetError) {
      console.error(
        `selector-drift: skipped, time budget of ${error.budget}ms exceeded`,
      );
      return 0;
    }
    if (error instanceof ConfigError) {
      console.error(`selector-drift: ${error.message}`);
      return 2;
    }
    throw error;
  }
}
