/**
 * Real-time CJK + English prose word counter (mirrors backend/utils.py).
 * Excludes YAML frontmatter and Markdown syntax.
 */
const FRONTMATTER_RE = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;
const CODE_BLOCK_RE = /```[\s\S]*?```/g;
const INLINE_CODE_RE = /`[^`]*`/g;
const IMAGE_RE = /!\[[^\]]*\]\([^)]*\)/g;
const LINK_RE = /\[([^\]]+)\]\([^)]*\)/g;
const HTML_TAG_RE = /<[^>]+>/g;
const MD_SYMBOLS_RE = /(^|\n)\s{0,3}(?:#{1,6}\s+|>\s+|[-*+]\s+|\d+\.\s+)/g;
const EMPHASIS_RE = /[*_~]+/g;
const CJK_ONLY_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
const CJK_ALL_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/g;
const LATIN_WORD_RE = /[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g;

export function countProseWords(text: string): number {
  const withoutFm = text.replace(FRONTMATTER_RE, '');
  const cleaned = withoutFm
    .replace(CODE_BLOCK_RE, ' ')
    .replace(INLINE_CODE_RE, ' ')
    .replace(IMAGE_RE, ' ')
    .replace(LINK_RE, '$1')
    .replace(HTML_TAG_RE, ' ')
    .replace(MD_SYMBOLS_RE, '$1')
    .replace(EMPHASIS_RE, '');

  const cjkMatches = cleaned.match(CJK_ONLY_RE);
  const nonCjk = cleaned.replace(CJK_ALL_RE, ' ');
  const latinMatches = nonCjk.match(LATIN_WORD_RE);
  return (cjkMatches ? cjkMatches.length : 0) + (latinMatches ? latinMatches.length : 0);
}

export function formatRelativeTime(unixSeconds: number): string {
  if (!unixSeconds) return '';
  const diff = Math.floor(Date.now() / 1000) - unixSeconds;
  if (diff < 60) return '刚刚';
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  const d = new Date(unixSeconds * 1000);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}
