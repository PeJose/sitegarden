# Spec Delta

## ADDED Requirements

### Requirement: Off until asked for
The server SHALL send no request to GitHub's API and SHALL NOT change any node's status because of this plugin until the config's `plugins:` lists it.

#### Scenario: Upgrade
- **WHEN** a server with repo nodes is updated and its config is unchanged
- **THEN** their statuses, checks and details are what they were

### Requirement: CI status
A repo node SHALL be `degraded` while the newest run with a verdict of any active workflow on the default branch failed, and SHALL NOT be `down` or `working` because of GitHub.

#### Scenario: Running after a failure
- **WHEN** a workflow failed and a new run or a re-run of it is in progress
- **THEN** the node stays `degraded` and the details show the run as running

#### Scenario: Cancelled or skipped
- **WHEN** the newest run of a workflow was cancelled or skipped and the one before passed
- **THEN** the node is `ok`

#### Scenario: Disabled workflow
- **WHEN** a failing workflow is disabled or deleted
- **THEN** it no longer counts

#### Scenario: Another check is down
- **WHEN** another check of the node is `down`
- **THEN** the node is `down`

#### Scenario: Older runs unseen
- **WHEN** no failure is known and GitHub has older runs than the server ever saw
- **THEN** the node is `ok` and neither "passed" nor "no CI runs" is said

### Requirement: Shared request budget
Requests for all repos SHALL share one queue and one limit, SHALL be conditional when an earlier answer is known, and SHALL stop until the time given by `Retry-After` or `X-RateLimit-Reset` when GitHub says the limit is used up, counted by GitHub's clock.

#### Scenario: Limit used up
- **WHEN** GitHub refuses one repo because of the limit
- **THEN** no repo is asked about before the reset, and the last data stays with its age

### Requirement: Problems in plain words
The details SHALL say what is wrong and what to do when the token is missing, unreadable, refused or lacks a permission, when the repo is not found, and when it was renamed.

#### Scenario: GitHub does not answer
- **WHEN** GitHub cannot be reached for less than a day
- **THEN** the status and the data stay and the details say how old they are

### Requirement: The token stays on the server
The value of `GITHUB_READ` SHALL NOT appear in answers to the browser, events, logs, stored data or notifications, and SHALL be sent only to api.github.com.

### Requirement: Untrusted text
Text from GitHub SHALL be shown as plain text, on one line and cut to a fixed length, and links SHALL open only https://github.com.

#### Scenario: Hostile commit message
- **WHEN** a commit message holds markup, control characters or thousands of characters
- **THEN** it is shown as text, cut, without the control characters

### Requirement: Small storage
A look that finds nothing new SHALL add no event and no history row.
