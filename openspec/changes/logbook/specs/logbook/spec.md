# Spec Delta

## ADDED Requirements

### Requirement: Deploys list
The app SHALL list the deploys of all followed workflows, newest first with running ones on top, from what the server already holds. Opening the list SHALL NOT cause a request to GitHub. The list SHALL be bounded and SHALL survive a restart.

#### Scenario: Nothing is set up
- **WHEN** no deploy workflow is followed
- **THEN** one sentence says how to start, and there is no table

#### Scenario: A deploy ends
- **WHEN** a running deploy ends while the list is open
- **THEN** its row says how it ended, where it was

#### Scenario: GitHub gives a new deploy its id
- **WHEN** the run of a deploy just started becomes known
- **THEN** its row stays where it is

### Requirement: Activity list
The app SHALL show status changes, deploys, actions of people, config revisions and app updates as one time line, page by page without gaps or duplicates, and SHALL filter it by kind and by estate or node. Repeated changes of one node SHALL be one line that can be opened.

#### Scenario: Equal times
- **WHEN** several entries with the same time lie on the border of two pages
- **THEN** each is shown exactly once

#### Scenario: A generated API token
- **WHEN** a generated API token asks for the list
- **THEN** it gets no entry of the audit log and is told so by `people: false`

#### Scenario: Something happens while the list is open
- **WHEN** new entries arrive
- **THEN** no row moves and none is covered until the button for them is pressed

### Requirement: Lists
Every list SHALL have a text filter, SHALL be reachable from the menu, the command bar and the plain view, and a row SHALL lead to its node. At 320 px nothing SHALL scroll sideways and every target SHALL be at least 44 px high.

#### Scenario: A row
- **WHEN** a row of any list is chosen
- **THEN** the list closes and the node is chosen on the map
