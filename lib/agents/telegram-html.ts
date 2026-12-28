/**
 * Telegram HTML helpers.
 *
 * Telegram's legacy `parse_mode: "Markdown"` treats `_` and `*` as formatting
 * everywhere, so any dynamic text containing UTM query strings
 * (`?utm_source=x&utm_medium=social&utm_campaign=...`) opens an unterminated
 * italic entity, Telegram answers HTTP 400 "can't parse entities", and the
 * message fell back to plain text with literal `*`, `_` and `\_` showing.
 *
 * HTML mode only reserves `&`, `<` and `>`, so escaping those three characters
 * makes arbitrary dynamic text (URLs, underscores, asterisks, backticks) safe.
 *
 * Pure module: no I/O, no `server-only`.
 */

/** Escapes the three characters Telegram HTML mode reserves. Safe for any dynamic text. */
export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Like {@link escapeHtml} but also escapes `"` for use inside a double-quoted attribute (`href`). */
export function escapeHtmlAttr(value: unknown): string {
  return escapeHtml(value).replace(/"/g, "&quot;");
}

/** Bold. Escapes its argument. */
export function b(value: unknown): string {
  return `<b>${escapeHtml(value)}</b>`;
}

/** Italic. Escapes its argument. */
export function i(value: unknown): string {
  return `<i>${escapeHtml(value)}</i>`;
}

/** Inline code. Escapes its argument (backticks are harmless in HTML mode). */
export function code(value: unknown): string {
  return `<code>${escapeHtml(value)}</code>`;
}

/** Preformatted block (tap-to-copy). Escapes its argument. */
export function pre(value: unknown): string {
  return `<pre>${escapeHtml(value)}</pre>`;
}

/** Quote block. Escapes its argument. */
export function quote(value: unknown): string {
  return `<blockquote>${escapeHtml(value)}</blockquote>`;
}

/** Hyperlink. Escapes both the label and the URL attribute. */
export function link(label: unknown, url: string): string {
  return `<a href="${escapeHtmlAttr(url)}">${escapeHtml(label)}</a>`;
}

const URL_SPLIT = /(https?:\/\/[^\s]+)/;

function formatPlainSegment(segment: string): string {
  return escapeHtml(segment)
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*([^*\n]+)\*/g, "<b>$1</b>")
    // Italic only at word boundaries so snake_case_words stay literal.
    .replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,!?:;])/g, "$1<i>$2</i>");
}

/** Formats one line, leaving every URL byte-for-byte intact (only HTML-escaped). */
function formatInline(text: string): string {
  return text
    .split(URL_SPLIT)
    .map((part, idx) => (idx % 2 === 1 ? escapeHtml(part) : formatPlainSegment(part)))
    .join("");
}

function formatLines(text: string): string {
  const out: string[] = [];
  let quoteBuf: string[] = [];
  const flushQuote = () => {
    if (quoteBuf.length > 0) {
      out.push(`<blockquote>${quoteBuf.join("\n")}</blockquote>`);
      quoteBuf = [];
    }
  };
  for (const line of text.split("\n")) {
    if (line.startsWith("> ")) {
      quoteBuf.push(formatInline(line.slice(2)));
    } else {
      flushQuote();
      out.push(formatInline(line));
    }
  }
  flushQuote();
  return out.join("\n");
}

/**
 * Converts the lightweight Markdown-ish text the Telegram Studio editor uses
 * (`*bold*`, `_italic_`, `` `code` ``, fenced blocks, `> quote`) into valid
 * Telegram HTML. All text is HTML-escaped first and URLs are never formatted,
 * so a UTM link such as `?utm_source=a_b&utm_medium=social` cannot break it.
 */
export function customTextToTelegramHtml(input: string): string {
  const fence = /```(?:[a-z]*)\n?([\s\S]*?)```/gi;
  let out = "";
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = fence.exec(input)) !== null) {
    out += formatLines(input.slice(last, match.index));
    out += `<pre>${escapeHtml(match[1].replace(/\n$/, ""))}</pre>`;
    last = match.index + match[0].length;
  }
  out += formatLines(input.slice(last));
  return out;
}

/** Strips tags and unescapes entities for the plain-text fallback send. */
export function htmlToPlainText(html: string): string {
  return html
    .replace(/<a\s+href="([^"]*)">([\s\S]*?)<\/a>/gi, (_m, href: string, label: string) => {
      const url = href.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
      return label.trim() === url ? url : `${label} (${url})`;
    })
    .replace(/<\/?(?:b|i|u|s|code|pre|blockquote|tg-spoiler)>/gi, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
}

const PAIRED_TAGS = new Set(["b", "i", "u", "s", "code", "pre", "a", "blockquote", "tg-spoiler"]);

function openTagsAfter(html: string): string[] {
  const stack: string[] = [];
  const tagRe = /<(\/?)([a-z-]+)(?:\s[^>]*)?>/gi;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html)) !== null) {
    const name = m[2].toLowerCase();
    if (!PAIRED_TAGS.has(name)) continue;
    if (m[1] === "/") {
      const idx = stack.lastIndexOf(name);
      if (idx !== -1) stack.splice(idx);
    } else {
      stack.push(name);
    }
  }
  return stack;
}

/**
 * Truncates Telegram HTML to `maxLen` characters without ever cutting inside a
 * tag or entity and while re-closing any tag left open, so the clamped message
 * still parses (a naive `slice` would leave `<b>foo` or `&am` and get a 400).
 */
export function truncateTelegramHtml(html: string, maxLen: number): string {
  if (html.length <= maxLen) return html;
  const ellipsis = "…";

  for (let cut = maxLen - ellipsis.length; cut > 0; cut -= 8) {
    let head = html.slice(0, cut);
    const lastLt = head.lastIndexOf("<");
    if (lastLt > head.lastIndexOf(">")) head = head.slice(0, lastLt);
    const lastAmp = head.lastIndexOf("&");
    if (lastAmp !== -1 && lastAmp > head.lastIndexOf(";") && head.length - lastAmp <= 8) {
      head = head.slice(0, lastAmp);
    }
    const closers = openTagsAfter(head)
      .reverse()
      .map((name) => `</${name}>`)
      .join("");
    const candidate = `${head.trimEnd()}${ellipsis}${closers}`;
    if (candidate.length <= maxLen) return candidate;
  }
  return html.slice(0, Math.max(0, maxLen - ellipsis.length)).replace(/[<&][^>;]*$/, "") + ellipsis;
}
