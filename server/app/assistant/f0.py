"""F0: the owner's command centre (Brain_Prompt section 12). One text box that understands what the owner types and answers from
the REAL stored data. It reuses everything that exists (contacts, identity links, tasks, reply-state, facts); it adds only the
parsing and the glue.

Safety, in the order the directive demands:
  * a command that would SEND something never sends: it makes a DRAFT (`reason="owner"`, `meta.via="f0"`) with warnings, and the
    owner approves it through the existing approve route; delivery success is reported by that route, not here;
  * more than one person matches  -> it asks "which one?" (choices) and does nothing else;
  * the owner already answered recently -> a warning is shown, nothing is hidden;
  * a blocked person is refused; the same command twice in a minute reuses the first draft (no duplicate);
  * nothing is invented: an empty answer says it is empty.
"""
from __future__ import annotations

import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import assignments, identity, memory, names, presence, privacy, promises
from app.assistant import wa_brain as brain
from app.assistant import wa_config as wcfg
from app.assistant.channels import alerts as alerts_mod
from app.assistant import thread_state as ts
from app.assistant import wa_flow as flow
from app.assistant.call_context import is_missed_call
from app.models.wa import WaContact, WaMessage, WaNote, WaTask

_F0_HISTORY_KEY = "va_f0_history"  # the owner's last few free questions + answers (sealed), so follow-ups keep their context
_F0_HISTORY_MIN = 30


async def _history(db: AsyncSession) -> list[dict[str, str]]:
    try:
        import json

        from app.models.models import Setting

        row = (await db.execute(select(Setting).where(Setting.key == _F0_HISTORY_KEY))).scalar_one_or_none()
        items = json.loads(privacy.unseal(row.value) or "[]") if row and row.value else []
        cut = (flow.utcnow() - timedelta(minutes=_F0_HISTORY_MIN)).isoformat()
        return [t for t in items if isinstance(t, dict) and str(t.get("at") or "") >= cut][-6:]
    except Exception:  # noqa: BLE001 — memory of the chat is a nicety, never a blocker
        return []


async def _remember_turn(db: AsyncSession, q: str, a: str) -> None:
    try:
        import json

        from app.models.models import Setting

        items = [*(await _history(db)), {"q": q[:300], "a": a[:400], "at": flow.utcnow().isoformat()}][-6:]
        payload = privacy.seal(json.dumps(items, ensure_ascii=False))
        row = (await db.execute(select(Setting).where(Setting.key == _F0_HISTORY_KEY))).scalar_one_or_none()
        if row:
            row.value = payload
        else:
            db.add(Setting(key=_F0_HISTORY_KEY, value=payload, data_type="json", is_secret=True, is_editable=False,
                           description="মালিকের সহকারী-চ্যাটের শেষ কয়েকটি কথা (গোপন)"))
        await db.commit()
    except Exception:  # noqa: BLE001
        await db.rollback()

UTC = timezone.utc
_ID = re.compile(r"\s#([0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s*$", re.I)
_BN_REPLY = re.compile(r"^\s*(?P<name>\S+(?:\s\S+)?)\s*-?(?:কে|রে)\s+(?:বলো|বল|বলুন|খও|কও|কইও|খইও|জানাও|জানাইও|জানাইবা|জানিয়ে\s*দাও|লিখো|লিখে\s*দাও|পাঠাও|পাঠাইও)\s+(?P<msg>.+)$", re.S)
_EN_REPLY = re.compile(r"^\s*(?:tell|message|text|send)\s+(?P<name>\w+)\s+(?:that\s+)?(?P<msg>.+)$", re.I | re.S)
_BANGLISH_REPLY = re.compile(
    r"^\s*(?P<name>[a-zA-Z][a-zA-Z0-9._-]*(?:\s+[a-zA-Z][a-zA-Z0-9._-]*)?)\s*-?ke\s+(?:bolo|bol|bolun|janao|janiye\s*dao|likho|likhe\s*dao|pathao)\s+(?P<msg>.+)$",
    re.I | re.S,
)
_SETTING_BN = {  # the owner reads Bangla names, never setting codes
    "assistant_name": "সহকারীর নাম", "assistant_name_en": "সহকারীর নাম (ইংরেজি)", "owner_name": "আপনার নাম",
    "owner_name_en": "আপনার নাম (ইংরেজি)", "enabled": "সহকারী চালু/বন্ধ", "mode": "নিজে উত্তর না শুধু খসড়া",
    "status": "আপনার এখনকার অবস্থা", "statuses": "অবস্থার তালিকা", "active_roles": "চালু ভূমিকা", "active_role": "মূল ভূমিকা",
    "custom_roles": "ভূমিকার তালিকা", "voice": "কণ্ঠে উত্তর", "ai": "AI-র সেটিং", "limits": "জানানোর সীমা ও নীরব সময়",
    "notify": "জানানো ও সারাংশ", "categories": "ভাগ অনুযায়ী নিয়ম", "platforms": "মাধ্যম অনুযায়ী নিয়ম", "channels": "মাধ্যম চালু/বন্ধ",
    "scripts": "তৈরি করা উত্তরগুলো", "questions": "প্রশ্নের ধরন", "delay": "উত্তর দেওয়ার দেরি", "reply_by": "কখন উত্তর দেবেন",
    "owner_whatsapp": "আপনার দ্বিতীয় WhatsApp", "master_plan": "বিশেষ সুইচগুলো", "abo": "দোকানের তথ্য", "clone_dna": "আপনার লেখার ধরন",
    "places": "সংরক্ষিত জায়গা", "schedule": "সাপ্তাহিক রুটিন", "hold_hours": "আপনি ধরলে কতক্ষণ সহকারী চুপ",
}
_ME = r"^\s*(?:আমি\s*)?(?:এখন\s*|অখন\s*|ওখন\s*)?(?:একটু\s*|এখটু\s*|খুব\s*|বাক্কা\s*)?"
_END = r"\s*(?:আছি|যাচ্ছি|যাইরাম|রইছি)?\s*[।.!]*\s*$"
_OWNER_STATES = (  # (status key, the WHOLE short sentence the owner says about himself) — first match wins
    ("free", _ME + r"(?:ফ্রি|ফাঁকা)\s*(?:আছি|হলাম|হয়েছি|অইছি)?\s*[।.!]*\s*$|^\s*(?:মিটিং|নামাজ|কাজ|খাজ)\s*শেষ(?:\s*(?:হয়েছে|অইছে))?\s*[।.!]*\s*$|^\s*i'?m\s+free\s*[.!]*$"),
    ("meeting", _ME + r"মিটিং(?:য়ে|এ|ে|ও)?(?:\s*(?:ঢুকছি|আছি))?" + _END + r"|^\s*(?:i'?m\s+)?in\s+a\s+meeting\s*[.!]*$"),
    ("prayer", _ME + r"(?:নামাজে|নামাজো|মসজিদে|মসজিদো|নামাজ\s*পড়তে|নামাজ\s*ফড়তে)" + _END),
    ("sleeping", _ME + r"(?:ঘুমাতে\s*যাচ্ছি|ঘুমাচ্ছি|ঘুমাইরাম|ঘুমাবো|ঘুমাব|ঘুমাইমু|শুয়ে\s*পড়ছি|বিশ্রামে)" + _END + r"|^\s*going\s+to\s+sleep\s*[.!]*$"),
    ("driving", _ME + r"(?:গাড়ি\s*চালাচ্ছি|গাড়িতে|গাড়িত|পথে|রাস্তায়|রাস্তাত)" + _END + r"|^\s*(?:i'?m\s+)?driving\s*[.!]*$"),
    ("busy", _ME + r"ব্যস্ত" + _END + r"|^\s*i'?m\s+busy\s*[.!]*$"),
    ("holiday", _ME + r"(?:ছুটিতে|ছুটিত)" + _END + r"|^\s*on\s+holiday\s*[.!]*$"),
)


def owner_state_from_words(text: str) -> str:
    """The owner telling his own state in plain words → a status key ('' when it is not such a sentence).
    Only short first-person sentences count, so "রহিমকে বলো আমি মিটিংয়ে আছি" stays a reply command."""
    t = (text or "").strip()
    if not t or len(t) > 60 or re.search(r"কে\s+(?:বলো|বলুন|জানাও|লিখো)|\bke\s+bolo\b", t):
        return ""
    for key, pat in _OWNER_STATES:
        if re.search(pat, t, re.I):
            return key
    return ""


_SCOPE_DIFF = re.compile(r"সেটিং(?:স|গুলো)?\s*(?:অমিল|মিলিয়ে\s*দেখ|পার্থক্য|আলাদা\s*কী)")
_SCOPE_ALIGN = re.compile(r"সেটিং(?:স|গুলো)?\s*(?:এক\s*কর|মিলিয়ে\s*দাও|সমান\s*কর)")
# "রহিমের জন্য নোট: সোমবার মাল আসবে" / "রহিমকে বলার নোট: ..." — the assistant may tell this person exactly these words.
_NOTE = re.compile(r"^\s*(?P<name>.+?)(?:-?এর|ের|-?র|-?কে)?\s*(?:জন্য|বলার)\s*নোট\s*[:：]\s*(?P<text>.{2,500})$")
_REMEMBER = re.compile(
    r"^\s*(?P<name>\S+(?:\s\S+)?)\s*(?:সম্পর্কে|বিষয়ে|ব্যাপারে)\s*(?:মনে\s*রাখো|মনে\s*রাখুন|নোট\s*করো|নোট\s*রাখো|সেভ\s*করো)\s*[:：\-]?\s*(?P<fact>.+)$"
    r"|^\s*(?:remember|note|save)\s+(?:about|for)\s+(?P<name2>[a-zA-Z0-9._-]+(?:\s+[a-zA-Z0-9._-]+)?)\s*(?:that|:|-)?\s+(?P<fact2>.+)$",
    re.I | re.S,
)
_ADD_TASK = re.compile(
    r"^\s*(?:কাজ\s*(?:যোগ\s*করো|যোগ\s*করুন|লিখে\s*রাখো|বানাও)|টাস্ক\s*(?:যোগ\s*করো|যোগ\s*করুন|বানাও)|মনে\s*করিয়ে\s*(?:দিও|দিবেন|দাও|দিন)|রিমাইন্ডার\s*(?:দাও|দিন|সেট\s*করো)|add\s+task|new\s+task|remind\s+me(?:\s+to)?|kaj\s+jog\s+koro|mone\s+koriye\s+dio)\s*[:：\-]?\s*(?P<title>.+)$",
    re.I | re.S,
)
_OWNER_WA = re.compile(
    r"^\s*(?:আমার\s*)?(?:আপডেট|দ্বিতীয়|২য়|সেকেন্ড)\s*(?:হোয়াটসঅ্যাপ|ওয়াটসআপ|whatsapp)?\s*(?:নম্বর|নাম্বার|হোয়াটসঅ্যাপ|ওয়াটসআপ|whatsapp)(?:\s*(?:সেট\s*করো|হলো|:))?\s*(?P<num>\+?[0-9০-৯\s\-]{7,20})\s*$",
    re.I,
)
_BANGLISH_TIME = [
    (r"\b(?:kalke|kalka|kal|kail|kaile|kailke|kalk)\b", "কাল"), (r"\b(?:ajke|aj|aij|aijke|aiz)\b", "আজ"),
    (r"\b(?:porshu|porsu|poroshu|forshu)\b", "পরশু"), (r"\b(?:sokal|sokale|shokal|shokale|bihane|bihaane)\b", "সকাল"),
    (r"\b(?:dupur|dupure)\b", "দুপুর"), (r"\b(?:bikal|bikale|bikel|bikele|bekal)\b", "বিকাল"),
    (r"\b(?:shondha|sondha|shondhay|sondhay|hainja|hanja)\b", "সন্ধ্যা"), (r"\b(?:rat|raat|rait|raite|rate)\b", "রাত"),
    (r"\b(\d{1,2})(?::(\d{2}))?\s*(?:ta|tay|tai|tar|tat|tae|baje)\b", r"\1টায়"),
]


