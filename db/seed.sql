-- Synthetic development identities. No credentials, sessions or mailbox bypass.
\set ON_ERROR_STOP on
INSERT INTO users (email,name,email_verified)
VALUES ('alpha@example.invalid','Alpha',true), ('beta@example.invalid','Beta',true)
ON CONFLICT (email) DO NOTHING;
