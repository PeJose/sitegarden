# Spec Delta

## ADDED Requirements

### Requirement: Installable
The app SHALL ship a web app manifest with PNG icons (192, 512, maskable 512) and an apple-touch-icon, and the browser SHALL be able to read them without a session.

#### Scenario: Password mode
- **WHEN** a browser without a session asks for the manifest or one of its icons
- **THEN** it gets the file, while every other page still leads to the sign-in page

### Requirement: Last map offline
With no network the app SHALL open the last map from the device, with names and pins, and SHALL NOT present the statuses as current.

#### Scenario: Opening offline
- **WHEN** the owner opens the app, at any of its addresses, with no network
- **THEN** the last map appears with the last known statuses dimmed and a line saying "Offline, last seen" and how long ago

#### Scenario: Connection returns
- **WHEN** the server can be reached again
- **THEN** the statuses are read again and stay live, and the notice goes away, without a reload

#### Scenario: Nothing answers
- **WHEN** requests neither succeed nor fail, or a phone wakes after more than a minute in the background with no way to reach the server
- **THEN** the page says "Offline" within about 15 seconds, and keeps trying while it is visible, at most 15 seconds after the last try ended

#### Scenario: New map while catching up
- **WHEN** a new map loads while the statuses are being read again
- **THEN** an open page takes both from the server only, and saved statuses are never shown as current

#### Scenario: Session ended
- **WHEN** the server answers that nobody is signed in
- **THEN** the page says so and offers to sign in, and keeps the old statuses marked as old

### Requirement: Clean saved copy
The service worker SHALL save a page only when it is the app, together with the files it names, and SHALL drop files that neither the saved map nor a recent page uses.

#### Scenario: Sign-in page
- **WHEN** a navigation ends in a redirect, an error, or a page that is not the app
- **THEN** the saved app stays as it was

#### Scenario: New version cut short
- **WHEN** the connection drops while the files of a new version or a new map are being saved
- **THEN** the previous version or map still opens offline, complete

#### Scenario: New map
- **WHEN** a new map has been saved
- **THEN** files that only the old map used are deleted