def banglish_time(text: str) -> str:
    """Banglish/Sylheti time words → Bangla so the due-time parser understands them (title itself is kept)."""
    out = text or ""
    for pat, rep in _BANGLISH_TIME:
        out = re.sub(pat, rep, out, flags=re.I)
    return out


_BN_TO_ASCII = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")
_HAS_TIME = re.compile(
    r"আজ|আগামী|আগামিকাল|পরশু|(?<![ঀ-৿])কাল(?![ঀ-৿])|কালকে|সোমবার|মঙ্গলবার|বুধবার|বৃহস্পতিবার|শুক্রবার|শনিবার|রবিবার|সকাল|দুপুর|বিকাল|বিকেল|সন্ধ্যা|রাত|\d+\s*(?:টা|টায়|am|pm)|\d{1,2}:\d{2}|today|tomorrow|tmrw|tonight|morning|evening|afternoon|night|next\s+week|monday|tuesday|wednesday|thursday|friday|saturday|sunday",
    re.I,
)
_BN_STATUS = re.compile(r"^\s*(?P<name>\S+?(?:\s\S+?)??)(?:ে?র|\s+এর)\s+কাজ(?:ের)?\s*(?:কী|কি)\s*হলো", re.S)  # "রহিমের" / "রহিম এর" / "ফজলুর"
_EN_STATUS = re.compile(r"(?:status|update)\s+(?:of|on|for)\s+(?P<name>\w+)(?:'s)?\s*(?:work|task)?|what\s+happened\s+to\s+(?P<name2>\w+)(?:'s)?\s+work", re.I)
_CALLS = re.compile(r"মিসড\s*কল|missed\s+calls?", re.I)
# Owner 2026-12-17 (voice): "কালকে কে কল করেছে?" — any call, by day, not only "missed call"
_WHO_CALLED = re.compile(r"(?:^|\s)(?:কে|খে|কারা|কেডা|কেউ|খেউ|কার|কাদের)\s+(?:\S+\s+){0,3}?(?:কল|খল|ফোন)\s*(?:করেছ|করছ|করছইন|খরছইন|করেছিল|করছিল|দিছ|দিছইন|দিয়েছ|দিছিল|দিয়েছিল|আসছ|এসেছ|এসেছিল)|"
                         r"who\s+(?:called|phoned|rang)|calls?\s+(?:today|yesterday)|ke\s+call\s+(?:dise|korse|korechilo)", re.I)
_YESTERDAY = re.compile(r"গতকাল|গত\s*কাল|কালকে?|কাইল|খাইল|yesterday|gotokal|kalke|kail", re.I)
_TODAY = re.compile(r"আজ|আইজ|today|aj\b|aij\b", re.I)
_PENDING = re.compile(r"উত্তর\s*বাকি|কার\s*উত্তর|কাদের\s*উত্তর|খিতার\s*উত্তর|অপেক্ষা\s*(?:করছ|খরছ|খরের)|কে\s*অপেক্ষা|খেউ\s*অপেক্ষা|কেডা\s*অপেক্ষা|unanswered|pending\s+repl|waiting|kar\s+uttor|uttor\s+baki|reply\s+baki", re.I)
_TASKS = re.compile(r"আমার\s*(?:কাজ|খাজ|টাস্ক|কাম|খাম)|কামগুলো|(?:কী|কি|কিতা|কোন|কোনো)\s*(?:কী\s*|কি\s*|কিতা\s*)?(?:কাজ|খাজ|কাম|খাম)\s*বাকি|বাকি\s*(?:কাজ|খাজ|কাম|খাম)|(?:কাজ|খাজ|কাম|খাম)\s*(?:কী|কি|কিতা)\s*বাকি|কাজের\s*তালিকা|টাস্ক\s*(?:দেখাও|তালিকা)|my\s+tasks|open\s+tasks|amar\s+kaj|kajer\s+talika|kita\s+kaj", re.I)
_MEMORY = re.compile(r"^\s*(?P<name>\S+(?:\s\S+)?)\s*(?:সম্পর্কে|বিষয়ে)\s*(?:কী|কি|কিতা)\s*(?:জানো|জান|মনে\s*আছে)|what\s+do\s+you\s+know\s+about\s+(?P<name2>\w+)", re.I)
_PERSON = re.compile(r"^\s*(?P<name>\S+(?:\s\S+)?)\s*কে\s*\??\s*$|who\s+is\s+(?P<name2>\w+)", re.I)
_DAY_WORDS = r"আজকে|আজ|আইজ|গতকাল|গত\s*কাল|কালকে|কাল|কাইল|খাইল|পরশু|yesterday|today"
# Restoration phase 5 (task 27, owner wish চ-৯): "ছোট ভাই গতকাল কী বলেছে?" / Sylheti "রহিম কাইল কিতা কইছে?"
_SEARCH_NAME = re.compile(
    rf"^\s*(?P<name>\S+(?:\s(?!(?:{_DAY_WORDS})\b)\S+)?)\s*(?P<day>{_DAY_WORDS})?\s*(?:কী|কি|কিতা)\s*"
    r"(?:বলেছে|বলেছিল|বলছে|বলছিল|বলেছেন|কইছে|খইছে|কইছইন|খইছইন|কইছিল|খইছিল|চেয়েছে|চেয়েছিল|চাইছে|লিখেছে|লিখেছিল|লিখছে|পাঠিয়েছে|পাঠাইছে|পাঠাইছইন)"
    r"|what\s+did\s+(?P<name2>\w+)\s+(?:say|ask|want)", re.I)
_SEARCH_Q = re.compile(r"(?:খুঁজো|খুঁজুন|খোঁজো|খুঁজে\s*(?:দাও|দিন|দেখো|বের\s*করো)|সার্চ)\s+(?P<q>.+)|^\s*(?:search|find|khujo|khojo|khuje\s+dao)\s+(?P<q2>.+)", re.I | re.S)
_ALERTS = re.compile(r"অ্যালার্ট|জরুর[িী]|urgent|alerts?|joruri", re.I)
_DRAFTS = re.compile(r"খসড়া|খসড়া|drafts?|khosra", re.I)
_HISTORY = re.compile(r"কী\s*কী\s*পাঠানো|কী\s*পাঠানো|সাম্প্রতিক\s*কাজ|পাঠানোর\s*ইতিহাস|recent\s+(?:actions|sent)|action\s+history", re.I)
_HOWTO_OR_KB = re.compile(
    r"কীভাবে|কিভাবে|কিলা\s+(?:চালু|সেট|ব্যবহার|করমু|করব|করে|হয়|হয়|অয়|অয়)|kila\s+(?:chalu|set|use|kormu|korbo)|"
    r"kibhabe|how\s+to\b|offline\s+ai|অফলাইন\s*ai|gemma|জেমা|রিটার্ন|রিফান্ড|ওয়ারেন্টি|ওয়ারেন্টি|"
    r"return\s+policy|refund\s+policy|warranty|abo\s+policy|ডেমো\s*বুকিং",
    re.I,
)
_SYSTEM = re.compile(r"সহকারী(?:র)?\s*(?:অবস্থা|স্ট্যাটাস)|সব\s*ঠিক\s*আছে|\bhealth\b|\bstatus\b|sohokarir\s+obostha|shob\s+thik\s+ache", re.I)
_RULES = re.compile(r"নিয়ম|সেটিং|\brules?\b|\bsettings?\b", re.I)
_BULK_SPAM = re.compile(r"(?:সব\s*)?স্প্যাম\s*(?:মুছ|সাফ|ডিলিট|পরিষ্কার|ক্লিয়ার)|clear\s+spam|delete\s+(?:all\s+)?spam", re.I)
_BULK_ORGANIZE = re.compile(r"(?:ইনবক্স(?:টা)?|সব\s*(?:বার্তা|মেসেজ)?)\s*(?:সাজাও|সাজান|গুছাও|গোছাও|সামলাও)|organize\s+inbox", re.I)
_BULK_APPROVE = re.compile(r"সব\s*খসড়া\s*(?:পাঠাও|পাঠান)|approve\s+all\s+drafts", re.I)
_SMART_TASKS = re.compile(r"(?:টাস্ক|কাজ)(?:গুলো)?\s*(?:সাজাও|সাজান|গুছাও|গোছাও|নিশ্চিত\s*করো)|organize\s+tasks", re.I)
_SEND_REPORT = re.compile(r"(?:২য়|দ্বিতীয়|হোয়াটসঅ্যাপ|অ্যাপ)?\s*রিপোর্ট\s*(?:পাঠাও|পাঠান|দাও|দিন|দেখাও)|send\s+report", re.I)
_SWITCH_ROLE = re.compile(r"^\s*(?P<role>.+?)\s*(?:রোল|ভূমিকা)\s*(?:চালু\s*করো|বদলাও|সেট\s*করো)|(?:switch|set)\s+role\s+(?P<role2>.+)", re.I)
_TOGGLE_AUTO = re.compile(r"অটো\s*(?:উত্তর|মোড)\s*(?P<state>চালু|অন|বন্ধ|অফ)|turn\s+(?P<state2>on|off)\s+auto", re.I)
_SYNC_CATALOG = re.compile(r"(?:দোকানের\s*)?(?:ক্যাটালগ|ক্যাশ|পণ্যের\s*তালিকা)\s*(?:সিঙ্ক|আপডেট|হালনাগাদ|রিফ্রেশ)|sync\s+(?:abo|catalog|store|cache)", re.I)
_SCHEDULED_LIST = re.compile(r"(?:কী\s*কী|নির্ধারিত|বাকি)\s*(?:কল|শিডিউল)|scheduled\s+calls?", re.I)
_SCHEDULE_CALL = re.compile(
    r"^\s*(?:(?P<when>.+?)\s+)?(?P<name>[^\d\s,]+(?:\s[^\d\s,]+)?)\s*-?(?:কে|রে)\s+(?:(?P<chan>কল|ফোন|হোয়াটসঅ্যাপ|ওয়াটসআপ|whatsapp)\s*(?:দিয়ে|দিয়ে|দিয়া|দিয়া|করে)\s+)?(?:জানাও|জানাবেন|জানাইবা|বলো|বলবেন)\s*(?:যে)?\s*(?P<msg>.+)$"
    r"|^\s*(?:call|whatsapp|phone)\s+(?P<name2>\w+)\s+(?P<when2>today|tomorrow|tmrw|at\s+\d+(?::\d+)?\s*(?:am|pm)?)\s+(?:and\s+)?(?:tell|inform|say)\s*(?:him|her|them)?\s*(?P<msg2>.+)$",
    re.I | re.S,
)
_PARTIAL_REPLY = re.compile(
    r"^\s*(?P<name>\S+(?:\s\S+)?)\s*-?(?:কে|রে|ke)\s+(?:বলো|বল|বলুন|জানাও|জানিয়ে\s*দাও|জানাইবা|লিখো|লিখে\s*দাও|পাঠাও|bolo|bol|bolun|janao|pathao)\s*[!?.।]*\s*$",
    re.I,
)
_HELP = re.compile(r"^\s*(?:হ্যালো|হাই|সালাম|আসসালামু\s*আলাইকুম|কেমন\s*আছো?|কিতা\s*খবর|কিলা\s*আছো?|কিলা\s*আছইন|ভালা\s*আছো\s*নি|সাহায্য|কী\s*কী?\s*করতে\s*পারো?|hello|hi|hey|help|kita\s+khobor)\s*[!?.।]*\s*$|একটা\s*(?:বার্তা|মেসেজ)\s*পাঠাতে\s*সাহায্য", re.I)
_CONF_BN = {"high": "নিশ্চিত", "medium": "মাঝারি", "low": "কম"}
AI_BUSY_BN = ("এই মুহূর্তে উত্তরটা গুছিয়ে দিতে পারছি না, একটু পরে আবার জিজ্ঞেস করুন। "
              "বার্তা, কাজ, মিসড কল বা কারও কাছে কিছু পাঠানোর কথা বললে সেটা এখনই করে দিতে পারব।")

