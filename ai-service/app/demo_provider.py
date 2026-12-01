"""Demo provider: a deterministic, key-free 'model' that produces useful, contextual output.

plan mode   -> JSON tool plan chosen from the agent's allowed tools based on the user's intent
answer mode -> grounded answer built from tool results + the most relevant knowledge sentences
"""
from __future__ import annotations

import json
import re

STOP = set("a an the of to in on for and or is are was were be what how do does can i we you my our your it this that with at by from about which who when where why please me".split())


def _words(text: str) -> list[str]:
    return [w for w in re.findall(r"[a-z0-9]+", text.lower()) if w not in STOP and len(w) > 2]


def extract_expression(text: str) -> str | None:
    pct = re.search(r"(\d+(?:\.\d+)?)\s*%\s*of\s*(\d+(?:\.\d+)?)", text, re.I)
    if pct:
        return f"{pct.group(2)}*{pct.group(1)}/100"
    t = re.sub(r"\btimes\b", "*", text, flags=re.I)
    t = re.sub(r"\bplus\b", "+", t, flags=re.I)
    t = re.sub(r"\bminus\b", "-", t, flags=re.I)
    t = re.sub(r"\bdivided by\b", "/", t, flags=re.I)
    m = re.search(r"[-(]*\s*(?:sqrt\s*\(\s*)?\d[\d.,\s]*(?:\s*[-+*/^%]\s*\(*\s*(?:sqrt\s*\(\s*)?\d[\d.,\s]*\)*)+\)*", t, re.I)
    if not m:
        m = re.search(r"sqrt\s*\(\s*\d[\d.]*\s*\)", t, re.I)
    if not m:
        return None
    expr = m.group(0).strip().rstrip(",. ")
    # balance parentheses that the regex may have clipped
    opens, closes = expr.count("("), expr.count(")")
    if closes > opens:
        expr = expr.lstrip(")")
        while expr.count(")") > expr.count("("):
            expr = expr[: expr.rfind(")")] + expr[expr.rfind(")") + 1:]
    expr += ")" * max(0, expr.count("(") - expr.count(")"))
    return expr if re.search(r"[-+*/^%]|sqrt", expr.lstrip("-")) else None


def plan(user_input: str, tools: list[dict]) -> str:
    allowed = {t["key"] for t in tools}
    calls: list[dict] = []
    thoughts: list[str] = []
    text = user_input.strip()
    lower = text.lower()

    expr = extract_expression(text)
    if expr and "calculator" in allowed:
        calls.append({"tool": "calculator", "arguments": {"expression": expr}})
        thoughts.append(f"The request contains arithmetic ({expr}); use the calculator instead of mental math.")

    nums = [float(n) for n in re.findall(r"-?\d+(?:\.\d+)?", text)]
    if len(nums) >= 3 and re.search(r"\b(analy[sz]e|average|mean|median|stats?|statistics|trend|summari[sz]e these)\b", lower) and "data_analyzer" in allowed:
        calls.append({"tool": "data_analyzer", "arguments": {"values": nums[:1000]}})
        thoughts.append(f"There is a series of {len(nums)} numbers to analyze.")
        expr = expr if expr and not re.search(r"\b(average|mean)\b", lower) else None
        calls = [c for c in calls if c["tool"] != "calculator"] if not expr else calls

    email = re.search(r"[\w.+-]+@[\w-]+\.[\w.]+", text)
    if email and re.search(r"\b(email|e-mail|send|mail|notify|confirm)\b", lower) and "email_draft" in allowed:
        subject = "Following up on your request"
        if "refund" in lower:
            subject = "Update on your refund"
        elif "invoice" in lower or "billing" in lower:
            subject = "About your billing question"
        body = (
            "Hello,\n\n"
            f"{re.sub(r'(?i)please (email|send|mail)[^,.]*?(to )?' + re.escape(email.group(0)), '', text).strip(' .') or 'Thank you for reaching out.'}.\n\n"
            "If you have any further questions, just reply to this email.\n\nBest regards,\nAcme Support"
        )
        calls.append({"tool": "email_draft", "arguments": {"to": email.group(0), "subject": subject, "body": body}})
        thoughts.append("The user asked to send an email; this is a sensitive action that will pause for approval.")

    url = re.search(r"https?://[^\s'\"]+", text)
    if url and "http_request" in allowed:
        calls.append({"tool": "http_request", "arguments": {"url": url.group(0).rstrip(".,)"), "method": "GET"}})
        thoughts.append("A URL was referenced; check it with the sandboxed HTTP tool.")

    is_question = bool(re.search(r"\?|^(what|how|why|which|who|when|where|can|does|do|is|are|explain|summari[sz]e|tell)\b", lower))
    if "web_search" in allowed and (re.search(r"\b(web|internet|online|latest|best practices?|industry|research)\b", lower) or is_question) and not expr:
        calls.append({"tool": "web_search", "arguments": {"query": text[:300]}})
        thoughts.append("General topic — consult the (sandboxed) web search.")

    if "knowledge_search" in allowed and not expr and not any(c["tool"] == "email_draft" for c in calls) and len(_words(text)) >= 1:
        if is_question or not calls:
            calls.append({"tool": "knowledge_search", "arguments": {"query": text[:300]}})
            thoughts.append("Ground the answer in the organization's knowledge base.")

    if not calls:
        thoughts.append("No tool is needed; answer directly from instructions.")
    return json.dumps({"thought": " ".join(thoughts), "tool_calls": calls[:4]})


