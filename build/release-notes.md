## M.I.K.U 1.28.1: smooth alarm videos

- **Alarm videos play smoothly:** they were stuttering and freezing.
  - The video is now loaded fully into memory before it plays, so it no longer stalls while being read from disk.
  - Everything animating behind the popup (the main scene, and the To-Do and Logs screens) pauses while the alarm rings and comes back when you press STOP.
  - The popup no longer blurs the whole screen behind it.
