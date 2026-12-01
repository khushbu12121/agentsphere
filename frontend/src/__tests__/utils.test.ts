import { describe, it, expect } from 'vitest';
import { miniMarkdown, fmtUsd, fmtMs, truncate } from '@/lib/utils';
import { diffLines } from '@/lib/diff';

describe('miniMarkdown (renders model output safely)', () => {
  it('escapes HTML from untrusted model output', () => {
    const html = miniMarkdown('<img src=x onerror=alert(1)> **bold**');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
    expect(html).toContain('<strong>bold</strong>');
  });
  it('renders bullet lists', () => {
    expect(miniMarkdown('Found:\n- one\n- two')).toBe('<p>Found:</p><ul><li>one</li><li>two</li></ul>');
  });
});

describe('diffLines (prompt review)', () => {
  it('marks added and removed lines', () => {
    const d = diffLines('a\nb\nc', 'a\nc\nd');
    expect(d).toEqual([{ type: 'same', text: 'a' }, { type: 'del', text: 'b' }, { type: 'same', text: 'c' }, { type: 'add', text: 'd' }]);
  });
});

describe('formatters', () => {
  it('formats money, durations and truncation', () => {
    expect(fmtUsd(12)).toBe('$12.00');
    expect(fmtUsd(0.00042, 5)).toBe('$0.00042');
    expect(fmtMs(1500)).toBe('1.5 s');
    expect(truncate('abcdef', 4)).toBe('abc…');
  });
});
