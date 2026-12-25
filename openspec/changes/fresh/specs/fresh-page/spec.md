# Spec Delta

## ADDED Requirements

### Requirement: The page follows the version of the server
An open page SHALL notice when the server runs another version than its own, newer or older, without asking on a timer. It SHALL save the new page and its files before it loads them, and SHALL keep the address and what was open. It SHALL load by itself only when hidden, right after somebody came back to it, or after an update followed in Settings; else it SHALL offer a button. It SHALL NOT load by itself while text is typed, a new token is shown, a question is open or an update runs, nor more than once for each version in a tab. It SHALL stop when somebody starts to use the page before the new one is there.

#### Scenario: Back from the background
- **WHEN** the app is opened again after the server was updated
- **THEN** it shows the new version at the same place, without a press

#### Scenario: A proxy keeps the old page
- **WHEN** the server says a new version but gives the old page
- **THEN** the page is not loaded again

### Requirement: Settings is current
Settings SHALL read everything it shows again when the app becomes visible, when the connection returns, on its refresh button and on a pull from the top, and SHALL keep what is on the screen, typed text, a shown token and the focus meanwhile. When it is closed it SHALL ask for nothing.

#### Scenario: A weak line
- **WHEN** an answer takes longer than four seconds
- **THEN** the page says so and how old its data is, and the answer replaces that when it comes

### Requirement: Offline is never for good
Whatever finds that the server does not answer, the app SHALL ask again by itself until it does. With no answer at all it SHALL show the saved map about two seconds after it is opened or reloaded.

#### Scenario: A refresh fails once
- **WHEN** the statuses cannot be read while the event stream stays open
- **THEN** the app is live again soon after the server answers, without a press

### Requirement: Outside services hold up nobody
A request that a person waits for SHALL be answered within about three seconds, also when GitHub or a push service does not answer.

#### Scenario: GitHub hangs
- **WHEN** "Check for updates" is pressed and GitHub does not answer
- **THEN** the page says "Still checking…" and shows the result when the check ends
