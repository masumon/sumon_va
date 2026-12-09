"""Voice-send safety: voice:true only for true voice notes, streamed/capped
media download, mono Opus TTS within 512 KB, retryable classification kept."""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest

from app.assistant import wa_send, wa_voice_tts

CREDS = {"token": "t", "phone_number_id": "123"}


class _Resp:
    def __init__(self, status_code=200, body=None, headers=None):
        self.status_code = status_code
        self._body = body or {}
        self.headers = headers or {}

    def json(self):
        return self._body


def _install_client(monkeypatch, client_cls):
    monkeypatch.setattr(wa_send.httpx, "AsyncClient", client_cls)


# ── send_audio voice flag ────────────────────────────────────────────────────

def _send_client(captured, resp=None, post_exc=None):
    class FakeClient:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def post(self, url, json=None, headers=None):
            captured["url"] = url
            captured["payload"] = json
            if post_exc is not None:
                raise post_exc
            return resp or _Resp(200, {"messages": [{"id": "wamid.1"}]})

    return FakeClient


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "kwargs,expect_voice",
    [({}, False), ({"voice": False}, False), ({"voice": True}, True)],
)
async def test_send_audio_voice_flag_only_when_true_voice_note(monkeypatch, kwargs, expect_voice):
    captured: dict = {}
    _install_client(monkeypatch, _send_client(captured))
    msg_id = await wa_send.send_audio(CREDS, "+8801700000001", "media-1", **kwargs)
    assert msg_id == "wamid.1"
    audio = captured["payload"]["audio"]
    assert audio["id"] == "media-1"
    if expect_voice:
        assert audio["voice"] is True
    else:
        # Default/False omits the flag entirely — exact legacy payload.
        assert "voice" not in audio


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "status,code,retryable",
    [
        (400, 131056, True),   # pair rate limit — transient
        (429, 130429, True),   # throughput limit — transient
        (500, 131000, True),   # Meta server error — transient
        (400, 131047, False),  # 24h window closed — permanent
        (401, 190, False),     # token expired — permanent
        (400, 131026, False),  # recipient unreachable — permanent
    ],
)
async def test_send_audio_retryable_classification_preserved(monkeypatch, status, code, retryable):
    captured: dict = {}
    resp = _Resp(status, {"error": {"code": code, "message": "x"}})
    _install_client(monkeypatch, _send_client(captured, resp=resp))
    with pytest.raises(wa_send.SendError) as ei:
        await wa_send.send_audio(CREDS, "+8801700000001", "media-1", voice=True)
    assert ei.value.code == code
    assert ei.value.retryable is retryable


@pytest.mark.asyncio
async def test_send_audio_network_error_is_retryable(monkeypatch):
    captured: dict = {}
    _install_client(monkeypatch, _send_client(captured, post_exc=httpx.ConnectError("boom")))
    with pytest.raises(wa_send.SendError) as ei:
        await wa_send.send_audio(CREDS, "+8801700000001", "media-1")
    assert ei.value.retryable is True


# ── fetch_media streaming + cap ──────────────────────────────────────────────

class _StreamResp:
    def __init__(self, status_code=200, chunks=(), headers=None, consumed=None):
        self.status_code = status_code
        self._chunks = list(chunks)
        self.headers = headers or {}
        self._consumed = consumed

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    async def aiter_bytes(self, chunk_size=None):
        for chunk in self._chunks:
            if self._consumed is not None:
                self._consumed.append(chunk)
            yield chunk


def _fetch_client(meta_resp, stream_resp=None, state=None, get_exc=None):
    class FakeClient:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def get(self, url, headers=None):
            if get_exc is not None:
                raise get_exc
            return meta_resp

        def stream(self, method, url, headers=None):
            if state is not None:
                state["stream_calls"] = state.get("stream_calls", 0) + 1
                state["stream_url"] = url
            return stream_resp

    return FakeClient


def _meta(**over):
    body = {"url": "https://example.invalid/media", "mime_type": "audio/ogg; codecs=opus", "file_size": 11}
    body.update(over)
    return _Resp(200, body)