UNKNOWN_HELP = "দুঃখিত, কথাটা পুরো বুঝতে পারিনি — আরেকবার একটু খুলে বলবেন? যেমন বলতে পারেন: “রহিমকে বলো কাল জানাব”, “রহিম সম্পর্কে মনে রাখো সে মিরপুরে থাকে”, “কাজ যোগ করো কাল রহিমকে ফোন দিতে হবে”, “রহিমের কাজের কী হলো”, “মিসড কল”, “কার উত্তর বাকি”, “আমার কাজ”, “রহিম সম্পর্কে কী জানো”, “রহিম কী বলেছে”, “খুঁজো দাম”, “জরুরি”, “খসড়া”, “কী কী পাঠানো হয়েছে”, “সহকারীর অবস্থা”, “নিয়ম”"
FRIENDLY_HELP = "আসসালামু আলাইকুম! আমি আপনার ব্যক্তিগত সহকারী। নিচের যেকোনোভাবে আমাকে বলতে পারেন:\n• কাউকে বার্তা দিতে: “রহিমকে বলো কাল আসব”\n• তথ্য মনে রাখতে: “রহিম সম্পর্কে মনে রাখো সে মিরপুরে থাকে”\n• কাজ লিখে রাখতে: “কাজ যোগ করো কাল রহিমকে ফোন দিতে হবে”\n• খোঁজ নিতে: “মিসড কল”, “কার উত্তর বাকি”, “জরুরি”\n• কাজের হিসাব: “আমার কাজ”, “রহিমের কাজের কী হলো”\n• পুরোনো কথা খুঁজতে: “খুঁজো দাম” বা “রহিম কী বলেছে”"


def parse(text: str) -> dict[str, Any]:
    """{intent, name, msg, contact_id}. Pure; the first pattern that fits wins (a send-command beats everything else)."""
    t = (text or "").strip()
    cid = None
    m = _ID.search(t)
    if m:
        cid, t = m.group(1), t[:m.start()].strip()
    for rx, intent in ((_BN_REPLY, "reply"), (_EN_REPLY, "reply"), (_BANGLISH_REPLY, "reply")):
        mm = rx.match(t)
        if mm:
            # If the message explicitly asks to schedule at a future time with "কল/ফোন/হোয়াটসঅ্যাপ" or tomorrow/time, prefer scheduled outbound!
            if _HAS_TIME.search(t) and re.search(r"কল|ফোন|হোয়াটসঅ্যাপ|ওয়াটসআপ|whatsapp", t, re.I):
                break
            return {"intent": intent, "name": mm.group("name").strip().rstrip("-"), "msg": mm.group("msg").strip(), "contact_id": cid}
    sc = _SCHEDULE_CALL.match(t)
    if sc and _HAS_TIME.search(t):
        raw_when = (sc.group("when") or sc.group("when2") or t).strip()
        chan_raw = (sc.group("chan") or "").lower()
        chan = "call" if ("কল" in chan_raw or "ফোন" in chan_raw or t.lower().startswith("call ")) else ("whatsapp" if ("হোয়াটসঅ্যাপ" in chan_raw or "ওয়াটসআপ" in chan_raw or "whatsapp" in chan_raw) else "auto")
        return {
            "intent": "schedule_outbound",
            "name": (sc.group("name") or sc.group("name2") or "").strip(),
            "msg": (sc.group("msg") or sc.group("msg2") or "").strip(),
            "when": raw_when,
            "channel": chan,
            "contact_id": cid,
        }
    if _SCHEDULED_LIST.search(t):
        return {"intent": "scheduled_list", "name": "", "msg": "", "contact_id": cid}
    pr = _PARTIAL_REPLY.match(t)
    if pr:
        return {"intent": "partial_reply", "name": pr.group("name").strip().rstrip("-"), "msg": "", "contact_id": cid}
    st = owner_state_from_words(t)
    if st:  # owner wish চ-১০: "আমি এখন মিটিংয়ে" — the assistant knows his state and tells people accordingly
        return {"intent": "owner_state", "name": "", "msg": st, "contact_id": cid}
    if _SCOPE_DIFF.search(t):  # owner decision 4: see which settings differ between WhatsApp Business and the app
        return {"intent": "scope_diff", "name": "", "msg": "", "contact_id": cid}
    if _SCOPE_ALIGN.search(t):  # ...and make them one (the app's choices win, as he decided after seeing the list)
        return {"intent": "scope_align", "name": "", "msg": "", "contact_id": cid}
    nt = _NOTE.match(t)
    if nt:  # restoration (owner decision 5-ক): a note the assistant may quote to this person
        return {"intent": "note", "name": nt.group("name").strip().rstrip("-"), "msg": nt.group("text").strip(), "contact_id": cid}
    rm = _REMEMBER.match(t)
    if rm:
        return {"intent": "remember", "name": (rm.group("name") or rm.group("name2")).strip(), "msg": (rm.group("fact") or rm.group("fact2")).strip(), "contact_id": cid}
    at = _ADD_TASK.match(t)
    if at:
        return {"intent": "add_task", "name": "", "msg": at.group("title").strip(), "contact_id": cid}
    ow = _OWNER_WA.match(t)
    if ow:
        raw_num = ow.group("num").translate(_BN_TO_ASCII)
        clean_num = re.sub(r"[\s\-]+", "", raw_num).strip()
        return {"intent": "set_owner_wa", "name": "", "msg": clean_num, "contact_id": cid}
    mem = _MEMORY.search(t)
    if mem:
        return {"intent": "memory", "name": (mem.group("name") or mem.group("name2")).strip(), "msg": "", "contact_id": cid}
    for rx in (_BN_STATUS, _EN_STATUS):
        mm = rx.search(t)
        if mm:
            return {"intent": "task_status", "name": (mm.groupdict().get("name") or mm.groupdict().get("name2") or "").strip(), "msg": "", "contact_id": cid}
    sn = _SEARCH_NAME.match(t)
    if sn:
        return {"intent": "search", "name": (sn.group("name") or sn.group("name2")).strip(), "msg": (sn.group("day") or "").strip(), "contact_id": cid}
    sq = _SEARCH_Q.search(t)
    if sq:
        return {"intent": "search", "name": "", "msg": (sq.group("q") or sq.group("q2")).strip(), "contact_id": cid}
    if _CALLS.search(t):
        return {"intent": "missed_calls", "name": "", "msg": "", "contact_id": cid}
    if _WHO_CALLED.search(t):
        return {"intent": "missed_calls", "name": "", "msg": "yesterday" if _YESTERDAY.search(t) else "today" if _TODAY.search(t) else "", "contact_id": cid}
    if _PENDING.search(t):
        return {"intent": "pending", "name": "", "msg": "", "contact_id": cid}
    if _TASKS.search(t):
        return {"intent": "tasks", "name": "", "msg": "", "contact_id": cid}
    if _BULK_SPAM.search(t):
        return {"intent": "bulk_clean_spam", "name": "", "msg": "", "contact_id": cid}
    if _BULK_ORGANIZE.search(t):
        return {"intent": "bulk_organize", "name": "", "msg": "", "contact_id": cid}
    if _BULK_APPROVE.search(t):
        return {"intent": "bulk_approve_drafts", "name": "", "msg": "", "contact_id": cid}
    if _SMART_TASKS.search(t):
        return {"intent": "smart_tasks", "name": "", "msg": "", "contact_id": cid}
    if _SEND_REPORT.search(t):
        return {"intent": "send_report_wa", "name": "", "msg": "", "contact_id": cid}
    if _SYNC_CATALOG.search(t):
        return {"intent": "sync_catalog", "name": "", "msg": "", "contact_id": cid}
    sr = _SWITCH_ROLE.search(t)
    if sr:
        return {"intent": "switch_role", "name": "", "msg": (sr.group("role") or sr.group("role2") or "").strip(), "contact_id": cid}
    ta = _TOGGLE_AUTO.search(t)
    if ta:
        st = (ta.group("state") or ta.group("state2") or "").lower()
        return {"intent": "toggle_auto", "name": "", "msg": "on" if st in ("চালু", "অন", "on") else "off", "contact_id": cid}
    for rx, intent in ((_HISTORY, "history"), (_DRAFTS, "drafts"), (_ALERTS, "alerts"), (_SYSTEM, "system"), (_RULES, "rules"), (_HELP, "help")):
        if rx.search(t):
            if intent in ("system", "rules") and _HOWTO_OR_KB.search(t):
                continue
            return {"intent": intent, "name": "", "msg": "", "contact_id": cid}
    mm = _PERSON.match(t)
    if mm:
        return {"intent": "person", "name": (mm.group("name") or mm.group("name2")).strip(), "msg": "", "contact_id": cid}
    return {"intent": "unknown", "name": "", "msg": "", "contact_id": cid}


