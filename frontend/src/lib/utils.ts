import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

export const fmtNum = (n: number | string | null | undefined) => new Intl.NumberFormat('en-US').format(Number(n ?? 0));
export const fmtCompact = (n: number | string | null | undefined) =>
  new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(Number(n ?? 0));
export const fmtUsd = (n: number | string | null | undefined, digits = 4) => {
  const v = Number(n ?? 0);
  return `$${v < 1 && v > 0 ? v.toFixed(digits) : v.toFixed(2)}`;
};
export const fmtBytes = (b: number) => (b < 1024 ? `${b} B` : b < 1024 * 1024 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);
export const fmtMs = (ms: number | null | undefined) => {
  const v = Number(ms ?? 0);
  return v < 1000 ? `${Math.round(v)} ms` : v < 60000 ? `${(v / 1000).toFixed(1)} s` : `${Math.floor(v / 60000)}m ${Math.round((v % 60000) / 1000)}s`;
};

export function timeAgo(d: string | Date | null | undefined) {
  if (!d) return '—';
  const s = Math.round((Date.now() - new Date(d).getTime()) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)}d ago`;
  return new Date(d).toLocaleDateString();
}

export const fmtDate = (d: string | Date | null | undefined) =>
  d ? new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

export const truncate = (s: string | null | undefined, n = 80) => (!s ? '' : s.length > n ? s.slice(0, n - 1) + '…' : s);

/** Minimal, safe markdown → React-friendly HTML (escapes first; supports **bold**, `code`, _em_, bullet lists). */
export function miniMarkdown(src: string) {
  const esc = (src ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (s: string) =>
    s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/(^|\s)_(.+?)_(?=\s|$|[.,])/g, '$1<em>$2</em>');
  return esc
    .split(/\n{2,}/)
    .map((block) => {
      const lines = block.split('\n');
      if (lines.every((l) => /^\s*- /.test(l) || !l.trim())) {
        return `<ul>${lines.filter((l) => l.trim()).map((l) => `<li>${inline(l.replace(/^\s*- /, ''))}</li>`).join('')}</ul>`;
      }
      const head = lines[0];
      const rest = lines.slice(1);
      if (rest.length && rest.every((l) => /^\s*- /.test(l))) {
        return `<p>${inline(head)}</p><ul>${rest.map((l) => `<li>${inline(l.replace(/^\s*- /, ''))}</li>`).join('')}</ul>`;
      }
      return `<p>${inline(lines.join('<br/>'))}</p>`;
    })
    .join('');
}
