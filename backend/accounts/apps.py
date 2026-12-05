
from django.apps import AppConfig


class AccountsConfig(AppConfig):
    name = "accounts"

    def ready(self):
        from django.conf import settings
        from django.core.checks import Error, Tags, register

        @register(Tags.models)
        def check_username_backend(app_configs, **kwargs):
            from django.contrib.auth import get_user_model

            User = get_user_model()

            if User.USERNAME_FIELD != "login_slug":
                return []

            expected_backend = (
                "accounts.backends.EmailOrLoginBackend"
            )

            if expected_backend not in settings.AUTHENTICATION_BACKENDS:
                return [
                    Error(
                        "Custom Email/Login ID authentication backend is missing.",
                        hint=(
                            "Add accounts.backends.EmailOrLoginBackend "
                            "to AUTHENTICATION_BACKENDS."
                        ),
                        id="accounts.E001",
                    )
                ]

            return []

        # Register database seed handlers after app initialization.
        from . import signals
