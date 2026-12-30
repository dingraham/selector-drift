/**
 * Comments, blanked out.
 *
 * Markup that is commented out is not rendered, and a test that is commented out is not run:
 * neither may count. The files this is for are not parsed, so comments are found by their
 * delimiters, and only where that is safe: taking live code for a comment would hide what the
 * app does render, which is worse than reading a comment as code. So a string is never looked
 * into, and `//` only opens a comment where a line starts with it.
 *
 * Every character of a comment becomes a space and line breaks stay, so offsets and line
 * numbers in the result are those of the original.
 */

const STRING = `"(?:[^"\\\\\\n]|\\\\.)*"|'(?:[^'\\\\\\n]|\\\\.)*'`;

/** What each kind of template adds to HTML's and JavaScript's comments. */
const TEMPLATE_COMMENTS: [RegExp, string][] = [
  [
    /\.(?:hbs|handlebars|gjs|gts)$/,
    `\\{\\{!--[\\s\\S]*?--\\}\\}|\\{\\{![\\s\\S]*?\\}\\}`,
  ],
  [/\.erb$/, `<%#[\\s\\S]*?%>`],
  [/\.(?:cshtml|razor)$/, `@\\*[\\s\\S]*?\\*@`],
  [/\.(?:jinja2?|j2|twig|njk)$/, `\\{#[\\s\\S]*?#\\}`],
];
/** Django and Jinja templates are often plain `.html`: told by the `{% %}` tags they use. */
const JINJA = `\\{#[\\s\\S]*?#\\}`;

const sourcePatterns = new Map<string, RegExp>();

function sourcePattern(extra: string): RegExp {
  let regex = sourcePatterns.get(extra);
  if (!regex) {
    regex = new RegExp(
      // HTML, then JSX's `{/* */}`; a string is kept whole (group 1); then `/* */` (group
      // 2), and `//` where it starts a line. `src/*` is a path, not the start of a comment
      `<!--[\\s\\S]*?-->|\\{\\s*/\\*[\\s\\S]*?\\*/\\s*\\}|${extra ? `${extra}|` : ""}(${STRING})|(?<![\\w*/\\\\.$])(/\\*[\\s\\S]*?\\*/)|^[ \\t]*//[^\\n]*`,
      "gm",
    );
    sourcePatterns.set(extra, regex);
  }
  return regex;
}

const blank = (text: string) => text.replace(/[^\n]/g, " ");

const MAY_HAVE_COMMENTS = /<!--|\/\*|\/\/|\{\{!|<%#|@\*|\{#/;

/** A frontend source file without its comments. */
export function sourceWithoutComments(text: string, file: string): string {
  if (!MAY_HAVE_COMMENTS.test(text)) return text;
  const extra = TEMPLATE_COMMENTS.filter(([extension]) => extension.test(file))
    .map(([, pattern]) => pattern)
    .join("|");
  const jinja = !extra && /\.html?$/.test(file) && text.includes("{%");
  return text.replace(
    sourcePattern(jinja ? JINJA : extra),
    (match, string?: string, block?: string) => {
      if (string !== undefined) return match;
      // A `/*` inside a template literal is text, and what closes it may be far away: a
      // span with a backtick in it is left as it is
      if (block !== undefined && block.includes("`")) return match;
      return blank(match);
    },
  );
}

/** Strings as the languages below write them, tried before a comment can open. */
const TRIPLE = `"""[\\s\\S]*?"""|'''[\\s\\S]*?'''`;
const VERBATIM = `@"(?:[^"]|"")*"`;

const TEXT_PATTERNS: Record<string, RegExp> = {
  // Java, Kotlin, Groovy, Scala, C#: // and /* */
  c: new RegExp(
    `(${TRIPLE}|${VERBATIM}|${STRING})|/\\*[\\s\\S]*?\\*/|//[^\\n]*`,
    "g",
  ),
  python: new RegExp(`(${TRIPLE}|${STRING})|#[^\\n]*`, "g"),
  // `#{...}` only occurs inside a string, which is passed over whole
  ruby: new RegExp(
    `(${STRING})|^=begin\\b[\\s\\S]*?^=end\\b[^\\n]*|#[^\\n]*`,
    "gm",
  ),
};

/** A test file in a language that is read as text, without its comments. */
export function textWithoutComments(
  text: string,
  language: "jvm" | "python" | "dotnet" | "ruby" | "other",
): string {
  // A language that is not known is left alone: its `//` may be the start of an XPath
  if (language === "other") return text;
  const regex =
    TEXT_PATTERNS[
      language === "python" || language === "ruby" ? language : "c"
    ]!;
  return text.replace(regex, (match, string?: string) =>
    string === undefined ? blank(match) : match,
  );
}
