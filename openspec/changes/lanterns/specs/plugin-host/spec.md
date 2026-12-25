# Spec Delta

## ADDED Requirements

### Requirement: Pulses
A plugin SHALL be able to say that something momentary happened at a node. The host SHALL send `flow.pulse` once for each edge of that kind which leaves the node, to open pages only, at most once a second for each edge, and SHALL NOT store it.

#### Scenario: A burst
- **WHEN** a plugin sends 50 pulses for one node within a second
- **THEN** each edge gets one event
