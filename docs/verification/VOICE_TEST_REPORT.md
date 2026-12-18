# VOICE_TEST_REPORT — SUMONIX AI

**Date:** 2026-12-19  
**Device:** Vivo `V2317` (`10EDAX04RL0002X`, Android 15)

## Verified Configuration & Code Improvements
- **Microphone Permission:** `android.permission.RECORD_AUDIO: granted=true` verified via `adb shell dumpsys package`.
- **In-App Voice Architecture:** `VoiceConversationModal` (`src/va/VoiceConversation.tsx`) uses native `startLiveListen` (no external Google Speech Services popup) and inline live dictation (`src/va/VoiceDictateBar.tsx`, `src/va/useLiveDictation.ts`).
- **Latency Optimizations Implemented & Bundled in APK:**
  - Server Edge-TTS wait cap reduced from `6000 ms` → `3200 ms` (with 3-minute cooldown and instant native TTS fallback).
  - `compactSpokenLead(raw, 280)` in `src/va/voiceSession.ts` trims long multi-bullet replies cleanly at a sentence boundary so voice synthesis starts faster while full details remain visible on screen.
  - Post-speech turn re-open delay tightened from `350 ms` → `180 ms`.
- **Live Acoustic Test Status:** Automated unit tests (`voiceSession.test.ts`) pass (`195/195` Jest total) and APK installed cleanly with `RECORD_AUDIO` granted. Live spoken Sylheti acoustic latency measurement requires the owner speaking directly into the unlocked phone.