AI_INTENTS = (
    "reply", "remember", "add_task", "search", "task_status", "memory", "person", "missed_calls", "pending",
    "tasks", "alerts", "drafts", "history", "system", "rules",
    "bulk_clean_spam", "bulk_organize", "bulk_approve_drafts", "smart_tasks", "send_report_wa", "switch_role", "toggle_auto", "sync_catalog",
)
_AI_SYSTEM = (
    "You turn the owner's short command (Bangla, Banglish or English) into JSON for his personal assistant app. Reply with JSON only: "
    '{"intent": one of ' + ", ".join(AI_INTENTS) + ', "name": the person he means or "", "msg": the exact words to send (for reply), the fact to save (for remember), the task title (for add_task), or the search words, or ""}. '
    "reply = he wants a message sent to someone; remember = save a fact about a person; add_task = create a new task/reminder in msg; "
    "search = find what someone said or find words; task_status = how a person's work/payment/order stands; "
    "memory = what is known about a person; person = who someone is; missed_calls; pending = who is waiting for an answer; tasks = his own task list; "
    "alerts = urgent things; drafts = messages waiting for approval; history = what was sent; system = is the assistant working; rules = settings; "
    "bulk_clean_spam = delete all spam; bulk_organize = organize/sort inbox and prepare drafts; bulk_approve_drafts = send all waiting drafts; "
    "smart_tasks = organize/confirm tasks; send_report_wa = send summary report to 2nd WhatsApp; "
    "switch_role = activate a role by name in msg; toggle_auto = turn reply by itself on/off (msg='on' or 'off'). "
    "IMPORTANT: For how-to questions ('how to enable offline AI', 'kila chalu kormu'), app help, ABO business/policy questions (return/refund/warranty/delivery), or general conversation, ALWAYS return {\"intent\": \"unknown\"}. "
    "Keep the message in the owner's own language and words; never invent facts, prices or dates. Unknown: {\"intent\": \"unknown\"}."
)


def name_from_text(ai_name: str, text: str) -> str | None:
    """The person's name as the owner WROTE it. The AI may only point at words that are in his command:
    its own longer/other name is replaced by his word ("Abid" stays "Abid"); a name not in the text at all → None."""
    low = (text or "").casefold()
    n = (ai_name or "").strip()
    if not n or n.casefold() in low:
        return n
    tokens = [t for t in re.findall(r"[\w\u0980-\u09FF]+", text or "") if len(t) >= 2]
    parts = [x.casefold() for x in re.findall(r"[\w\u0980-\u09FF]+", n)]
    for t in tokens:
        tl = t.casefold()
        if any(p == tl or (len(tl) >= 3 and p.startswith(tl)) for p in parts):
            return t
    return None


async def ai_parse(db: AsyncSession, text: str) -> dict[str, Any] | None:
    """When the fixed patterns do not fit, the owner's own command (never a contact's message) is read by the connected AI.
    Only an allowed intent is accepted; the server then does the real work with the owner's own data. None = AI unavailable/unsure."""
    import json as _json

    from app.assistant import ai_hub

    try:
        out = await ai_hub.run(db, "json", _AI_SYSTEM, (text or "")[:400], json_mode=True, max_tokens=200)
        data = _json.loads(out[out.find("{"):out.rfind("}") + 1])
    except Exception:  # noqa: BLE001 - no AI, quota, bad JSON: fall back to the fixed help text
        return None
    if not isinstance(data, dict):
        return None
    raw_intent = data.get("intent")
    if not isinstance(raw_intent, str) or raw_intent not in AI_INTENTS:
        return None
    raw_name = data.get("name")
    raw_msg = data.get("msg")
    if raw_name is not None and not isinstance(raw_name, str):
        return None
    if raw_msg is not None and not isinstance(raw_msg, str):
        return None
    name, msg = (raw_name or "").strip()[:60], (raw_msg or "").strip()[:1000]
    if name:
        name = name_from_text(name, text)  # #33: the AI must not swap "Abid" for "Abidul Vai Rafi"
        if name is None:
            return None
    if raw_intent in ("reply", "remember", "task_status", "memory", "person") and not name:
        return None
    if raw_intent in ("reply", "remember", "add_task") and len(msg) < 2:
        return None
    return {"intent": raw_intent, "name": name, "msg": msg, "contact_id": None, "via_ai": True}


async def auto_send_on(db: AsyncSession) -> bool:
    """The owner's F0 switch: True = a clear "tell X ..." command is sent at once (no preview). Default off (manual)."""
    cfg = await wcfg.load_config(db, scope="app")
    return bool((cfg.get("f0") or {}).get("auto_send"))


async def _auto_send(db: AsyncSession, res: dict[str, Any]) -> dict[str, Any]:
    """Send the draft just made, but only when nothing needs a second look (any warning keeps the preview)."""
    d = res.get("draft")
    if not d or d.get("warnings"):
        if d and d.get("warnings"):
            res["answer"] = res["answer"] + " · অটো-পাঠানো হয়নি: আগে একবার দেখে নিন"
        return res
    m = await db.get(WaMessage, uuid.UUID(d["id"]))
    if not m or m.status != "draft":
        return res
    cfg = await wcfg.load_config(db, scope="app")
    if not wcfg.is_active(cfg):
        res["answer"] = res["answer"] + " · সব চালু/বন্ধ সুইচ বন্ধ বা জরুরি বন্ধ চালু — খসড়া হিসেবে রাখা হলো"
        return res
    m.status, m.send_after, m.error = "queued", flow.utcnow(), None
    await db.commit()
    ok = await flow.deliver(db, m.id)
    await db.refresh(m)
    label = {"sent": "পাঠানো হয়েছে", "sending": "ফোনকে পাঠাতে দেওয়া হয়েছে", "queued": "পাঠানোর লাইনে আছে"}.get(m.status or "", m.status or "")
    answer = f"{d['to']}-কে {label}" if ok or m.status in ("sent", "sending", "queued") else f"{d['to']}-কে পাঠানো যায়নি: {m.error or 'কারণ জানা নেই'}"
    return {**res, "answer": brain.bn_digits(answer), "draft": None, "sent": {"status": m.status, "error": m.error}}


def _reply(intent: str, answer: str, items=None, choices=None, draft=None) -> dict[str, Any]:
    answer = brain.bn_digits(answer)  # the owner reads Bangla: ৭ জন, not 7 জন
    clean_items = [{**it, "subtitle": brain.bn_digits(it["subtitle"])} if it.get("subtitle") else it for it in (items or [])]
    return {"intent": intent, "answer": answer, "items": clean_items, "choices": choices or [], "draft": draft}


CHANNEL_BN = {"whatsapp": "WhatsApp", "telegram": "Telegram", "sms": "SMS", "device": "SMS", "notif": "ফোনের চ্যাট-অ্যাপ", "email": "ইমেইল", "webhook": "ওয়েবসাইট"}


def _label(c: WaContact) -> str:
    """Plain words for the owner: the person's name and where the chat is, never a code."""
    return f"{c.name or c.phone.split(':')[-1]} ({CHANNEL_BN.get(c.channel or 'whatsapp', 'অন্য মাধ্যম')})"


def _fuzzy_match(c: WaContact, raw_name: str, qkey: str | None, qdigits: str, qlow: str) -> bool:
    cname = c.name or ""
    if qkey:
        if names.similar(raw_name, cname) or any(names.name_key(tok) == qkey for tok in cname.split()):
            return True
        if qkey in names.alias_keys(c.profile):
            return True
    if qlow and any(qlow in str(a).casefold() for a in ((c.profile or {}).get("aliases") or [])):
        return True
    # Restoration phase 5: the owner names people the way he calls them — "ছোট ভাই", "আম্মা", "ভাবি" — so the saved
    # relation (and the relation the brain infers from name/tags) finds them too.
    if qlow and len(qlow) >= 2:
        rel = str(getattr(c, "relation", "") or "").casefold()
        if rel and (qlow == rel or qlow in rel):
            return True
        try:
            if brain.relation_addressing(c, "").get("person_addr", "").casefold() == qlow:
                return True
        except Exception:  # noqa: BLE001
            pass
    if len(qdigits) >= 4 and qdigits in re.sub(r"\D", "", c.phone or ""):
        return True
    return False


async def resolve(db: AsyncSession, name: str, contact_id: str | None) -> tuple[list[WaContact], list[dict[str, str]]]:
    """(contacts of the ONE person found, choices). Several different people -> ([], choices): the owner must pick."""
    if contact_id:
        try:
            c = await db.get(WaContact, uuid.UUID(contact_id))
        except ValueError:
            c = None
        if not c:
            return [], []
        ids = await identity.person_contact_ids(db, c)  # the same human on other channels counts too
        return list((await db.execute(select(WaContact).where(WaContact.id.in_(ids))
                                     .order_by(WaContact.last_message_at.desc().nullslast(), WaContact.id))).scalars().all()) or [c], []
    if not name:
        return [], []
    rows = (await db.execute(select(WaContact).where(WaContact.name.ilike(f"%{name}%")).order_by(WaContact.last_message_at.desc().nullslast()).limit(20))).scalars().all()
    if not rows:
        all_rows = (await db.execute(select(WaContact).order_by(WaContact.last_message_at.desc().nullslast()).limit(500))).scalars().all()
        qkey, qdigits, qlow = names.name_key(name), re.sub(r"\D", "", name), name.casefold()
        rows = [c for c in all_rows if _fuzzy_match(c, name, qkey, qdigits, qlow)][:20]
    if not rows:
        return [], []
    pmap = await identity.person_map(db) if await identity.column_ready(db) else {}
    people: dict[Any, list[WaContact]] = {}
    for r in rows:
        people.setdefault(pmap.get(r.id) or r.id, []).append(r)
    if len(people) == 1:
        group = next(iter(people.values()))
        ids = await identity.person_contact_ids(db, group[0])
        return list((await db.execute(select(WaContact).where(WaContact.id.in_(ids))
                                     .order_by(WaContact.last_message_at.desc().nullslast(), WaContact.id))).scalars().all()), []
    return [], [{"contact_id": str(g[0].id), "label": _label(g[0])} for g in list(people.values())[:6]]


