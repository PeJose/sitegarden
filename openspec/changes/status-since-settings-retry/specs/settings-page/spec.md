# Spec Delta

## ADDED Requirements

### Requirement: Settings recovers from failed requests
When a request for the versions, the tokens or the update status fails, or is not answered within 10 seconds, the settings page SHALL send it again twice after short waits, and then show a message with a "Try again" button for that section.

#### Scenario: One failed request
- **WHEN** the first request fails and the next one succeeds
- **THEN** the page shows the data without the owner doing anything

#### Scenario: Server keeps failing
- **WHEN** every try fails
- **THEN** the section says it could not load and "Try again" starts over

#### Scenario: Not allowed to manage tokens
- **WHEN** the server answers 403 for the tokens
- **THEN** the page says "Sign in to manage tokens." without trying again
