# Duo shots the rig cannot take (DocShotsUITests, app repo branch feat/doc-shots)

The tests list what they skipped in `doc-shots-report.txt` beside the shots. Known limits:

- Stoplight colours, durations, flashing alerts (duo-stoplights-closed, duo-alerts-closed): no control-helper endpoint gives windows states.
- Realistic window names, several sessions: the rig seeds ttgrec-NN, ttgpin-NN, wN windows in one session `main`.
- Hover preview (duo-preview-propped): no pointer on the simulator.
- Split views across the fold (duo-split-flat-landscape, duo-splitchooser-flat-landscape): need the system's Split View with two app windows.
- Work Queue content (duo-workqueue-*): taken only if the page has the feature; no queue items are seeded.
- duo-pinbar-resize-flat-landscape shows the bar docked, not dragged. duo-rendering-propped shows one pane of glyphs, not three. duo-restore-book not scripted (optional). duo-copy-buffers-book may show an empty section.
- Extra shots beyond the list: duo-<feature>-<posture> for lastused, pinned, sidebar, keyboard, keynav, sequences, settings-{first,all,appearance,terminal,diagnostics,sidebuttons,topscreen}, help-<posture>.
- duo-postures-overview.png is composed afterwards.
