# Spec Delta

## MODIFIED Requirements

### Requirement: Watchtower
The map SHALL show sitegarden itself as a watchtower clear of plots, names, chips and path labels. On a map where no estate has a stored place it SHALL be the centre, with a clearing that estates, streets and houses leave free, and SHALL stay there. On other maps it SHALL take a free spot near the middle of the estates and SHALL keep it until something reaches it. It SHALL NOT be part of the config, the node count, statuses or alerts. Its state SHALL show in its shape and in its accessible name, and at rest nothing about it SHALL move.

#### Scenario: Its card
- **WHEN** it is tapped, clicked or chosen with Enter
- **THEN** a card shows the version, how long the server has been running and when the last check ran

#### Scenario: The map grows
- **WHEN** an estate is added or removed
- **THEN** the watchtower and the other estates stay where they are
