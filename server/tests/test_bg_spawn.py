"""spawn() keeps background tasks alive until done and never hides their errors."""
import asyncio
import gc
import logging

from app.core import bg


def test_spawn_runs_to_completion_even_without_a_reference():
    hits: list[int] = []

    async def job():
        await asyncio.sleep(0.01)
        gc.collect()
        hits.append(1)

    async def main():
        bg.spawn(job(), name="t-job")  # no reference kept by the caller
        gc.collect()
        await asyncio.sleep(0.05)

    asyncio.run(main())
    assert hits == [1]
    assert bg.running_count() == 0


def test_spawn_logs_a_failure(caplog):
    async def boom():
        raise ValueError("x")

    async def main():
        bg.spawn(boom(), name="t-boom")
        await asyncio.sleep(0.01)

    with caplog.at_level(logging.WARNING, logger="app.core.bg"):
        asyncio.run(main())
    assert any("t-boom" in r.getMessage() and "ValueError" in r.getMessage() for r in caplog.records)
