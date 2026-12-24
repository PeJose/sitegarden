# Spec Delta

## ADDED Requirements

### Requirement: Pinned deploys
A deploy SHALL be a `workflow_dispatch` of the workflow and branch in the node's `deploy:`, in the node's repo, without inputs. A request SHALL carry only a node id, to run again or cancel a run id, and the repo, workflow and branch that the person was shown, which the server SHALL only compare with the config.

#### Scenario: A request that names more
- **WHEN** a request has a field that chooses a repo, workflow, branch or input
- **THEN** the server answers 400 and nothing is sent to GitHub

#### Scenario: Changed while the question was open
- **WHEN** what the person was shown is not what the config says now
- **THEN** the server answers 409 with the new target, and nothing is sent to GitHub

#### Scenario: A generated API token applies a config
- **WHEN** it changes `auth:`, `plugins:`, or the deploy workflow or repo of a node
- **THEN** it is refused with the section or node and what to do instead, and `sg plan` warned of it

#### Scenario: Not set up
- **WHEN** `GITHUB_DEPLOY` or `deploy:` is missing
- **THEN** nothing can be started and the node details say why

### Requirement: Known runs only
The server SHALL act on a run only when it is in the list it read for the pinned workflow and branch: cancel a running one, run again the newest one when it failed.

#### Scenario: Forged run id
- **WHEN** a request names a run of another repo, workflow or branch, or one never listed
- **THEN** it is refused, recorded, and nothing is sent to GitHub

### Requirement: One start for one wish
There SHALL be at most one start at a time per repo, workflow and branch. A writing request SHALL never be sent again by itself.

#### Scenario: Double tap or two browsers
- **WHEN** a second start arrives while one is on its way, a run is in progress or a minute has not passed
- **THEN** it is refused and GitHub gets one request

#### Scenario: A long queue
- **WHEN** a start has waited more than a minute for its turn
- **THEN** nothing is started and the answer says so

#### Scenario: Lost answer
- **WHEN** GitHub's answer to a start never comes, or the server stops before it does
- **THEN** nothing is sent again, the details say that it is not known, and the server looks for the run

### Requirement: The right run
The server SHALL follow the run whose id GitHub gave. Without one it SHALL claim a run only when exactly one new run was started by hand, and otherwise say that it was not found.

#### Scenario: Two new runs
- **WHEN** the answer had no id and two runs started by hand appear
- **THEN** neither is called the one started here

### Requirement: Separate tokens
`GITHUB_DEPLOY` SHALL be used only for the three writing requests and `GITHUB_READ` only for reading. Neither SHALL appear in answers, logs, events or the audit log.

#### Scenario: Redirect
- **WHEN** GitHub answers a writing request with a redirect
- **THEN** it is not followed and the start counts as failed

### Requirement: Deploy status
While a deploy runs the repo SHALL be `working`, after a failed one `degraded` with "Deploy failed", and never `down`. The site SHALL be shown as deploying only over a healthy status.

#### Scenario: The site is down during a deploy
- **WHEN** a site is down and a deploy runs
- **THEN** the site shows that it is down

#### Scenario: The site fails during its deploy
- **WHEN** a check of the site fails while the deploy runs
- **THEN** "down" is sent only when it still fails after the deploy, or 15 minutes after the outage began, also when deploys follow each other

#### Scenario: Restart in the middle
- **WHEN** the server restarts while a deploy runs
- **THEN** it follows the same run to its end

#### Scenario: Another workflow or branch in the middle
- **WHEN** the node's workflow, branch or repo changes while a deploy runs
- **THEN** that deploy is no longer shown and the site is checked; when it is changed back, it is shown again

### Requirement: Following at a fair pace
A running deploy SHALL be read more often than the rest, within the shared request limit, and the pace SHALL return to normal when it ends.

#### Scenario: Outage checks meanwhile
- **WHEN** GitHub is slow while deploys are followed
- **THEN** all looks at GitHub together take one place among the running checks

### Requirement: Choosing the workflow
A signed-in person SHALL be able to choose the workflow in the node details from those that can be started by hand, pinned to the default branch, and to turn deploys off again.

#### Scenario: Anything not offered
- **WHEN** the choice is not one the server has just offered
- **THEN** it is refused and the config stays as it is
