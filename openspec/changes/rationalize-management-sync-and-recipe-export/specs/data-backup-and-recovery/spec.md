# Data Backup and Recovery Delta Specification

## REMOVED Requirements

### Requirement: Accept ordinary management requests through household access

**Reason**: Replaced by the rationalized operational disk-sync endpoints (`POST /api/management/sync/to-disk`, `POST /api/management/sync/from-disk`) and retirement of `POST /api/management/disaster-recovery`.
**Migration**: Use `POST /api/management/sync/to-disk` (`sync-to-disk`) instead of `/api/management/backup` (`db-backup`), `POST /api/management/sync/from-disk` (`sync-from-disk`) instead of `/api/management/seed` (`db-restore`), and `api/management/recovery/*` for full-fidelity point-in-time recovery.

## ADDED Requirements

### Requirement: Accept operational disk-sync requests through household access

Operational disk-sync management endpoints SHALL apply the household-identity requirement “Authenticate protected API requests independently”. Successful workflow acceptance SHALL return HTTP 202 with a flat `message` and `taskId` identifying the accepted workflow instance. The retired `POST /api/management/disaster-recovery` route SHALL not be exposed.

#### Scenario: Operational sync-to-disk acceptance

- **WHEN** an authenticated `POST /api/management/sync/to-disk` successfully accepts `sync-to-disk`
- **THEN** the response contains message `"Sync to disk task enqueued."` and the accepted instance identity as `taskId`

#### Scenario: Operational sync-from-disk acceptance

- **WHEN** an authenticated `POST /api/management/sync/from-disk` successfully accepts `sync-from-disk`
- **THEN** the response contains message `"Sync from disk task enqueued."` and the accepted instance identity as `taskId`

#### Scenario: Retired disaster-recovery route rejected

- **WHEN** a caller sends `POST /api/management/disaster-recovery`
- **THEN** the API does not expose the retired route and returns HTTP 404

## MODIFIED Requirements

### Requirement: Project the latest selected management result

`GET /api/management/status` SHALL select the newest created instance among `sync-to-disk`, `sync-from-disk`, `recipes-export`, `recipes-import`, `demo-capture`, and `demo-restore`. When found, it SHALL return its instance identity as `workflowId`, `workflowType`, persisted `status`, `createdAt`, and `updatedAt`, with the most recently updated completed task result that is non-null, or a null result.

#### Scenario: Completed result

- **WHEN** the selected ordinary instance has multiple completed tasks with non-null results
- **THEN** the response result comes from the most recently updated such task

#### Scenario: No completed result

- **WHEN** the selected ordinary instance has no completed task with a non-null result
- **THEN** the response result is null

#### Scenario: Latest management selection

- **WHEN** several selected management workflows exist (including `sync-to-disk`, `sync-from-disk`, `recipes-export`, `recipes-import`, `demo-capture`, or `demo-restore`) and status is read successfully
- **THEN** the newest by `createdAt` is returned even if it differs from the caller's earlier `taskId`

#### Scenario: Completed task result

- **WHEN** the selected instance has completed tasks with stored results
- **THEN** result is taken from the newest updated such task, which can be reschedule rather than restore

### Requirement: Append missing member identities to the member export

Operational disk sync (`sync-to-disk`) SHALL replace `family-members.json` with current members and their current supported preferences, including an empty array when there are no members.

#### Scenario: New member identity

- **WHEN** the database contains a member ID absent from the previous member file
- **THEN** `sync-to-disk` includes that current member

#### Scenario: Repeated identity

- **WHEN** a current member changes name or preferences
- **THEN** `sync-to-disk` replaces the old values with the current values

#### Scenario: Removed member

- **WHEN** a previously exported member no longer exists
- **THEN** the next `sync-to-disk` omits that identity, including writing an empty array after the last member is removed