def _best_channel(contacts: list[WaContact]) -> WaContact:
    return max(contacts, key=lambda c: c.last_inbound_at.timestamp() if c.last_inbound_at else 0)


async def _reply_draft(db: AsyncSession, contacts: list[WaContact], msg: str, now: datetime) -> dict[str, Any]:
    target = _best_channel(contacts)
    if any(c.is_blocked for c in contacts):
        return _reply("reply", "এই ব্যক্তি ব্লক করা, তাই কোনো খসড়া বানানো হয়নি")
    if len(msg) < 2:
        return _reply("reply", "কী বলতে হবে বুঝতে পারিনি, বার্তাটা আবার লিখুন")
    warnings: list[str] = []
    recent = await flow.recent_messages(db, [c.id for c in contacts], 30)
    st = ts.assess(recent)
    if st.owner_replied and st.status in ("adequate", "partial", "uncertain"):
        warnings.append("আপনি এই ব্যক্তিকে আগেই উত্তর দিয়েছেন (" + st.label + ") — আবার পাঠানো দরকার কি না দেখে নিন")
    if (target.channel or "whatsapp") == "whatsapp" and (not target.last_inbound_at or now - target.last_inbound_at > flow.WINDOW):
        warnings.append("২৪ ঘণ্টার বেশি হয়ে গেছে: WhatsApp-এ এখন আর সাধারণ বার্তা পাঠানো যাবে না")
    if privacy.is_private(target):
        warnings.append("ব্যক্তিগত/পরিবারের চ্যাট: পাঠানোর আগে নিজে পড়ে নিন")
    waiting = (await db.execute(select(WaMessage).where(WaMessage.contact_id == target.id, WaMessage.direction == "out", WaMessage.status == "draft")
                               .order_by(WaMessage.created_at.desc()).limit(1))).scalar_one_or_none()
    body = privacy.seal(msg) if privacy.is_private(target) else msg
    if waiting and (waiting.meta or {}).get("via") == "f0" and privacy.unseal(waiting.body) == msg:
        draft = waiting  # the same command again: reuse, never a second draft
    else:
        if waiting:
            warnings.append("এই ব্যক্তির জন্য আপনার আগের একটি খসড়া এখনো অপেক্ষায় আছে" if (waiting.meta or {}).get("via") == "f0"
                            else "এই ব্যক্তির জন্য সহকারীর আরেকটি খসড়া অপেক্ষায় আছে")
        draft = WaMessage(contact_id=target.id, direction="out", channel=target.channel or "whatsapp", kind="text", body=body, status="draft", reason="owner",
                          meta={"via": "f0", "note": "আপনার নির্দেশে খসড়া — আপনি অনুমোদন না করলে যাবে না"})
        db.add(draft)
        await db.flush()
    await db.commit()
    return _reply("reply", f"{target.name or 'এই ব্যক্তি'}-কে পাঠানোর খসড়া তৈরি। পাঠাতে অনুমোদন করুন; এখনো কিছু পাঠানো হয়নি।", draft={
        "id": str(draft.id), "to": _label(target), "channel": target.channel or "whatsapp", "body": msg, "warnings": warnings})


_CALL_WORDS = r"(?:এই\s*যে|এই|ওই|শোনো|শুনো|শুনছো|শোন|হ্যালো|hello|hey|hi)"


def strip_address(text: str, names_: list[str]) -> str:
    """'সহকারী, রহিমকে বলো…' / 'রফি শোনো, …' → the command alone. Calling the assistant by its name is understood, never parsed as a person."""
    t = (text or "").strip()
    alts = sorted({n.strip() for n in names_ if n and len(n.strip()) >= 2} | {"সহকারী", "সহকারি", "assistant", "sohokari"}, key=len, reverse=True)
    pat = re.compile(rf"^\s*(?:{_CALL_WORDS}\s*)?(?:{'|'.join(re.escape(a) for a in alts)})(?![\u0980-\u09FF\w])(?:\s*(?:ভাই|আপু|জি)(?![\u0980-\u09FF\w]))?\s*(?:{_CALL_WORDS})?\s*[,،:।!\-]*\s*", re.I)
    return pat.sub("", t, count=1).strip()  # "" = he only called the assistant by name


_HEAR_CHECK = re.compile(r"(?:কথা|আওয়াজ|আমারে|আমাকে)?\s*(?:বুঝ|শুন|শোন)(?:তে|তা)?\s*(?:পারছ|পারতেছ|পাচ্ছ|পাইতেছ|পারছেন|পাচ্ছেন|পারতেছেন|পারো|পারেন|পাইছ)|"
                         r"can\s+you\s+(?:hear|understand)\s+me|do\s+you\s+understand(?:\s+me)?\s*\??$|hello\s*\?\s*hello", re.I)


def small_talk(text: str, sylheti: bool = False) -> str:
    """The owner's own greeting / thanks / "how are you" to his assistant ('' = not small talk). He is the owner: a salam back,
    never "আদাব", never the stranger's "সুমন ভাই এখন ব্যস্ত"."""
    t = (text or "").strip()
    if not t or len(t) > 60:
        return ""
    if _HEAR_CHECK.search(t):  # "আমার কথা বুঝতে পারছেন?" — the owner checks the line, like with any assistant
        return (
            "জি ভাই, আমি আপনার মাত পরিষ্কার শুনরাম আর বুঝরাম। কইন, কিতা সাহায্য করতাম?"
            if sylheti
            else "জি, আমি আপনার কথা পরিষ্কার শুনতে ও বুঝতে পারছি। বলুন, কী সাহায্য করতে হবে বা কী করতে হবে?"
        )
    if brain._HOW_ARE_YOU_ONLY.match(t):  # noqa: SLF001
        salam = "ওয়া আলাইকুমুস সালাম! " if brain._SALAM_IN.search(t) else ""  # noqa: SLF001
        return (
            f"{salam}আলহামদুলিল্লাহ, ভালো আছি 🙂 আপনি কিলা আছেন ভাই? কইন, কিতা করতাম?"
            if sylheti
            else f"{salam}আলহামদুলিল্লাহ, ভালো আছি 🙂 আপনি কেমন আছেন? বলুন, কী করতে পারি?"
        )
    if re.fullmatch(r"\W*(শুভ\s*(সকাল|দুপুর|বিকাল|সন্ধ্যা|রাত্রি|রাত)|good\s*(morning|night|evening|afternoon))\W*", t, re.I):
        if re.search(r"রাত|night", t, re.I):
            return (
                "শুভ রাত্রি 🌙 ভালো করি বিশ্রাম লউন ভাই। জরুরি কিছু আইলে আমি জানাইমু।"
                if sylheti
                else "শুভ রাত্রি 🌙 ভালো করে বিশ্রাম নিন। জরুরি কিছু এলে আমি জানাব।"
            )
        return f"{t.strip(' !।.')}! 🙂 আইজ কিতা করতাম?" if sylheti else f"{t.strip(' !।.')}! 🙂 আজ কী করতে পারি?"
    if brain.is_salam_only(t):
        return "ওয়া আলাইকুমুস সালাম! 🙂 কইন ভাই, কিতা করতাম?" if sylheti else "ওয়া আলাইকুমুস সালাম! 🙂 বলুন, কী করতে পারি?"
    if brain._THANKS_ONLY.search(t):  # noqa: SLF001
        return "আপনারেও ধন্যবাদ ভাই 🙂 আরও কিছু লাগলে কইবা।" if sylheti else "আপনাকেও ধন্যবাদ 🙂 আর কিছু লাগলে বলবেন।"
    return ""


