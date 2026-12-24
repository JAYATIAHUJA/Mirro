# Local workspace

- `/` is the board library. `/?section=recent` lists opened boards by recency.
- `/boards/:boardId` loads one local document by its UUID. Configure static
  hosting to serve `index.html` for these client-side routes.
- A board's undo history, clipboard, selection and camera belong to its
  mounted editor session, not the saved document. A route switch resets them.
- The workspace stays usable without a backend after the app assets have
  loaded. It does not guarantee cold offline launch or cross-device sync.

IndexedDB `mirro-local` version 2 keeps `boards/current` intact and adds
`boardMetadata`, `boardDocuments`, and `workspace`. The first successful
migration copies the old v3 document (or supported localStorage source) and
writes `singleBoardMigration` in the same transaction. The marker prevents
re-import, including after deletion. Invalid data is retained and reported.
The original imported snapshot remains as a recovery copy, even if the new
workspace board is deleted.

Editor saves compare the expected document revision and atomically update the
document and its dashboard metadata. These revisions detect stale writes;
they are not persistent user-facing history. Navigation waits for pending
edits; browser shutdown cannot guarantee an unfinished transaction.

A future backend can use the same stable board IDs and the repository boundary
to address and list boards. Collaboration requires a coordinated data change:
canvas operations, API edits, and AI edits would read and write one logical Yjs
document. Hocuspocus would sync that state, with PostgreSQL durability to be
decided by the persistence proof of concept. Metadata such as last-opened can
remain local without making it part of the shared document. This version has no
accounts, sharing, or server storage.
