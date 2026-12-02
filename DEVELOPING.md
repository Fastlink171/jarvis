# Developing Jarvis

## Layout
- `app/main.js` – Electron main process: window, tray, hotkey, Ollama client (chat/pull streaming), PowerShell runner, file tools, web search/read (DuckDuckGo, Bing fallback via hidden window), system stats, auto-updater.
- `app/helper.ps1` – PC-control helper, started once and kept running: media keys, volume (Core Audio), window list/focus/close, key combos, typing. JSON lines over stdin/stdout. Checked on Windows by CI (`-SelfTest`).
- `app/preload.js` – the `window.jarvis` API exposed to the page.
- `app/renderer/index.html`, `style.css` – the HUD.
- `src/ui.js` – renderer logic: agent loop with tool calling, quick commands, setup wizard, HUD panels. `src/scene_orb.js` (background + core drawing) is spliced in by the build.
- `src/wake.js` – "Hey Jarvis" detector, a port of openWakeWord's streaming pipeline (mel → embedding → wake model, 80 ms chunks). Verified to match the Python reference to ~3e-6. Models in `app/renderer/wake/`.
- `src/voice.js` – Whisper hearing + Kokoro voice + mic VAD, bundled by esbuild. Also plays the optional custom trained voice.
- `app/tts.js` – client for a custom TTS server on this PC (OpenAI-style `POST /v1/audio/speech` → WAV, default `http://127.0.0.1:5003`). Local addresses only, 30 s timeout, cancellable. Used through the `tts:*` IPC calls.
- `app/ttshost.js` – manages the custom voice server: reuses one already answering at the configured address, otherwise launches `experimental-trained-tts\Start.ps1` hidden (falls back to the KoboldCpp exe in the voice folder if no script is found), waits until it answers, never starts a duplicate (in-flight lock, port check, pid file, running koboldcpp check), and a watchdog restarts it after a crash (3 s / 10 s / 30 s, then gives up). Script path saved as `ttsScript`, managed address as `ttsManaged` in prefs.json; start timeout `ttsReadyTimeoutSec` (default 240). Log: `%APPDATA%\Jarvis\logs\tts-server.log`.
- `app/jtalk.js` + `app/jtalk_server.py` – Open JTalk Type-α voice, Python version: a background Python process using pyopenjtalk (copied to `%APPDATA%\Jarvis\jtalk\` because Python can't read inside the app package) synthesizes one sentence at a time with the Type-α `.htsvoice` at speed `jtalkSpeed` (default 1.05). Python: `jtalkPython` in prefs.json if set, else `uv run --with pyopenjtalk-plus` (Windows builds, dictionary included), else `py -3` / `python`. The voice file is found under `%APPDATA%\Jarvis\openjtalk`, Downloads, Desktop, Documents or the user folder (name containing "alpha"/"α"), or picked with CHOOSE FILE (`jtalkVoice`). Log: `%APPDATA%\Jarvis\logs\jtalk.log`. The tested voice package (`Documents\Codex\<date>\<chat>\outputs\<folder>\type-alpha.htsvoice`) is found directly. Its `existing-installation.json` names the Python and the `--deps` folder to reuse, and those are tried before uv. uv is pinned to `pyopenjtalk-plus==0.4.1.post10`, the engine that made the approved sample. Output is sample-identical to `approved-sample.wav` for the same kana. If it can't speak, that reply uses the regular voice.
- `app/kana.js` – English → Japanese phonetic spelling (katakana) for Type-α. Sound only, never translated: CMU pronouncing dictionary (generated into `app/jtalk/cmudict.txt` by the build) → loanword-style katakana, spelling-based guesses for unknown words, numbers/times/acronyms read out. Japanese text passes through. User fixes: `%APPDATA%\Jarvis\jtalk-words.json` (`{"word": "カタカナ"}`).
- `scripts/build.js` – produces `app/renderer/ui.js`, `voice.js` and `ort/` (all git-ignored).
- `scripts/expressive-tts/` – optional local Qwen3-TTS server for reference-based speech. Follow its [setup instructions](scripts/expressive-tts/README.md) to select it in Voice settings.

## Releasing an update
1. Make the change.
2. Bump `version` in `package.json` (e.g. 1.1.0 → 1.2.0).
3. Replace `build/release-notes.md` with a short list of what changed (shown to the user inside Jarvis).
4. Commit and push to `main`.
5. GitHub Actions (`.github/workflows/release.yml`) sees the new version, builds `Jarvis-Setup-<version>.exe` on Windows and publishes release `v<version>`.
   Pushes that don't change the version build nothing. Installed copies check on launch and every 3 hours, download in the background, and install on restart.

User data (memories, settings, voice models) lives in `%APPDATA%\Jarvis` and survives updates.

## Testing on Windows before release
Push to any branch other than `main` (e.g. `dev`) and `.github/workflows/check.yml` runs the helper self-test on GitHub's Windows machines.