async def run(db: AsyncSession, text: str, now: datetime | None = None) -> dict[str, Any]:
    now = now or flow.utcnow()
    _cfg: dict[str, Any] = {}
    try:
        _cfg = await wcfg.load_config(db)
        text = strip_address(text, [str(_cfg.get("secretary_name") or ""), str(_cfg.get("assistant_name") or "")])
    except Exception:  # noqa: BLE001 — addressing is a nicety
        pass
    is_sylheti = str(_cfg.get("owner_language_mode") or "sylheti").strip().lower() != "bangla"
    if not (text or "").strip():
        return _reply("ai_answer", "জি ভাই, কইন — কিতা করতাম? 🙂" if is_sylheti else "জি, বলুন — কী করতে হবে? 🙂")
    small = small_talk(text, sylheti=is_sylheti)
    if small:  # the owner greets / thanks his assistant: answered warmly even with the AI off
        return _reply("ai_answer", small)
    p = parse(text)
    if p["intent"] == "unknown":  # free words: let the connected AI read the owner's own command
        clean = _ID.sub("", text or "").strip()
        # Never let ai_parse hijack how-to / app-help / ABO-policy questions into system/rules status commands
        ai = (await ai_parse(db, clean)) if (len(clean) >= 3 and not _HOWTO_OR_KB.search(clean)) else None
        if ai:
            ai["contact_id"] = p["contact_id"]
            p = ai
    intent = p["intent"]
    if intent == "owner_state":
        key = p["msg"]
        await wcfg.save_config_all(db, {"status": {"key": key, "until": None, "custom": ""}})  # WhatsApp Business too (F-03)
        label = next((s.get("label") for s in (await wcfg.load_config(db, scope="app")).get("statuses") or [] if s.get("key") == key), key)
        return _reply("owner_state", f"ঠিক আছে, এখন আপনার অবস্থা: {label}। কেউ লিখলে সহকারী সেভাবেই জানাবে।" if key != "free"
                      else "ঠিক আছে, আপনি এখন ফ্রি — সহকারী আর ব্যস্ততার কথা বলবে না।")
    if intent in ("scope_diff", "scope_align"):
        diff = await wcfg.scope_differences(db)
        if intent == "scope_align" and diff:
            done = await wcfg.align_scopes(db, [d["key"] for d in diff], "app")
            return _reply(intent, f"{len(done)}টি সেটিং এখন WhatsApp Business আর অ্যাপে এক — অ্যাপের পছন্দই রাখা হলো")
        items = [{"title": _SETTING_BN.get(d["key"], "অন্যান্য সেটিং"), "subtitle": f"WhatsApp Business: {str(d['whatsapp_business'])[:60]} · অ্যাপ: {str(d['app'])[:60]}"}
                 for d in diff[:20]]
        return _reply(intent, "সব সেটিং দুই জায়গায় এক আছে ✓" if not diff else
                      f"{len(diff)}টি সেটিং দুই জায়গায় আলাদা। এক করতে লিখুন: “সেটিংস এক করো”", items)
    if intent == "set_owner_wa":
        num = p["msg"]
        await wcfg.save_config_all(db, {"owner_whatsapp": num})  # F-03: one owner number for every channel
        return _reply("set_owner_wa", f"আপনার দ্বিতীয় WhatsApp খবর নম্বর ({num}) সেভ করা হয়েছে। এখন থেকে গুরুত্বপূর্ণ খবর ও সারাংশ এই নম্বরেও যাবে।")
    if intent == "unknown":
        clean_q = _ID.sub("", text or "").strip()
        if len(clean_q) >= 2:
            try:
                from app.assistant import wa_ai

                ans = (await wa_ai.ask(db, clean_q, history=await _history(db))).strip()
                if ans:
                    await _remember_turn(db, clean_q, ans)
                    return _reply("ai_answer", ans)
            except Exception:  # noqa: BLE001 — cloud AI unavailable/blocked: try real-DB brain fallback first
                try:
                    # First check verified ABO / SUMONIX AI knowledge base for direct grounded answers
                    from app.assistant import knowledge_base as kb
                    kb_hits = kb.retrieve(clean_q, cfg=_cfg, audience="owner", limit=2)
                    if kb_hits and not re.search(r"কে\s+(?:বার্তা|মেসেজ|কল)|কারা\s+অপেক্ষা|মিসড\s*কল", clean_q, re.I):
                        header = "যাচাইকৃত তথ্য (ব্রেইন):" if not is_sylheti else "ভাই, যাচাই করা তথ্য (ব্রেইন):"
                        body = "\n".join(f"• {e.topic}: {e.content_bn}" for e in kb_hits)
                        return _reply("brain_fallback", f"{header}\n{body}")
                    # If the question is about WhatsApp messages/tasks/status, answer directly from real DB data
                    # instead of giving up with "উত্তর দিতে পারছি না".
                    if re.search(r"বার্তা|মেসেজ|হোয়াটসঅ্যাপ|whatsapp|অপেক্ষা|জরুরি|কাজ|খাজ|কল|খল|অবস্থা|কে|কারা|আজ|কাইল|হিসাব", clean_q, re.I):
                        cfg_fb = await wcfg.load_config(db, scope="app")
                        waiting_rows = (await db.execute(
                            select(WaContact).where(WaContact.unread > 0, WaContact.state != "done")
                            .order_by(WaContact.priority, WaContact.last_message_at.desc()).limit(5)
                        )).scalars().all()
                        open_tasks = (await db.execute(
                            select(WaTask).where(WaTask.is_done == False, WaTask.source != "abandoned")  # noqa: E712
                            .order_by(WaTask.due_at.asc().nullslast()).limit(5)
                        )).scalars().all()
                        st_now = brain.current_status(cfg_fb)
                        st_lbl = (st_now.get("label") or st_now.get("key") or "") if isinstance(st_now, dict) else str(st_now)
                        lines = [f"ব্রেইন সারাংশ ({'অখনর অবস্থা' if is_sylheti else 'এখনকার অবস্থা'}: {st_lbl}):"]
                        lines.append(f"• উত্তর বাকি: {len(waiting_rows)} জন" + (f" ({', '.join(_label(c) for c in waiting_rows[:3])})" if waiting_rows else ""))
                        lines.append(f"• বাকি কাজ: {len(open_tasks)}টি" + (f" ({open_tasks[0].title[:50]})" if open_tasks else ""))
                        items_fb = [{"title": _label(c), "subtitle": _clip(c.need or c.summary or "নতুন বার্তা", 70), "contact_id": str(c.id)} for c in waiting_rows]
                        return _reply("brain_fallback", "\n".join(lines), items_fb)
                except Exception:  # noqa: BLE001
                    pass
                return _reply("ai_busy", AI_BUSY_BN)
        return _reply("unknown", UNKNOWN_HELP)
    if intent == "help":
        return _reply("help", FRIENDLY_HELP)
    if intent == "partial_reply":
        return _reply("partial_reply", f"{p['name']}-কে কী বলতে চান? শুধু বার্তাটি বলুন বা লিখুন।")
    if intent == "missed_calls":
        dhaka_tz = timezone(timedelta(hours=6))
        day = p.get("msg") or ""
        start, end, span = now - timedelta(hours=24), None, "গত ২৪ ঘণ্টায়"
        if day in ("today", "yesterday"):
            midnight = now.astimezone(dhaka_tz).replace(hour=0, minute=0, second=0, microsecond=0)
            start = midnight - timedelta(days=1) if day == "yesterday" else midnight
            end = midnight if day == "yesterday" else None
            span = f"গতকাল ({_bn_date(start)})" if day == "yesterday" else "আজ"
        rows = (await db.execute(select(WaMessage, WaContact).join(WaContact, WaContact.id == WaMessage.contact_id)
                                 .where(WaMessage.direction == "in", WaMessage.created_at >= start, *([WaMessage.created_at < end] if end else []))
                                 .order_by(WaMessage.created_at.desc()).limit(200))).all()
        per: dict[Any, list[Any]] = {}
        for m, c in rows:
            if is_missed_call({"meta": m.meta, "body": m.body, "kind": m.kind}):
                per.setdefault(c.id, [c, 0, m.created_at])
                per[c.id][1] += 1
        items = [{"title": _label(c), "subtitle": f"{n}টি মিসড কল, শেষটি {bn_clock(last.astimezone(dhaka_tz))}", "contact_id": str(c.id)} for c, n, last in per.values()]
        if not items:
            return _reply(intent, f"অ্যাপের হিসাবে {span} কোনো মিসড কল নেই।")
        names_said = ", ".join(i["title"] for i in items[:5]) + (f" এবং আরও {len(items) - 5} জন" if len(items) > 5 else "")
        return _reply(intent, f"জি, অ্যাপের হিসাবে {span} {len(items)} জনের মিসড কল আছে: {names_said}। "
                              "চাইলে কাউকে আমি বার্তা লিখে দিতে পারি — শুধু নামটা বলুন।", items)
    if intent == "pending":
        cs = (await db.execute(select(WaContact).where(WaContact.last_inbound_at >= now - timedelta(hours=48), WaContact.is_blocked == False,  # noqa: E712
                                                        WaContact.state != "owner").order_by(WaContact.last_inbound_at.desc()).limit(40))).scalars().all()
        items = []
        for c in cs:
            st = ts.assess(await flow.recent_messages(db, c.id, 20))
            if st.status in ts.NEEDS_ANSWER and st.unanswered:
                items.append({"title": _label(c), "subtitle": f"{st.unanswered}টি বার্তা — {st.label}", "contact_id": str(c.id)})
        return _reply(intent, f"{len(items)} জনের উত্তর বাকি (কেউ উত্তর দিয়েছে এমন প্রমাণ নেই)" if items else "উত্তর বাকি আছে এমন কেউ পাইনি", items[:10])
    if intent == "tasks":
        open_q = select(WaTask).where(WaTask.is_done == False, WaTask.source != "abandoned")  # noqa: E712
        all_open = (await db.execute(open_q.order_by(WaTask.due_at.asc().nullslast()))).scalars().all()
        n_prop = sum(1 for t in all_open if t.source == "proposed")
        n_conf = len(all_open) - n_prop
        # #35: his confirmed tasks first, then the assistant's proposals; the count is the real total, not the 10 shown
        open_tasks = sorted(all_open, key=lambda t: (t.source == "proposed",))[:10]
        items = [{"title": t.title, "subtitle": ("প্রস্তাবিত, নিশ্চিত করা হয়নি" if t.source == "proposed" else "খোলা") + (f", সময় {_when(t.due_at)}" if t.due_at else ""),
                  "contact_id": str(t.contact_id) if t.contact_id else ""} for t in open_tasks]
        if not items:
            return _reply(intent, "জি, অ্যাপ অনুযায়ী এখন কোনো খোলা কাজ নেই — সব কাজ শেষ।")
        spoken = "; ".join(f"{t.title}" + (f" ({_when(t.due_at)})" if t.due_at else "") for t in open_tasks[:5])
        split = f"আপনার নিশ্চিত করা {n_conf}টি" + (f", আর সহকারীর প্রস্তাব {n_prop}টি (আপনার হ্যাঁ বাকি)" if n_prop else "")
        return _reply(intent, f"জি, অ্যাপ অনুযায়ী এখন মোট {len(all_open)}টি কাজ খোলা — {split}। প্রথমগুলো: {spoken}। "
                              "চাইলে এগুলো আমি করে দিতে পারি — কোনটা কীভাবে করব, আমাকে বলুন।", items)
    if intent == "add_task":
        title = p["msg"].strip()[:280]
        if len(title) < 2:
            return _reply("add_task", "কাজের বিবরণ বুঝতে পারিনি, আবার লিখুন")
        existing_titles = (await db.execute(select(WaTask.title).where(WaTask.is_done == False, WaTask.source != "abandoned"))).scalars().all()  # noqa: E712
        if any((t or "").strip().casefold() == title.casefold() for t in existing_titles):
            return _reply("add_task", f"এই কাজটি আগেই তালিকায় আছে: “{title}”")
        when_text = banglish_time(title)  # owner 2026-12-22: "kalke 5 tay" must set the time too
        due_at = promises._due(when_text, now)[0] if _HAS_TIME.search(when_text) else None  # noqa: SLF001
        db.add(WaTask(contact_id=None, title=title, due_at=due_at, source="manual"))
        await db.commit()
        return _reply(
            "add_task",
            f"কাজ যোগ করা হয়েছে: “{title}”" + (f" (সময় {_when(due_at)})" if due_at else ""),
            [{"title": title, "subtitle": "খোলা" + (f", সময় {_when(due_at)}" if due_at else "")}],
        )

    if intent == "scheduled_list":
        from app.assistant.master_plan import outbound_jobs

        jobs = [j for j in await outbound_jobs.list_jobs(db) if j.get("status") in ("pending", "paused_quiet")]
        items = [{"title": f"{j['name']} · {j['when_iso'][:16].replace('T', ' ')}", "subtitle": f"{j['channel']} · {j['message'][:70]}"} for j in jobs[:10]]
        return _reply("scheduled_list", f"নির্ধারিত {len(items)}টি কল/খোঁজ রাখা অপেক্ষায় আছে" if items else "নির্ধারিত কোনো কল বা খোঁজ রাখা বাকি নেই", items)
    if intent in (
        "alerts", "drafts", "history", "system", "rules",
        "bulk_clean_spam", "bulk_organize", "bulk_approve_drafts", "smart_tasks", "send_report_wa", "switch_role", "toggle_auto", "sync_catalog",
    ) or (intent == "search" and p["msg"] and not p["name"]):
        return await _overview_intents(db, intent, p, now)

    contacts, choices = await resolve(db, p["name"], p["contact_id"])
    if choices:
        return _reply(intent, f"“{p['name']}” নামে একাধিক জন আছে: কোন জন?", choices=choices)
    if not contacts:
        return _reply(intent, f"“{p['name']}” নামে কাউকে পাইনি" if p["name"] else "কার কথা বলছেন বুঝতে পারিনি")
    who = contacts[0].name or p["name"]
    if intent == "schedule_outbound":
        from app.assistant.master_plan import outbound_jobs

        target = contacts[0]
        when_dt = outbound_jobs.parse_schedule_time_dhaka(p.get("when") or text, now)
        if when_dt is None:  # no explicit time named: never schedule a guessed hour — ask the owner
            return _reply("schedule_outbound", f"কখন জানাব বুঝতে পারিনি — সময়টা লিখুন, যেমন ‘কাল সকাল ১০টায় {who}-কে কল করো’",
                          [{"title": who, "subtitle": "সময় জানা যায়নি", "contact_id": str(target.id)}])
        job = await outbound_jobs.schedule_job(
            db,
            contact_id=str(target.id),
            name=who,
            phone=target.phone or "",
            when_dt=when_dt,
            message=p["msg"],
            channel=p.get("channel") or "auto",
        )
        return _reply(
            "schedule_outbound",
            f"ঠিক আছে — {when_dt:%d/%m} {bn_clock(when_dt)} সময়ে {who}-কে জানানো হবে ({job['channel']}): “{job['message']}”",
            [{"title": f"{who} · {when_dt:%d/%m} {bn_clock(when_dt)}", "subtitle": job["message"], "contact_id": str(target.id)}],
        )
    if intent == "reply":
        res = await _reply_draft(db, contacts, p["msg"], now)
        return await _auto_send(db, res) if await auto_send_on(db) else res
    if intent == "note":
        from app.models.wa import WaNote

        target = _best_channel(contacts)
        note_text = p["msg"].strip()[:500]
        db.add(WaNote(contact_id=target.id, text=note_text, is_active=True))
        await db.commit()
        return _reply("note", f"{who}-এর জন্য নোট রাখা হলো। তিনি জানতে চাইলে সহকারী এই কথাটাই জানাবে: “{note_text}”",
                      [{"title": note_text, "subtitle": "নোট · সহকারী এটাই জানাবে", "contact_id": str(target.id)}])
    if intent == "remember":
        target = contacts[0]
        fact_text = p["msg"].strip()[:300]
        existing = [{**f, "text": privacy.unseal(f.get("text", ""))} for f in memory.facts_of(target.profile)]
        prof, fact, why = memory.add({**(target.profile or {}), "facts": existing}, fact_text, "owner", "owner", "high", now=now)
        if not fact:
            return _reply("remember", f"মনে রাখা হয়নি: {why}")
        seal_fn = (lambda t: privacy.seal(t) if privacy.is_private(target) else t)
        target.profile = {**prof, "facts": [{**f, "text": seal_fn(f["text"])} for f in prof["facts"]]}
        await db.commit()
        return _reply(
            "remember",
            f"{who} সম্পর্কে মনে রাখা হয়েছে: “{fact_text}”",
            [{"title": fact_text, "subtitle": "আপনার দেওয়া · আস্থা নিশ্চিত", "contact_id": str(target.id)}],
        )
    if intent == "search":
        return await _search_person(db, contacts, who, p.get("msg") or "")
    if intent == "task_status":
        theirs = (await db.execute(select(WaTask).where(WaTask.contact_id.in_([c.id for c in contacts])).order_by(WaTask.created_at.desc()).limit(5))).scalars().all()
        known = [{"title": t.title, "due_at": t.due_at, "is_done": t.is_done, "done_at": t.done_at, "source": t.source} for t in theirs]
        return _reply(intent, assignments.status_note(known, now, privacy.is_private(contacts[0])), [{"title": t.title, "subtitle": s[1]} for t, s in zip(theirs, assignments.task_status(known, now))])
    if intent == "memory":
        facts = memory.view(contacts[0].profile, privacy.unseal)
        items = [{"title": f["text"], "subtitle": ("অনুমান" if f["inferred"] else "আপনার দেওয়া") + f", আস্থা {_CONF_BN.get(f['confidence'], f['confidence'])}"}
                 for f in facts if f["status"] == "active"][:10]
        return _reply(intent, f"{who} সম্পর্কে {len(items)}টি তথ্য মনে আছে" if items else f"{who} সম্পর্কে কোনো তথ্য সংরক্ষিত নেই", items)
    st = ts.assess(await flow.recent_messages(db, [c.id for c in contacts], 30))
    return _reply("person", f"{who}: {len(contacts)}টি পরিচয় ({', '.join(sorted({CHANNEL_BN.get(c.channel or 'whatsapp', 'অন্য মাধ্যম') for c in contacts}))}); {st.label}",
                  [{"title": _label(c), "contact_id": str(c.id)} for c in contacts])


