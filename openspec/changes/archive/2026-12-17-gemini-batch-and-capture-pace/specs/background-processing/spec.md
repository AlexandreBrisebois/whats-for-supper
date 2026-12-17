# Spec Delta

## MODIFIED Requirements

### Requirement: Derive completion from remaining task states

On successful completion reconciliation, an instance with no Waiting, WaitingForBatch, Pending or Processing tasks SHALL become Completed if no task is Failed, or Failed if any task is Failed, unless the instance is Paused. Active or batch-parked tasks SHALL prevent this completion update. Paused status SHALL be retained by reconciliation.

#### Scenario: All tasks complete

- **WHEN** completion reconciliation succeeds with every task Completed and the instance not Paused
- **THEN** the instance becomes Completed

#### Scenario: Partial completion

- **WHEN** one task completes but another remains Waiting, WaitingForBatch, Pending or Processing
- **THEN** reconciliation does not mark the instance Completed

#### Scenario: Batch-parked task holds instance open

- **WHEN** a workflow task is parked in WaitingForBatch awaiting an external AI batch result while downstream tasks remain Waiting
- **THEN** reconciliation does not mark the instance Completed and does not promote downstream tasks until the batch result completes the parked task

#### Scenario: Failed sibling without active tasks

- **WHEN** successful reconciliation finds a Failed sibling, no active or batch-parked tasks and an instance that is not Paused
- **THEN** the instance becomes Failed

#### Scenario: Paused instance reconciles

- **WHEN** completion reconciliation observes an already Paused instance
- **THEN** it does not replace that instance status

### Requirement: Requeue processing tasks strictly older than the stale cutoff

Reclamation SHALL select Processing tasks with updatedAt strictly older than fifteen minutes, excluding WaitingForBatch tasks. Active economy calls MAY refresh updatedAt to avoid premature reclamation. On save, selected tasks SHALL become Pending with retryCount incremented, updatedAt advanced, and errorMessage recording the prior updatedAt in universal sortable form.

#### Scenario: Stale processing task

- **WHEN** reclamation finds a Processing task older than its cutoff and saves successfully
- **THEN** it becomes Pending with retryCount incremented once and errorMessage "Reclaimed by Zombie Reaper (stuck in Processing since <prior updatedAt:u>)"

#### Scenario: Cutoff and status exclusion

- **WHEN** a task equals the cutoff, is newer than it, is WaitingForBatch, or is not Processing
- **THEN** that reclamation query does not select it

#### Scenario: Active economy request refreshes timestamp

- **WHEN** an active economy-tier provider call refreshes the task updatedAt within the fifteen-minute window
- **THEN** reclamation does not treat the live call as stale

#### Scenario: Timestamp source

- **WHEN** a Processing task has an old createdAt or scheduledAt but updatedAt is not older than the cutoff
- **THEN** its other timestamps alone do not make it stale

### Requirement: Classify automatic retry eligibility at the attempt boundary

Automatic retries SHALL require remaining retry allowance and either an explicit transient workflow exception, a recognized transient provider/network/timeout exception, or a recognized rate-limit or Flex capacity status. Otherwise the attempt SHALL enter terminal failure handling. Classification SHALL concern the caught exception rather than an inferred diagnosis.

#### Scenario: Recognized transient failure

- **WHEN** the caught exception is an explicit transient workflow exception or a recognized transient exception and retryCount is below the limit
- **THEN** automatic retry handling is selected

#### Scenario: Transient provider and network statuses

- **WHEN** the caught provider exception has status 429 or 503, or an HTTP request exception has status 408, 429, 503 or 504, with retry allowance remaining
- **THEN** automatic retry handling is selected

#### Scenario: Timeout and message heuristics

- **WHEN** retry allowance remains and the caught exception is a timeout, a task-cancellation exception whose inner exception is a timeout or whose message contains `timeout` or `canceled`, or an exception whose message contains `<!DOCTYPE html>`, without regard to case
- **THEN** automatic retry handling is selected without requiring a provider status

#### Scenario: Recognized rate limit

- **WHEN** HTTP status is 429 or the exception message contains 429, high demand or TooManyRequests without regard to case, and retry allowance remains
- **THEN** automatic retry handling is selected

#### Scenario: Unclassified failure

- **WHEN** an ordinary argument or calculation exception lacks recognized transient or rate-limit signals
- **THEN** terminal failure handling is selected without incrementing the retry count

