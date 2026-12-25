# Spec Delta

## ADDED Requirements

### Requirement: The server says who it is
`GET /api/status` SHALL contain `server` with the running version and the time it started. A page SHALL work without it.

#### Scenario: An older server
- **WHEN** the answer has no `server`
- **THEN** the watchtower's card leaves out the version and the uptime