# -- more of what the owner may ask (Brain_Prompt section 12): search, alerts, drafts, history, health, rules ---------------------

def _clip(text: str | None, n: int = 90) -> str:
    t = " ".join((text or "").split())
    return t if len(t) <= n else t[: n - 1] + "…"


_BN_MONTHS = ("জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর")


def _bn_date(dt: datetime) -> str:
    d = dt.astimezone(timezone(timedelta(hours=6)))
    return f"{str(d.day).translate(str.maketrans('0123456789', '০১২৩৪৫৬৭৮৯'))} {_BN_MONTHS[d.month - 1]}"


def bn_clock(local: datetime) -> str:
    """'রাত ১০:৫৩' — Bangla part of day instead of AM/PM (#37)."""
    h = local.hour
    part = "রাত" if h < 4 or h >= 20 else "ভোর" if h < 6 else "সকাল" if h < 12 else "দুপুর" if h < 15 else "বিকাল" if h < 18 else "সন্ধ্যা"
    return f"{part} {h % 12 or 12}:{local.minute:02d}"


def _when(dt: datetime | None) -> str:
    if not dt:
        return ""
    local = (dt if dt.tzinfo else dt.replace(tzinfo=UTC)).astimezone(brain.now_dhaka().tzinfo or UTC)
    if local.hour == 0 and local.minute == 0:
        return local.strftime("%d/%m")  # #36: a date-only task never shows "00:00"
    return f"{local:%d/%m} {bn_clock(local)}"


def _day_window(day: str, now: datetime) -> tuple[datetime | None, datetime | None, str]:
    """(start, end, Bangla label) of a Dhaka day named by the owner; (None, None, '') = no day filter."""
    d = re.sub(r"\s+", "", (day or "").lower())
    if not d:
        return None, None, ""
    local = now.astimezone(brain.DHAKA)
    # #33: only a real day word sets a day — the AI's "search words" (e.g. "bolse") once became "গতকাল"
    if d in ("আজ", "আজকে", "আইজ", "today", "aj", "ajke"):
        back = 0
    elif d in ("পরশু", "porshu"):
        back = 2
    elif _YESTERDAY.fullmatch(d) or d in ("গতকাল", "গতকাল"):
        back = 1
    else:
        return None, None, ""
    start = (local - timedelta(days=back)).replace(hour=0, minute=0, second=0, microsecond=0)
    return start.astimezone(timezone.utc), (start + timedelta(days=1)).astimezone(timezone.utc), {0: "আজ", 1: "গতকাল", 2: "পরশু"}[back]


async def _search_person(db: AsyncSession, contacts: list[WaContact], who: str, day: str = "") -> dict[str, Any]:
    """What this person wrote (on that day, when the owner named one). Restoration phase 5 (owner wish চ-৯): family and
    private chats are included — these are the owner's own messages, decrypted on this server and shown only to him;
    nothing goes to an AI. Every channel the person is linked on is searched (SMS, WhatsApp, calls, voice text)."""
    ids = {c.id for c in contacts}
    for c in contacts:
        try:
            ids.update(await identity.person_contact_ids(db, c))
        except Exception:  # noqa: BLE001
            pass
    start, end, label = _day_window(day, flow.utcnow())
    q = select(WaMessage).where(WaMessage.contact_id.in_(list(ids)), WaMessage.direction == "in", WaMessage.status != "imported")
    if start is not None:
        q = q.where(WaMessage.created_at >= start, WaMessage.created_at < end)
    rows = (await db.execute(q.order_by(WaMessage.created_at.desc()).limit(10))).scalars().all()
    items = [{"title": _clip(privacy.unseal(m.transcript or m.body), 160),
              "subtitle": " · ".join(p for p in (_when(m.created_at), CHANNEL_BN.get(m.channel or "", ""), "ভয়েস" if m.kind == "audio" else "") if p),
              "contact_id": str(m.contact_id)} for m in rows]
    when = f"{label} " if label else ""
    if not items:
        return _reply("search", f"{who} {when}কোনো বার্তা পাঠাননি" if label else f"{who}-এর কোনো বার্তা পাইনি")
    gist = "; ".join(_clip(privacy.unseal(m.transcript or m.body), 70) for m in rows[:3])
    return _reply("search", f"{who} {when}{len(items)}টি বার্তা পাঠিয়েছেন। মূল কথা: {gist}", items)


