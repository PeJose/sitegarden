# Spec Delta

## ADDED Requirements

### Requirement: The last outcome
A plugin SHALL be able to say how the last deploy of a node ended. The host SHALL keep failed ones over a restart, tell open pages when one changes, and forget them when the check leaves the config.

#### Scenario: Said again
- **WHEN** a plugin reports the same outcome twice
- **THEN** no second event is sent
