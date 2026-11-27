# Coral Cove

A small under-the-sea world for small kids. You walk on the sea floor in VR (Meta Quest 3) or on a screen.

## What is in the world

- 5 mermaids, each with her own colors and hair. They swim to you, wave, blow bubbles at you and spin when you touch them. Mira (the first one) can follow you everywhere
- An island: swim up to the top of the water, float, and walk out onto the beach. The island has a mountain, a stream into a pond, palm trees, bushes and flowers
- Monkeys that jump between the palm trees and get excited when you come near, macaws around the mountain, seagulls, iguanas and crabs on the beach
- Dolphins that swim with you and leap out of the water when you are at the top
- Seals that swim and roll under the water, and seals that bark on the beach
- A coral reef with sea grass, shells, rocks and bubble vents
- A coral palace with a giant clam and a pearl
- A sunken ship, a kelp forest and a whale far away
- Fish schools that swim away from your hands
- Turtles, jellyfish and crabs
- 4 treasure chests that open when you go near them
- 3 clams with pearls, and starfish that spin when you touch them

## Controls

VR:
- Left stick: walk
- Right stick: turn (push forward to walk)
- Trigger: blow bubbles from the wand
- Grip: sparkles
- A or X: swim up (press again and again, or hold)
- B or Y: dive down
- Touch bubbles, jellyfish, starfish, pearls, the mermaid, the dolphins and the seals with the wand

Screen:
- WASD: walk
- Arrow keys: turn
- Drag the mouse: look
- Hold the mouse button or E: blow bubbles
- Space: swim up (press or hold)
- Q or Shift: dive down
- Esc: menu

## Copilot mode

A second device (for example the Mac) sees what the kid sees and controls the game.

1. On the Mac, open the game and push BE COPILOT. The Mac shows a QR code.
2. Scan the QR code with the Quest. The game opens on the Quest and connects to the Mac.
3. The Quest keeps the pairing. After a reload, the two devices connect again. FORGET stops this.

You can also type the 6-digit code of the Quest on the Mac and push JOIN.

On the Mac:
- Keys 1 to 9 or the panel buttons: call the mermaids, bubble shower, go to the start, the palace, the ship, the kelp forest or the island, and the options (Mira follows you or swims free, walk speed). SOUND is line 10: use its panel button.
- C: change between the view of the kid and the outside view
- H: hide the panel

The public PeerJS server helps the two devices to find each other. After that, the data goes directly between the devices (WebRTC). The address parameter `?peer=host:port` uses your own PeerServer.

## Files

- `index.html` – page and menu
- `main.js` – the game
- `copilot.js` – copilot mode (same file as in xmas, with PeerJS 1.5.5 and qrcode-generator 2.0.4, MIT)
- `three.module.js`, `three.core.js` – three.js r187 (ESM, local files)

## Deploy

Push to GitHub. In the repo settings, set Pages to deploy from the `master` branch.
WebXR needs HTTPS. GitHub Pages gives HTTPS.

For a local test: `python3 -m http.server`, then open http://localhost:8000.
