# Readable desktop UI and window access

## Compact journeys on 2026-12-03

Baseline `bd00ba9`. Chromium replay used synthetic provider responses, audio discovery, and an Electron bridge stub. Pixel measurements below are CSS pixels for the tested content and window sizes.

| Scenario | Before | Current |
| --- | --- | --- |
| First Kit from Home | Two clicks through the empty Kits list | One click opens the new Kit editor, with a storage error shown if creation fails. |
| Active Home at 560×760 | 102 visible words and 869 px content height | 39 visible words and 703 px content height. The active Kit, practice, and Ready Room actions share one panel. |
| Ready Room at 560×760 | 1,576 px content height | 1,346 px. The next action points to the pending check and Live still requires the existing confirmation. At 1320×950 the full page fits. |
| Solo at 620×540 and 1366×850 | Begin starts at y=4,150 and y=3,435 | Begin starts at y=158 and y=171. Optional setup follows. The narrow voice note fits on one line. |
| Live setup at 620×540 | Start overlaps the microphone warning by 15 px | The warning scrolls independently above the Start footer. Readiness also distinguishes checking, failed checks, and a confirmed missing configuration. |
| Live overlay at 240×180 | Feed height 20 px, with secondary controls below the frame | Feed height 52 px. Ask and Panel options fit. Opening settings keeps the feed geometry stable, and Escape returns focus to the toggle. |
| Live burst of 21 synthetic SSE chunks | 24 feed state writes | Four feed state writes including the complete answer. Completion and errors retain buffered text even when the next frame has not run. |

The Live browser run also checked 280×240, 320×300, 520×360, and 600×720 for horizontal overflow and control reachability. Repeated questions keep independent expansion states. The transcript stays on the older turn while a new answer arrives, with a Jump to latest action. The header clock updates independently of the feed.

Live setup Back returns to the workspace that launched it. Solo asks before replacing a question with an unsent draft and keeps feedback inside the scrolling pane. This pass supports local layout and renderer behavior. Native Windows and macOS resize, input and audio, plus real provider latency, still need their applicable device checks.

All 1,633 tests and 24 API smoke checks passed. The production build, output check and platform dependency contract passed. The Linux sandbox blocked the Electron launch in `npm run doctor`.

## Workspace candidate on 2026-12-02

The desktop audit candidate uses opaque slate surfaces, dark text on teal primary actions, and pale blue keyboard focus. The navigation drawer opens below 600 CSS px. At 800 px, the toggle moves between a 68 px rail and the full content pane. Escape returns focus to the toggle. Selecting a page moves focus into its content.

The Ready Room next action moved from y=1,952 px to y=200 px at 1024×768. Its voice actions share one transition policy for connecting, listening, stopping and finalizing. At 320 px, the Kit editor's scroll width matches its 305 px content pane. The active Solo composer moved from outside the window to x=14–291 px. Narrow Solo places the composer before Conversation. Wider Solo gives Conversation its own scroll region.

Synthetic Chromium checks covered 11 workspace pages at five widths. The Kit → Solo → score journey preserved the edited Kit snapshot and reopened the same feedback after renderer reload. A separate fixture browsed a connected source, reviewed read-only text, imported it after confirmation, and verified that retrieval and automatic sync both started off. These checks use API and Electron bridge stubs. See the [current delivery sequence](ROADMAP.md) for screen reader, native SQLite, real connector, and device acceptance.

## Earlier desktop readability work

Stacked on the diagram/language corrections. This is not a released installer.

## Type contract

`src/lib/typography.js` is the shared sizing policy for desktop React screens. Old 12px body text becomes 24px, 14px becomes 28px, supporting text is at least 20px, and headings are at least 32px. Existing large Live answer/question sizes are preserved. CodeBlock defaults to 24px code. Embedded CSS, Journey font shorthands, the standalone setup HTML and native DUO hint HTML are included.

Controls gain a font-dependent minimum height, password/key inputs reserve room for the enlarged reveal button, Settings gains width and wrapping action rows, and its save button grows with the label rather than clipping it at a fixed height.

## Scroll and resize findings

- AuthGate positional CSS identified an overflow-y div as the content owner. It actually matched the sidebar; at compact widths it assigned content padding to the icon rail. Explicit `mm-shell-sidebar` and `mm-shell-content` classes replace those selectors.
- Dashboard already owned scrolling via a viewport-height flex shell and min-height:0 main. That is preserved, with visible 12px scrollbars and keyboard focus. Larger fonts alone would not have solved layout ownership.
- Auto-height connection/fallback overlays could extend below the native window. Electron panels now fill the viewport and auto-height content scrolls within it. Recovered notes are viewport bounded and scrollable.
- Auth and recovered-notes screens receive WindowResizeHandles. Dashboard and other overlay screens already had handles. Edge zones grow to 10px; corners to 18px; handles stay above modals.
- The standalone Electron setup window was explicitly non-resizable. It now permits native resizing with 320x240 minimum bounds.
- App-mode transitions force mouse input on and reject stale region forwarding via clickThroughForcedOff. Repeated app-mode transitions reassert expanded resize constraints while keeping the user's existing window size.

These are specific fixes, not a claim that every platform's native geometry is now validated.

## Evidence

948 tests pass across 117 files, including the actual main-process mode handler under a simulated window, shared typography mapping, and render contracts for Settings/Auth/Shell. Production build and main-process syntax check pass.

A headless Chromium check opened the actual Vite app with mocked API responses and a simulated Electron bridge. Settings at 1200x760 had 4115px scroll height / 697px viewport and reached scrollTop 3418. At 640x480 it had 5362px / 363px and reached scrollTop 4999. Both had 24px key inputs, 48px input height and eight resize handles. A southeast drag emitted width612/height452. Home, Interview Kits, Ready Room, Solo Practice, Duo, Jobs, Resume Studio and Sessions opened without page errors. Screenshots were inspected; the initial narrow sidebar/action layout and clipped save label were corrected before final validation.

The browser bridge does not apply native window changes. Packaged Windows resizing, display scaling, collapse/restore and scroll-wheel operation remain device-validation gates. No release or tag was created by this change.
