# Spec Delta

## ADDED Requirements

### Requirement: Phone layout in both orientations
The phone layout SHALL apply below 760 px of width, and on touch screens lower than 500 px at any width. Code and styles SHALL use the same decision.

#### Scenario: Phone held sideways
- **WHEN** the app is open on a touch screen of 844x390 px
- **THEN** the map fills the screen, and the menu, the node details and the lists leave part of it free
- **AND** nothing that can be tapped lies under the notch

#### Scenario: Low desktop window
- **WHEN** a window with a mouse is 1200x450 px
- **THEN** it keeps the desktop layout

#### Scenario: Turning the phone
- **WHEN** the owner moved the map and turns the phone
- **THEN** the same place stays in the middle at the same zoom, as far as the edge of the map allows
- **AND** an open node stays open with its pin visible, and the menu stays open or closed

#### Scenario: On-screen keyboard
- **WHEN** the owner types on a touch screen of 1024x700 px and the keyboard shrinks the page to 420 px of height
- **THEN** the layout, the text and the focus stay as they are
- **AND** the layout is decided again once the input loses the focus

#### Scenario: Turned while typing
- **WHEN** the owner turns the phone while a text input has focus
- **THEN** the layout changes at once and the text and focus stay

### Requirement: Keyboard focus stays on top
What lies behind Settings, and on phones behind the open menu, SHALL NOT be reachable with the Tab key.

#### Scenario: Closing details with Esc
- **WHEN** the focus is in the node details and the owner presses Esc
- **THEN** the focus goes to the pin of that node

#### Scenario: Settings opened with a node in the address
- **WHEN** `/settings?select=<node>` is opened on a phone
- **THEN** the focus is not in the hidden details

### Requirement: Node details as a sheet
On phones node details SHALL be a sheet at the bottom with a handle and a close button.

#### Scenario: Closing
- **WHEN** the owner swipes the sheet down by 40 px or more, taps the map, presses the close button or Esc
- **THEN** the sheet closes

#### Scenario: Tall content
- **WHEN** the details are taller than the room for the sheet
- **THEN** they scroll inside it, a swipe on them does not close the sheet, and the handle and the close button stay in place

#### Scenario: Pin under the sheet
- **WHEN** a node is picked whose pin the sheet would cover
- **THEN** the map moves until the pin is visible beside or above the sheet

### Requirement: Finger-sized targets
On phones everything that can be tapped SHALL react within at least 44x44 px, and text inputs SHALL have text of at least 16 px.

#### Scenario: Two pins close together
- **WHEN** the areas of two pins overlap and the owner taps between them
- **THEN** the nearer pin is picked

### Requirement: Narrow panels
Lists and Settings SHALL fit a screen of 320 px without sideways scrolling or cut text.

#### Scenario: Long link
- **WHEN** the list of links is open at 320 px
- **THEN** every address is readable in full
