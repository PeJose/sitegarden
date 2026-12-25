# Spec Delta

## ADDED Requirements

### Requirement: Acting from a web plugin
`act` SHALL send an action once and never again by itself, and tell a refusal apart from an answer that did not come. `useMode` SHALL say whether the server is in demo or read-only mode.

#### Scenario: The server does not answer
- **WHEN** the connection breaks after an action was sent
- **THEN** the result is `lost` and nothing is sent again

### Requirement: Asked before
Starting, repeating and cancelling a deploy SHALL ask first, naming the repo, workflow and branch, usable by thumb and by keyboard.

#### Scenario: Double tap
- **WHEN** the second tap of a double tap lands on the confirming button
- **THEN** nothing is started
