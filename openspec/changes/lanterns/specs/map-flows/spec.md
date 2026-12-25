# Spec Delta

## ADDED Requirements

### Requirement: Deploy lantern
While a deploy is under way the map SHALL show a lantern on the path from the repo to the site, at a place that follows from the start of the deploy. It SHALL end in green after a success, in red after a failure, without a colour otherwise, and SHALL then be removed.

#### Scenario: Opened in the middle
- **WHEN** a page is opened, reloaded or reconnected during a deploy
- **THEN** the lantern is there, where it is by then

#### Scenario: The end was missed
- **WHEN** a deploy ended while the page had no connection
- **THEN** the lantern is gone as soon as the server has answered, and no lantern is shown while it does not answer

### Requirement: Watchtower
The map SHALL show sitegarden itself as a watchtower clear of plots, names and chips. It SHALL NOT be part of the config, the node count, statuses, alerts, stored positions or tiles.

#### Scenario: Its card
- **WHEN** it is tapped, clicked or chosen with Enter
- **THEN** a card shows the version, how long the server has been running and when the last check ran

### Requirement: Check pings
When a check has run, stored or not, a dot SHALL fly from the watchtower to the node and back. At most 8 SHALL fly together, with at least 20 seconds between two waves; a check asked for on a node flies at once.

#### Scenario: Check everything with 100 nodes
- **WHEN** 100 results arrive within a moment
- **THEN** one wave of at most 8 dots flies

#### Scenario: Sent again after a break
- **WHEN** missed events arrive after a reconnect
- **THEN** no dots fly for them

### Requirement: Webhook flash
A `flow.pulse` event SHALL show as one short flash along its edge.

#### Scenario: Nobody looks
- **WHEN** it arrives while the map cannot be seen
- **THEN** nothing is shown, then or later

### Requirement: Decoration stays out of the way
What travels SHALL never take a tap or a click and SHALL be hidden from screen readers; the same information SHALL be there in words.

#### Scenario: A lantern over a pin
- **WHEN** the pin is tapped
- **THEN** its details open
