# 003 · Private recording volume

Accepted. A dedicated named volume fits the single-host alpha and avoids per-request object storage charges. Only the API and local worker mount it. The worker has read-only access. Use an encrypted backing disk and separately encrypted backups before personal use. The volume alone provides no encryption or redundancy.

Future uploads use an opaque owner prefix, generated keys and a same-filesystem temporary area. Check quotas, headers, actual decoded format, length and digest before durable rename. Reconcile abandoned partials and orphans. Enforce user deletion across derived data and schedule backup expiry. Seven days after successful processing is a proposed retention preference pending consent. Move to private object storage only when capacity or recovery demands it.
