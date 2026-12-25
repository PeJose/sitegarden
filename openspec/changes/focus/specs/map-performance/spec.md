# Spec Delta

## MODIFIED Requirements

### Requirement: Performance fixes do not change the look
Performance fixes SHALL NOT visibly change the map compared with the v4.2 Light and Night boards, and SHALL keep every existing animation (lanterns, wash fade) with its current look and timing. By owner decision (2026-11-23), stars are static (no twinkle) and campfires are removed. Since 1.8.0 a steady glow takes the place of the marching dashes on the path of a deploy. Since 1.9.0 one breath for each check result takes the place of the endless ring of a pin.

#### Scenario: Side-by-side check
- **WHEN** screenshots of `?still=1` in light and night are taken before and after the change at the same viewport
- **THEN** they match apart from animation phase