#### Scenario: Economy Flex 503 capacity rejection backs off cleanly

- **WHEN** an economy-tier text request receives HTTP 503 UNAVAILABLE without Retry-After
- **THEN** the system treats it as transient capacity pressure, schedules extended exponential backoff, and does not immediately pause the workflow as permanently failed while economy retry allowance remains

### Requirement: Stagger other pending work after recognized rate limiting

After a recognized rate-limit failure saves its own retry, successful proactive rescheduling SHALL move other Pending tasks with the same processor name and the same execution tier to successive one-minute slots following that retry. Pending tasks of the other tier SHALL keep their schedules; every workflow that is not economy belongs to the live tier. Failure of this secondary save SHALL NOT undo the already saved primary retry.

#### Scenario: Same processor pending work

- **WHEN** a recognized rate-limit retry is saved and proactive rescheduling succeeds
- **THEN** other Pending tasks of that processor in the same execution tier receive successive schedules starting one minute after that retry

#### Scenario: Other tier keeps its schedule

- **WHEN** a live extraction is rate limited while an economy rebuild has Pending extractions, or an economy extraction is rate limited while a live extraction is Pending
- **THEN** only Pending extractions in the rate-limited task's own tier are rescheduled

#### Scenario: Secondary rescheduling fails

- **WHEN** primary retry persistence succeeds but proactive rescheduling fails
- **THEN** the primary retry remains saved without a claim that sibling rescheduling succeeded

## ADDED Requirements

### Requirement: Persist and coalesce asynchronous AI batch jobs

The system SHALL persist asynchronous AI batch jobs and their constituent items in PostgreSQL so queued work survives restarts without holding Processing leases. Collecting buckets SHALL seal automatically upon reaching 100 items, 40 MB of raw media, or their profile quiet window (60 seconds for bulk and hero regeneration jobs; 600 seconds for interactive deferred captures), or immediately when flushed.

#### Scenario: Coalesce interactive deferred captures before sealing

- **WHEN** multiple deferred captures enqueue hero generation items within ten minutes of each other below the 100-item and 40 MB limits
- **THEN** they share one collecting batch job whose flush deadline extends with incoming captures up to the safety ceiling and seals automatically after quiet expiration or manual flush

#### Scenario: Seal bulk or hero-regeneration buckets promptly

- **WHEN** a bulk embedding or hero-regeneration item enters a collecting bucket
- **THEN** the bucket seals after 60 seconds of quiet (or immediately upon reaching 100 items, 40 MB, or manual flush)

#### Scenario: Recover interrupted batch submission after restart

- **WHEN** the server restarts while a batch job is in submitting state without a recorded external job handle
- **THEN** polling reconciliation returns stale submitting jobs to collecting state so queued items are resubmitted without loss

### Requirement: Poll external batch jobs and clean remote files

The system SHALL poll non-terminal external AI batch jobs on a server-owned schedule without requiring inbound webhooks. Once terminal results are ingested or a job expires or fails, the system SHALL delete uploaded input files and completed external batch jobs so remote storage does not accumulate toward provider quotas. Demo Mode SHALL block all outbound batch API calls.

#### Scenario: Ingest completed batch results and advance parked workflows

- **WHEN** polling observes a completed external batch job
- **THEN** the system ingests each non-promoted item result, advances parked workflow tasks to Completed, and deletes the remote input file and completed batch job

#### Scenario: Skip thought image parts when ingesting hero batches

- **WHEN** a batched hero image response includes intermediate image parts marked as thought alongside the final image part
- **THEN** result ingestion ignores thought parts and normalizes only the final image output to the recipe hero asset

#### Scenario: Demo Mode prevents outbound batch API calls

- **WHEN** Demo Mode is active
- **THEN** no remote file upload, batch submission, or external batch poll request is sent to the AI provider

### Requirement: Isolate economy text concurrency from live capture slots

Economy-tier text workflows (including corpus rebuilds, bulk imports, deferred captures, and metadata backfills) SHALL route through Flex-tier execution using concurrency slots isolated from live fast-capture extraction slots so bulk workloads never delay an urgent household capture.

#### Scenario: Live capture proceeds during active economy rebuild

- **WHEN** an economy corpus rebuild occupies its economy extraction slots and a household member submits a fast live capture
- **THEN** the fast capture acquires its live extraction slot without waiting for the economy rebuild queue to drain
