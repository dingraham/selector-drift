import type { CheckResult, Finding } from "./check.js";

export interface ReportOptions {
  verbose?: boolean;
  color?: boolean;
}

const plural = (count: number, word: string) =>
  `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;

/** How many warnings are listed without --verbose. */
const WARNINGS_SHOWN = 10;

/** What a finding says is missing: `"save"`, `"#save"`, `text "Sign in"`. */
const named = (finding: Finding) =>
  finding.kind === "text"
    ? `text ${finding.selector}`
    : `"${finding.selector}"`;

export function formatReport(
  result: CheckResult,
  options: ReportOptions = {},
): string {
  const paint = (code: number) => (text: string) =>
    options.color ? `\u001b[${code}m${text}\u001b[0m` : text;
  const red = paint(31);
  const green = paint(32);
  const yellow = paint(33);
  const cyan = paint(36);
  const dim = paint(2);
  const bold = paint(1);

  const { stats } = result;
  const lines: string[] = [];

  if (result.missing.length) {
    lines.push(
      red(
        bold(
          `✖ ${plural(result.missing.length, "selector")} used in tests but not found in source`,
        ),
      ),
      "",
    );
    for (const finding of result.missing) {
      lines.push(
        `  ${cyan(`${finding.file}:${finding.line}:${finding.column}`)}`,
      );
      lines.push(`    ${finding.code}`);
      lines.push(
        `    ${red("→")} ${bold(named(finding))} is not ${finding.kind === "text" ? "written in" : "rendered by"} any source file`,
      );
      if (finding.suggestion) {
        const where = dim(
          finding.suggestion.line
            ? ` (${finding.suggestion.file}:${finding.suggestion.line})`
            : finding.suggestion.file === "config"
              ? ""
              : ` (${finding.suggestion.file})`,
        );
        lines.push(
          `      did you mean ${green(`"${finding.suggestion.value}"`)}?${where}`,
        );
      }
      lines.push("");
    }
    lines.push(
      dim(
        "  Renamed or removed in source? Update the test. Rendered in a way the check",
      ),
      dim(
        '  cannot see? Add it to "extraPatterns", or put // selector-drift-ignore above the line.',
      ),
      "",
    );
  } else if (stats.uses === 0) {
    lines.push(
      yellow("⚠ No selectors found in your tests."),
      dim(
        '  If your tests select through a helper, list it under "helpers" in the config,',
      ),
      dim('  and check that "attributes" names the attribute you use.'),
      "",
    );
  } else if (result.warnings.length) {
    const unfound = new Set(
      result.warnings.map((finding) => `${finding.kind} ${finding.selector}`),
    ).size;
    lines.push(
      green(
        `✔ ${(stats.selectors - unfound).toLocaleString("en-US")} of ${plural(stats.selectors, "selector")} found in source`,
      ),
      "",
    );
  } else {
    lines.push(
      green(`✔ All ${plural(stats.selectors, "selector")} found in source`),
      "",
    );
  }

  if (result.warnings.length) {
    const kinds = [...new Set(result.warnings.map((finding) => finding.kind))];
    lines.push(
      yellow(
        `⚠ ${plural(result.warnings.length, "selector")} not found in source (${kinds.join(", ")}: set to warn)`,
      ),
      "",
    );
    const shown = options.verbose
      ? result.warnings
      : result.warnings.slice(0, WARNINGS_SHOWN);
    const places = shown.map(
      (finding) => `${finding.file}:${finding.line}:${finding.column}`,
    );
    const width = Math.min(
      60,
      Math.max(...places.map((place) => place.length)),
    );
    shown.forEach((finding, index) => {
      lines.push(`  ${cyan(places[index]!.padEnd(width))}  ${named(finding)}`);
    });
    if (shown.length < result.warnings.length) {
      lines.push(
        dim(
          `  ...and ${result.warnings.length - shown.length} more (--verbose to list)`,
        ),
      );
    }
    lines.push(
      "",
      dim(
        kinds.includes("text")
          ? "  Text can come from data as well as from markup, so these don't fail the check."
          : "  These don't fail the check.",
      ),
      dim(
        '  Under "selectors" in the config, "error" makes a kind fail and "off" stops looking.',
      ),
      "",
    );
  }

  const unusedIsError = result.unusedMode === "error";
  if (result.unused.length && (unusedIsError || options.verbose)) {
    const heading = `${plural(result.unused.length, "test attribute")} in source not selected by any test`;
    lines.push(unusedIsError ? red(bold(`✖ ${heading}`)) : yellow(heading), "");
    const places = result.unused.map(
      (attribute) => `${attribute.file}:${attribute.line}`,
    );
    const width = Math.min(
      60,
      Math.max(...places.map((place) => place.length)),
    );
    result.unused.forEach((attribute, index) => {
      lines.push(`  ${cyan(places[index]!.padEnd(width))}  ${attribute.value}`);
    });
    lines.push("");
    if (result.skipped.length) {
      lines.push(
        dim(
          `  ${plural(result.skipped.length, "selector")} could not be resolved, so some of these may be in use.`,
        ),
      );
    }
    lines.push(
      dim(
        "  Remove the attribute, or keep it with a selector-drift-ignore comment on its line.",
      ),
      "",
    );
  }

  if (options.verbose && result.skipped.length) {
    lines.push(
      yellow(
        `Skipped (${result.skipped.length}): fully dynamic, could not be checked`,
      ),
    );
    for (const site of result.skipped) {
      lines.push(
        `  ${cyan(`${site.file}:${site.line}:${site.column}`)}  ${site.code}`,
      );
    }
    lines.push("");
  }
  if (options.verbose && result.vacuousPatterns.length) {
    lines.push(
      yellow(
        `Source patterns too dynamic to match on (${result.vacuousPatterns.length})`,
      ),
      ...result.vacuousPatterns.map((pattern) => `  ${pattern}`),
      dim(
        '  Describe what these render with "extraPatterns" if selectors rely on them.',
      ),
      "",
    );
  }

  const matchedTotal =
    stats.matched.exact + stats.matched.pattern + stats.matched.loose;
  lines.push(
    dim(
      `${plural(stats.uses, "selector use")} in ${plural(stats.testFiles, "test file")} ` +
        `(${result.detected.tests}), ${plural(stats.sourceFiles, "source file")} (${result.detected.source})`,
    ),
    dim(
      `${matchedTotal.toLocaleString("en-US")} matched ` +
        `(${stats.matched.exact} exact, ${stats.matched.pattern} pattern, ${stats.matched.loose} loose)` +
        ` · ${stats.missing} missing` +
        (stats.warnings ? ` · ${plural(stats.warnings, "warning")}` : "") +
        ` · ${stats.skipped} skipped` +
        (stats.ignored ? ` · ${stats.ignored} ignored` : "") +
        (!options.verbose && stats.skipped ? " (--verbose to list)" : ""),
    ),
    ...(stats.unused && !unusedIsError && !options.verbose
      ? [
          dim(
            `${plural(stats.unused, "test attribute")} in source not selected by any test (--verbose to list)`,
          ),
        ]
      : []),
    dim(
      `Done in ${stats.ms}ms` +
        (stats.cacheHits + stats.cacheMisses
          ? ` (${stats.cacheHits} cached, ${stats.cacheMisses} analysed)`
          : ""),
    ),
  );
  return lines.join("\n");
}
