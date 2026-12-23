# Spec Delta

## ADDED Requirements

### Requirement: No recomputation during gestures
While the owner pans or pinches, the browser SHALL only apply the new viewport (GPU draw and CSS transforms) and SHALL NOT render map components or lay out the map. Labels, pins and chips SHALL scale with the map during the gesture and SHALL be laid out for the exact zoom once it has rested for 200 ms. A new map release from the server (more tiles rendered) MAY still render them at any time.

#### Scenario: Pan
- **WHEN** the owner pans the map
- **THEN** no map component renders during the pan, also when new tiles come into view

#### Scenario: Pinch
- **WHEN** the owner pinches the map and then holds still
- **THEN** no map component renders until 200 ms after the zoom has rested, and then names, pins and chips have their normal on-screen size
