
from django.db import migrations


FORWARD_SQL = """
CREATE OR REPLACE FUNCTION accounts_enforce_user_identifier_separation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    -- Serialize identifier changes to prevent concurrent race conditions.
    PERFORM pg_advisory_xact_lock(48291, 1);

    -- Normalize identifiers at database level.
    NEW.email := NULLIF(LOWER(BTRIM(NEW.email)), '');
    NEW.login_slug := NULLIF(LOWER(BTRIM(NEW.login_slug)), '');

    -- An Email cannot be another user's Login ID.
    -- A Login ID cannot be another user's Email.
    IF EXISTS (
        SELECT 1
        FROM accounts_user AS existing_user
        WHERE existing_user.id <> NEW.id
          AND (
              (
                  NEW.email IS NOT NULL
                  AND LOWER(BTRIM(existing_user.login_slug)) = NEW.email
              )
              OR
              (
                  NEW.login_slug IS NOT NULL
                  AND LOWER(BTRIM(existing_user.email)) = NEW.login_slug
              )
          )
    ) THEN
        RAISE EXCEPTION
            'Email and Login ID cannot match another user''s identifier.'
            USING ERRCODE = '23505';
    END IF;

    RETURN NEW;
END;
$$;


CREATE TRIGGER accounts_user_identifier_separation_trigger
BEFORE INSERT OR UPDATE OF email, login_slug
ON accounts_user
FOR EACH ROW
EXECUTE FUNCTION accounts_enforce_user_identifier_separation();
"""


REVERSE_SQL = """
DROP TRIGGER IF EXISTS
    accounts_user_identifier_separation_trigger
ON accounts_user;

DROP FUNCTION IF EXISTS
    accounts_enforce_user_identifier_separation();
"""


class Migration(migrations.Migration):

    dependencies = [
        ('accounts', '0001_initial'),
    ]

    operations = [
        migrations.RunSQL(
            sql=FORWARD_SQL,
            reverse_sql=REVERSE_SQL,
        ),
    ]
