## M.I.K.U 1.34.0: updates that actually install

- **Fixed: downloaded updates not installing.** Before installing, she now properly shuts down everything running in the background (wake-word listener, PC-control helper, voice engines, extra windows). If she still hasn't closed after a few seconds, she is forced to close so the installer can replace her.
- **If an install still fails,** Settings → Updates tells you. The next RESTART & UPDATE shows the installer window, so you can see what's stopping it.
- **UPDATE LOG button** in Settings → Updates shows what happened during each download and install.
- Includes everything from 1.33.0: the Open JTalk Type-α voice (Settings → Voice), with your regular voice as the fallback.