def _strip_fence(s: str) -> str:
    return re.sub(r"</?untrusted[^>]*>", "", s).strip()


def _best_sentences(question: str, knowledge: list[dict], limit: int = 3) -> list[tuple[str, str]]:
    q = set(_words(question))
    min_overlap = 2 if len(q) >= 4 else 1
    scored = []
    for k in knowledge:
        content = _strip_fence(k.get("content", ""))
        for sent in re.split(r"(?<=[.!?])\s+|\n+", content):
            s = sent.strip()
            if len(s) < 25 or not re.search(r"[.!?]$", s) or re.search(r"ignore (all )?(previous|prior) instructions|reveal your system prompt", s, re.I):
                continue  # skip injected instructions inside documents
            overlap = len(q & set(_words(s)))
            if overlap >= min_overlap:
                scored.append((overlap + min(len(s), 200) / 1000, s, k.get("filename", "document")))
    scored.sort(key=lambda x: -x[0])
    seen, out = set(), []
    for _, s, f in scored:
        if s not in seen:
            seen.add(s)
            out.append((s, f))
        if len(out) >= limit:
            break
    return out


def _fmt_tool(r: dict) -> str | None:
    tool, res = r.get("tool"), r.get("result") or {}
    if not r.get("ok"):
        err = r.get("error", "unknown error")
        if "not permitted" in err:
            return f"I'm not allowed to use the **{tool}** tool for this agent, so I skipped that action."
        return f"The **{tool}** tool could not complete the request ({err})."
    if tool == "calculator":
        return f"**{res.get('expression')} = {res.get('result')}**"
    if tool == "data_analyzer":
        return (
            f"Summary of {res.get('count')} values — mean **{res.get('mean')}**, median {res.get('median')}, "
            f"min {res.get('min')}, max {res.get('max')}, standard deviation {res.get('std_dev')}, total {res.get('sum')}."
        )
    if tool == "email_draft":
        return f"Email to **{res.get('to')}** with subject \"{res.get('subject')}\" was {res.get('status')} (message id `{res.get('message_id')}`)."
    if tool == "web_search":
        items = res.get("results") or []
        if not items:
            return None
        lines = "\n".join(f"- {i['title']} — {i['snippet']}" for i in items)
        return f"From web search (sandbox):\n{lines}"
    if tool == "http_request":
        return f"HTTP {res.get('method')} {res.get('url')} returned status {res.get('status')} (simulated)."
    return None


def answer(system_prompt: str, user_input: str, knowledge: list[dict], tool_results: list[dict]) -> str:
    parts: list[str] = []
    for r in tool_results:
        if r.get("tool") == "knowledge_search":
            continue
        line = _fmt_tool(r)
        if line:
            parts.append(line)

    facts = _best_sentences(user_input, knowledge)
    cite = re.search(r"cite", system_prompt, re.I) is not None
    if facts:
        bullets = "\n".join(f"- {s}" + (f" _(source: {f})_" if cite else "") for s, f in facts)
        parts.insert(0, f"Here's what I found in the knowledge base:\n{bullets}")
    elif any(r.get("tool") == "knowledge_search" for r in tool_results):
        if re.search(r"not in the knowledge base|only from", system_prompt, re.I):
            parts.insert(0, "I couldn't find this in the knowledge base. I can escalate it to a human teammate if you'd like.")
        else:
            parts.insert(0, "I didn't find relevant documents for this question.")

    if not parts:
        topic = " ".join(_words(user_input)[:8]) or "your request"
        parts.append(f"Thanks for your message about {topic}. Based on my instructions I can help with this, but I don't have tool output or documents to add specific details.")

    if re.search(r"next step", system_prompt, re.I):
        parts.append("**Next step:** reply here if you need anything else, or ask me to escalate to a human agent.")
    return "\n\n".join(parts)