@pytest.mark.asyncio
async def test_fetch_media_streams_and_joins_chunks(monkeypatch):
    stream = _StreamResp(chunks=[b"hello ", b"", b"world"], headers={"content-length": "11"})
    _install_client(monkeypatch, _fetch_client(_meta(), stream))
    mime, data = await wa_send.fetch_media(CREDS, "mid-1")
    assert mime == "audio/ogg"
    assert data == b"hello world"


@pytest.mark.asyncio
async def test_fetch_media_declared_oversize_never_streams(monkeypatch):
    state: dict = {}
    _install_client(monkeypatch, _fetch_client(_meta(file_size=wa_send.MAX_MEDIA + 1), _StreamResp(), state))
    with pytest.raises(wa_send.SendError) as ei:
        await wa_send.fetch_media(CREDS, "mid-1")
    assert str(ei.value) == "ফাইল অনেক বড়"
    assert ei.value.retryable is False
    assert state.get("stream_calls", 0) == 0


@pytest.mark.asyncio
async def test_fetch_media_content_length_oversize_aborts_before_body(monkeypatch):
    consumed: list = []
    stream = _StreamResp(
        chunks=[b"x" * 10], headers={"content-length": str(wa_send.MAX_MEDIA + 1)}, consumed=consumed
    )
    _install_client(monkeypatch, _fetch_client(_meta(file_size=0), stream))
    with pytest.raises(wa_send.SendError) as ei:
        await wa_send.fetch_media(CREDS, "mid-1")
    assert str(ei.value) == "ফাইল অনেক বড়"
    assert consumed == []


@pytest.mark.asyncio
async def test_fetch_media_streaming_cap_aborts_mid_download(monkeypatch):
    monkeypatch.setattr(wa_send, "MAX_MEDIA", 10)
    consumed: list = []
    stream = _StreamResp(chunks=[b"123456", b"789012", b"never-read"], consumed=consumed)
    _install_client(monkeypatch, _fetch_client(_meta(file_size=0), stream))
    with pytest.raises(wa_send.SendError) as ei:
        await wa_send.fetch_media(CREDS, "mid-1")
    assert str(ei.value) == "ফাইল অনেক বড়"
    # Third chunk was never pulled — the download aborted at the cap.
    assert consumed == [b"123456", b"789012"]


@pytest.mark.asyncio
@pytest.mark.parametrize("status,retryable", [(404, False), (401, False), (429, True), (503, True)])
async def test_fetch_media_error_retryable_classification(monkeypatch, status, retryable):
    _install_client(monkeypatch, _fetch_client(_Resp(status, {"error": {"message": "raw english"}})))
    with pytest.raises(wa_send.SendError) as ei:
        await wa_send.fetch_media(CREDS, "mid-1")
    assert ei.value.retryable is retryable
    assert "raw english" not in str(ei.value)


@pytest.mark.asyncio
async def test_fetch_media_network_error_is_retryable(monkeypatch):
    _install_client(monkeypatch, _fetch_client(None, get_exc=httpx.ConnectError("boom")))
    with pytest.raises(wa_send.SendError) as ei:
        await wa_send.fetch_media(CREDS, "mid-1")
    assert ei.value.retryable is True


@pytest.mark.asyncio
async def test_fetch_media_missing_url_is_send_error_not_crash(monkeypatch):
    _install_client(monkeypatch, _fetch_client(_Resp(200, {"mime_type": "audio/ogg"})))
    with pytest.raises(wa_send.SendError):
        await wa_send.fetch_media(CREDS, "mid-1")


# ── TTS mono Opus + 512 KB cap ───────────────────────────────────────────────

def test_opus_ffmpeg_args_are_mono():
    args = wa_voice_tts._opus_ffmpeg_args(Path("in.mp3"), Path("out.ogg"), 32)
    assert args[args.index("-ac") + 1] == "1"
    assert args[args.index("-c:a") + 1] == "libopus"
    assert args[args.index("-b:a") + 1] == "32k"


