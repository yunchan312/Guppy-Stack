/** A small Markdown subset, enough for agent-written notes. Everything is escaped first. */

export const escapeHtml = (text) =>
  String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/**
 * Split a document at its `##` headings. A `##` line inside a code fence is quoted text, not a heading.
 * `preamble` is whatever comes before the first heading.
 */
export function splitSections(source) {
  const chunks = [{ heading: null, lines: [] }];
  let fenced = false;
  for (const line of String(source ?? '').replace(/\r\n/g, '\n').split('\n')) {
    if (/^\s*```[^`]*$/.test(line)) fenced = !fenced;
    const heading = fenced ? null : line.match(/^##(?!#)\s*(.+?)\s*$/);
    if (heading) chunks.push({ heading: heading[1], lines: [] });
    else chunks.at(-1).lines.push(line);
  }
  const [first, ...rest] = chunks.map(({ heading, lines }) => ({ heading, body: lines.join('\n').trim() }));
  return { preamble: first.body, sections: rest };
}

export const joinSections = ({ preamble, sections }) =>
  [...(preamble ? [preamble] : []), ...sections.map(({ heading, body }) => (body ? `## ${heading}\n\n${body}` : `## ${heading}`))].map((part) => `${part}\n`).join('\n');

const SAFE_URL = /^(https?:\/\/|\.{0,2}\/|[\w.-]+\/)[^\s"'<>]*$/;

function inline(raw) {
  const codes = [];
  const stashed = raw.replace(/`([^`]+)`/g, (_m, code) => {
    codes.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  return escapeHtml(stashed)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label, url) => (SAFE_URL.test(url) ? `<a href="${url}">${label}</a>` : match))
    .replace(/\u0000(\d+)\u0000/g, (_m, index) => codes[Number(index)]);
}

const LIST_ITEM = /^(\s*)([-*]|\d+\.)\s+(.*)$/;

export function renderMarkdown(source) {
  const lines = String(source ?? '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let paragraph = [];
  let list = null;

  const flushParagraph = () => {
    if (paragraph.length > 0) out.push(`<p>${paragraph.map(inline).join('<br>')}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (list) out.push(`<${list.tag}>${list.items.map((item) => `<li>${inline(item)}</li>`).join('')}</${list.tag}>`);
    list = null;
  };
  const flush = () => {
    flushParagraph();
    flushList();
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^```/.test(line)) {
      flush();
      const body = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i])) {
        body.push(lines[i]);
        i += 1;
      }
      out.push(`<pre><code>${escapeHtml(body.join('\n'))}</code></pre>`);
      continue;
    }
    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      flush();
      const level = Math.min(heading[1].length + 2, 6); // the page owns h1 and h2
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      continue;
    }
    const item = line.match(LIST_ITEM);
    if (item) {
      flushParagraph();
      const tag = /\d/.test(item[2]) ? 'ol' : 'ul';
      if (list && list.tag !== tag) flushList();
      list = list ?? { tag, items: [] };
      list.items.push(item[3]);
      continue;
    }
    if (line.trim() === '') {
      flush();
      continue;
    }
    if (list && /^\s+\S/.test(line)) {
      list.items[list.items.length - 1] += ` ${line.trim()}`;
      continue;
    }
    flushList();
    paragraph.push(line);
  }
  flush();
  return out.join('\n');
}
