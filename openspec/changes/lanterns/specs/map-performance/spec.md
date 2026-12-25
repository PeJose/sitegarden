# Spec Delta

## MODIFIED Requirements

### Requirement: Animations run only while something moves
Ambient and flow animations (deploy lanterns, check pings, webhook flashes, down pulses, flicker) SHALL run only while their cause is active, on the screen and visible (no hidden tab, no page over the map). They SHALL render no component and ask for no frames of their own. Under `prefers-reduced-motion: reduce`, also when it is chosen while the page is open, nothing SHALL travel or repeat; a deploy SHALL show as a steady glow on its path, and single fades are allowed.

#### Scenario: Deploy flow ends
- **WHEN** a deploy flow on an edge finishes
- **THEN** its lantern ends within a few seconds and no frames are drawn for it afterwards

#### Scenario: Hidden tab
- **WHEN** the tab is hidden
- **THEN** no animation frames are produced until it is visible again

#### Scenario: Off the screen
- **WHEN** the whole path of a deploy is outside the visible map
- **THEN** nothing is drawn for it until it is visible again

#### Scenario: Reduced motion
- **WHEN** the OS requests reduced motion
- **THEN** status is still shown by colour, shape and label, and a deploy by a steady glow

### Requirement: Performance fixes do not change the look
Performance fixes SHALL NOT visibly change the map compared with the v4.2 Light and Night boards, and SHALL keep every existing animation (lanterns, pulses, wash fade) with its current look and timing. By owner decision (2026-11-23), stars are static (no twinkle) and campfires are removed. Since 1.8.0 a steady glow takes the place of the marching dashes on the path of a deploy.

#### Scenario: Side-by-side check
- **WHEN** screenshots of `?still=1` in light and night are taken before and after the change at the same viewport
- **THEN** they match apart from animation phase
