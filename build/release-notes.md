## M.I.K.U 1.37.2: faster replies

- **Fixed: Miku unloading her own brain.** Game mode frees the graphics card when a full-screen app is in front. It treated Miku's own window as a game because it only recognized her old name. Her next answer then had to reload the AI model first (~20 s). She now never counts herself as a game.
- **Faster after real gaming:** when game mode has freed the graphics card, she starts reloading the model the moment she hears "Hey Miku", while you're still saying the rest.
