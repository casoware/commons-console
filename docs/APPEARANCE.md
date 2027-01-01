# Appearance

Appearance is baseline tooling: one named semantic design theme, complete light/dark token maps, and a configurable color-mode policy. No appearance catalog ID, runtime TweakCN service or new UI/state dependency is added. The application uses Salt City Orange: warm paper and navy text by day, deep navy by night, orange actions and system fonts. It defaults to selectable Light/Dark/System with system preference.

## Sources and application

The application's theme is imported from `appearance/salt-city-orange.json` and lives in `.project/theme.json`. `appearance/default-theme.json` supplies the tokens an import leaves out; an optional `.project/config.json` holds the appearance policy. `scripts/lib/project-contracts.ts` defines the version-1 contract: name, source type/reference, shared theme metadata and complete effective light/dark maps. Shared registry defaults are materialized into both modes during normalization; edit the effective mode maps for mode-specific changes.

```bash
bun run theme:import -- input/theme.json
bun run theme:import -- input/tweakcn-modern-minimal.json --kind tweakcn
bun run theme:import -- https://tweakcn.com/r/themes/modern-minimal.json
# Saved/shared TweakCN theme registry URLs /r/themes/<id> also work.
# Review tokens, provenance and typography; align .project/config.json if present.
bun run theme:apply
bun run theme:check
```

Import vendors normalized data; it does not apply CSS or alter the policy. For an existing `.project/config.json`, update appearance.theme name/source/reference to the reviewed imported values before application. `theme:apply` generates only `src/theme.css` and `src/appearance-policy.ts`. `src/styles.css` imports the managed token layer and owns unrelated app styles. `theme:check` compares exact deterministic output and policy. An explicitly imported theme can also be applied without `.project/config.json`, using the default mode policy.

## JSON security boundary

The importer reads local normalized themes or shadcn `registry:style` JSON. Local input must resolve inside the repository; vendor supplied JSON there first. URL input requires public HTTPS without credentials, query strings or fragments. It has a 10-second total deadline, at most three redirects, a 128 KiB actual-byte limit, UTF-8/JSON validation, and public-address DNS screening. Network controls remain responsible for DNS rebinding protection. Failures never print response bodies/credentials or offending values. No network occurs in checks or fixture tests.

Only allowlisted `cssVars.theme`, `.light`, `.dark` values survive normalization. Missing tokens inherit reviewed defaults; background/foreground in both input modes are required. Non-style registry types, unknown semantic keys and unsafe/malformed values fail. Known TweakCN derived tracking/shadow-component/letter-spacing helpers are ignored; arbitrary registry `css`, dependencies, devDependencies, files, scripts, hooks and assets are ignored completely. Nothing runs a registry installer. Baseline body letter-spacing uses `--tracking-normal`. Normalized imports preserve their own provenance; registry imports record the local path/URL and source kind. Local TweakCN exports use explicit `--kind tweakcn` because file content alone cannot prove its origin.

Tokens cover background/foreground, card/popover and their foregrounds, primary/secondary/muted/accent/destructive/success/warning and foregrounds, primary-ink, border/input/ring, chart 1–5, complete sidebar tokens, radius, sans/serif/mono fonts, tracking-normal, spacing and shadows 2xs/xs/sm/default/md/lg/xl/2xl. The dedicated generator also bridges them into Tailwind 4 utility namespaces. Deliberately bounded CSS grammars support common hex, RGB/HSL/OKLCH/OKLab values, length units, font stacks and shadows; arbitrary calc/var/URL expressions are excluded from imported values. Parsing is not a contrast checker. `scripts/theme.test.ts` checks the WCAG AA contrast of the applied theme in both modes.

## Two parts of a theme

| Part | Where | Holds |
|---|---|---|
| Tokens | `src/theme.css`, generated | Every color, font, radius and shadow |
| Character | `src/themes/<name>.css`, written by hand | The frame of `theme-panel`, control states and the strip under the header. Only tokens, no colors |

`<html data-theme>` names the active theme, from `activeTheme` in the generated policy. A character file applies only under its own name, so a theme without one shows plain panels. A theme picker would change that attribute and the token set, and nothing else.

Use tokens in components. `bg-primary` is a fill. `text-primary` is `--primary-ink`, a shade dark or light enough to read. When an import has no `primary-ink`, it uses its own primary. Success and warning have tokens of their own.

The drawings in `public/site` ship with the application. Pages show a part of one by its view box: autumn by day in light mode, winter by night in dark mode.

## Surfaces

The signed-in application is quiet. Dividers are `--hairline`, a light share of `--border`. Controls keep the full `--input` color, so they stay easy to see.

| Need | Use |
|---|---|
| A part of a page | `surface`: a divider and space above. On a public page it is a plain card. |
| Rows | `divide-y`, with `border-y` around the list |
| A real boundary, such as a dialog or an editor | `rounded-lg border bg-card` |
| The one thing that must not be missed | `Frame`, at most once on a screen. Only this and `theme-panel` carry the frame of the theme. |
| A control in a toolbar | `field` or `icon-button`, with a `title` and an accessible name |

## Color mode and hydration

TanStack uses a small React external-store subscription with localStorage key `theme`. System preference follows matchMedia changes, selection persists, other tabs synchronize, and blocked storage leaves selection working for the current tab. Unsupported saved preferences fall back to policy. Light-only/dark-only or nonselectable consumers ignore conflicting saved choices. The selector is a square header button beside the account controls, in both public and protected navigation. It shows a Tabler sun or moon for the page's mode and opens a labeled native select.

The trusted policy-only head script sets the HTML dark class/color-scheme before paint. Controls hydrate with a deterministic server snapshot, then subscribe to browser preferences. Only HTML theme attributes suppress hydration differences; content does not. The root synchronizer covers routes without a selector. Strict CSP deployments must authorize this generated inline script with a hash or an application-owned nonce before blocking inline scripts.

## Fonts and accessibility

Theme fonts are family tokens, not files. Nothing downloads Google Fonts or other assets. Choose self-hosted, project-provided, explicitly approved external provider or system fallback; record the choice in the optional `appearance.fonts` setting. External font names will use CSS fallbacks until supplied. Import does not silently replace a requested font or create provider traffic.

Review foreground/background, primary pair, destructive states, muted text and visible focus rings in both modes. Check keyboard interaction, responsive density and accessibility. Valid tokens do not certify compliance; no inaccurate OKLCH contrast claim is made.
