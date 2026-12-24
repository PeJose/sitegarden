# Spec Delta

## ADDED Requirements

### Requirement: Node details slot
Web plugins SHALL be able to add a section to the node details (`node/details`) and read their check's details with `useDetails`.

### Requirement: Bundled plugins are in the build
The build SHALL contain the web part of every plugin in `plugins/`, and the app SHALL register only those the server has loaded.
