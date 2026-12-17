#!/usr/bin/env python3
"""Send transport commands to the macOS system Now Playing session (NetEase etc.)."""
import ctypes
import ctypes.util
import json
import sys

COMMANDS = {"play": 0, "pause": 1, "toggle": 2, "next": 4, "previous": 5}


def main():
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if command not in COMMANDS:
        print(json.dumps({"ok": False, "error": "unsupported media command"}))
        return
    framework = "/System/Library/PrivateFrameworks/MediaRemote.framework/MediaRemote"
    try:
        lib = ctypes.CDLL(framework)
        fn = lib.MRMediaRemoteSendCommand
        fn.argtypes = [ctypes.c_uint32, ctypes.c_void_p]
        fn.restype = ctypes.c_bool
        ok = bool(fn(COMMANDS[command], None))
        print(json.dumps({"ok": ok, "command": command}))
    except Exception as exc:
        print(json.dumps({"ok": False, "command": command, "error": f"{type(exc).__name__}: {exc}"}))


if __name__ == "__main__":
    main()
