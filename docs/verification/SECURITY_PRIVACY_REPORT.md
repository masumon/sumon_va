# SECURITY_PRIVACY_REPORT — SUMONIX AI

**Date:** 2026-12-19

## Verified Security & Privacy Controls
- **Personal vs. Business Separation (PR-07):**
  - `server/app/assistant/privacy.py`: Family & personal chats encrypted at rest (`enc1:`), excluded from automated AI replies, OTP/PIN codes masked (`••••••`), shorter retention window.
  - `server/app/assistant/knowledge_base.py`: `retrieve(..., audience="customer")` strictly filters to verified `domain == "abo"` entries — owner personal memory and SUMONIX AI app internals are never returned to customer contexts (verified by automated adversarial test in `test_product_vision_p0.py`).
- **Approval & Financial Safety (PR-06):**
  - Every approval endpoint is gated by `owner_or_device("wa.manage")`.
  - Idempotency keys prevent duplicate order/case creation and duplicate execution.
  - Refunds never trigger blind automated money transfers.
- **Device & Secret Hygiene:**
  - No API keys, tokens, or credentials were printed in logs or committed.
  - `সুমন VA` (`VaDevices.tsx`, `va_admin.py`, `tab="va"`) untouched.
  - Zero destructive ADB operations performed; user app data preserved on phone.
