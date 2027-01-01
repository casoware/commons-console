# Rich Text capability

Rich Text uses a published document model, renderer and editor. The example server-renders a read-only preview and loads the interactive editor on the client. Edits update the preview and save through a version-checked callback. The reference callback stores data in memory; replace it with your application’s persistence and authorization. Use the editor core’s validation and versioned document format at the persistence boundary.

The capability has no hard dependency on another add-on. The built-in viewer registry is available through the editor; file uploads and document links require application-owned callbacks and a resolver. The reference app supplies neither file upload nor remote document resolution. Diagram previews need the editor’s optional `mermaid` package, which is not installed: a code block marked `mermaid` keeps its source text and the editor says that the diagram could not be rendered. Add the package to draw diagrams. Vite builds without it. Another bundler can stop at the missing import: declare `mermaid` external there, as `scripts/rich-text-browser.tsx` does for Bun.

Run `bun run rich-text:typecheck` and `bun run rich-text:unit` for the fixtures. `bun run rich-text:browser` checks Chromium hydration, editing, live preview and save. `bun run add-ons:test rich-text` verifies a clean install, the browser fixture, build and removal.

To remove it, delete the reference route and Rich Text sources, then remove the editor packages and client optimizer entries where unused. Preserve any downstream data and migrations.
