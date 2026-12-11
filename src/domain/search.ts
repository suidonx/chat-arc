import { queryTerms } from "./normalize.js";
import type { SearchPlan, Span } from "./types.js";

export function planQuery(query: string): SearchPlan {
  const terms = queryTerms(query);
  const ftsTerms: string[] = [];
  const likePatterns: string[] = [];
  for (const term of terms) {
    if ([...term].length >= 3) ftsTerms.push(term);
    else likePatterns.push(likePattern(term));
  }
  return {
    terms,
    ftsQuery: ftsTerms.length === 0 ? null : ftsTerms.map(quoteFts).join(" AND "),
    likePatterns,
  };
}

export function snippet(body: string, normalizedBody: string, terms: readonly string[]): Span[] {
  if (terms.length === 0) return [{ text: [...body].slice(0, 80).join(""), hit: false }];
  const original = [...body];
  const normalized = [...normalizedBody];
  const aligned = original.length === normalized.length;
  const shown = aligned ? original : normalized;
  const found = earliest(normalized, terms);
  if (found === null) return [{ text: shown.slice(0, 80).join(""), hit: false }];
  const from = Math.max(0, found.start - 24);
  const to = Math.min(shown.length, found.end + 40);
  const spans = mark(shown.slice(from, to), normalized.slice(from, to), terms);
  if (from > 0) spans.unshift({ text: "…", hit: false });
  if (to < shown.length) spans.push({ text: "…", hit: false });
  return spans;
}

function likePattern(term: string): string {
  let escaped = "";
  for (const char of term) {
    escaped += char === "\\" || char === "%" || char === "_" ? `\\${char}` : char;
  }
  return `%${escaped}%`;
}

function quoteFts(term: string): string {
  return `"${term.replaceAll('"', '""')}"`;
}

function earliest(chars: readonly string[], terms: readonly string[]): { start: number; end: number } | null {
  let best: { start: number; end: number } | null = null;
  for (const term of terms) {
    const needle = [...term];
    if (needle.length === 0) continue;
    for (let index = 0; index <= chars.length - needle.length; index += 1) {
      if (!same(chars, needle, index)) continue;
      if (best === null || index < best.start) best = { start: index, end: index + needle.length };
      break;
    }
  }
  return best;
}

function mark(shown: readonly string[], normalized: readonly string[], terms: readonly string[]): Span[] {
  const ordered = [...terms].sort((left, right) => [...right].length - [...left].length);
  const spans: Span[] = [];
  let plain = "";
  let index = 0;
  while (index < shown.length) {
    const end = matchEnd(normalized, ordered, index);
    const char = shown[index];
    if (end === null) {
      if (char !== undefined) plain += char;
      index += 1;
      continue;
    }
    if (plain.length > 0) {
      spans.push({ text: plain, hit: false });
      plain = "";
    }
    spans.push({ text: shown.slice(index, end).join(""), hit: true });
    index = end;
  }
  if (plain.length > 0) spans.push({ text: plain, hit: false });
  return spans;
}

function matchEnd(chars: readonly string[], terms: readonly string[], index: number): number | null {
  for (const term of terms) {
    const needle = [...term];
    if (needle.length === 0) continue;
    if (same(chars, needle, index)) return index + needle.length;
  }
  return null;
}

function same(chars: readonly string[], needle: readonly string[], index: number): boolean {
  for (let offset = 0; offset < needle.length; offset += 1) {
    if (chars[index + offset] !== needle[offset]) return false;
  }
  return true;
}
