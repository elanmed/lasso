# Issue tracker: Local Markdown

Issues and specs for this repo live as markdown files in `docs/issues/`.

## Conventions

- One feature per directory: `docs/issues/<feature-slug>/`
- The spec is `docs/issues/<feature-slug>/spec.md`
- Implementation issues are one file per ticket at `docs/issues/<feature-slug>/issues/<NN>-<slug>-<STATUS>.md`, numbered from `01`, never a single combined tickets file
- Status is recorded as the filename's `<STATUS>` suffix, in caps: `READY-FOR-AGENT` when it's ready to be built, `RESOLVED` once it's done
- Comments and conversation history append to the bottom of the file under a `## Comments` heading

## Resolving a ticket

Once a ticket's work is done, rename its file to end in `-RESOLVED.md`.

## Finishing a feature

When **every** ticket under `docs/issues/<feature-slug>/issues/` is `RESOLVED`, delete that `issues/` directory and rename the feature directory to `docs/issues/<feature-slug>-RESOLVED/`. The spec stays — every feature keeps its spec and its `-RESOLVED` directory, so finished work remains readable. Do both as part of the same change that resolves the last ticket, and mention them when you report the work. Wayfinding efforts (`map.md` and its child tickets) are not cleaned up this way.

## When a skill says "publish to the issue tracker"

Create a new file under `docs/issues/<feature-slug>/` (creating the directory if needed).

## When a skill says "fetch the relevant ticket"

Read the file at the referenced path. The user will normally pass the path or the issue number directly.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a file with one **child** file per ticket.

- **Map**: `docs/issues/<effort>/map.md` (the Notes / Decisions-so-far / Fog body).
- **Child ticket**: `docs/issues/<effort>/issues/NN-<slug>.md`, numbered from `01`, with the question in the body. A `Type:` line records the ticket type (`research`/`prototype`/`grilling`/`task`); the filename suffix records `CLAIMED`/`RESOLVED`.
- **Blocking**: a `Blocked by: NN, NN` line near the top. A ticket is unblocked when every file it lists is `resolved`.
- **Frontier**: scan `docs/issues/<effort>/issues/` for files that are open, unblocked, and unclaimed; first by number wins.
- **Claim**: rename the file to end in `-CLAIMED.md` before any work.
- **Resolve**: append the answer under an `## Answer` heading, rename the file to end in `-RESOLVED.md`, then append a context pointer (gist + link) to the map's Decisions-so-far in `map.md`.
