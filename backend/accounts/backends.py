
from django.contrib.auth import get_user_model
from django.contrib.auth.backends import ModelBackend
from django.db.models import Q


class EmailOrLoginBackend(ModelBackend):

    def authenticate(
        self,
        request,
        username=None,
        password=None,
        **kwargs,
    ):
        User = get_user_model()

        # Email অথবা Login ID গ্রহণ করবে
        identifier = username or kwargs.get(
            User.USERNAME_FIELD
        )

        if not identifier or not password:
            return None

        identifier = identifier.strip()

        if not identifier:
            return None

        try:
            user = User.objects.get(
                Q(login_slug__iexact=identifier)
                | Q(email__iexact=identifier)
            )

        except User.DoesNotExist:
            # Unknown identifier-এর ক্ষেত্রেও password hashing
            # করা হয়, যাতে timing difference কিছুটা কমে
            User().set_password(password)
            return None

        except User.MultipleObjectsReturned:
            # একাধিক account match হলে login প্রত্যাখ্যান
            User().set_password(password)
            return None

        # Password যাচাই এবং inactive account block
        if (
            user.check_password(password)
            and self.user_can_authenticate(user)
        ):
            return user

        return None
