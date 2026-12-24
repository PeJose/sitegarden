# Spec Delta

## ADDED Requirements

### Requirement: Turn a bundled plugin on
Settings SHALL list bundled plugins that offer it with a switch and the state of their secrets, and the switch SHALL store a new config revision. Only a signed-in user or the server's own API token may use it.

#### Scenario: Turned on
- **WHEN** the owner turns on GitHub status
- **THEN** `plugins:` of the new revision lists it, the rest of the config and its comments stay, and the page reloads with it
