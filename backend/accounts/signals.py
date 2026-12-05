
from django.db.models.signals import post_migrate
from django.dispatch import receiver


DEPARTMENT_ROLES = {
    "MERCHANDISER": "Merchandiser",
    "STORE": "Store",
    "TRIM_ACCES": "Trim Accessories",
    "FABRIC_ISSUE": "Fabric Issue",
    "PLANNER": "Planner",
    "CUTTER": "Cutter",
    "SEWING": "Sewing",
    "WASH": "Wash",
    "FINISHING": "Finishing",
}

SYSTEM_ROLES = {
    "ADMIN": "Administrator",
    "PENDING": "Pending",
}

ALL_DEPARTMENT_ROLES = list(DEPARTMENT_ROLES.keys())


ROLE_PRESETS = {
    "MERCHANDISER": {
        "label": "Merchandiser",
        "summary": "Merchandising edit access with view access to other departments.",
        "edit": ["MERCHANDISER"],
        "view": [
            "STORE", "TRIM_ACCES", "FABRIC_ISSUE",
            "PLANNER", "CUTTER", "SEWING", "WASH", "FINISHING",
        ],
    },
    "QC": {
        "label": "QC",
        "summary": "Quality control access to production departments.",
        "edit": ["PLANNER", "CUTTER", "SEWING", "WASH", "FINISHING"],
        "view": [],
    },
    "STORE": {
        "label": "Store",
        "summary": "Store, trim accessories and fabric issue access.",
        "edit": ["STORE", "TRIM_ACCES", "FABRIC_ISSUE"],
        "view": [],
    },
    "GUEST": {
        "label": "Guest",
        "summary": "View-only access to all departments.",
        "edit": [],
        "view": ALL_DEPARTMENT_ROLES,
    },
    "P_MASTER": {
        "label": "Pattern Master",
        "summary": "Merchandising edit access with view access to other departments.",
        "edit": ["MERCHANDISER"],
        "view": [
            "STORE", "TRIM_ACCES", "FABRIC_ISSUE",
            "PLANNER", "CUTTER", "SEWING", "WASH", "FINISHING",
        ],
    },
    "IE": {
        "label": "Industrial Engineering",
        "summary": "Edit access to all departments.",
        "edit": ALL_DEPARTMENT_ROLES,
        "view": [],
    },
}


# Built-in Pattern Master roster.
# Keep names, login IDs and aliases aligned with frontend/src/types.ts.
BUILTIN_PATTERN_MASTERS = [
    ("SM TANVIR", "smtanvir", ["tanvir", "smtanvir", "sm tanvir"]),
    ("ABDUL MANNAN", "abdulmannan", ["mannan", "abdulmannan", "abdul mannan"]),
    ("MD.MIZAN", "mdmizan", ["mizan", "mdmizan", "md.mizan", "md mizan"]),
    ("ABU RAIHAN", "aburaihan", ["raihan", "aburaihan", "abu raihan"]),
    ("REDAWAN", "redawan", ["redawan"]),
    ("MD.TARIQUL", "mdtariqul", ["tariqul", "mdtariqul", "md.tariqul", "md tariqul"]),
    ("NURUL ISLAM", "nurulislam", ["nurul", "nurulislam", "nurul islam"]),
    ("MD.HABIBUR RAHMAN", "habiburrahman", ["habibur", "habiburrahman", "md.habibur rahman", "md habibur rahman"]),
    ("MD.HARUN", "mdharun", ["harun", "mdharun", "md.harun", "md harun"]),
    ("ASAD MIAH", "asadmiah", ["asad", "asadmiah", "asad miah"]),
    ("ALOM HOSSAIN", "alomhossain", ["alom", "alomhossain", "alom hossain"]),
    ("MD.SOLAIMAN", "mdsolaiman", ["solaiman", "mdsolaiman", "md.solaiman", "md solaiman"]),
    ("NUR ALAM KHAN", "nuralamkhan", ["nuralam", "nuralamkhan", "nur alam khan"]),
    ("ABDUS SAMAD", "abdussamad", ["samad", "abdussamad", "abdus samad"]),
    ("SHAHIN REZA", "shahinreza", ["shahin", "shahinreza", "shahin reza"]),
    ("MD.ARIFUL", "mdariful", ["ariful", "mdariful", "md.ariful", "md ariful"]),
    ("LIKHON MIAH", "likhonmiah", ["likhon", "likhonmiah", "likhon miah"]),
    ("MD.SHAMSURZZAMAN", "mdshamsurzzaman", ["shamsur", "mdshamsurzzaman", "md.shamsurzzaman", "md shamsurzzaman"]),
    ("IMDADUL", "imdadul", ["imdadul"]),
]


@receiver(post_migrate)
def seed_account_roles(sender, **kwargs):
    if sender.name != "accounts":
        return

    from .models import (
        Role,
        RolePreset,
        RolePresetAccess,
        PatternMaster,
        MasterAlias,
    )

    # Seed department and system roles.
    for code, label in {
        **DEPARTMENT_ROLES,
        **SYSTEM_ROLES,
    }.items():
        Role.objects.update_or_create(
            code=code,
            defaults={"label": label, "is_system": True},
        )

    # Seed role presets and permission mappings.
    for code, config in ROLE_PRESETS.items():
        preset, _ = RolePreset.objects.update_or_create(
            code=code,
            defaults={
                "label": config["label"],
                "summary": config["summary"],
                "is_system": True,
            },
        )

        expected_access = {}

        for role_code in config["edit"]:
            expected_access[role_code] = RolePresetAccess.Permission.EDIT

        for role_code in config["view"]:
            if role_code in expected_access:
                raise ValueError(
                    f"Role {role_code} has both EDIT and VIEW "
                    f"permissions in preset {code}."
                )
            expected_access[role_code] = RolePresetAccess.Permission.VIEW

        RolePresetAccess.objects.filter(
            preset=preset,
        ).exclude(
            role__code__in=expected_access.keys(),
        ).delete()

        for role_code, permission in expected_access.items():
            role = Role.objects.get(code=role_code)
            RolePresetAccess.objects.update_or_create(
                preset=preset,
                role=role,
                defaults={"permission": permission},
            )

    # Seed built-in Pattern Masters without deleting custom records.
    for name, login_id, aliases in BUILTIN_PATTERN_MASTERS:
        master, _ = PatternMaster.objects.update_or_create(
            login_id=login_id,
            defaults={
                "name": name,
                "active": True,
                "is_builtin": True,
            },
        )

        for alias in set([*aliases, login_id, name]):
            MasterAlias.objects.update_or_create(
                pattern_master=master,
                normalized_alias=alias.strip().lower(),
                defaults={"alias": alias.strip()},
            )
