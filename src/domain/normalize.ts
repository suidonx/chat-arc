export function normalize(input: string): string {
  return katakanaToHiragana(input.normalize("NFKC")).toLowerCase();
}

export function queryTerms(query: string): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const part of query.split(/\s+/u)) {
    const term = normalize(part);
    if (term.length === 0 || seen.has(term)) continue;
    seen.add(term);
    terms.push(term);
  }
  return terms;
}

function katakanaToHiragana(input: string): string {
  let out = "";
  for (const char of input) {
    const code = char.codePointAt(0);
    if (code !== undefined && code >= 0x30a1 && code <= 0x30f6) {
      out += String.fromCodePoint(code - 0x60);
    } else {
      out += char;
    }
  }
  return out;
}
