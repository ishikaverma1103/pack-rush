# Crowded City

A browser game: steer a crowd through a city, recruit walking people, steal people from smaller crowds and
run away from bigger ones. Biggest crowd after 2 minutes wins.

Plain HTML5 canvas + JavaScript. No server or build step.

## Controls
- Mouse: the crowd moves toward the pointer. Keyboard: arrow keys or WASD. Touch: drag anywhere.
- M mutes the sound.

## Run locally
Open `index.html`, or run `npx serve .`

## Deploy on Vercel
1. Push this folder to GitHub.
2. On vercel.com choose Add New -> Project, import the repo, leave the settings as they are, press Deploy.

(Framework preset: Other. No build command, no output directory.)

## Files
- `index.html` - menu, HUD and game-over screens
- `style.css` - look of the interface
- `game.js` - city map, crowd physics, bots, fights, drawing, sound
