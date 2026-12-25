# Spec Delta

## ADDED Requirements

### Requirement: Focus mode
On a desktop choosing a node SHALL fade everything but its estate. On a phone this SHALL happen when the map flew to the node, and not for a tap on a pin. A tap on an empty spot, closing the card, or Esc SHALL end it.

#### Scenario: A problem elsewhere
- **WHEN** a node outside the estate is down or slow, before or during focus mode
- **THEN** its pin is as bright as without focus mode

#### Scenario: A failed path elsewhere
- **WHEN** the last deploy along a path outside the estate failed
- **THEN** its dashes and the pins at its ends are as bright as without focus mode, and the dashes cover neither a pin nor the name of the path

### Requirement: Keyboard navigation
The pins SHALL be one stop of the Tab key. Arrow keys SHALL go to the nearest pin in that direction, every pin SHALL be within reach of them, and the map SHALL bring it into view. Enter SHALL open the details. Esc SHALL close one thing for each press, the topmost first. No shortcut SHALL act while somebody types, or with a modifier other than that of Ctrl+K or ⌘K.

#### Scenario: Back from the details
- **WHEN** details that were opened with Enter are closed with Esc
- **THEN** the pin has the focus again
