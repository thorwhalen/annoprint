import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../src/md-html';

describe('renderMarkdown details blocks', () => {
  it('renders a collapsible block with a summary', () => {
    const html = renderMarkdown('Lead **yes?**\n\n::: details For agents\n- one\n- two\n:::\n\nAfter.');
    expect(html).toBe('<p>Lead <strong>yes?</strong></p><details><summary>For agents</summary><ul><li>one</li><li>two</li></ul></details><p>After.</p>');
  });
  it('nests, defaults the summary, and escapes it', () => {
    const html = renderMarkdown('::: details\nout\n::: details <b>in</b>\ndeep\n:::\n:::');
    expect(html).toBe('<details><summary>Details</summary><p>out</p><details><summary>&lt;b&gt;in&lt;/b&gt;</summary><p>deep</p></details></details>');
  });
  it('leaves text without blocks unchanged', () => {
    expect(renderMarkdown('a\nb\n\n- c')).toBe('<p>a b</p><ul><li>c</li></ul>');
  });
});
