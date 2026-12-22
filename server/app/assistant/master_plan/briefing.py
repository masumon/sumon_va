"""Plan §11.1 + §9 — the once-a-day Chief of Staff briefing, and the
secretary's honest identity line.

compose_bluf(): Bottom Line Up Front, in the plan's five blocks —
  ① what the secretary handled by itself, ② who is waiting / what was
  promised, ③ WhatsApp chats whose free 24h window is about to close
  (the "2-hour rescue" list), ④ ABO vs personal vs family + money, and
  ⑤ the audio line the app reads aloud with Edge-TTS (wa_voice_tts).
Pure composition from plain dicts: the caller (f0 / cron / app home)
gathers the numbers, this decides the shape, so every surface shows
the same briefing.

identity_line(): §9.1 — the secretary always introduces itself by its
own given name and never claims to be Sumon himself.
"""
from __future__ import annotations

from typing import Any


def identity_line(cfg: dict[str, Any] | None = None, lang: str = "bn") -> str:
    cfg = cfg or {}
    name = str(cfg.get("secretary_name") or cfg.get("assistant_name") or "সহকারী").strip()
    owner = str(cfg.get("owner_name") or "সুমন").strip()
    if lang == "en":
        return f"Assalamu Alaikum, I am {name} — {owner}'s virtual personal secretary."
    owner_stem = owner[:-3].strip() if owner.endswith("ভাই") and len(owner) > 3 else owner
    # Shown and read aloud to the OWNER himself (master-plan screen): a salam to him, never "আদাব", never a stranger's intro.
    if "সহকারী" in name:  # the default name already says it ("সুমন ভাইয়ের ভার্চুয়াল সহকারী") — never say it twice
        return f"আসসালামু আলাইকুম {owner_stem} ভাই। আমি আপনার ব্যক্তিগত সহকারী, আপনার পাশেই আছি।"
    return f"আসসালামু আলাইকুম {owner_stem} ভাই। আমি {name}, আপনার ব্যক্তিগত সহকারী।"


def compose_bluf(data: dict[str, Any]) -> dict[str, Any]:
    """data keys (all optional): handled[], waiting[], promises[],
    window_rescue[] (dicts with name + remaining_min), money{} , counts{}."""
    handled = data.get("handled") or []
    waiting = data.get("waiting") or []
    promises = data.get("promises") or []
    rescue = sorted((r for r in (data.get("window_rescue") or []) if r.get("remaining_min", 999) <= 120),
                    key=lambda r: r.get("remaining_min", 0))
    money = data.get("money") or {}
    lines = [
        # #57: the real count of replies the assistant itself sent (last 24 h) — the same rows Home counts
        f"সহকারীর নিজে পাঠানো উত্তর: {data.get('handled_n', len(handled))}টি",  # last 24 h; short: the alert body is capped
        f"উত্তরের অপেক্ষায়: {len(waiting)} জন · কথা দেওয়া আছে: {len(promises)}টি",
    ]
    if rescue:
        lines.append("WhatsApp ফ্রি সময় শেষের পথে: " + ", ".join(
            f"{r.get('name', '?')} ({int(r.get('remaining_min', 0))} মিনিট বাকি)" for r in rescue[:5]))
    if money:
        lines.append(
            f"টাকার হিসাব — ABO: {money.get('abo', '—')}, পার্সোনাল: {money.get('personal', '—')}, "
            f"আজ জমা {money.get('credit_today', '—')} / খরচ {money.get('debit_today', '—')}")
    audio = "আজকের সারাংশ। " + "। ".join(lines) + "।"
    return {"lines": lines, "audio_text": audio, "rescue": rescue,
            "counts": {"handled": len(handled), "waiting": len(waiting), "promises": len(promises)}}
