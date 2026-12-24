# ADR-0001: Initial technology stack

- Status: Accepted
- Decision date: 2026-12-24

## Context

Mirro is a TypeScript-first, offline-first collaborative whiteboard. The current build phase is a single-user whiteboard; the later collaborative product target is 10 simultaneous participants per board, with 100 as a scale target. The first canvas toolset is notes, text, basic shapes, and connectors. Live collaboration, offline reconciliation, and five-minute snapshots belong to the later collaborative phase. Role granularity and AI facilitation are also later phases.

The stack should keep the initial product maintainable, support browser-based offline editing, and avoid licensing obligations that have not been accepted.

## Decision

- Use **React, Vite, and TypeScript** for the browser application.
- Use **Tailwind CSS** with project-specific design tokens for the interface.
- Use **React Konva** for the initial canvas rendering and interaction foundation.
- Use **localStorage** for the single-user phase's local board persistence. It is not a server database.
- For the later collaborative phase, use **Yjs** for shared document state with **IndexedDB** persistence in the browser.
- Use **Hocuspocus** as the Yjs WebSocket collaboration backend.
- Use **Fastify and TypeScript** for the HTTP API.
- Use **PostgreSQL** for durable server-side board data, collaboration updates, and product-level snapshots.
- Initially deploy the static frontend, Node backend, and managed PostgreSQL without adding Redis or splitting into independently scaled services.

The exact Hocuspocus-to-PostgreSQL persistence integration is not yet selected. Validate it with a bounded proof of concept before implementing production persistence. Do not rely on an unverified or unmaintained third-party adapter without reviewing its maintenance, compatibility, and data durability behavior.

## Alternatives considered

### Next.js instead of Vite

Next.js offers server rendering and integrated server features. Those are not currently required for the browser-centered whiteboard, where canvas and IndexedDB behavior are client-side. Vite's static application deployment avoids adding server-rendering boundaries without a demonstrated product need.

### tldraw instead of React Konva

tldraw offers a more complete editor and could substantially reduce the amount of canvas interaction work. Its SDK requires a valid production license; commercial use is not covered by a permissive open-source license. React Konva is MIT-licensed, but provides a scene graph rather than a finished whiteboard. Mirro will need to implement and test its own selection, transforms, text editing, viewport controls, and accessibility behavior.

Revisit tldraw if its licensing terms are acceptable and the delivery speed of a mature editor becomes more valuable than avoiding that licensing dependency.

### Automerge instead of Yjs

Automerge is a capable local-first CRDT with local persistence and synchronization abstractions. Yjs is selected for its established web collaboration ecosystem, shared data types, and available browser persistence and WebSocket integrations. Reconsider Automerge if local-first history or document branches become a central product requirement.

### Express instead of Fastify

Express is mature, widely used, and has a broad middleware ecosystem. Fastify is selected for its TypeScript support, schema-based validation, and plugin structure. The choice is for maintainable API boundaries, not an assumed performance advantage at Mirro's initial scale.

### SQLite, Redis, or other persistence

Browser IndexedDB is the offline local store, not the shared durable server database. PostgreSQL is selected for shared server-side persistence, relational board metadata, and backups. SQLite remains a reasonable single-host prototype alternative but is not selected as the production source of truth. Redis may be considered later for coordination or fan-out if measured multi-instance needs arise; it is not the durable store. Object storage is deferred until the product requires large uploaded assets.

## Consequences and risks

- React Konva preserves canvas control and permissive licensing, but Mirro owns the editor interactions and their performance and accessibility.
- Yjs provides CRDT-level merging; it does not define Mirro's user-facing semantics for operations such as editing an object that another participant deletes.
- Five-minute product snapshots and restore behavior must be implemented explicitly; they are not supplied automatically by Yjs.
- PostgreSQL persistence for collaboration updates needs a verified adapter or a small, well-tested integration. Persistence, compaction, snapshot consistency, and restore behavior are release-critical.
- The initial deployment should remain one backend deployment. Add Redis, additional realtime replicas, or other infrastructure only after scale testing demonstrates a need.
- Package versions and the full transitive dependency license inventory will be checked when dependencies are introduced.
- The single-user board currently has no backend, authentication, or database. `localStorage` is a phase-specific persistence choice and must be revisited alongside Yjs/IndexedDB when collaboration is implemented.

## References

- [Vite static deployment](https://vite.dev/guide/static-deploy.html)
- [Next.js static exports](https://nextjs.org/docs/app/guides/static-exports)
- [React Konva](https://github.com/konvajs/react-konva)
- [tldraw license](https://tldraw.dev/community/license)
- [Yjs](https://github.com/yjs/yjs)
- [Yjs IndexedDB persistence](https://docs.yjs.dev/ecosystem/database-provider/y-indexeddb)
- [Hocuspocus](https://github.com/ueberdosis/hocuspocus)
- [Automerge repositories](https://automerge.org/docs/reference/repositories/)
- [Fastify TypeScript support](https://fastify.dev/docs/latest/Reference/TypeScript/)
- [Express TypeScript setup](https://expressjs.com/en/5x/starter/installing/)
- [PostgreSQL license](https://www.postgresql.org/about/licence/)
