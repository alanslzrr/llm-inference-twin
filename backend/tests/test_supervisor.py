import socket

import pytest
import stack


def test_occupied_port_is_rejected_without_touching_listener(monkeypatch):
    with socket.socket() as server:
        server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        server.bind(("127.0.0.1", 0))
        server.listen()
        port = server.getsockname()[1]
        monkeypatch.setattr(stack, "PORTS", (port,))
        with pytest.raises(RuntimeError, match="occupied"):
            stack.require_ports_free()
        with socket.create_connection(("127.0.0.1", port), timeout=1):
            connection, _ = server.accept()
            connection.close()
    stack.require_ports_free()
