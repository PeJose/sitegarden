# Spec Delta

## ADDED Requirements

### Requirement: Self-monitoring
The server SHALL look once a minute at the lateness of the checks, disk, memory, the archiving of old rows, plugins, the services plugins depend on and undelivered notifications. The watchtower SHALL have a visible sign and an accessible name that says so only while something is wrong, and its details SHALL say what. This SHALL NOT change the count of healthy nodes.

#### Scenario: All is well
- **WHEN** nothing is wrong
- **THEN** the watchtower looks as it did

#### Scenario: GitHub is away for a moment
- **WHEN** GitHub cannot be reached for less than ten minutes
- **THEN** there is no sign

### Requirement: Notification about sitegarden itself
The server SHALL notify the devices that have notifications on when the checks have stopped or the disk is nearly full, at most once a day for each, also over a restart. It SHALL NOT notify for anything else about itself.

#### Scenario: Still full the next hour
- **WHEN** the disk stays full, or the server restarts
- **THEN** no second notification is sent that day
