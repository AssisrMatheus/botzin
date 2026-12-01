-- spec: docs/specs/networking/accounts.md#password-reset
-- Run inside the credential update so a successful reset consumes its proof and revokes every session.
CREATE TRIGGER revoke_after_password_change AFTER UPDATE OF password_hash ON accounts
BEGIN
    DELETE FROM sessions WHERE account_id = NEW.id;
    DELETE FROM password_resets WHERE account_id = NEW.id;
    DELETE FROM email_verifications WHERE account_id = NEW.id;
END;

CREATE TRIGGER revoke_links_after_email_change AFTER UPDATE OF email ON accounts
WHEN OLD.email IS NOT NEW.email
BEGIN
    DELETE FROM password_resets WHERE account_id = NEW.id;
    DELETE FROM email_verifications WHERE account_id = NEW.id;
END;
