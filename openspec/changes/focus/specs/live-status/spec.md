# Spec Delta

## ADDED Requirements

### Requirement: Edge health
A path whose last deploy failed SHALL be shown with red dashes until a later deploy along it succeeds, and the details of both ends SHALL say so in words. The server SHALL be the source and SHALL keep it over a restart. A cancelled deploy SHALL change nothing; when a run was cancelled as it went again, its attempt before SHALL count. While the source refuses, or has not answered for a day, no path SHALL be red.

#### Scenario: Opened later
- **WHEN** a page is opened or reloaded after a deploy failed
- **THEN** its path is dashed

#### Scenario: The next one gets through
- **WHEN** a later deploy along the path succeeds
- **THEN** the dashes are gone on every open page without a reload

#### Scenario: GitHub is away
- **WHEN** GitHub does not answer for less than a day
- **THEN** the dashes stay as they are
- **WHEN** the token is refused or the repo is gone, and later GitHub answers again
- **THEN** the dashes are gone meanwhile, and back if the last deploy is still a failed one

### Requirement: Heartbeat
When a check result arrives for a healthy node in view, the node SHALL take one slow breath. A node that is down SHALL be dark and SHALL NOT move, and SHALL differ from paused and unknown by more than colour.

#### Scenario: Nothing arrives
- **WHEN** no check result arrives
- **THEN** no node moves and nothing is drawn
