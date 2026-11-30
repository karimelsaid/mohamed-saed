import MarkdownIt from 'markdown-it';
import sanitizeHtml from 'sanitize-html';

const markdown = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: false,
  typographer: false,
});

const ALLOWED_TAGS = [
  'p',
  'br',
  'hr',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'del',
  'blockquote',
  'code',
  'pre',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'a',
  'img',
  'figure',
  'figcaption',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
];

/**
 * Content headings are shifted down one level so the article title rendered by the page stays the
 * only `h1`. `h6` is the floor.
 */
function demoteHeadings(tagName: string, attribs: sanitizeHtml.Attributes): sanitizeHtml.Tag {
  const level = Number(tagName.slice(1));
  const next = Math.min(level + 1, 6);

  return { tagName: `h${next}`, attribs };
}

const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: {
    a: ['href', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'title', 'width', 'height', 'loading', 'decoding'],
    code: ['class'],
    th: ['colspan', 'rowspan'],
    td: ['colspan', 'rowspan'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: { img: ['http', 'https'] },
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  transformTags: {
    h1: demoteHeadings,
    h2: demoteHeadings,
    h3: demoteHeadings,
    h4: demoteHeadings,
    h5: demoteHeadings,
    h6: demoteHeadings,
    a: (tagName, attribs) => {
      const href = attribs.href ?? '';
      const external = /^https?:\/\//i.test(href);

      return {
        tagName,
        attribs: {
          ...attribs,
          ...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {}),
        },
      };
    },
    img: (tagName, attribs) => ({
      tagName,
      attribs: {
        ...attribs,
        loading: 'lazy',
        decoding: 'async',
      },
    }),
  },
};

/**
 * Renders untrusted Markdown into a limited, sanitized HTML subset.
 * Raw HTML in the source is disabled; links outside the site open in a new tab.
 */
export function renderMarkdown(source: string): string {
  if (!source.trim()) {
    return '';
  }

  return sanitizeHtml(markdown.render(source), SANITIZE_OPTIONS);
}

/** Rough reading time for mixed Arabic/English prose. */
export function readingMinutes(...sources: string[]): number {
  const words = sources.reduce((total, source) => {
    const plain = source
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/`[^`]*`/g, ' ')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[#>*_~|]/g, ' ')
      .trim();

    if (!plain) {
      return total;
    }

    return total + plain.split(/\s+/).filter(Boolean).length;
  }, 0);

  return words === 0 ? 0 : Math.max(1, Math.ceil(words / 200));
}

/** Lowercase, hyphenated slug for Latin titles. Arabic titles produce an empty slug. */
export function slugify(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 160);
}
