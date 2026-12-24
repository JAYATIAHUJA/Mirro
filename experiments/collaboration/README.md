# Mirro collaboration lab

This is a disposable local experiment, not a route in Mirro. It has its own package and lockfile, imports nothing from the app, and never reads or writes the workspace or IndexedDB.

From the repository root with Node.js 22.18+:

```sh
cd experiments/collaboration
npm ci
npm test
npm run dev
```

Open [the lab](http://127.0.0.1:5190/) and select **Open a collaborator tab**. Each tab shows its display name and independent Yjs client ID. The URL identifies the room; opening the base URL again creates a different room. One process serves the demo and Hocuspocus on `127.0.0.1` (ports `5190` and `5191`). Stop it with Ctrl+C.

## Try it

1. In Ada's tab, select **Load sample**. Both tabs should show the note `ABCDE`, a target card, and an unbound link. Neither tab can undo loading the sample. Move the pointer inside the board to see the named cursor in the other tab; it disappears when the pointer leaves.
2. Disconnect Ada. Lin should stay synced and no longer list Ada. In Ada, add a card, bind the link to it, select the sample note, set it to iris, and insert `x` after `B` (`ABxCDE`). In Lin, add a note, bind the link to it, select the sample note, move it right, and delete `D` (`ABCE`). To try a same-field conflict, also set the target card to iris in Ada and mint in Lin.
3. Reconnect Ada. Both **Projected shared state** panels should match. Both newly created objects survive (they can overlap visually). The sample is iris, moves right, and reads `ABxCE`. Both tabs show the same winning target fill and link binding. Ada returns to Lin's collaborator list.
4. In Ada, select **Undo my last edit**. Both tabs show `ABCE`, preserving Lin's deletion and move, and Ada's earlier fill edit.

## What this proves

The shared document uses a `Y.Map` of stable object IDs, a nested `Y.Map` for each object's fields, and `Y.Text` for note edits. Fill and position merge independently. A connector's target and anchor are one value, so concurrent writes cannot mix the two. Same-key writes converge to one winner; the demo does not promise that the last wall-clock editor wins.

Each tab tracks its own edit origin for undo. The sample import, hydration, and provider changes are not undoable in that tab. Names and cursors use only awareness, while connection and initial sync use provider events. A synced indicator is not a durability receipt.

This does not cover persistence across reloads while offline, server restart, real identities or permissions, production transport, existing board migration, or canvas performance. Rooms use in-memory state and may be dropped when the last client leaves. The textarea is a demo binding, not a production strategy for caret placement or concurrent IME composition. The link is a binding label, not actual connector geometry.
