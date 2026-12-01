/**
 * Safe arithmetic evaluator (recursive-descent parser). No eval / Function.
 * Supports + - * / % ^, parentheses, unary minus, decimals and a few functions.
 */
const FUNCS: Record<string, (x: number) => number> = {
  sqrt: Math.sqrt, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil, log: Math.log10, ln: Math.log,
};

export function evaluate(expr: string): number {
  if (typeof expr !== 'string' || expr.length === 0 || expr.length > 200) throw new Error('Expression must be 1-200 characters');
  if (!/^[0-9+\-*/%^().,\sa-z]+$/i.test(expr)) throw new Error('Expression contains unsupported characters');
  const src = expr.replace(/,/g, '').replace(/\s+/g, '').toLowerCase();
  let i = 0;
  let depth = 0;

  const peek = () => src[i];
  const eat = (c: string) => {
    if (src[i] === c) {
      i++;
      return true;
    }
    return false;
  };

  function number(): number {
    const start = i;
    while (i < src.length && /[0-9.]/.test(src[i])) i++;
    const s = src.slice(start, i);
    if (!s || !/^\d*\.?\d+$|^\d+\.$/.test(s)) throw new Error(`Invalid number near position ${start}`);
    return parseFloat(s);
  }

  function primary(): number {
    if (eat('(')) {
      if (++depth > 20) throw new Error('Expression nested too deeply');
      const v = expression();
      if (!eat(')')) throw new Error('Missing closing parenthesis');
      depth--;
      return v;
    }
    if (eat('-')) return -primary();
    if (eat('+')) return primary();
    if (/[a-z]/.test(peek() ?? '')) {
      const start = i;
      while (i < src.length && /[a-z]/.test(src[i])) i++;
      const name = src.slice(start, i);
      if (name === 'pi') return Math.PI;
      const fn = FUNCS[name];
      if (!fn) throw new Error(`Unknown function "${name}"`);
      if (!eat('(')) throw new Error(`Expected "(" after ${name}`);
      const v = expression();
      if (!eat(')')) throw new Error('Missing closing parenthesis');
      return fn(v);
    }
    return number();
  }

  function power(): number {
    const base = primary();
    if (eat('^')) return Math.pow(base, power());
    return base;
  }

  function term(): number {
    let v = power();
    for (;;) {
      if (eat('*')) v *= power();
      else if (eat('/')) {
        const d = power();
        if (d === 0) throw new Error('Division by zero');
        v /= d;
      } else if (eat('%')) v %= power();
      else return v;
    }
  }

  function expression(): number {
    let v = term();
    for (;;) {
      if (eat('+')) v += term();
      else if (eat('-')) v -= term();
      else return v;
    }
  }

  const result = expression();
  if (i !== src.length) throw new Error(`Unexpected "${src[i]}" at position ${i}`);
  if (!Number.isFinite(result)) throw new Error('Result is not a finite number');
  return Math.round(result * 1e10) / 1e10;
}

/** Pull the first arithmetic expression out of natural language, e.g. "what is 12% of 340" -> "340*12/100". */
export function extractExpression(text: string): string | null {
  const pct = text.match(/(\d+(?:\.\d+)?)\s*%\s*of\s*(\d+(?:\.\d+)?)/i);
  if (pct) return `${pct[2]}*${pct[1]}/100`;
  const normalized = text
    .replace(/\btimes\b|\bx\b(?=\s*\d)/gi, '*')
    .replace(/\bplus\b/gi, '+')
    .replace(/\bminus\b/gi, '-')
    .replace(/\bdivided by\b/gi, '/');
  const m = normalized.match(/[-(]*\s*(?:sqrt\s*\(\s*)?\d[\d.,\s]*(?:\s*[-+*/^%]\s*\(*\s*(?:sqrt\s*\(\s*)?\d[\d.,\s]*\)*)+\)*/i)
    ?? normalized.match(/sqrt\s*\(\s*\d[\d.]*\s*\)/i);
  if (!m) return null;
  const expr = m[0].trim();
  // require an operator or function to avoid treating plain numbers as math
  return /[-+*/^%]|sqrt/.test(expr.replace(/^-/, '')) ? expr : null;
}
