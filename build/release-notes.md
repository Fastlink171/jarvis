## M.I.K.U 1.35.0: Type-α voice now runs through Python

- **Open JTalk Type-α uses the Python version (pyopenjtalk).** You no longer need `open_jtalk.exe` or a separate dictionary.
  - She starts Python by herself in the background while Type-α is selected.
  - If you have **uv**, she installs `pyopenjtalk-plus` the first time, which takes a minute or two. Otherwise she uses your Python, if it has pyopenjtalk.
- **Pick the voice file:** use **CHOOSE FILE** in Settings → Voice to select your Type-α `.htsvoice`. She also looks for it by herself in Downloads, Desktop, Documents and `%APPDATA%\Jarvis\openjtalk`.
- **Unchanged:** English is spelled out in Japanese sounds (not translated), speed is 1.05, and your regular voice is the fallback.
- **New LOG button** shows what the Python voice is doing if something goes wrong.
