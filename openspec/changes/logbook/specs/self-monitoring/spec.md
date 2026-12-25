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

#### Scenario: One service is slow
- **WHEN** only the checks that wait for each other at one service are behind
- **THEN** the sign names that service, and nothing is sent

### Requirement: Full disk
With a full disk the server SHALL keep running its checks and show their results on open pages, and SHALL store again once there is room.

#### Scenario: An outage begins while the disk is full
- **WHEN** a node goes down and comes back, whether there is room again in between or not
- **THEN** there is exactly one notification for each, as long as the server is not restarted while the disk is full

#### Scenario: Room again
- **WHEN** space is freed
- **THEN** the next results are stored without a restart

### Requirement: Notification about sitegarden itself
The server SHALL notify the devices that have notifications on when the checks have stopped or the disk is nearly full, at most once a day for each, also over a restart. It SHALL NOT notify for anything else about itself.

#### Scenario: Still full the next hour
- **WHEN** the disk stays full, or the server restarts
- **THEN** no second notification is sent that day

#### Scenario: It is over already
- **WHEN** the checks were late at one look and are not at the next, as after the machine was paused
- **THEN** no notification is sent

#### Scenario: The config did not load
- **WHEN** there is still no config ten minutes after the start
- **THEN** it counts as checks that have stopped; a config without checks does not
