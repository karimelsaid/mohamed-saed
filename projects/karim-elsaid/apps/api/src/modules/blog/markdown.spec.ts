import { describe, expect, it } from 'vitest';
import { readingMinutes, renderMarkdown, slugify } from './markdown.js';

describe('renderMarkdown', () => {
  it('renders headings, lists, and bold text', () => {
    const html = renderMarkdown('## Title\n\n- one\n- **two**');

    expect(html).toContain('<h3>Title</h3>');
    expect(html).toContain('<li>one</li>');
    expect(html).toContain('<strong>two</strong>');
  });

  it('demotes content headings so the page keeps a single h1', () => {
    const html = renderMarkdown('# One\n\n## Two\n\n### Three\n\n###### Six');

    expect(html).not.toContain('<h1>');
    expect(html).toContain('<h2>One</h2>');
    expect(html).toContain('<h3>Two</h3>');
    expect(html).toContain('<h4>Three</h4>');
    expect(html).toContain('<h6>Six</h6>');
  });

  it('drops raw HTML and scripts', () => {
    const html = renderMarkdown('Hello <script>alert(1)</script><img src=x onerror=alert(1)>');

    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;');
  });

  it('opens external links in a new tab with a safe rel', () => {
    const html = renderMarkdown('[site](https://example.com)');

    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('never emits a javascript href', () => {
    const html = renderMarkdown('[click](javascript:alert(1))');

    expect(html).not.toContain('href="javascript:');
  });

  it('marks images as lazy and strips unsafe attributes', () => {
    const html = renderMarkdown('![alt](/api/v1/public/media/123 "caption")');

    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');
    expect(html).toContain('alt="alt"');
  });

  it('returns an empty string for blank input', () => {
    expect(renderMarkdown('   \n ')).toBe('');
  });
});

describe('readingMinutes', () => {
  it('returns zero for empty content', () => {
    expect(readingMinutes('', '   ')).toBe(0);
  });

  it('counts words across both languages and rounds up', () => {
    const arabic = Array.from({ length: 220 }, () => 'كلمة').join(' ');
    const english = Array.from({ length: 200 }, () => 'word').join(' ');

    expect(readingMinutes(arabic, english)).toBe(3);
  });

  it('ignores fenced code blocks', () => {
    const content = `Intro\n\n\`\`\`ts\n${Array.from({ length: 300 }, () => 'line').join('\n')}\n\`\`\``;

    expect(readingMinutes(content)).toBe(1);
  });
});

describe('slugify', () => {
  it('normalizes Latin titles', () => {
    expect(slugify('  Five Ways to Win Clients!  ')).toBe('five-ways-to-win-clients');
  });

  it('returns an empty slug for Arabic-only titles', () => {
    expect(slugify('خمس طرق لكسب العملاء')).toBe('');
  });

  it('caps the slug length', () => {
    expect(slugify('a'.repeat(300)).length).toBe(160);
  });
});
