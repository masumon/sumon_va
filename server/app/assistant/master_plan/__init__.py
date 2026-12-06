"""Master Plan (2026-12-04) implementation package.

Everything the owner's MASTER_PLAN_AGENT.md asks for that did not already
live in the older modules (wa_brain / ai_hub / wa_flow / privacy ...) is
implemented here, in small pure modules that the existing pipeline calls.
Nothing in this package changes behaviour unless its switch is on
(see switches.py); paid / external pieces (live calls, Soniox, Sarvam,
Mission Control, UI agent) ship ready-to-use but OFF by default.

Status of every plan section: docs/MASTER_PLAN_IMPLEMENTATION.md
"""
