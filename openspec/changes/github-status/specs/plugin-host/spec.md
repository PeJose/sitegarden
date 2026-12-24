# Spec Delta

## ADDED Requirements

### Requirement: Checks with details
A check SHALL be able to choose its nodes (`when`), name its statuses (`words`), offer details for the node card (`details`), tell a run somebody asked for from a timed one, skip a run, and say that a result repeats the last one.

#### Scenario: Same result
- **WHEN** a timed run returns `same` with the stored status and detail
- **THEN** only the time of the stored result changes, no event is stored, and open pages learn the new time

#### Scenario: Slow service
- **WHEN** a `serial` check waits for a slow or hung service on many nodes
- **THEN** other checks run on time

#### Scenario: Details of another node
- **WHEN** details are asked for a check that does not run on that node
- **THEN** the server answers 404

### Requirement: State of a secret
`ctx.secret(name)` SHALL say whether a permitted secret is set, missing or unreadable, never its value.
