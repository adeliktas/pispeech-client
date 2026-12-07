#!/usr/bin/env python3
"""Der Eingabe-Teil von textospeech: woher der Text kommt und wie er zerlegt wird.

Pinned wird, was im Alltag weh tut: Argument gegen Pipe, leerer Input als Fehler statt als
Ansage, langer Text in Stücken, die das Seiten-Fenster atmen kann, und ein fehlender Server
oder ein fehlendes Fenster als Meldung statt als Schweigen. Versand gegen einen Stub-Server,
damit dafür kein echtes Fenster klingeln muss.
"""
import contextlib
import importlib.machinery
import importlib.util
import io
import json
import os
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "bin", "textospeech")

# bin/textospeech hat keine Datei-Endung: den ausdrücklich als Quelltext laden
loader = importlib.machinery.SourceFileLoader("textospeech", SCRIPT)
textospeech = importlib.util.module_from_spec(importlib.util.spec_from_loader("textospeech", loader))
loader.exec_module(textospeech)   # der main-Aufruf unten gehört zu __main__, nicht zu uns

# --- woher der Text kommt ---------------------------------------------------------------
assert textospeech.read_input(["zwei", "Wörter"], io.StringIO("")) == "zwei Wörter"
assert textospeech.read_input([], io.StringIO("  aus der Pipe \n")) == "aus der Pipe"
for empty in ([], ["   "], [""], ["", "  "]):
    try:
        with contextlib.redirect_stderr(io.StringIO()):   # die Meldung selbst ist gepueft
            textospeech.read_input(empty, io.StringIO(""))
        raise AssertionError(f"leerer Input wurde durchgelassen: {empty}")
    except SystemExit as exit_request:
        assert exit_request.code == 2, (empty, exit_request.code)

# --- langer Text in Sätze zerlegt -------------------------------------------------------
assert textospeech.chunks("Kurzer Satz.") == ["Kurzer Satz."], "kurzer Text wurde zerlegt"
LONG = "Erster Satz, der lang genug ist um zu zaehlen. " * 30
PIECES = textospeech.chunks(LONG)
assert len(PIECES) > 3, f"langer Text blieb ein Stück: {len(PIECES)} Stücke"
assert all(len(piece) <= textospeech.ITEM_CHARS for piece in PIECES), [len(p) for p in PIECES]
assert " ".join(PIECES).split() == LONG.split(), "beim Zerlegen ging Text verloren"
# ein einzelner Satz ohne Satzzeichen bleibt ein Stück: der Server teilt ihn erst für piper
endless = "wort " * 200
assert textospeech.chunks(endless) == [endless.strip()], "ein Satz ohne Ende wurde zerrissen"

# --- Versand: ein Stück pro Satz, Kennung und Zugangsdaten kommen an --------------------
SEEN, MODE = [], {"status": 200, "body": '{"ok": true, "state": "spoken"}'}


class Stub(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))["text"]
        SEEN.append((body, self.headers.get("Authorization", ""), self.path))
        self.send_response(MODE["status"])
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(MODE["body"].encode())

    def log_message(self, *args):   # der Stub ist hier, um gehört zu werden, nicht zu reden
        pass


server = ThreadingHTTPServer(("127.0.0.1", 0), Stub)
threading.Thread(target=server.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{server.server_address[1]}"


# --auth ist eine Datei, nicht das Passwort selbst: auf der Kommandozeile staende Zugangsdaten
# wuerde jeder in der Prozessliste lesen
AUTHFILE = os.path.join(tempfile.mkdtemp(), "api-auth")
with open(AUTHFILE, "w") as handle:
    handle.write("wer:geheim\n")


def run(args, piped=""):
    """Der Befehl, wie er in der Shell steht: Argumente, Pipe, Exit-Code, Meldung."""
    process = subprocess.run([sys.executable, SCRIPT, "--server", URL, "--auth", AUTHFILE, *args],
                             input=piped, capture_output=True, text=True, timeout=30)
    return process.returncode, process.stdout.strip(), process.stderr.strip()


SEEN.clear()
code, out, err = run(["--session", "fenster-7", "Klingel: wer steht draussen?"])
assert code == 0, (code, err)
assert [text for text, _, _ in SEEN] == ["Klingel: wer steht draussen?"], SEEN
assert SEEN[0][2] == "/say?session=fenster-7", f"die Fensternennung kam nicht an: {SEEN[0][2]}"
assert SEEN[0][1].startswith("Basic "), "die Zugangsdatei wurde nicht gelesen"

SEEN.clear()
code, out, err = run([], piped=LONG)
assert code == 0, (code, err)
assert [text for text, _, _ in SEEN] == PIECES, "die Pipe kam nicht in denselben Stücken an"
assert SEEN[0][2] == "/say", f"ohne --session darf keine Kennung stehen: {SEEN[0][2]}"

MODE["status"] = 409                      # kein offenes Fenster: gesagt, nicht verschluckt
code, out, err = run(["horch mal wer da hoert"])
assert code == 1, (code, err)
assert "kein Voice-Tab offen" in err, err
MODE["status"] = 200

# --- die drei Ausgänge: eigener Exit-Code, eigene Meldung ---------------------------------
# Ein Skript soll pruefen koennen, ob wirklich gesprochen wurde: "gehalten" darf nicht wie
# Erfolg aussehen (Exit 0) und ein Fehler nicht wie "gehalten" (Exit 3).
MODE.update(status=202, body='{"ok": true, "state": "held", "seconds": 15}')
code, out, err = run(["gehalten, weil die ausgabe aus ist"])
assert code == 3, (code, out, err)
assert "gehalten" in out and "15" in out, out
MODE.update(status=200, body='{"ok": true, "state": "spoken"}')
code, out, err = run(["wird gesprochen"])
assert code == 0, (code, out, err)
assert "wird gesprochen" in out, out

server.shutdown()
code, out, err = run(["hoerbar"])         # derselbe Port, jetzt weg
assert code == 1, (code, err)
assert "nicht erreichbar" in err, err

# --- ohne Konfiguration wird nichts geraten ---------------------------------------------
home = tempfile.mkdtemp()
process = subprocess.run([sys.executable, SCRIPT, "hallo"], input="", capture_output=True,
                         text=True, timeout=30,
                         env={**os.environ, "HOME": home, "XDG_CONFIG_HOME": home,
                              "VOICE_API_URL": ""})
assert process.returncode == 2, process.stderr
assert "kein Server" in process.stderr, process.stderr

print("test_textospeech ok")
