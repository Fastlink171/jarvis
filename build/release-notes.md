## M.I.K.U 1.37.0: "Hey Miku" that actually works

- **Rebuilt wake word.** The old detector was a tiny English keyword model that rarely recognized "Miku" (43% in testing, and almost never on a real mic). Miku now listens for her name with her speech recognition, which caught 90% of test phrases with no false wake-ups.
- **Understands mishearings:** "Hey Maku", "Hi Meeko", "Himeku" and "Mee koo" all count. Similar names like "Mickey" and "Nico" and everyday phrases like "make you" don't.
- **Say it in one go:** "Hey Miku, pause the music" works as a single sentence.
- **Light on your PC:** for anything you say that isn't to her (games, calls), she only checks the first ~3 seconds.
- **You can still interrupt her** with "Hey Miku" while she's talking.
- **Better wake log:** `wake-log.txt` now records what she heard, so any future miss can be traced.
