# Film Keys for NFL Pro

An unofficial Chrome/Edge extension for the NFL Pro film room: keyboard control, looping, synced angle switching, personnel filtering, play notes and collections.

Not affiliated with or endorsed by the NFL. You need your own NFL Pro access. It does not include, download or unlock any video.

## What it can and can't access

Please don't take my word for it. The whole extension is four plain-text files in [`extension/`](extension), about 1,000 lines in all, with no libraries or build step.

- **It runs on one site.** [`manifest.json`](extension/manifest.json) lists only `https://pro.nfl.com/*`.
- **It asks for one permission,** `storage`, which saves your notes, collections, settings and personnel lookups in your own browser.
- **It sends nothing to me or any other outside server.** There is no tracking. The only request it makes itself goes to NFL Pro, to look up a play's personnel. Search the code for `fetch(` to check.
- **On pro.nfl.com it can read and change the page,** as any extension running on a site can. It uses this to read the play list and add its panel.
- **It changes the site's play list in one case.** When you open a collection, [`page-hook.js`](extension/page-hook.js) puts your saved plays in the list the site's player uses.

An extension loaded this way does not update itself, so the copy you checked is the copy that runs. If you can't read code, ask someone you trust to look, or paste the files into an AI assistant and ask what they do.

## Install

1. On this page, click **Code**, then **Download ZIP**, and unzip it somewhere permanent. The extension stops working if the folder is moved or deleted.
2. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `extension` folder.
4. Open a game in the NFL Pro film room. If it was already open, reload the page.

Developer mode allows extensions from outside the store, so only load ones you have checked. Chrome may remind you that it is on. Turning it off may disable this extension.

**To update:** download the new version, replace the files in the same folder, press the reload icon on the extension's card, then reload any open NFL Pro tabs.

**To remove:** click **Remove** on the extension's card. This also deletes your notes and collections. **Export CSV** saves notes only.

## Shortcuts

| Key | Action |
| --- | --- |
| Space or K | Play / pause |
| ← → | Back / forward 1s (Shift: 3s) |
| , . | One frame back / forward (hold to crawl) |
| ↑ ↓ | Previous / next play |
| Shift ↑ ↓ | Previous / next play with a note |
| - = 0 | Slower / faster / normal speed (carries over to the next play) |
| R | Restart the play |
| L | Loop the play (holds autoplay) |
| [ ] \ | Set loop start / end / clear |
| V | Switch angle and stay at the same moment |
| F | Large player on / off |
| P | Show only this play's offensive personnel / show all |
| T | Write a note (Enter saves) |
| C | Add the play to the chosen collection / remove it |
| H | Shrink the panel |
| ? | Show the shortcuts |

## Personnel filter

Click an offense chip (11, 12, 21 ...) or a defense chip (Base, Nickel, Dime ...) to show only those plays. Choose several to combine them.
↑, ↓ and autoplay then skip everything else. Each play's personnel is also shown under its down in the play list.

- Offense is running backs + tight ends, so 12 means 1 back and 2 tight ends. Fullbacks count as backs. Extra linemen are shown, as in "11 (6 OL)".
- Defense goes by defensive backs: 4 is Base, 5 Nickel, 6 Dime, 7 or more Quarter, 3 or fewer Goal line.
- Counts use each player's listed position, not where they lined up.
- The lookup makes one small request to NFL Pro per play, then remembers the answer. Lists with more than 150 plays to look up wait for you to click **Load**.

## Collections

Choose or create a collection in the panel, then press **C** on any play to add it. Press **C** again to remove it.
**Open** loads the collection into the site's own player and play list, even when its plays come from different games. **Exit** takes you back to where you were.

- Collections can also be opened from the main Film Room page, before you pick a game.
- While a collection is open, the site's filter labels still name one game. Changing a site filter leaves the collection.
- The site decides the order of the plays.

## Good to know

- **V needs two angles turned on.** Click the clapperboard button under the player and tick Sideline and Endzone.
- Broadcast clips are cut differently, so switching to or from Broadcast starts the clip over.
- Removing the extension deletes your notes and collections. **Export CSV** saves notes only.
- The extension reads the page's labels and play table. If NFL Pro redesigns the film room, it may need an update.
