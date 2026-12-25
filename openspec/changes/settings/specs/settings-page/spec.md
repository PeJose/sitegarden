# Spec Delta

## MODIFIED Requirements

### Requirement: Settings page
The app SHALL serve Settings at `/settings` with the categories General, Notifications, Integrations, Security and Advanced, each at an address of its own that can be opened directly and reloaded. It SHALL show app, plugin API, web SDK and renderer versions, the config revision with time and source, demo mode, and every plugin with its version and either "loaded" or "failed to load", and SHALL NOT send a plugin's failure reason to the browser. Each part SHALL load by itself.

#### Scenario: Failed plugin
- **WHEN** a plugin fails to load
- **THEN** Integrations shows "failed to load" for it and the reason appears only in the server log

#### Scenario: One request fails
- **WHEN** the tokens cannot be loaded
- **THEN** their place offers to try again, and everything else is there

### Requirement: Debug controls off the map
The map SHALL NOT show debug controls; the demo controls SHALL live in Settings under Advanced, in demo mode only.

#### Scenario: Map view
- **WHEN** the owner opens `/`
- **THEN** there is no `mock` debug tab on the map

## ADDED Requirements

### Requirement: One level at a time
On an upright phone Settings SHALL open as a list with one line about the state of each category. The back button, the back gesture and Esc SHALL lead from a category to the list and from there to the map, and SHALL NOT leave the app from within Settings. The focus SHALL go to the heading of a category that opens, and back to its row in the list. On wider screens the list SHALL stay beside the category.

#### Scenario: Opened with an address
- **WHEN** `/settings/security` is opened on a phone and the owner goes back twice
- **THEN** the list is shown, then the map

#### Scenario: An open question
- **WHEN** Esc is pressed while "Revoke?" is open
- **THEN** the question is gone, the token stays, and the category stays open

### Requirement: Less motion
Settings SHALL offer to reduce motion as the device asks or always, SHALL keep the choice in the browser, and SHALL apply it at once.

#### Scenario: A deploy is under way
- **WHEN** "Always" is chosen
- **THEN** its lantern is gone and its path glows

### Requirement: What needs a look
A problem of sitegarden itself or an update that waits SHALL be said in the list at the category it belongs to. The button that opens Settings SHALL be marked only for a problem that does not pass by itself.

#### Scenario: An update waits
- **WHEN** a newer version is available
- **THEN** General says so, and the button has no mark
