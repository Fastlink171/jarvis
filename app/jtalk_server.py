# M.I.K.U. Open JTalk Type-alpha voice, Python version (pyopenjtalk).
# Started by the app (app/jtalk.js) and kept running: one JSON request per line on stdin,
# one JSON answer per line on stdout. Everything stays on this PC.
#   {"id": 1, "text": "<katakana>", "voice": "C:\\...\\type-alpha.htsvoice", "speed": 1.05, "out": "C:\\...\\x.wav"}
#   -> {"id": 1, "ok": true, "rate": 48000, "sec": 2.4}   (the WAV is written to "out")
#   -> {"id": 1, "ok": false, "error": "..."}
# {"cmd": "ping"} -> {"ok": true, "pyopenjtalk": "<version>", "python": "<version>"}
# Works with pyopenjtalk-plus (Windows builds, dictionary included) or plain pyopenjtalk.
import sys, json, wave, time, os, warnings

warnings.filterwarnings("ignore")
# --deps <dir>: a folder of already-installed packages (as in synthesize.py --deps), searched first
if "--deps" in sys.argv:
    i = sys.argv.index("--deps")
    if i + 1 < len(sys.argv) and os.path.isdir(sys.argv[i + 1]):
        sys.path.insert(0, os.path.abspath(sys.argv[i + 1]))
out = sys.stdout
sys.stdout = sys.stderr          # library chatter goes to stderr, never into the answers


def say(obj):
    out.write(json.dumps(obj, ensure_ascii=False) + "\n")
    out.flush()


try:
    import numpy as np
    import pyopenjtalk
    from pyopenjtalk.htsengine import HTSEngine
except Exception as e:  # noqa: BLE001
    say({"ready": False, "error": "pyopenjtalk is not installed for this Python (%s)" % e})
    sys.exit(3)

engines = {}                     # voice path -> HTSEngine, loaded once


def engine_for(voice):
    eng = engines.get(voice)
    if eng is None:
        if not os.path.isfile(voice):
            raise RuntimeError("voice file not found: " + voice)
        eng = HTSEngine(os.fsencode(voice))
        engines[voice] = eng
    return eng


def synth(req):
    text, voice = req.get("text") or "", req.get("voice") or ""
    speed = float(req.get("speed") or 1.05)
    eng = engine_for(voice)
    labels = pyopenjtalk.extract_fullcontext(text)
    eng.set_speed(speed)          # synthesize() resets it, so set it every time
    if req.get("halfTone"):
        eng.add_half_tone(float(req["halfTone"]))
    wav = eng.synthesize(labels)
    rate = int(eng.get_sampling_frequency())
    pcm = np.clip(np.asarray(wav), -32768, 32767).astype("<i2")
    with wave.open(req["out"], "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm.tobytes())
    return {"rate": rate, "sec": round(len(pcm) / rate, 3)}


say({"ready": True, "pyopenjtalk": getattr(pyopenjtalk, "__version__", "?"), "python": sys.version.split()[0]})
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        req = json.loads(line)
    except Exception:  # noqa: BLE001
        continue
    rid = req.get("id")
    if req.get("cmd") == "ping":
        say({"id": rid, "ok": True})
        continue
    t0 = time.time()
    try:
        r = synth(req)
        say({"id": rid, "ok": True, "ms": int((time.time() - t0) * 1000), **r})
    except Exception as e:  # noqa: BLE001
        say({"id": rid, "ok": False, "error": str(e)[:300]})
