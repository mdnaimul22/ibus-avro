# F12 / Whisker Menu Investigation Findings

Date: 2026-12-16
Branch: `develop` (do not touch `master`; `master` must stay at `a28a49b`)

## Problem

Pressing F12 while the XFCE Whisker Menu is open toggles/shortcut-handles IBus but closes the menu immediately.
The goal remains: toggle IBus engine while Whisker Menu stays open and its search entry keeps focus.

## Root Cause

The failure is **not specific to F12 or to IBus/`toggle.sh`**.

1. Calling `/usr/share/ibus-avro/toggle.sh` directly (or `ibus engine ...`) while Whisker Menu is open:
   - menu stays `IsViewable`
   - focus stays on Whisker Menu
   - engine toggles normally

2. Activating **any X11 passive global key grab (`XGrabKey`)** while Whisker Menu is open causes a transient X11 `FocusOut` / `FocusIn` pair on the focused window.
   - Normal GTK window (probe `/tmp/opencode/f12_probe10.py`): logs `FOCUS_OUT` then `FOCUS_IN`; window remains focused/open.
   - Whisker Menu 2.8.3: its `focus-out-event` handler schedules `hide(true)` through `g_idle_add()`, and its `focus-in-event` handler does **not** cancel that pending idle hide. The idle callback then hides the menu, causing focus to revert to the previous application.

3. Reproduced with a minimal independent helper `/tmp/opencode/grabkey.c` that only calls `XGrabKey` for F9 and prints the key event (no toggle, no command, no IBus):
   - while Whisker Menu open, pressing F9 closes the menu with the same transient focus-loss sequence.
   - Therefore XFCE custom shortcuts, IBus hotkeys, and any other XGrabKey-based global shortcut all trigger the same Whisker bug.

4. Consequence for the F8 suggestion:
   - Plain unbound F8/F9/F10 are ignored by Whisker and do not close it.
   - Bound F8 (XFCE custom shortcut or IBus trigger) closes Whisker exactly like F12.
   - Switching the toggle key from F12 to F8 will **not** fix the root cause unless the focus-loss mechanism is addressed.

## Relevant Source Code

Whisker Menu source (v2.8.3): `/tmp/opencode/whisker/panel-plugin/window.cpp`

- `focus-in-event` handler: lines 106-111
- `focus-out-event` handler: lines 113-131
  - schedules `hide(true)` via `g_idle_add` and ignores cancellation
- `on_key_press_event`: lines 635-724 (only handles Escape/Left/Right/Up/Down; no F12 handler)
- Window is reparented by xfwm4; focus sits on an InputOnly GDK child (`0x140002b`), parent frame belongs to xfwm4.

Verified X11 focus trace during F12/raw-grab while Whisker open:
```
focus=0x140002b (Whisker GDK child)
focus=0x5e...  (xfwm4 frame of Whisker; transient / unmap revert)
focus=0x4200004 (previous window, e.g. OpenCode/Brave)
```

## Other Confirmed Problems / Targets

1. **Duplicate F12 registration in `setup.sh`**
   - `gsettings set org.freedesktop.ibus.general.hotkey triggers "['<Super>space', 'F12']"` (line ~80)
   - XFCE custom shortcut `/commands/custom/F12 = /usr/share/ibus-avro/toggle.sh` (lines ~82-88)
   - Both paths can fire/race; observed engine staying unchanged on some F12 presses (double-toggle/race) and toggling on others.
   - On XFCE, prefer a single registration path per shortcut; test single-trigger behavior before choosing.
   - **Status: fixed in `setup.sh`.** On XFCE only the custom F12 shortcut is registered; IBus trigger contains only `<Super>space`. Non-XFCE desktops keep `['<Super>space', 'F12']` in IBus triggers.

2. **xfsettingsd holds stale shortcut grabs after config removal/change**
   - Removing `/commands/custom/F12` via `xfconf-query -r` did not release the plain-F12 passive grab.
   - Restarting xfwm4 did not release it.
   - Only restarting `xfsettingsd` released/refreshed grabs.
   - Any installer/config reload logic must restart `xfsettingsd` (or account for this) after changing XFCE custom shortcuts.

3. **Whisker `stay-on-focus-out` workaround**
   - Property: `xfce4-panel /plugins/plugin-1/stay-on-focus-out` (bool, default false).
   - With `true`, a raw XGrabKey F9 no longer hides Whisker (menu stays `IsViewable`; focus returned to Whisker in that test), because focus-out no longer schedules hide.
   - **Caveat:** enabling this permanently changes normal behavior: clicking outside would no longer auto-close Whisker. Not acceptable as a default without additional handling (e.g. patch Whisker or a controlled workaround/refocus logic).
   - Earlier test with stay=true plus real F12 shortcut showed focus moving to previous window; retest after removing duplicate shortcut registration to separate effects.

## Recommended Fix Target

Best minimal correct fix is in Whisker's focus-out/focus-in logic, not in key selection or `toggle.sh`:

- In `/tmp/opencode/whisker/panel-plugin/window.cpp`, track the `g_idle_add` source id for the scheduled hide.
- On `focus-in-event`, remove/cancel the pending hide source (or in the idle callback check whether the window is still focused/active and visible before hiding).
- Keep hiding on genuine focus loss (click outside), so click-outside-to-close behavior remains unchanged.
- This requires deciding how to ship/patch Whisker on the machine (upstream patch / rebuilt `libwhiskermenu.so`); it is outside the `ibus-avro` repository unless a controlled installer workaround is added.

Secondary cleanup:
- In `setup.sh`, avoid registering F12 in both IBus triggers and XFCE custom shortcuts simultaneously.
- Ensure `xfsettingsd` is restarted after changing XFCE shortcut configuration.
- Update README/setup messages only after the actual fix/key choice is finalized.

## Current Machine State After Investigation

- Working tree: `develop` at `ccbba13`, plus this `findings.md` (uncommitted at time of writing).
- `master`: untouched at `a28a49b`.
- Live config restored to original:
  - `/commands/custom/F12 = /usr/share/ibus-avro/toggle.sh`
  - IBus `triggers = ['<Super>space']` on XFCE (F12 duplicate removed)
  - `/commands/custom/F8` removed
  - Whisker `stay-on-focus-out` removed (default false)
  - IBus daemon restarted; engine set to `ibus-avro`
- OpenCode window was restored from fullscreen via `wmctrl -i -r 69206020 -b remove,fullscreen`.
- Temporary investigation artifacts in `/tmp/opencode/`: `grabkey.c`, `focusmon2.c`, `f12_probe10.py`, `f12_matrix2.sh`, etc.

## Next Steps

1. Decide fix scope:
   - Patch Whisker focus-out cancellation (best behavior preservation), or
   - Implement a limited workaround and verify click-outside still closes.
2. Retest F12 (and optionally F8) with real shortcut after fix:
   - Whisker open + F12 -> engine toggles once, menu stays visible, search entry remains focused.
   - Normal app + F12 -> engine toggles once.
   - Clicking outside Whisker still closes menu.
3. Fix duplicate shortcut registration in `setup.sh`; test fresh install/config reload including `xfsettingsd` restart.
4. Keep changes on `develop` only; do not modify `master`.