async def _overview_intents(db: AsyncSession, intent: str, p: dict[str, Any], now: datetime) -> dict[str, Any]:
    if intent == "search":  # search non-private messages, voice transcripts, imported history, memory facts, notes and open tasks
        q = p["msg"][:60]
        qlow = q.casefold()
        rows = (await db.execute(
            select(WaMessage, WaContact).join(WaContact, WaContact.id == WaMessage.contact_id)
            .where(or_(WaMessage.body.ilike(f"%{q}%"), WaMessage.transcript.ilike(f"%{q}%")))
            .order_by(WaMessage.created_at.desc()).limit(40)
        )).all()
        items: list[dict[str, str]] = []
        for m, c in [x for x in rows if not privacy.is_private(x[1])][:6]:
            in_body = bool(m.body and qlow in m.body.casefold())
            in_tr = bool(m.transcript and qlow in m.transcript.casefold())
            matched_tr = in_tr and not in_body
            snippet = m.transcript if matched_tr else (m.body or m.transcript or "")
            tag = " · ভয়েস" if matched_tr else (" · ইমপোর্ট" if m.status == "imported" else "")
            items.append({"title": _clip(snippet), "subtitle": f"{_label(c)} · {_when(m.created_at)}{tag}", "contact_id": str(c.id)})
        prof_rows = (await db.execute(
            select(WaContact).where(WaContact.profile.is_not(None))
            .order_by(WaContact.last_message_at.desc().nullslast()).limit(300)
        )).scalars().all()
        fact_hits = 0
        for c in prof_rows:
            if privacy.is_private(c):
                continue
            for f in memory.view(c.profile, privacy.unseal):
                if f["status"] == "active" and qlow in f["text"].casefold():
                    items.append({"title": _clip(f["text"]), "subtitle": f"স্মৃতি · {_label(c)}", "contact_id": str(c.id)})
                    fact_hits += 1
                    if fact_hits >= 3:
                        break
            if fact_hits >= 3:
                break
        note_rows = (await db.execute(
            select(WaNote, WaContact).join(WaContact, WaContact.id == WaNote.contact_id)
            .where(WaNote.is_active == True, WaNote.text.ilike(f"%{q}%"))  # noqa: E712
            .order_by(WaNote.created_at.desc()).limit(20)
        )).all()
        for n, c in [x for x in note_rows if not privacy.is_private(x[1])][:2]:
            items.append({"title": _clip(n.text), "subtitle": f"নোট · {_label(c)}", "contact_id": str(c.id)})
        task_rows = (await db.execute(
            select(WaTask, WaContact).outerjoin(WaContact, WaContact.id == WaTask.contact_id)
            .where(WaTask.is_done == False, WaTask.source != "abandoned", WaTask.title.ilike(f"%{q}%"))  # noqa: E712
            .order_by(WaTask.created_at.desc()).limit(20)
        )).all()
        task_hits = 0
        for t, c in task_rows:
            if c is not None and privacy.is_private(c):
                continue
            item: dict[str, str] = {"title": _clip(t.title), "subtitle": "কাজ" + (f" · সময় {_when(t.due_at)}" if t.due_at else "")}
            if c is not None:
                item["contact_id"] = str(c.id)
            items.append(item)
            task_hits += 1
            if task_hits >= 2:
                break
        items = items[:12]
        return _reply("search", f"“{q}” নিয়ে {len(items)}টি তথ্য/বার্তা পাওয়া গেছে (ব্যক্তিগত/পরিবারের চ্যাট ধরা হয় না)" if items else f"“{q}” লেখা কোনো তথ্য বা বার্তা পাইনি", items)
    if intent == "alerts":
        held = await alerts_mod.held_alerts(db)
        # The SAME rule as the Home "জরুরি" count (overview): unread, not done, not spam, not blocked,
        # priority 1/2/4 — the voice answer and the app can never give two different numbers.
        cond = (WaContact.unread > 0, WaContact.state != "done", WaContact.category.is_distinct_from("spam"),
                WaContact.priority.in_((1, 2, 4)), WaContact.is_blocked == False)  # noqa: E712
        total = (await db.execute(select(func.count()).select_from(WaContact).where(*cond))).scalar_one()
        urgent = (await db.execute(select(WaContact).where(*cond)
                                   .order_by(WaContact.last_inbound_at.desc().nullslast()).limit(8))).scalars().all()
        items = [{"title": _label(c), "subtitle": f"জরুরি, {c.unread}টি অপঠিত", "contact_id": str(c.id)} for c in urgent]
        items += [{"title": h.get("who", ""), "subtitle": f"আটকে ছিল: {h.get('why', '')}"} for h in held[-5:]]
        # Only the parts that exist — never "০টি জানান আটকে ছিল".
        parts = ([f"{total} জন জরুরি অপেক্ষায়"] if total else []) + ([f"{len(held)}টি জানান আটকে ছিল"] if held else [])
        return _reply("alerts", ", ".join(parts) if parts else "এখন কোনো জরুরি বিষয় নেই", items)
    if intent == "drafts":
        rows = (await db.execute(select(WaMessage, WaContact).join(WaContact, WaContact.id == WaMessage.contact_id)
                                 .where(WaMessage.direction == "out", WaMessage.status == "draft").order_by(WaMessage.created_at.desc()).limit(10))).all()
        items = [{"title": _label(c), "subtitle": _clip(privacy.unseal(m.body), 80), "contact_id": str(c.id)} for m, c in rows]
        return _reply("drafts", f"{len(items)}টি খসড়া আপনার অনুমোদনের অপেক্ষায়" if items else "অনুমোদনের অপেক্ষায় কোনো খসড়া নেই", items)
    if intent == "history":
        rows = (await db.execute(select(WaMessage, WaContact).join(WaContact, WaContact.id == WaMessage.contact_id)
                                 .where(WaMessage.direction == "out").order_by(WaMessage.created_at.desc()).limit(10))).all()
        names = {"sent": "পাঠানো হয়েছে", "draft": "খসড়া", "failed": "যায়নি", "sending": "ফোনকে দেওয়া হয়েছে, নিশ্চিত নয়", "queued": "অপেক্ষায়", "cancelled": "বাতিল"}
        by = {"owner": "আপনার নির্দেশে", "manual": "আপনি নিজে", "assistant": "সহকারী"}
        items = [{"title": _label(c), "subtitle": f"{names.get(m.status, m.status)} · {by.get(m.reason or '', 'সহকারী')} · {_when(m.created_at)}" + (f" · {m.error}" if m.status == "failed" and m.error else ""),
                  "contact_id": str(c.id)} for m, c in rows]
        return _reply("history", f"শেষ {len(items)}টি বার্তার অবস্থা" if items else "এখনো কোনো বার্তা পাঠানো হয়নি", items)
    cfg = await wcfg.load_config(db, scope="app")
    if intent == "bulk_clean_spam":
        from app.api.v1.routes.wa_assistant import clear_spam
        res = await clear_spam(db=db, admin_id="00000000-0000-0000-0000-000000000000")
        return _reply("bulk_clean_spam", res.message or "স্প্যাম মুছে ফেলা হয়েছে")
    if intent == "bulk_organize":
        from app.api.v1.routes.wa_assistant import BulkInboxIn, bulk_inbox_action
        res = await bulk_inbox_action(BulkInboxIn(action="auto_organize"), db=db, admin_id="00000000-0000-0000-0000-000000000000")
        return _reply("bulk_organize", res.message or "সব বার্তা সাজানো হয়েছে")
    if intent == "bulk_approve_drafts":
        from app.api.v1.routes.wa_assistant import BulkInboxIn, bulk_inbox_action
        res = await bulk_inbox_action(BulkInboxIn(action="approve_all_drafts"), db=db, admin_id="00000000-0000-0000-0000-000000000000")
        return _reply("bulk_approve_drafts", res.message or "খসড়া পাঠানো হয়েছে")
    if intent == "smart_tasks":
        from app.api.v1.routes.wa_assistant import smart_organize_tasks
        res = await smart_organize_tasks(db=db, _a="f0")
        return _reply("smart_tasks", res.message or "কাজ সাজানো হয়েছে")
    if intent == "send_report_wa":
        rep = await alerts_mod.send_owner_report(db, cfg)
        return _reply("send_report_wa", f"{rep.get('note_bn') or 'রিপোর্ট পাঠানো হয়েছে।'}\n{rep['text']}")
    if intent == "switch_role":
        q_role = (p.get("msg") or "").strip().lower()
        roles = cfg.get("custom_roles") or []
        hit = next((r for r in roles if isinstance(r, dict) and (q_role in str(r.get("name", "")).lower() or q_role in str(r.get("id", "")).lower())), None)
        if not hit:
            avail = ", ".join(str(r.get("name", "")) for r in roles if isinstance(r, dict))
            return _reply("switch_role", f"এই নামের ভূমিকা পাইনি। আছে: {avail}")
        ids = wcfg.active_role_ids(cfg)
        if hit["id"] not in ids:
            ids = [*ids, hit["id"]]
        await wcfg.save_config_all(db, {"active_roles": ids})  # F-03: the role applies to WhatsApp Business too
        names = " + ".join(str(r.get("name") or r["id"]) for r in wcfg.active_role_objs({**cfg, "active_roles": ids}))
        return _reply("switch_role", f"ভূমিকা চালু হয়েছে: {hit['name']}। এখন চালু আছে: {names} (আগেরগুলোও চালু থাকল)")
    if intent == "toggle_auto":
        on = p.get("msg") == "on"
        # F-11: the same meaning as the app button and Telegram. "On" lifts the emergency stop (so "চালু হয়েছে ✓"
        # is true); "off" means drafts only, and an assistant that was fully stopped stays stopped.
        st = wcfg.automation_state(await wcfg.load_config(db, force=True, scope="app"))
        await wcfg.set_automation(db, "running" if on else ("stopped" if st == "stopped" else "drafts"))
        return _reply("toggle_auto", "নিজে উত্তর চালু করা হয়েছে ✓" if on else "নিজে উত্তর বন্ধ করা হয়েছে (এখন শুধু খসড়া হবে)")
    if intent == "sync_catalog":
        from app.assistant import abo_store_sync
        res = await abo_store_sync.sync_abo_store(db)
        counts = res.get("counts") or {}
        if res.get("ok"):
            return _reply("sync_catalog", f"দোকানের পণ্যের তালিকার জমানো তথ্য হালনাগাদ হয়েছে ✓ (পণ্য {counts.get('products', 0)}টি, সেবা {counts.get('services', 0)}টি, কম্বো {counts.get('combos', 0)}টি)")
        return _reply("sync_catalog", f"সংযোগ হয়নি ({res.get('last_error') or 'ত্রুটি'}) — আগের জমানো তথ্য অক্ষত আছে")
    if intent == "rules":
        lim, rem = cfg.get("limits") or {}, cfg.get("reminders") or {}
        items = [
            {"title": "সহকারী", "subtitle": ("চালু" if wcfg.is_active(cfg) else ("জরুরি বন্ধ" if (cfg.get("master_plan") or {}).get("emergency_stop") else "বন্ধ")) + " · উত্তরের ধরন: " + ("নিজে নিজে" if cfg.get("mode") == "auto" else "খসড়া")},
            {"title": "জরুরি জানান", "subtitle": f"দিনে সর্বোচ্চ {lim.get('urgent_per_day', 5)}টি; নীরব সময় {lim.get('quiet_from', '23:00')}–{lim.get('quiet_to', '07:00')}"},
            {"title": "উত্তর বাকি মনে করিয়ে দেওয়া", "subtitle": (f"{rem.get('unanswered_min')} মিনিট পর" if rem.get("unanswered_min") else "বন্ধ")},
            {"title": "বার্তা জমানো", "subtitle": f"{(cfg.get('grouping') or {}).get('window_min', 5)} মিনিট"},
        ]
        return _reply("rules", "বর্তমান নিয়ম (বদলাতে নিয়মের পাতায় যান)", items)
    waiting = (await db.execute(select(WaContact.id).where(WaContact.unread > 0, WaContact.state != "done"))).all()
    st = brain.current_status(cfg)
    bits = [f"সহকারী {'চালু' if wcfg.is_active(cfg) else ('জরুরি বন্ধ' if (cfg.get('master_plan') or {}).get('emergency_stop') else 'বন্ধ')}", f"এখনকার অবস্থা: {(st.get('label') or st.get('key') or '') if isinstance(st, dict) else st}", f"{len(waiting)} জন অপেক্ষায়"]
    return _reply("system", " · ".join(str(b) for b in bits))
