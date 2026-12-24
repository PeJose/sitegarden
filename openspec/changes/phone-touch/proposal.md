# Proposal

## Why

The phone layout stops at 760 px of width, so a phone held sideways gets the desktop panel over most of its map. Node details open as a card that only closes by tapping the map, can hide the pin they belong to, and many targets are smaller than a finger (plan M2 items 2, 6 and 7).

## What Changes

- One rule decides on the phone layout, for the code and the styles alike: narrower than 760 px, or a touch screen lower than 500 px. It sets the class `phone` on the page. While a text input has the focus the decision waits, because the on-screen keyboard can shrink the page.
- Sideways, the menu and the node details are sheets of 360 px at the left, with the map beside them. Safe areas at the left and right are respected.
- Turning the phone keeps the middle of the map, the open node and the menu as they were.
- Node details are a sheet with a handle, a close button and scrolling content. They close by swipe down, a tap on the map, the button or Esc. The menu and the details share one drag logic. Opening the menu closes the details.
- Picking a node moves the map when its pin would be under the sheet or a screen edge.
- A tap picks the nearest pin within 22 px of the finger. Pins look the same. Everything else that can be tapped is at least 44x44 px, and inputs have 16 px text.
- Double-tap zooms in around the finger, double-tap and drag zooms continuously, a two-finger tap zooms out. A tap on a pin is never delayed to wait for a second one, never zooms, and never presses what opens under the finger.
- The page behind Settings, and the map behind the open menu, are inert.
- With reduced motion, zoom steps, flights and sheets jump to their end.
- Lists and Settings fit 320 px without sideways scrolling.

## Not in this change

- Inertia after a pan: the map has none today.
- Opening a pin with the keyboard (M3, keyboard navigation).
- Measurements on a real phone.

## Impact

- New `src/lib/layout.ts`, `src/lib/usePhone.ts`, `src/map/taps.ts`, `src/ui/useSheetDrag.ts`, `src/ui/NodeSheet.tsx`; changes in `src/lib/view.ts`, `src/map/`, `src/ui/`, `src/App.tsx`, `src/index.css`. The server's tile plan and the desktop layout are unchanged.