def _fake_ffmpeg(monkeypatch, sizes_by_bitrate, calls):
    """Fake create_subprocess_exec: writes `sizes_by_bitrate[bitrate]` bytes to out path."""

    class FakeProc:
        returncode = 0

        async def wait(self):
            return 0

    async def fake_exec(*args, **kwargs):
        calls.append(list(args))
        bitrate = args[args.index("-b:a") + 1]
        Path(args[-1]).write_bytes(b"o" * sizes_by_bitrate[bitrate])
        return FakeProc()

    monkeypatch.setattr(wa_voice_tts.shutil, "which", lambda name: "/usr/bin/ffmpeg")
    monkeypatch.setattr(asyncio, "create_subprocess_exec", fake_exec)


@pytest.mark.asyncio
async def test_convert_opus_reencodes_lower_bitrate_to_fit_cap(monkeypatch):
    calls: list = []
    _fake_ffmpeg(monkeypatch, {"32k": wa_voice_tts.MAX_VOICE_BYTES + 1, "16k": 4096}, calls)
    data = await wa_voice_tts._convert_mp3_to_opus(b"m" * 1000)
    assert data is not None and len(data) == 4096
    assert [c[c.index("-b:a") + 1] for c in calls] == ["32k", "16k"]
    assert all(c[c.index("-ac") + 1] == "1" for c in calls)


@pytest.mark.asyncio
async def test_convert_opus_oversize_at_all_bitrates_returns_none(monkeypatch):
    calls: list = []
    big = wa_voice_tts.MAX_VOICE_BYTES + 1
    _fake_ffmpeg(monkeypatch, {"32k": big, "16k": big}, calls)
    assert await wa_voice_tts._convert_mp3_to_opus(b"m" * 1000) is None


def _install_edge_tts(monkeypatch, mp3: bytes):
    class FakeCommunicate:
        def __init__(self, text, voice, **kwargs):
            pass

        async def stream(self):
            yield {"type": "audio", "data": mp3}

    monkeypatch.setitem(sys.modules, "edge_tts", SimpleNamespace(Communicate=FakeCommunicate))


@pytest.mark.asyncio
async def test_synthesize_mp3_fallback_is_truthfully_labelled(monkeypatch):
    _install_edge_tts(monkeypatch, b"m" * 4096)
    monkeypatch.setattr(wa_voice_tts.shutil, "which", lambda name: None)  # no ffmpeg
    out = await wa_voice_tts.synthesize_bangla_voice("আসসালামু আলাইকুম")
    assert out is not None
    data, mime, filename = out
    assert (mime, filename) == ("audio/mpeg", "voice.mp3")  # never passed off as ogg voice note
    assert len(data) <= wa_voice_tts.MAX_VOICE_BYTES


@pytest.mark.asyncio
async def test_synthesize_oversize_without_ffmpeg_returns_none_for_text_fallback(monkeypatch):
    _install_edge_tts(monkeypatch, b"m" * (wa_voice_tts.MAX_VOICE_BYTES + 1))
    monkeypatch.setattr(wa_voice_tts.shutil, "which", lambda name: None)
    assert await wa_voice_tts.synthesize_bangla_voice("আসসালামু আলাইকুম") is None


@pytest.mark.asyncio
async def test_synthesize_ogg_voice_note_within_cap(monkeypatch):
    _install_edge_tts(monkeypatch, b"m" * 8192)
    calls: list = []
    _fake_ffmpeg(monkeypatch, {"32k": 4096, "16k": 2048}, calls)
    out = await wa_voice_tts.synthesize_bangla_voice("আসসালামু আলাইকুম")
    assert out is not None
    data, mime, filename = out
    assert (mime, filename) == ("audio/ogg", "voice.ogg")
    assert len(data) == 4096 <= wa_voice_tts.MAX_VOICE_BYTES


@pytest.mark.asyncio
async def test_synthesize_oversize_ogg_and_mp3_returns_none(monkeypatch):
    big = wa_voice_tts.MAX_VOICE_BYTES + 1
    _install_edge_tts(monkeypatch, b"m" * big)
    calls: list = []
    _fake_ffmpeg(monkeypatch, {"32k": big, "16k": big}, calls)
    assert await wa_voice_tts.synthesize_bangla_voice("আসসালামু আলাইকুম") is None
    assert len(calls) == 2  # both bitrates were tried before giving up
