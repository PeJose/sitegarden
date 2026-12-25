# Spec Delta

## ADDED Requirements

### Requirement: Audit log
Every request that changes something SHALL be recorded with time, person, action, target and result, also when it was refused or failed. The log SHALL be bounded and hold no secret.

#### Scenario: Many refusals
- **WHEN** the same refused request comes again within an hour
- **THEN** a counter goes up, and refusals never push other entries out

#### Scenario: A server that stopped
- **WHEN** the server stops during an action
- **THEN** its entry says that the result is not known

#### Scenario: Reading it
- **WHEN** a generated API token asks for the log
- **THEN** the server answers 403

### Requirement: Read-only mode
With `SITEGARDEN_READ_ONLY=1` the server SHALL refuse every request that changes something, a route added later included. Viewing, "Check now", planning, looking for updates, signing in and out, and notifications of one's own device SHALL still work.

#### Scenario: A deploy in read-only mode
- **WHEN** somebody asks for a deploy
- **THEN** the server answers 403, sends nothing to GitHub and records the attempt

### Requirement: Requests from other sites
The server SHALL refuse a request that is not a read when the browser marks it as coming from another site.

#### Scenario: Tailscale mode
- **WHEN** a page of another website posts to the API in a signed-in person's browser
- **THEN** the server answers 403
