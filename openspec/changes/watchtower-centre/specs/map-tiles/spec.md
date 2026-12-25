# Spec Delta

## ADDED Requirements

### Requirement: An update keeps the map
A map with stored places SHALL keep them, and SHALL NOT be drawn again because of the watchtower.

#### Scenario: From 1.11
- **WHEN** a server with a drawn map is updated
- **THEN** no estate moves and there is no tile to draw

### Requirement: Arrange the map
Settings, Advanced, and `sg arrange` SHALL offer to lay the map out around the watchtower. They SHALL say beforehand that estates move and that the whole map is drawn again, and SHALL ask. It SHALL be refused in read-only mode and for generated API tokens, and SHALL be recorded in the audit log.

#### Scenario: While it is drawn
- **WHEN** the new map is not complete, also after a restart
- **THEN** every page shows the earlier map

#### Scenario: Taken back
- **WHEN** the owner goes back to the earlier map
- **THEN** the estates stand where they stood, and nothing has to be drawn if the new map was not complete yet
