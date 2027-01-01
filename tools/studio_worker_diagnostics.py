"""Bounded, optional diagnostics on Worker's inherited pipe."""

import errno
import json
import os
import signal
import stat
import subprocess
import time
from contextlib import contextmanager
from itertools import count


def _pipe():
    try:
        fd = int(os.environ.get("STUDIO_RENDER_DIAGNOSTICS_FD", ""))
        mode = os.fstat(fd).st_mode
        if fd >= 3 and (stat.S_ISFIFO(mode) or stat.S_ISSOCK(mode)):
            os.set_blocking(fd, False)
            return fd
    except (OSError, ValueError, OverflowError):
        pass
    return None


_fd = _pipe()
_index = count(1)
_dropped = 0
MAX_RECORD_BYTES = 2048


def enabled():
    return _fd is not None


def details_enabled():
    return enabled() and os.environ.get("STUDIO_RENDER_DIAGNOSTICS_DETAIL") == "1"


def milliseconds_since(start):
    return round((time.monotonic() - start) * 1000)


def _write(record):
    try:
        # The leading newline lets the reader discard a partial write and
        # synchronize on the next record even when the pipe is a socket.
        data = ("\n" + json.dumps(record, separators=(",", ":"), allow_nan=False) + "\n").encode("ascii")
        return len(data) <= MAX_RECORD_BYTES and os.write(_fd, data) == len(data)
    except (OSError, TypeError, ValueError, OverflowError):
        return False


def _send(record):
    global _dropped
    if _fd is None:
        return
    if _dropped and _write({"event": "render.telemetry.dropped", "attributes": {"dropped": _dropped}}):
        _dropped = 0
    if not _write(record):
        _dropped += 1


def error_fields(error):
    if isinstance(error, subprocess.TimeoutExpired):
        return {"code": "ETIMEDOUT", "process_outcome": "timed_out"}
    if isinstance(error, subprocess.CalledProcessError):
        if error.returncode < 0:
            try:
                return {"signal": signal.Signals(-error.returncode).name, "process_outcome": "signalled"}
            except ValueError:
                return {"process_outcome": "signalled"}
        return {"exit_code": error.returncode, "process_outcome": "exit_nonzero"}
    if isinstance(error, OSError):
        return {"code": errno.errorcode.get(error.errno), "process_outcome": "io_failed"}
    if error is not None:
        return {"process_outcome": "invalid_result"}
    return {}


def emit(event, *, attributes=None, duration_ms=None, error=None):
    _send({"event": event, "attributes": attributes, "duration_ms": duration_ms, "error": error_fields(error)})


class Stage:
    def __init__(self, attributes):
        self.attributes = attributes
        self.error = None

    def failed(self, reason, error=None):
        self.attributes["technical_reason"] = reason
        self.error = error


@contextmanager
def stage(started_event, completed_event, failed_event, **attributes):
    started = time.monotonic()
    state = Stage(attributes)
    if started_event:
        emit(started_event, attributes=attributes)
    try:
        yield state
    except (Exception, SystemExit) as error:
        emit(failed_event, attributes=state.attributes, duration_ms=milliseconds_since(started), error=state.error or error)
        raise
    else:
        emit(completed_event, attributes=state.attributes, duration_ms=milliseconds_since(started))


def observe(process, call, *args, inherit_diagnostics=False, **kwargs):
    if _fd is None:
        return call(*args, **kwargs)
    if inherit_diagnostics and os.name == "posix":
        kwargs["pass_fds"] = (_fd,)
    index = next(_index)
    started = time.monotonic()
    identity = {"process": process, "index": index, "emitter_pid": os.getpid()}
    _send({**identity, "phase": "started"})

    def exited(**fields):
        _send({**identity, "phase": "exited", "duration_ms": milliseconds_since(started), **fields})

    try:
        result = call(*args, **kwargs)
    except (Exception, SystemExit) as error:
        fields = error_fields(error)
        if isinstance(error, OSError):
            fields["process_outcome"] = "executable_missing" if error.errno == errno.ENOENT else "spawn_failed"
        exited(**fields)
        raise
    else:
        exited(exit_code=getattr(result, "returncode", 0), process_outcome="succeeded")
        return result
