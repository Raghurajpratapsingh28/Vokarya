# 004 · PostgreSQL work queue

Accepted. Use the primary database for durable job state and transactional enqueue. One server and one CPU worker do not justify a separate broker. Migration 001 provides tenant-scoped deduplication and lease indexes. Processing is at least once, so side effects need versioned idempotency keys. Implement bounded claims, retry caps and stale-worker fencing as described in [database](../DATABASE.md). Track age of oldest job, depth, disk pressure and database contention before revisiting.
