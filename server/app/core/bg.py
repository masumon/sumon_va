"""Safe fire-and-forget background tasks.

`asyncio.create_task(...)` on its own keeps only a weak reference to the task: if nothing else
holds it, the garbage collector may drop it before it finishes. For a delayed auto-reply send
that means the reply silently never goes out. `spawn()` keeps a strong reference until the task
is done and logs any error it raised, so a background failure is never invisible.
"""
from __future__ import annotations

import asyncio
import logging
from collections.abc import Coroutine
from typing import Any

logger = logging.getLogger(__name__)

_RUNNING: set[asyncio.Task[Any]] = set()


def _done(task: asyncio.Task[Any]) -> None:
    _RUNNING.discard(task)
    if task.cancelled():
        return
    exc = task.exception()
    if exc is not None:
        logger.warning("background task %s failed: %s", task.get_name(), type(exc).__name__)


def spawn(coro: Coroutine[Any, Any, Any], *, name: str | None = None) -> asyncio.Task[Any]:
    """Start `coro` in the background and keep it alive until it finishes."""
    task = asyncio.create_task(coro, name=name)
    _RUNNING.add(task)
    task.add_done_callback(_done)
    return task


def running_count() -> int:
    """How many spawned tasks are still running (for tests and health checks)."""
    return len(_RUNNING)
