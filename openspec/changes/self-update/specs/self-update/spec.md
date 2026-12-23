# Spec Delta

## ADDED Requirements

### Requirement: Updates from Settings
A signed-in owner SHALL be able to update the server to the newest release from Settings, when the updater is installed on the host. API tokens SHALL NOT be able to.

#### Scenario: Update
- **WHEN** the owner presses Update
- **THEN** the data is backed up, the new version starts, and the page reloads on it

#### Scenario: The new version does not start
- **WHEN** the new version does not answer within two minutes
- **THEN** the previous version and its data are restored, and Settings says so

#### Scenario: No updater on the host
- **WHEN** the updater has not been seen for five minutes
- **THEN** Settings shows how to install it and offers no button

### Requirement: Automatic updates are opt-in
Automatic updates SHALL be off by default, and SHALL skip major versions and versions that were rolled back.

### Requirement: The host does not trust the app
The updater SHALL accept only a newer `x.y.z` version of the one configured image, whatever the app asks for.
