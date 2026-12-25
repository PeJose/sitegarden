# Spec Delta

## ADDED Requirements

### Requirement: Actions
A plugin SHALL be able to register actions that its manifest names in `permissions.actions`. The host SHALL check who asks, refuse them in read-only and demo mode, and record them.

#### Scenario: An action that is not in the manifest
- **WHEN** a plugin registers it
- **THEN** the plugin fails to load

### Requirement: Flows
A plugin SHALL be able to say that something started and finished at a node. The host SHALL send `flow.started` and `flow.finished` once each, with the edge and the times.

#### Scenario: Started again after a restart
- **WHEN** a flow that is known is started again
- **THEN** no second event is sent

### Requirement: Shared line
Checks with the same `serial` line SHALL together take at most one place among the running checks, and the others SHALL go past those that wait.

#### Scenario: A slow service
- **WHEN** ten looks at a service that does not answer are due
- **THEN** every other check still runs at once
