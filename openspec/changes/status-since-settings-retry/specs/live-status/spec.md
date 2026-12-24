# Spec Delta

## ADDED Requirements

### Requirement: Start of a status
`GET /api/status` SHALL give for every node with results the time its current status began, counting only the checks the current config runs, however long ago that was. `node.status` events SHALL carry the same time as `since`.

#### Scenario: Down for days
- **WHEN** a site checked every minute has been down for three days
- **THEN** its status began three days ago

#### Scenario: Restart
- **WHEN** the server restarts and the status of a node is unchanged
- **THEN** its start stays the same and no `node.status` event is sent

#### Scenario: Old results archived
- **WHEN** the results from the start of a status have moved to the archive
- **THEN** its start stays the same

#### Scenario: Check removed from the config
- **WHEN** the only failing check of a node is removed and its other check has passed since Monday
- **THEN** the node is `ok` since Monday

#### Scenario: Older version in between
- **WHEN** an older version ran on the same data for a while and the newer one starts again
- **THEN** status changes from that time count

### Requirement: Page opened while the server starts
`GET /api/status` SHALL answer 503 until the config is loaded. A page that gets no statuses SHALL draw the map anyway and ask again until it has them.

#### Scenario: Refresh during a restart
- **WHEN** the owner opens the map while the server is still starting
- **THEN** the pins show their statuses soon after it is ready, without a reload
