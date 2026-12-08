"""Safe brain simulation (no real people, no network, no DB writes). Run: cd server; python scripts/sim_brain_demo.py"""
import asyncio, copy, os, sys
os.environ.setdefault("SECRET_KEY", "sim-only-not-a-secret-0123456789abcdef")
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://sim:sim@127.0.0.1:1/sim")
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from app.assistant import wa_brain as brain  # noqa: E402
from app.assistant import wa_config as wc  # noqa: E402

now = datetime.now(timezone.utc)
CFG = copy.deepcopy(wc.DEFAULT_CONFIG)
CFG["enabled"] = True
CFG["mode"] = "auto"
CFG["ai"] = {**CFG.get("ai", {}), "enabled": False, "voice": False}


def person(name, **kw):
    base = dict(name=name, is_family=False, is_vip=False, tags=None, lang=None, channel="whatsapp", mode="inherit",
                state="assistant", hold_until=None, is_blocked=False, category=None, priority=5, relation=None, id="x")
    base.update(kw)
    return SimpleNamespace(**base)


CASES = [
    ("পরিবার-জরুরি", person("আম্মা", is_family=True, category="family"), "আব্বার অবস্থা খারাপ, হাসপাতালে নিচ্ছি", "text", None),
    ("বন্ধু-সালাম", person("বন্ধু", category="social"), "আসসালামু আলাইকুম ভাই কেমন আছেন", "text", None),
    ("গ্রাহক-দাম", person("গ্রাহক", category="business"), "ভাই ওয়েবসাইট বানাতে কত টাকা লাগবে?", "text", None),
    ("অপরিচিত", person("", category=None), "hello", "text", None),
    ("সিলেটি-ভয়েস", person("কাকা"), "", "audio", "আইজ আমি আইতাম না, কাইল দেখা অইবো"),
    ("শুদ্ধ-বাংলা-ভয়েস", person("কাকা"), "", "audio", "আজ আমি আসব না, আগামীকাল দেখা হবে"),
    ("ছবি", person("গ্রাহক", category="business"), "", "image", None),
    ("ভিডিও", person("গ্রাহক", category="business"), "", "video", None),
    ("টাকা-বিকাশ", person("কেউ"), "বিকাশে ৫০০ টাকা পাঠিয়েছি, TrxID 9AB12CD", "text", None),
    ("OTP", person("কেউ", channel="sms"), "আপনার OTP কোড 482913, কাউকে বলবেন না", "text", None),
    ("ফিশিং-লিংক", person("কেউ", channel="sms"), "আপনার একাউন্ট বন্ধ হবে, এখনই http://bit.ly/x চাপুন", "text", None),
    ("গ্রুপ", person("গ্রুপ", category="group"), "সবাই মিটিংয়ে আসবেন", "text", None),
    ("মিসকল-ফলো", person("রহিম"), "আপনি কল ধরলেন না কেন?", "text", None),
    ("ইমেইল", person("অফিস", channel="email", category="business"), "আপনার কোটেশন কবে পাঠাবেন?", "text", None),
]


async def main():
    rows = []
    for label, c, text, kind, tr in CASES:
        try:
            d = await brain.decide(None, CFG, c, text, kind, tr, [], [], now)
            gate = brain.confidence_gate(d, text or (tr or ""), CFG)
            rows.append((label, getattr(d, "action", "?"), getattr(d, "reason", "?"), getattr(d, "lang", "?"),
                         getattr(d, "priority", "?"), bool(getattr(d, "reply", None) or getattr(d, "text", None)),
                         gate.get("action") or gate.get("mode") or gate))
        except Exception as e:  # noqa: BLE001
            rows.append((label, "ERROR", type(e).__name__ + ": " + str(e)[:80], "", "", "", ""))
    print("| কেস | action | reason | lang | priority | উত্তর-আছে | গেট |")
    for r in rows:
        print("| " + " | ".join(str(x) for x in r) + " |")


asyncio.run(main())
