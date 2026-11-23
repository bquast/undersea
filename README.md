# Coral Cove

A small under-the-sea world for small kids. You walk on the sea floor in VR (Meta Quest 3) or on a screen.

## What is in the world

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
- Grip, B or Y: sparkles
- A or X: hop
- Touch bubbles, jellyfish, starfish and pearls with the wand

Screen:
- WASD: walk
- Arrow keys: turn
- Drag the mouse: look
- Hold the mouse button or E: blow bubbles
- Space: hop
- Esc: menu

## Files

- `index.html` – page and menu
- `main.js` – the game
- `three.module.js`, `three.core.js` – three.js r187 (ESM, local files)

## Deploy

Push to GitHub. In the repo settings, set Pages to deploy from the `master` branch.
WebXR needs HTTPS. GitHub Pages gives HTTPS.

For a local test: `python3 -m http.server`, then open http://localhost:8000.
