"""Own the application stack for the explicit native experiment integration test.

Stop any previous owned stack first. This harness never kills an existing listener.
The local restart marker is used by web/tests/experiments.native.ts, not an API.
"""

import signal
import subprocess
import sys
import time

from common import ROOT
from stack import stop

sys.path.insert(0, str(ROOT / "backend"))
from twin.experiment_coordinator import acquire  # noqa: E402


def main():
    base = ROOT / ".local/evidence/cp06"
    base.mkdir(parents=True, exist_ok=True)
    child = None
    marker = base / "restart-stack"
    with acquire(base / "validation-stack.lock"), (base / "stack.log").open("a") as log:
        marker.unlink(missing_ok=True)
        (base / "restart-complete").unlink(missing_ok=True)

        def start():
            process = subprocess.Popen(
                [sys.executable, str(ROOT / "scripts/stack.py")],
                cwd=ROOT,
                stdout=log,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
            (base / "stack-pid").write_text(str(process.pid))
            return process

        try:
            child = start()
            while True:
                if marker.exists():
                    marker.unlink()
                    stop(child)
                    child = start()
                    (base / "restart-complete").write_text(str(child.pid))
                if child.poll() is not None:
                    raise RuntimeError("Owned stack exited; inspect .local/evidence/cp06/stack.log")
                time.sleep(0.2)
        finally:
            if child is not None:
                stop(child)


if __name__ == "__main__":

    def terminate(signum, frame):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, terminate)
    try:
        main()
    except KeyboardInterrupt:
        pass
