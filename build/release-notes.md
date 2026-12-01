## M.I.K.U 1.30.0: a real Vocaloid-style voice

- **The Vocaloid effect has been rebuilt from scratch.** It works the way Vocaloid speech does:
  - Each syllable is held on one steady note instead of natural speech wobble.
  - The notes follow a sung (pentatonic) scale.
  - Quick slides connect one note to the next.
  - Vibrato fades in on longer sounds.
  - Questions end on a rising note.
  - Her tone is brighter and younger.

  It's her own voice moved to the notes, not a synthetic buzz.
- **Higher voice:** she now speaks about 10 semitones above the normal voice. The Pitch slider goes up to +100%.
- **No more voice mixing:** the anime voice uses a single voice, and the Mix control is gone from Settings.
- **Test Voice fixed:**
  - Clicking it while she's talking now stops her.
  - The button shows ■ STOP TEST while she speaks and goes back to TEST VOICE when she's done.
  - She can no longer get stuck silent after a stop.
- The effect now runs in the background voice engine, so the window stays smooth while she talks.
