# Spec Delta

## ADDED Requirements

### Requirement: A config repo
The project SHALL ship a template for a private repo that plans on pull requests, applies on merge, and opens one pull request with what was changed in the app. It SHALL reach the server over the tailnet with a generated API token, SHALL give nothing to pull requests from forks, and SHALL never run two applies at once or stop one halfway. No workflow of the public repo SHALL talk to a server.

#### Scenario: Two merges soon after each other
- **WHEN** a second pull request is merged while the first is being applied
- **THEN** the second apply waits, and the server ends up with the newest `main`

#### Scenario: A change in the app
- **WHEN** a plugin was switched in the app and "Bring home" runs
- **THEN** one pull request has the server's config, and after merging it the apply finds nothing to do

#### Scenario: main waits for an apply
- **WHEN** nothing was changed on the server and `main` has changes that it did not get yet
- **THEN** "Bring home" opens no pull request for them

#### Scenario: main has what Apply may not change
- **WHEN** nothing was changed on the server and Apply would be refused for what `main` has
- **THEN** "Bring home" fails and says that the change has to be taken out again

#### Scenario: Nobody knows whether main can be applied
- **WHEN** nothing was changed on the server, `main` has changes, and the plan could not be made because the server did not answer
- **THEN** "Bring home" fails and says to run it again, not to take the change out

### Requirement: Backup by hand
`deploy/update.sh backup` SHALL stop the app, pack its data into a file that only root can read, check that file, and start the app again also when any of this fails or is interrupted. It SHALL NOT run at the same time as an update.

#### Scenario: The backup fails
- **WHEN** the archive cannot be written or has no database in it
- **THEN** no file is left, the exit code is not 0, and the app runs again

#### Scenario: Interrupted while the app stops
- **WHEN** Ctrl-C is pressed or the terminal closes while the app is being stopped
- **THEN** the script waits for that stop, starts the app again and exits with an error

#### Scenario: The app cannot be stopped
- **WHEN** stopping the app fails, for a backup, an update or a restore
- **THEN** its data is neither packed nor replaced, and the exit code is not 0

### Requirement: Putting a backup back
`deploy/update.sh restore FILE` SHALL refuse a file that is no backup or is from a newer version, SHALL back up the present data first unless there is no database, and SHALL bring that back when the restore fails or the app does not answer with the restored data. A closed terminal SHALL NOT end it, nor an update that has begun to replace the app.

#### Scenario: Restore
- **WHEN** an older backup is put back
- **THEN** the app runs with its data, and a new backup has what was there before

#### Scenario: The old data does not work
- **WHEN** the app does not answer after the restore
- **THEN** the data from before is back, the app runs with it, the exit code is not 0, and the backup of it is named

### Requirement: The running version is kept
`deploy/update.sh recreate` SHALL apply a changed Compose file to the app without changing its version. After an update or `sg deploy`, the local tag `latest` SHALL be the version that runs.

#### Scenario: An older image called latest
- **WHEN** the app runs a newer version than the local `latest` and `recreate` is run
- **THEN** the running version starts again, and `latest` names it

### Requirement: Replacing the sample map
The project SHALL ship a valid config without the `mock` plugin. Applied in place of a map of which it shares no project, it SHALL be laid out as a new map around the watchtower, and nothing SHALL be checked or notified for the projects that are gone.

#### Scenario: From the sample map
- **WHEN** the starter config is applied to a server with the sample map
- **THEN** demo mode is off, only the new nodes have a status, and devices and tokens are kept
