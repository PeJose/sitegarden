# Spec Delta

## ADDED Requirements

### Requirement: Down and back up
The server SHALL notify every subscribed device when a node is confirmed down and when it is ok again, and SHALL NOT notify for any other status.

#### Scenario: Confirmed
- **WHEN** a check fails and fails again 30 seconds later
- **THEN** one "is down" notification is sent with the project and the reason

#### Scenario: One bad result
- **WHEN** the second result is not down
- **THEN** nothing is sent, then or when the node is ok

#### Scenario: Recovery
- **WHEN** a node that was reported down has no failing check left and a check says ok
- **THEN** one "is back up" notification takes the place of the first

#### Scenario: Restart during an outage
- **WHEN** the server restarts while a node is down
- **THEN** "down" is not sent again, and "back up" is sent once the node is ok

#### Scenario: Old results
- **WHEN** a config change or an update makes the server announce a status that began long ago
- **THEN** nothing is sent

#### Scenario: Many at once
- **WHEN** five or more nodes go down within five minutes
- **THEN** they share one notification, updated in silence, and share the one that says they are back

#### Scenario: Phone off during a shared outage
- **WHEN** the phone, or the server, was offline for part of an outage and the nodes are back
- **THEN** no "is down" notification stays on the phone

### Requirement: Delivery never disturbs checks
Sending SHALL run apart from the checks, with time limits, a few retries that honour `Retry-After`, and at most three requests at once.

#### Scenario: Device is gone
- **WHEN** a push service answers 404 or 410
- **THEN** the device is deleted

#### Scenario: Newer status
- **WHEN** a node changes again before an earlier message was delivered
- **THEN** only the newer one is delivered

### Requirement: Devices belong to people
Only a signed-in user SHALL add, list, test or remove devices, and only their own. API tokens SHALL NOT.

#### Scenario: Internal address
- **WHEN** a client subscribes with an endpoint that is not https, or that is or resolves to an internal address
- **THEN** it is refused, or nothing is sent to it

#### Scenario: Removed from another device
- **WHEN** a device that was removed in Settings opens the app
- **THEN** its notifications stay off until they are turned on there again

### Requirement: Plain settings
Settings SHALL ask for permission only on a tap, and SHALL say what to do when notifications cannot be turned on.

#### Scenario: iPhone in the browser
- **WHEN** Settings is opened in Safari on an iPhone, not from the home screen
- **THEN** it says to add sitegarden to the home screen first
