# 008 · Provisioned device proof

Accepted. A device ID alone does not establish possession. Provision each hardware UUID and Ed25519 public key through a trusted operator before pairing. The server has read-only access to the registry. Future firmware must hold its private key securely and require a deliberate local pairing gesture. It signs a fresh domain-separated nonce after the app confirms approval. The API verifies using Node's standard signature library.

Bind challenges to the current user, session, hardware, release epoch and two-minute expiry. Use once. Reserve a revoked pendant until explicit release. A new pairing creates a new binding ID so no recording or status history follows the hardware. Credentials never authorize remote capture. The server receives reports about physical state. Establishing real-world consent, secure BLE bonding, firmware key protection and key provisioning remain product and operations work.
