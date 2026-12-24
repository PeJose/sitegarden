# Spec Delta

## ADDED Requirements

### Requirement: Tap gestures
On touch the map SHALL zoom in around the finger on a double tap, zoom with the finger on a double tap that is held and dragged, and zoom out on a tap with two fingers.

#### Scenario: Single tap on a pin
- **WHEN** the owner taps a pin
- **THEN** its details open on release, without waiting for a second tap

#### Scenario: Double tap on a pin
- **WHEN** the owner taps the same pin twice
- **THEN** its details stay open and the zoom does not change, also when the sheet or the map has moved under the finger in between

#### Scenario: Near miss, then the pin
- **WHEN** the owner taps the map beside a pin and then the pin, however soon
- **THEN** its details open and the zoom does not change

#### Scenario: Details open under the finger
- **WHEN** a tap opens details that cover the place of the tap at once
- **THEN** no link or button in them is pressed by that tap

#### Scenario: Touch taken over by the system
- **WHEN** a touch on a pin is cancelled
- **THEN** nothing is picked

#### Scenario: Pinch
- **WHEN** two fingers move apart or together
- **THEN** the map zooms with them, and lifting them does not count as a tap

### Requirement: Reduced motion
With `prefers-reduced-motion` the map SHALL jump to the end of a zoom step or a flight.

#### Scenario: Zoom button
- **WHEN** the owner prefers reduced motion and presses "Zoom in"
- **THEN** the map shows the new zoom at once
