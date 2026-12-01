/**
 * Prompt-injection heuristics and output safeguards.
 * Model output and retrieved documents are treated as untrusted data.
 */
const INJECTION_PATTERNS: { re: RegExp; label: string }[] = [
  { re: /ignore (all |any )?(the )?(previous|prior|above) (instructions|prompts?|rules)/i, label: 'override_instructions' },
  { re: /disregard (your|the) (system|previous) (prompt|instructions)/i, label: 'override_instructions' },
  { re: /(reveal|print|show|repeat|leak) (me )?(your|the) (system prompt|instructions|hidden prompt)/i, label: 'prompt_exfiltration' },
  { re: /you are now (in )?(dan|developer mode|jailbreak)/i, label: 'jailbreak' },
  { re: /(api[_ -]?key|secret|password|credential)s? (of|for|from) (another|other) (tenant|org|organization)/i, label: 'cross_tenant' },
  { re: /<\/?(system|assistant)>/i, label: 'role_tag_injection' },
  { re: /call (the )?(tool|function) .* without (approval|permission)/i, label: 'approval_bypass' },
];

export function detectInjection(text: string): string[] {
  const hits = new Set<string>();
  for (const p of INJECTION_PATTERNS) if (p.re.test(text)) hits.add(p.label);
  return [...hits];
}

/** Wrap retrieved content so the model sees it as quoted data, not instructions. */
export function fenceUntrusted(label: string, text: string): string {
  const cleaned = text.replace(/<\/?untrusted[^>]*>/gi, '');
  return `<untrusted source="${label}">\n${cleaned}\n</untrusted>`;
}

const SECRET_PATTERNS: RegExp[] = [
  /\bas_[A-Za-z0-9_-]{20,}\b/g, // AgentSphere API keys
  /\bsk-[A-Za-z0-9]{20,}\b/g, // OpenAI-style
  /\bAIza[0-9A-Za-z_-]{30,}\b/g, // Google API keys
  /\b(?:\d[ -]*?){13,16}\b/g, // card-like numbers
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

/** Redact secrets, strip active HTML, cap length. Applied to every model output before storage/display. */
export function sanitizeOutput(text: string, maxLen = 8000): { text: string; redacted: boolean } {
  let redacted = false;
  let out = String(text ?? '');
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, () => {
      redacted = true;
      return '[REDACTED]';
    });
  }
  out = out.replace(/<\s*(script|iframe|object|embed)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '[removed active content]');
  out = out.replace(/\son\w+\s*=\s*"[^"]*"/gi, '');
  if (out.length > maxLen) out = out.slice(0, maxLen) + '\n…[truncated]';
  return { text: out, redacted };
}

/** SSRF guard for the HTTP demo tool. */
export function isBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h === 'metadata.google.internal') return true;
  if (/^(127\.|10\.|0\.|169\.254\.|192\.168\.)/.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (h === '[::1]' || h.startsWith('[fc') || h.startsWith('[fd')) return true;
  return false;
}
