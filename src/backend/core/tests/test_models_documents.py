"""
Unit tests for the Document model
"""
# pylint: disable=too-many-lines

import random
import smtplib
from logging import Logger
from unittest import mock

from django.contrib.auth.models import AnonymousUser
from django.core import mail
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.test.utils import override_settings
from django.utils import timezone

import pytest

from core import factories, models
from core.tests.conftest import at

pytestmark = pytest.mark.django_db


def test_models_documents_str():
    """The str representation should be the title of the document."""
    document = factories.DocumentFactory(title="admins")
    assert str(document) == "admins"


def test_models_documents_id_unique():
    """The "id" field should be unique."""
    document = factories.DocumentFactory()
    with pytest.raises(ValidationError, match="Document with this Id already exists."):
        factories.DocumentFactory(id=document.id)


def test_models_documents_creator_required():
    """No field should be required on the Document model."""
    models.Document.add_root()


def test_models_documents_title_null():
    """The "title" field can be null."""
    document = models.Document.add_root(title=None, creator=factories.UserFactory())
    assert document.title is None


def test_models_documents_title_empty():
    """The "title" field can be empty."""
    document = models.Document.add_root(title="", creator=factories.UserFactory())
    assert document.title == ""


def test_models_documents_title_max_length():
    """The "title" field should be 100 characters maximum."""
    factories.DocumentFactory(title="a" * 255)
    with pytest.raises(
        ValidationError,
        match=r"Ensure this value has at most 255 characters \(it has 256\)\.",
    ):
        factories.DocumentFactory(title="a" * 256)


def test_models_documents_file_key():
    """The file key should be built from the instance uuid."""
    document = factories.DocumentFactory(id="9531a5f1-42b1-496c-b3f4-1c09ed139b3c")
    assert document.file_key == "9531a5f1-42b1-496c-b3f4-1c09ed139b3c/file"


def test_models_documents_tree_alphabet():
    """Test the creation of documents with treebeard methods."""
    models.Document.load_bulk(
        [
            {
                "data": {
                    "title": f"document-{i}",
                }
            }
            for i in range(len(models.Document.alphabet) * 2)
        ]
    )

    assert models.Document.objects.count() == 124


@pytest.mark.parametrize("depth", range(5))
def test_models_documents_soft_delete(depth):
    """Trying to delete a document that is already deleted or is a descendant of
    a deleted document should raise an error.
    """
    documents = []
    for i in range(depth + 1):
        documents.append(
            factories.DocumentFactory()
            if i == 0
            else factories.DocumentFactory(parent=documents[-1])
        )
    assert models.Document.objects.count() == depth + 1

    # Delete any one of the documents...
    deleted_document = random.choice(documents)
    deleted_document.soft_delete()

    with pytest.raises(RuntimeError):
        documents[-1].soft_delete()

    assert deleted_document.deleted_at is not None
    assert deleted_document.ancestors_deleted_at == deleted_document.deleted_at

    descendants = deleted_document.get_descendants()
    for child in descendants:
        assert child.deleted_at is None
        assert child.ancestors_deleted_at is not None
        assert child.ancestors_deleted_at == deleted_document.deleted_at

    ancestors = deleted_document.get_ancestors()
    for parent in ancestors:
        assert parent.deleted_at is None
        assert parent.ancestors_deleted_at is None

    assert len(ancestors) + len(descendants) == depth


# get_abilities


@override_settings(
    AI_ALLOW_REACH_FROM=random.choice(["public", "authenticated", "restricted"])
)
@pytest.mark.parametrize(
    "is_authenticated,reach,role",
    [
        (True, "restricted", "reader"),
        (True, "restricted", "editor"),
        (True, "restricted", "commenter"),
        (False, "restricted", "reader"),
        (False, "restricted", "editor"),
        (False, "restricted", "commenter"),
        (False, "authenticated", "reader"),
        (False, "authenticated", "editor"),
        (False, "authenticated", "commenter"),
    ],
)
def test_models_documents_get_abilities_forbidden(
    is_authenticated, reach, role, django_assert_num_queries
):
    """
    Check abilities returned for a document giving insufficient roles to link holders
    i.e anonymous users or authenticated users who have no specific role on the document.
    """
    document = factories.DocumentFactory(link_reach=reach, link_role=role)
    user = factories.UserFactory() if is_authenticated else AnonymousUser()
    expected_abilities = {
        "accesses_create": False,
        "accesses_manage": False,
        "accesses_view": False,
        "ai_proxy": False,
        "ai_transform": False,
        "ai_translate": False,
        "attachment_upload": False,
        "children_create": False,
        "children_list": False,
        "collaboration_auth": False,
        "descendants": False,
        "cors_proxy": False,
        "formatted_content": False,
        "destroy": False,
        "duplicate": False,
        "favorite": False,
        "comment": False,
        "invite_owner": False,
        "leave": False,
        "media_auth": False,
        "media_check": False,
        "mention": False,
        "move": False,
        "move_to_another_tree": False,
        "link_configuration": False,
        "link_select_options": {
            "authenticated": ["reader", "commenter", "editor"],
            "public": ["reader", "commenter", "editor"],
            "restricted": None,
        },
        "partial_update": False,
        "restore": False,
        "retrieve": False,
        "tree": False,
        "update": False,
        "versions_list": False,
        "search": False,
    }
    nb_queries = 2 if is_authenticated else 0
    with django_assert_num_queries(nb_queries):
        assert document.get_abilities(user) == expected_abilities
    document.soft_delete()
    document.refresh_from_db()
    assert document.get_abilities(user) == expected_abilities


@override_settings(
    AI_ALLOW_REACH_FROM=random.choice(["public", "authenticated", "restricted"])
)
@pytest.mark.parametrize(
    "is_authenticated,reach",
    [
        (True, "public"),
        (False, "public"),
        (True, "authenticated"),
    ],
)
def test_models_documents_get_abilities_reader(
    is_authenticated, reach, django_assert_num_queries
):
    """
    Check abilities returned for a document giving reader role to link holders
    i.e anonymous users or authenticated users who have no specific role on the document.
    """
    document = factories.DocumentFactory(link_reach=reach, link_role="reader")
    user = factories.UserFactory() if is_authenticated else AnonymousUser()
    expected_abilities = {
        "accesses_create": False,
        "accesses_manage": False,
        "accesses_view": False,
        "ai_proxy": False,
        "ai_transform": False,
        "ai_translate": False,
        "attachment_upload": False,
        "children_create": False,
        "children_list": True,
        "collaboration_auth": True,
        "comment": False,
        "descendants": True,
        "cors_proxy": True,
        "formatted_content": True,
        "destroy": False,
        "duplicate": is_authenticated,
        "favorite": is_authenticated,
        "invite_owner": False,
        "link_configuration": False,
        "link_select_options": {
            "authenticated": ["reader", "commenter", "editor"],
            "public": ["reader", "commenter", "editor"],
            "restricted": None,
        },
        "leave": False,
        "media_auth": True,
        "media_check": True,
        "mention": False,
        "move": False,
        "move_to_another_tree": False,
        "partial_update": False,
        "restore": False,
        "retrieve": True,
        "tree": True,
        "update": False,
        "versions_list": False,
        "search": True,
    }
    nb_queries = 2 if is_authenticated else 0
    with django_assert_num_queries(nb_queries):
        assert document.get_abilities(user) == expected_abilities

    document.soft_delete()
    document.refresh_from_db()
    assert all(
        value is False
        for key, value in document.get_abilities(user).items()
        if key not in ["link_select_options", "ancestors_links_definition"]
    )


@override_settings(
    AI_ALLOW_REACH_FROM=random.choice(["public", "authenticated", "restricted"])
)
@pytest.mark.parametrize(
    "is_authenticated,reach",
    [
        (True, "public"),
        (False, "public"),
        (True, "authenticated"),
    ],
)
def test_models_documents_get_abilities_commenter(
    is_authenticated, reach, django_assert_num_queries
):
    """
    Check abilities returned for a document giving commenter role to link holders
    i.e anonymous users or authenticated users who have no specific role on the document.
    """
    document = factories.DocumentFactory(link_reach=reach, link_role="commenter")
    user = factories.UserFactory() if is_authenticated else AnonymousUser()
    expected_abilities = {
        "accesses_create": False,
        "accesses_manage": False,
        "accesses_view": False,
        "ai_proxy": False,
        "ai_transform": False,
        "ai_translate": False,
        "attachment_upload": False,
        "children_create": False,
        "children_list": True,
        "collaboration_auth": True,
        "comment": True,
        "formatted_content": True,
        "descendants": True,
        "cors_proxy": True,
        "destroy": False,
        "duplicate": is_authenticated,
        "favorite": is_authenticated,
        "invite_owner": False,
        "link_configuration": False,
        "link_select_options": {
            "authenticated": ["reader", "commenter", "editor"],
            "public": ["reader", "commenter", "editor"],
            "restricted": None,
        },
        "leave": False,
        "media_auth": True,
        "media_check": True,
        "mention": False,
        "move": False,
        "move_to_another_tree": False,
        "partial_update": False,
        "restore": False,
        "retrieve": True,
        "tree": True,
        "update": False,
        "versions_list": False,
        "search": True,
    }
    nb_queries = 2 if is_authenticated else 0
    with django_assert_num_queries(nb_queries):
        assert document.get_abilities(user) == expected_abilities

    document.soft_delete()
    document.refresh_from_db()
    assert all(
        value is False
        for key, value in document.get_abilities(user).items()
        if key not in ["link_select_options", "ancestors_links_definition"]
    )


@pytest.mark.parametrize(
    "is_authenticated,reach",
    [
        (True, "public"),
        (False, "public"),
        (True, "authenticated"),
    ],
)
def test_models_documents_get_abilities_editor(
    is_authenticated, reach, django_assert_num_queries
):
    """
    Check abilities returned for a document giving editor role to link holders
    i.e anonymous users or authenticated users who have no specific role on the document.
    """
    document = factories.DocumentFactory(link_reach=reach, link_role="editor")
    user = factories.UserFactory() if is_authenticated else AnonymousUser()
    expected_abilities = {
        "accesses_create": False,
        "accesses_manage": False,
        "accesses_view": False,
        "ai_proxy": is_authenticated,
        "ai_transform": is_authenticated,
        "ai_translate": is_authenticated,
        "attachment_upload": True,
        "children_create": False,
        "children_list": True,
        "collaboration_auth": True,
        "comment": True,
        "descendants": True,
        "cors_proxy": True,
        "formatted_content": True,
        "destroy": False,
        "duplicate": is_authenticated,
        "favorite": is_authenticated,
        "invite_owner": False,
        "link_configuration": False,
        "link_select_options": {
            "authenticated": ["reader", "commenter", "editor"],
            "public": ["reader", "commenter", "editor"],
            "restricted": None,
        },
        "leave": False,
        "media_auth": True,
        "media_check": True,
        "mention": False,
        "move": False,
        "move_to_another_tree": False,
        "partial_update": True,
        "restore": False,
        "retrieve": True,
        "tree": True,
        "update": True,
        "versions_list": False,
        "search": True,
    }
    nb_queries = 2 if is_authenticated else 0
    with django_assert_num_queries(nb_queries):
        assert document.get_abilities(user) == expected_abilities
    document.soft_delete()
    document.refresh_from_db()
    assert all(
        value is False
        for key, value in document.get_abilities(user).items()
        if key not in ["link_select_options", "ancestors_links_definition"]
    )


@override_settings(
    AI_ALLOW_REACH_FROM=random.choice(["public", "authenticated", "restricted"])
)
def test_models_documents_get_abilities_owner(django_assert_num_queries):
    """Check abilities returned for the owner of a document."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "owner")])
    expected_abilities = {
        "accesses_create": True,
        "accesses_manage": True,
        "accesses_view": True,
        "ai_proxy": True,
        "ai_transform": True,
        "ai_translate": True,
        "attachment_upload": True,
        "children_create": True,
        "children_list": True,
        "collaboration_auth": True,
        "comment": True,
        "descendants": True,
        "cors_proxy": True,
        "formatted_content": True,
        "destroy": True,
        "duplicate": True,
        "favorite": True,
        "invite_owner": True,
        "link_configuration": True,
        "link_select_options": {
            "authenticated": ["reader", "commenter", "editor"],
            "public": ["reader", "commenter", "editor"],
            "restricted": None,
        },
        "leave": False,
        "media_auth": True,
        "media_check": True,
        "mention": True,
        "move": True,
        "move_to_another_tree": True,
        "partial_update": True,
        "restore": False,
        "retrieve": True,
        "tree": True,
        "update": True,
        "versions_list": True,
        "search": True,
    }
    with django_assert_num_queries(1):
        assert document.get_abilities(user) == expected_abilities

    document.soft_delete()
    document.refresh_from_db()
    assert document.get_abilities(user) == {
        "accesses_create": False,
        "accesses_manage": False,
        "accesses_view": False,
        "ai_proxy": False,
        "ai_transform": False,
        "ai_translate": False,
        "attachment_upload": False,
        "children_create": False,
        "children_list": False,
        "collaboration_auth": False,
        "comment": False,
        "descendants": False,
        "cors_proxy": False,
        "formatted_content": False,
        "destroy": False,
        "duplicate": False,
        "favorite": False,
        "invite_owner": False,
        "link_configuration": False,
        "link_select_options": {
            "authenticated": ["reader", "commenter", "editor"],
            "public": ["reader", "commenter", "editor"],
            "restricted": None,
        },
        "leave": False,
        "media_auth": False,
        "media_check": False,
        "mention": False,
        "move": False,
        "move_to_another_tree": False,
        "partial_update": False,
        "restore": True,
        "retrieve": True,
        "tree": True,
        "update": False,
        "versions_list": False,
        "search": False,
    }


@override_settings(
    AI_ALLOW_REACH_FROM=random.choice(["public", "authenticated", "restricted"])
)
def test_models_documents_get_abilities_administrator(django_assert_num_queries):
    """Check abilities returned for the administrator of a document."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "administrator")])
    expected_abilities = {
        "accesses_create": True,
        "accesses_manage": True,
        "accesses_view": True,
        "ai_proxy": True,
        "ai_transform": True,
        "ai_translate": True,
        "attachment_upload": True,
        "children_create": True,
        "children_list": True,
        "collaboration_auth": True,
        "comment": True,
        "descendants": True,
        "cors_proxy": True,
        "formatted_content": True,
        "destroy": False,
        "duplicate": True,
        "favorite": True,
        "invite_owner": False,
        "link_configuration": True,
        "link_select_options": {
            "authenticated": ["reader", "commenter", "editor"],
            "public": ["reader", "commenter", "editor"],
            "restricted": None,
        },
        "leave": False,
        "media_auth": True,
        "media_check": True,
        "mention": True,
        "move": True,
        "move_to_another_tree": False,
        "partial_update": True,
        "restore": False,
        "retrieve": True,
        "tree": True,
        "update": True,
        "versions_list": True,
        "search": True,
    }
    with django_assert_num_queries(1):
        assert document.get_abilities(user) == expected_abilities

    document.soft_delete()
    document.refresh_from_db()
    assert all(
        value is False
        for key, value in document.get_abilities(user).items()
        if key not in ["link_select_options", "ancestors_links_definition"]
    )


@override_settings(
    AI_ALLOW_REACH_FROM=random.choice(["public", "authenticated", "restricted"])
)
def test_models_documents_get_abilities_editor_user(django_assert_num_queries):
    """Check abilities returned for the editor of a document."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "editor")])
    expected_abilities = {
        "accesses_create": False,
        "accesses_manage": False,
        "accesses_view": True,
        "ai_proxy": True,
        "ai_transform": True,
        "ai_translate": True,
        "attachment_upload": True,
        "children_create": True,
        "children_list": True,
        "collaboration_auth": True,
        "comment": True,
        "descendants": True,
        "cors_proxy": True,
        "formatted_content": True,
        "destroy": False,
        "duplicate": True,
        "favorite": True,
        "invite_owner": False,
        "link_configuration": False,
        "link_select_options": {
            "authenticated": ["reader", "commenter", "editor"],
            "public": ["reader", "commenter", "editor"],
            "restricted": None,
        },
        "leave": True,
        "media_auth": True,
        "media_check": True,
        "mention": True,
        "move": False,
        "move_to_another_tree": False,
        "partial_update": True,
        "restore": False,
        "retrieve": True,
        "tree": True,
        "update": True,
        "versions_list": True,
        "search": True,
    }
    with django_assert_num_queries(1):
        assert document.get_abilities(user) == expected_abilities

    document.soft_delete()
    document.refresh_from_db()
    assert all(
        value is False
        for key, value in document.get_abilities(user).items()
        if key not in ["link_select_options", "ancestors_links_definition"]
    )


@pytest.mark.parametrize("ai_access_setting", ["public", "authenticated", "restricted"])
def test_models_documents_get_abilities_reader_user(
    ai_access_setting, django_assert_num_queries
):
    """Check abilities returned for the reader of a document."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "reader")])

    access_from_link = (
        document.link_reach != "restricted" and document.link_role == "editor"
    )

    expected_abilities = {
        "accesses_create": False,
        "accesses_manage": False,
        "accesses_view": True,
        # If you get your editor rights from the link role and not your access role
        # You should not access AI if it's restricted to users with specific access
        "ai_proxy": access_from_link and ai_access_setting != "restricted",
        "ai_transform": access_from_link and ai_access_setting != "restricted",
        "ai_translate": access_from_link and ai_access_setting != "restricted",
        "attachment_upload": access_from_link,
        "children_create": False,
        "children_list": True,
        "collaboration_auth": True,
        "comment": document.link_reach != "restricted"
        and document.link_role in ["commenter", "editor"],
        "descendants": True,
        "cors_proxy": True,
        "formatted_content": True,
        "destroy": False,
        "duplicate": True,
        "favorite": True,
        "invite_owner": False,
        "link_configuration": False,
        "link_select_options": {
            "authenticated": ["reader", "commenter", "editor"],
            "public": ["reader", "commenter", "editor"],
            "restricted": None,
        },
        "leave": True,
        "media_auth": True,
        "media_check": True,
        "mention": document.link_reach != "restricted"
        and document.link_role in ["commenter", "editor"],
        "move": False,
        "move_to_another_tree": False,
        "partial_update": access_from_link,
        "restore": False,
        "retrieve": True,
        "tree": True,
        "update": access_from_link,
        "versions_list": True,
        "search": True,
    }

    with override_settings(AI_ALLOW_REACH_FROM=ai_access_setting):
        with django_assert_num_queries(1):
            assert document.get_abilities(user) == expected_abilities

        document.soft_delete()
        document.refresh_from_db()
        assert all(
            value is False
            for key, value in document.get_abilities(user).items()
            if key not in ["link_select_options", "ancestors_links_definition"]
        )


@pytest.mark.parametrize("ai_access_setting", ["public", "authenticated", "restricted"])
def test_models_documents_get_abilities_commenter_user(
    ai_access_setting, django_assert_num_queries
):
    """Check abilities returned for the commenter of a document."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "commenter")])

    access_from_link = (
        document.link_reach != "restricted" and document.link_role == "editor"
    )

    expected_abilities = {
        "accesses_create": False,
        "accesses_manage": False,
        "accesses_view": True,
        # If you get your editor rights from the link role and not your access role
        # You should not access AI if it's restricted to users with specific access
        "ai_proxy": access_from_link and ai_access_setting != "restricted",
        "ai_transform": access_from_link and ai_access_setting != "restricted",
        "ai_translate": access_from_link and ai_access_setting != "restricted",
        "attachment_upload": access_from_link,
        "children_create": False,
        "children_list": True,
        "collaboration_auth": True,
        "comment": True,
        "formatted_content": True,
        "descendants": True,
        "cors_proxy": True,
        "destroy": False,
        "duplicate": True,
        "favorite": True,
        "invite_owner": False,
        "link_configuration": False,
        "link_select_options": {
            "authenticated": ["reader", "commenter", "editor"],
            "public": ["reader", "commenter", "editor"],
            "restricted": None,
        },
        "leave": True,
        "media_auth": True,
        "media_check": True,
        "mention": True,
        "move": False,
        "move_to_another_tree": False,
        "partial_update": access_from_link,
        "restore": False,
        "retrieve": True,
        "tree": True,
        "update": access_from_link,
        "versions_list": True,
        "search": True,
    }

    with override_settings(AI_ALLOW_REACH_FROM=ai_access_setting):
        with django_assert_num_queries(1):
            assert document.get_abilities(user) == expected_abilities

        document.soft_delete()
        document.refresh_from_db()
        assert all(
            value is False
            for key, value in document.get_abilities(user).items()
            if key not in ["link_select_options", "ancestors_links_definition"]
        )


def test_models_documents_get_abilities_preset_role(django_assert_num_queries):
    """No query is done if the role is preset e.g. with query annotation."""
    access = factories.UserDocumentAccessFactory(
        role="reader", document__link_role="reader"
    )
    access.document.user_roles = ["reader"]

    with django_assert_num_queries(0):
        abilities = access.document.get_abilities(access.user)

    assert abilities == {
        "accesses_create": False,
        "accesses_manage": False,
        "accesses_view": True,
        "ai_proxy": False,
        "ai_transform": False,
        "ai_translate": False,
        "attachment_upload": False,
        "children_create": False,
        "children_list": True,
        "collaboration_auth": True,
        "comment": False,
        "descendants": True,
        "cors_proxy": True,
        "formatted_content": True,
        "destroy": False,
        "duplicate": True,
        "favorite": True,
        "invite_owner": False,
        "link_configuration": False,
        "link_select_options": {
            "authenticated": ["reader", "commenter", "editor"],
            "public": ["reader", "commenter", "editor"],
            "restricted": None,
        },
        "leave": True,
        "media_auth": True,
        "media_check": True,
        "mention": False,
        "move": False,
        "move_to_another_tree": False,
        "partial_update": False,
        "restore": False,
        "retrieve": True,
        "tree": True,
        "update": False,
        "versions_list": True,
        "search": True,
    }


@pytest.mark.parametrize(
    "is_authenticated, is_creator,role,link_reach,link_role,can_destroy",
    [
        (True, False, "owner", "restricted", "editor", True),
        (True, True, "owner", "restricted", "editor", True),
        (True, False, "owner", "restricted", "reader", True),
        (True, True, "owner", "restricted", "reader", True),
        (True, False, "owner", "authenticated", "editor", True),
        (True, True, "owner", "authenticated", "editor", True),
        (True, False, "owner", "authenticated", "reader", True),
        (True, True, "owner", "authenticated", "reader", True),
        (True, False, "owner", "public", "editor", True),
        (True, True, "owner", "public", "editor", True),
        (True, False, "owner", "public", "reader", True),
        (True, True, "owner", "public", "reader", True),
        (True, False, "administrator", "restricted", "editor", True),
        (True, True, "administrator", "restricted", "editor", True),
        (True, False, "administrator", "restricted", "reader", True),
        (True, True, "administrator", "restricted", "reader", True),
        (True, False, "administrator", "authenticated", "editor", True),
        (True, True, "administrator", "authenticated", "editor", True),
        (True, False, "administrator", "authenticated", "reader", True),
        (True, True, "administrator", "authenticated", "reader", True),
        (True, False, "administrator", "public", "editor", True),
        (True, True, "administrator", "public", "editor", True),
        (True, False, "administrator", "public", "reader", True),
        (True, True, "administrator", "public", "reader", True),
        (True, False, "editor", "restricted", "editor", False),
        (True, True, "editor", "restricted", "editor", True),
        (True, False, "editor", "restricted", "reader", False),
        (True, True, "editor", "restricted", "reader", True),
        (True, False, "editor", "authenticated", "editor", False),
        (True, True, "editor", "authenticated", "editor", True),
        (True, False, "editor", "authenticated", "reader", False),
        (True, True, "editor", "authenticated", "reader", True),
        (True, False, "editor", "public", "editor", False),
        (True, True, "editor", "public", "editor", True),
        (True, False, "editor", "public", "reader", False),
        (True, True, "editor", "public", "reader", True),
        (True, False, "reader", "restricted", "editor", False),
        (True, False, "reader", "restricted", "reader", False),
        (True, False, "reader", "authenticated", "editor", False),
        (True, True, "reader", "authenticated", "editor", False),
        (True, False, "reader", "authenticated", "reader", False),
        (True, False, "reader", "public", "editor", False),
        (True, True, "reader", "public", "editor", False),
        (True, False, "reader", "public", "reader", False),
        (False, False, None, "restricted", "editor", False),
        (False, False, None, "restricted", "reader", False),
        (False, False, None, "authenticated", "editor", False),
        (False, False, None, "authenticated", "reader", False),
        (False, False, None, "public", "editor", False),
        (False, False, None, "public", "reader", False),
        (True, True, None, "restricted", "editor", False),
        (True, True, None, "restricted", "reader", False),
        (True, True, None, "authenticated", "editor", False),
        (True, True, None, "authenticated", "reader", False),
        (True, True, None, "public", "editor", False),
        (True, True, None, "public", "reader", False),
        (True, True, "reader", "restricted", "editor", False),
        (True, True, "reader", "restricted", "reader", False),
        (True, True, "reader", "authenticated", "reader", False),
        (True, True, "reader", "public", "reader", False),
        (True, True, "commenter", "restricted", "editor", False),
        (True, True, "commenter", "restricted", "reader", False),
        (True, True, "commenter", "authenticated", "editor", False),
        (True, True, "commenter", "public", "reader", False),
    ],
)
# pylint: disable=too-many-arguments, too-many-positional-arguments
def test_models_documents_get_abilities_children_destroy(  # noqa: PLR0913, PLR0917
    is_authenticated,
    is_creator,
    role,
    link_reach,
    link_role,
    can_destroy,
):
    """For a sub document, if a user can create children, he can destroy it."""
    user = factories.UserFactory() if is_authenticated else AnonymousUser()
    parent = factories.DocumentFactory(link_reach=link_reach, link_role=link_role)
    document = factories.DocumentFactory(
        link_reach=link_reach,
        link_role=link_role,
        parent=parent,
        creator=user if is_creator else None,
    )
    # A null role means the user holds no access at all, e.g. it was removed
    if is_authenticated and role is not None:
        factories.UserDocumentAccessFactory(document=parent, user=user, role=role)

    abilities = document.get_abilities(user)
    assert abilities["destroy"] is can_destroy


@pytest.mark.parametrize(
    "role,link_role,can_destroy",
    [
        ("owner", "reader", True),
        ("administrator", "reader", True),
        ("editor", "reader", False),
        (None, "editor", False),
    ],
)
def test_models_documents_get_abilities_children_destroy_with_children(
    role, link_role, can_destroy
):
    """
    The creator of a sub document can only destroy it while it has no children,
    unlike an owner or administrator of the document.
    """
    user = factories.UserFactory()
    parent = factories.DocumentFactory(link_reach="authenticated", link_role=link_role)
    document = factories.DocumentFactory(
        link_reach="authenticated", link_role=link_role, parent=parent, creator=user
    )
    factories.DocumentFactory(parent=document)
    if role is not None:
        factories.UserDocumentAccessFactory(document=parent, user=user, role=role)

    document.refresh_from_db()
    abilities = document.get_abilities(user)
    assert abilities["destroy"] is can_destroy


@pytest.mark.parametrize("role", ["administrator", "owner"])
@pytest.mark.parametrize("on_child", [False, True])
def test_models_documents_get_abilities_accesses_create(role, on_child):
    """
    Only a root gets new accesses: a privileged user manages the accesses of a
    child, whether their role is held on the root or on the child itself, but
    cannot add any there.
    """
    user = factories.UserFactory()
    root = factories.DocumentFactory()
    child = factories.DocumentFactory(parent=root)
    factories.UserDocumentAccessFactory(
        document=child if on_child else root, user=user, role=role
    )

    child_abilities = child.get_abilities(user)
    assert child_abilities["accesses_manage"] is True
    assert child_abilities["accesses_create"] is False
    assert root.get_abilities(user)["accesses_create"] is not on_child


@pytest.mark.parametrize("annotated", [False, True])
@pytest.mark.parametrize(
    "root_role,child_role,expected",
    [
        ("owner", None, True),
        ("owner", "administrator", True),
        ("administrator", "owner", False),
        (None, "owner", False),
        ("administrator", None, False),
    ],
)
def test_models_documents_get_abilities_move_to_another_tree(
    root_role, child_role, expected, annotated
):
    """
    Taking a document out of its tree requires the owner role on its root: an owner
    of a sub-document through a legacy direct access cannot.
    """
    user = factories.UserFactory()
    root = factories.DocumentFactory()
    child = factories.DocumentFactory(parent=root)
    for document, role in [(root, root_role), (child, child_role)]:
        if role:
            factories.UserDocumentAccessFactory(document=document, user=user, role=role)

    if annotated:
        child = models.Document.objects.annotate_user_roles(user).get(pk=child.pk)
    assert child.get_abilities(user)["move_to_another_tree"] is expected
    assert root.get_abilities(user)["move_to_another_tree"] is (root_role == "owner")


@pytest.mark.parametrize("parent_deleted", [False, True])
def test_models_documents_get_abilities_owner_ancestor_deleted(parent_deleted):
    """Test restore a child should not be enabled when a parent is deleted."""
    user = factories.UserFactory()
    parent = factories.DocumentFactory(users=[(user, "owner")])
    document = factories.DocumentFactory(parent=parent)

    if parent_deleted:
        parent.soft_delete()
        document.refresh_from_db()

    abilities = document.get_abilities(user)

    assert abilities["restore"] is False


@override_settings(AI_ALLOW_REACH_FROM="public")
@pytest.mark.parametrize(
    "is_authenticated,reach",
    [
        (True, "public"),
        (False, "public"),
        (True, "authenticated"),
    ],
)
def test_models_document_get_abilities_ai_access_authenticated(is_authenticated, reach):
    """Validate AI abilities when AI is available to any anonymous user with editor rights."""
    user = factories.UserFactory() if is_authenticated else AnonymousUser()
    document = factories.DocumentFactory(link_reach=reach, link_role="editor")

    abilities = document.get_abilities(user)
    assert abilities["ai_proxy"] is True
    assert abilities["ai_transform"] is True
    assert abilities["ai_translate"] is True


@override_settings(AI_ALLOW_REACH_FROM="authenticated")
@pytest.mark.parametrize(
    "is_authenticated,reach",
    [
        (True, "public"),
        (False, "public"),
        (True, "authenticated"),
    ],
)
def test_models_document_get_abilities_ai_access_public(is_authenticated, reach):
    """Validate AI abilities when AI is available only to authenticated users with editor rights."""
    user = factories.UserFactory() if is_authenticated else AnonymousUser()
    document = factories.DocumentFactory(link_reach=reach, link_role="editor")

    abilities = document.get_abilities(user)
    assert abilities["ai_proxy"] == is_authenticated
    assert abilities["ai_transform"] == is_authenticated
    assert abilities["ai_translate"] == is_authenticated


def test_models_documents__email_invitation__success():
    """
    The email invitation is sent successfully.
    """
    document = factories.DocumentFactory()

    # pylint: disable-next=no-member
    assert len(mail.outbox) == 0

    sender = factories.UserFactory(full_name="Test Sender", email="sender@example.com")
    document.send_invitation_email(
        "guest@example.com", models.RoleChoices.EDITOR, sender, "en"
    )

    # pylint: disable-next=no-member
    assert len(mail.outbox) == 1

    # pylint: disable-next=no-member
    email = mail.outbox[0]

    assert email.to == ["guest@example.com"]
    email_content = " ".join(email.body.split())

    assert (
        f"Test Sender (sender@example.com) invited you with the role &quot;editor&quot; "
        f"on the following document: {document.title}" in email_content
    )
    assert (
        f"docs/{document.id}/?utm_source=docssharelink&amp;utm_campaign={document.id}"
        in email_content
    )


@pytest.mark.parametrize(
    "email_url_app",
    [
        "https://test-example.com",  # Test with EMAIL_URL_APP set
        None,  # Test fallback to Site domain
    ],
)
def test_models_documents__email_invitation__url_app_param(email_url_app):
    """
    Test that email invitation uses EMAIL_URL_APP when set, or falls back to Site domain.
    """
    with override_settings(EMAIL_URL_APP=email_url_app):
        document = factories.DocumentFactory()

        sender = factories.UserFactory(
            full_name="Test Sender", email="sender@example.com"
        )
        document.send_invitation_email(
            "guest@example.com", models.RoleChoices.EDITOR, sender, "en"
        )

        # pylint: disable-next=no-member
        email = mail.outbox[0]
        email_content = " ".join(email.body.split())

        # Determine expected domain
        if email_url_app:
            expected_url = (
                f"https://test-example.com/docs/{document.id}/"
                f"?utm_source=docssharelink&amp;utm_campaign={document.id}"
            )
            assert expected_url in email_content
        else:
            # Default Site domain is example.com
            expected_url = (
                f"example.com/docs/{document.id}/"
                f"?utm_source=docssharelink&amp;utm_campaign={document.id}"
            )
            assert expected_url in email_content


def test_models_documents__email_invitation__success_empty_title():
    """
    The email invitation is sent successfully.
    """
    document = factories.DocumentFactory(title=None)

    # pylint: disable-next=no-member
    assert len(mail.outbox) == 0

    sender = factories.UserFactory(full_name="Test Sender", email="sender@example.com")
    document.send_invitation_email(
        "guest@example.com", models.RoleChoices.EDITOR, sender, "en"
    )

    # pylint: disable-next=no-member
    assert len(mail.outbox) == 1

    # pylint: disable-next=no-member
    email = mail.outbox[0]

    assert email.to == ["guest@example.com"]
    email_content = " ".join(email.body.split())

    assert "Test Sender shared a document with you!" in email.subject
    assert (
        "Test Sender (sender@example.com) invited you with the role &quot;editor&quot; "
        "on the following document: Untitled Document" in email_content
    )
    assert (
        f"docs/{document.id}/?utm_source=docssharelink&amp;utm_campaign={document.id}"
        in email_content
    )


def test_models_documents__email_invitation__success_fr():
    """
    The email invitation is sent successfully in french.
    """
    document = factories.DocumentFactory()

    # pylint: disable-next=no-member
    assert len(mail.outbox) == 0

    sender = factories.UserFactory(
        full_name="Test Sender2", email="sender2@example.com"
    )
    document.send_invitation_email(
        "guest2@example.com",
        models.RoleChoices.OWNER,
        sender,
        "fr-fr",
    )

    # pylint: disable-next=no-member
    assert len(mail.outbox) == 1

    # pylint: disable-next=no-member
    email = mail.outbox[0]

    assert email.to == ["guest2@example.com"]
    email_content = " ".join(email.body.split())

    assert (
        f"Test Sender2 (sender2@example.com) vous a invité avec le rôle &quot;propriétaire&quot; "
        f"sur le document suivant : {document.title}" in email_content
    )
    assert (
        f"docs/{document.id}/?utm_source=docssharelink&amp;utm_campaign={document.id}"
        in email_content
    )


@mock.patch(
    "core.models.send_mail",
    side_effect=smtplib.SMTPException("Error SMTPException"),
)
@mock.patch.object(Logger, "error")
def test_models_documents__email_invitation__failed(mock_logger, _mock_send_mail):
    """Check mail behavior when an SMTP error occurs when sent an email invitation."""
    document = factories.DocumentFactory()

    # pylint: disable-next=no-member
    assert len(mail.outbox) == 0

    sender = factories.UserFactory()
    document.send_invitation_email(
        "guest3@example.com",
        models.RoleChoices.ADMIN,
        sender,
        "en",
    )

    # No email has been sent
    # pylint: disable-next=no-member
    assert len(mail.outbox) == 0

    # Logger should be called
    mock_logger.assert_called_once()

    (
        _,
        emails,
        exception,
    ) = mock_logger.call_args.args

    assert emails == ["guest3@example.com"]
    assert isinstance(exception, smtplib.SMTPException)


# Document number of accesses


def test_models_documents_nb_accesses_cache_is_set_and_retrieved_ancestors(
    django_assert_num_queries,
):
    """Test that nb_accesses is cached when calling nb_accesses_ancestors."""
    parent = factories.DocumentFactory()
    document = factories.DocumentFactory(parent=parent)
    key = f"document_{document.id!s}_nb_accesses"
    nb_accesses_parent = random.randint(1, 4)
    factories.UserDocumentAccessFactory.create_batch(
        nb_accesses_parent, document=parent
    )
    nb_accesses_direct = random.randint(1, 4)
    factories.UserDocumentAccessFactory.create_batch(
        nb_accesses_direct, document=document
    )
    factories.UserDocumentAccessFactory()  # An unrelated access should not be counted

    # Initially, the nb_accesses should not be cached
    assert cache.get(key) is None

    # Compute the nb_accesses for the first time (this should set the cache)
    nb_accesses_ancestors = nb_accesses_parent + nb_accesses_direct
    with django_assert_num_queries(2):
        assert document.nb_accesses_ancestors == nb_accesses_ancestors

    # Ensure that the nb_accesses is now cached
    with django_assert_num_queries(0):
        assert document.nb_accesses_ancestors == nb_accesses_ancestors
    assert cache.get(key) == (nb_accesses_direct, nb_accesses_ancestors)

    # The cache value should be invalidated when a document access is created
    models.DocumentAccess.objects.create(
        document=document, user=factories.UserFactory(), role="reader"
    )
    assert cache.get(key) is None  # Cache should be invalidated
    with django_assert_num_queries(2):
        assert document.nb_accesses_ancestors == nb_accesses_ancestors + 1
    assert cache.get(key) == (nb_accesses_direct + 1, nb_accesses_ancestors + 1)


def test_models_documents_nb_accesses_cache_is_set_and_retrieved_direct(
    django_assert_num_queries,
):
    """Test that nb_accesses is cached when calling nb_accesses_direct."""
    parent = factories.DocumentFactory()
    document = factories.DocumentFactory(parent=parent)
    key = f"document_{document.id!s}_nb_accesses"
    nb_accesses_parent = random.randint(1, 4)
    factories.UserDocumentAccessFactory.create_batch(
        nb_accesses_parent, document=parent
    )
    nb_accesses_direct = random.randint(1, 4)
    factories.UserDocumentAccessFactory.create_batch(
        nb_accesses_direct, document=document
    )
    factories.UserDocumentAccessFactory()  # An unrelated access should not be counted

    # Initially, the nb_accesses should not be cached
    assert cache.get(key) is None

    # Compute the nb_accesses for the first time (this should set the cache)
    nb_accesses_ancestors = nb_accesses_parent + nb_accesses_direct
    with django_assert_num_queries(2):
        assert document.nb_accesses_direct == nb_accesses_direct

    # Ensure that the nb_accesses is now cached
    with django_assert_num_queries(0):
        assert document.nb_accesses_direct == nb_accesses_direct
    assert cache.get(key) == (nb_accesses_direct, nb_accesses_ancestors)

    # The cache value should be invalidated when a document access is created
    models.DocumentAccess.objects.create(
        document=document, user=factories.UserFactory(), role="reader"
    )
    assert cache.get(key) is None  # Cache should be invalidated
    with django_assert_num_queries(2):
        assert document.nb_accesses_direct == nb_accesses_direct + 1
    assert cache.get(key) == (nb_accesses_direct + 1, nb_accesses_ancestors + 1)


@pytest.mark.parametrize("field", ["nb_accesses_ancestors", "nb_accesses_direct"])
def test_models_documents_nb_accesses_cache_is_invalidated_on_access_removal(
    field,
    django_assert_num_queries,
):
    """Test that the cache is invalidated when a document access is deleted."""
    document = factories.DocumentFactory()
    key = f"document_{document.id!s}_nb_accesses"
    access = factories.UserDocumentAccessFactory(document=document)

    # Initially, the nb_accesses should be cached
    assert getattr(document, field) == 1
    assert cache.get(key) == (1, 1)

    # Remove the access and check if cache is invalidated
    access.delete()
    assert cache.get(key) is None  # Cache should be invalidated

    # Recompute the nb_accesses (this should trigger a cache set)
    with django_assert_num_queries(2):
        new_nb_accesses = getattr(document, field)
    assert new_nb_accesses == 0
    assert cache.get(key) == (0, 0)  # Cache should now contain the new value


@pytest.mark.parametrize("field", ["nb_accesses_ancestors", "nb_accesses_direct"])
def test_models_documents_nb_accesses_cache_is_invalidated_on_document_soft_delete_restore(
    field,
    django_assert_num_queries,
):
    """Test that the cache is invalidated when a document access is deleted."""
    document = factories.DocumentFactory()
    key = f"document_{document.id!s}_nb_accesses"
    factories.UserDocumentAccessFactory(document=document)

    # Initially, the nb_accesses should be cached
    assert getattr(document, field) == 1
    assert cache.get(key) == (1, 1)

    # Soft delete the document and check if cache is invalidated
    document.soft_delete()
    assert cache.get(key) is None  # Cache should be invalidated

    # Recompute the nb_accesses (this should trigger a cache set)
    with django_assert_num_queries(2):
        new_nb_accesses = getattr(document, field)
    assert new_nb_accesses == (1 if field == "nb_accesses_direct" else 0)
    assert cache.get(key) == (1, 0)  # Cache should now contain the new value

    document.restore()

    # Recompute the nb_accesses (this should trigger a cache set)
    with django_assert_num_queries(2):
        new_nb_accesses = getattr(document, field)
    assert new_nb_accesses == 1
    assert cache.get(key) == (1, 1)  # Cache should now contain the new value


def test_models_documents_numchild_deleted_from_instance():
    """the "numchild" field should not include documents deleted from the instance."""
    document = factories.DocumentFactory()
    child1, _child2 = factories.DocumentFactory.create_batch(2, parent=document)
    assert document.numchild == 2

    child1.delete()

    document.refresh_from_db()
    assert document.numchild == 1


def test_models_documents_numchild_deleted_from_queryset():
    """the "numchild" field should not include documents deleted from a queryset."""
    document = factories.DocumentFactory()
    child1, _child2 = factories.DocumentFactory.create_batch(2, parent=document)
    assert document.numchild == 2

    models.Document.objects.filter(pk=child1.pk).delete()

    document.refresh_from_db()
    assert document.numchild == 1


def test_models_documents_numchild_soft_deleted_and_restore():
    """the "numchild" field should not include soft deleted documents."""
    document = factories.DocumentFactory()
    child1, _child2 = factories.DocumentFactory.create_batch(2, parent=document)

    assert document.numchild == 2

    child1.soft_delete()

    document.refresh_from_db()
    assert document.numchild == 1

    child1.restore()

    document.refresh_from_db()
    assert document.numchild == 2


def test_models_documents_soft_delete_tempering_with_instance():
    """
    Soft deleting should fail if the document is already deleted in database even though the
    instance "deleted_at" attributes where tempered with.
    """
    document = factories.DocumentFactory()
    document.soft_delete()

    document.deleted_at = None
    document.ancestors_deleted_at = None
    with pytest.raises(
        RuntimeError, match="This document is already deleted or has deleted ancestors."
    ):
        document.soft_delete()


def test_models_documents_restore_tempering_with_instance():
    """
    Soft deleting should fail if the document is already deleted in database even though the
    instance "deleted_at" attributes where tempered with.
    """
    document = factories.DocumentFactory()

    if random.choice([False, True]):
        document.deleted_at = timezone.now()
    else:
        document.ancestors_deleted_at = timezone.now()

    with pytest.raises(RuntimeError, match="This document is not deleted."):
        document.restore()


def test_models_documents_restore(django_assert_num_queries):
    """The restore method should restore a soft-deleted document."""
    document = factories.DocumentFactory()
    document.soft_delete()
    document.refresh_from_db()
    assert document.deleted_at is not None
    assert document.ancestors_deleted_at == document.deleted_at

    with django_assert_num_queries(10):
        document.restore()
    document.refresh_from_db()
    assert document.deleted_at is None
    assert document.ancestors_deleted_at == document.deleted_at


def test_models_documents_restore_complex(django_assert_num_queries):
    """The restore method should restore a soft-deleted document and its ancestors."""
    grand_parent = factories.DocumentFactory()
    parent = factories.DocumentFactory(parent=grand_parent)
    document = factories.DocumentFactory(parent=parent)

    child1 = factories.DocumentFactory(parent=document)
    child2 = factories.DocumentFactory(parent=document)

    # Soft delete first the document
    document.soft_delete()
    document.refresh_from_db()
    child1.refresh_from_db()
    child2.refresh_from_db()
    assert document.deleted_at is not None
    assert document.ancestors_deleted_at == document.deleted_at
    assert child1.ancestors_deleted_at == document.deleted_at
    assert child2.ancestors_deleted_at == document.deleted_at

    # Soft delete the grand parent
    grand_parent.soft_delete()
    grand_parent.refresh_from_db()
    parent.refresh_from_db()
    assert grand_parent.deleted_at is not None
    assert grand_parent.ancestors_deleted_at == grand_parent.deleted_at
    assert parent.ancestors_deleted_at == grand_parent.deleted_at
    # item, child1 and child2 should not be affected
    document.refresh_from_db()
    child1.refresh_from_db()
    child2.refresh_from_db()
    assert document.deleted_at is not None
    assert document.ancestors_deleted_at == document.deleted_at
    assert child1.ancestors_deleted_at == document.deleted_at
    assert child2.ancestors_deleted_at == document.deleted_at

    # Restore the item
    with django_assert_num_queries(14):
        document.restore()
    document.refresh_from_db()
    child1.refresh_from_db()
    child2.refresh_from_db()
    grand_parent.refresh_from_db()
    assert document.deleted_at is None
    assert document.ancestors_deleted_at == grand_parent.deleted_at
    # child 1 and child 2 should now have the same ancestors_deleted_at as the grand parent
    assert child1.ancestors_deleted_at == grand_parent.deleted_at
    assert child2.ancestors_deleted_at == grand_parent.deleted_at


def test_models_documents_restore_complex_bis(django_assert_num_queries):
    """The restore method should restore a soft-deleted item and its ancestors."""
    grand_parent = factories.DocumentFactory()
    parent = factories.DocumentFactory(parent=grand_parent)
    document = factories.DocumentFactory(parent=parent)

    child1 = factories.DocumentFactory(parent=document)
    child2 = factories.DocumentFactory(parent=document)

    # Soft delete first the document
    document.soft_delete()
    document.refresh_from_db()
    child1.refresh_from_db()
    child2.refresh_from_db()
    assert document.deleted_at is not None
    assert document.ancestors_deleted_at == document.deleted_at
    assert child1.ancestors_deleted_at == document.deleted_at
    assert child2.ancestors_deleted_at == document.deleted_at

    # Soft delete the grand parent
    grand_parent.soft_delete()
    grand_parent.refresh_from_db()
    parent.refresh_from_db()
    assert grand_parent.deleted_at is not None
    assert grand_parent.ancestors_deleted_at == grand_parent.deleted_at
    assert parent.ancestors_deleted_at == grand_parent.deleted_at
    # item, child1 and child2 should not be affected
    document.refresh_from_db()
    child1.refresh_from_db()
    child2.refresh_from_db()
    assert document.deleted_at is not None
    assert document.ancestors_deleted_at == document.deleted_at
    assert child1.ancestors_deleted_at == document.deleted_at
    assert child2.ancestors_deleted_at == document.deleted_at

    # Restoring the grand parent should not restore the document
    # as it was deleted before the grand parent
    with django_assert_num_queries(11):
        grand_parent.restore()

    grand_parent.refresh_from_db()
    parent.refresh_from_db()
    document.refresh_from_db()
    child1.refresh_from_db()
    child2.refresh_from_db()
    assert grand_parent.deleted_at is None
    assert grand_parent.ancestors_deleted_at is None
    assert parent.deleted_at is None
    assert parent.ancestors_deleted_at is None
    assert document.deleted_at is not None
    assert document.ancestors_deleted_at == document.deleted_at
    assert child1.ancestors_deleted_at == document.deleted_at
    assert child2.ancestors_deleted_at == document.deleted_at


@pytest.mark.parametrize(
    "reach, role, select_options",
    [
        (
            "public",
            "reader",
            {
                "public": ["reader", "commenter", "editor"],
            },
        ),
        (
            "public",
            "commenter",
            {
                "public": ["commenter", "editor"],
            },
        ),
        ("public", "editor", {"public": ["editor"]}),
        (
            "authenticated",
            "reader",
            {
                "authenticated": ["reader", "commenter", "editor"],
                "public": ["reader", "commenter", "editor"],
            },
        ),
        (
            "authenticated",
            "commenter",
            {
                "authenticated": ["commenter", "editor"],
                "public": ["commenter", "editor"],
            },
        ),
        (
            "authenticated",
            "editor",
            {"authenticated": ["editor"], "public": ["editor"]},
        ),
        (
            "restricted",
            "reader",
            {
                "restricted": None,
                "authenticated": ["reader", "commenter", "editor"],
                "public": ["reader", "commenter", "editor"],
            },
        ),
        (
            "restricted",
            "commenter",
            {
                "restricted": None,
                "authenticated": ["commenter", "editor"],
                "public": ["commenter", "editor"],
            },
        ),
        (
            "restricted",
            "editor",
            {
                "restricted": None,
                "authenticated": ["editor"],
                "public": ["editor"],
            },
        ),
        # Edge cases
        (
            "public",
            None,
            {
                "public": ["reader", "commenter", "editor"],
            },
        ),
        (
            None,
            "reader",
            {
                "public": ["reader", "commenter", "editor"],
                "authenticated": ["reader", "commenter", "editor"],
                "restricted": None,
            },
        ),
        (
            None,
            None,
            {
                "public": ["reader", "commenter", "editor"],
                "authenticated": ["reader", "commenter", "editor"],
                "restricted": None,
            },
        ),
    ],
)
def test_models_documents_get_select_options(reach, role, select_options):
    """Validate that the "get_select_options" method operates as expected."""
    assert models.LinkReachChoices.get_select_options(reach, role) == select_options


def test_models_documents_compute_ancestors_links_paths_mapping_single(
    django_assert_num_queries,
):
    """Test the compute_ancestors_links_paths_mapping method on a single document."""
    document = factories.DocumentFactory(link_reach="public")
    with django_assert_num_queries(1):
        assert document.compute_ancestors_links_paths_mapping() == {
            document.path: [{"link_reach": "public", "link_role": document.link_role}]
        }


def test_models_documents_compute_ancestors_links_paths_mapping_structure(
    django_assert_num_queries,
):
    """Test the compute_ancestors_links_paths_mapping method on a tree of documents."""
    user = factories.UserFactory()
    other_user = factories.UserFactory()

    root = factories.DocumentFactory(link_reach="restricted", users=[user])
    document = factories.DocumentFactory(
        parent=root,
        link_reach="authenticated",
        link_role="editor",
        users=[user, other_user],
    )
    sibling = factories.DocumentFactory(parent=root, link_reach="public", users=[user])
    child = factories.DocumentFactory(
        parent=document,
        link_reach="authenticated",
        link_role="reader",
        users=[user, other_user],
    )

    # Child
    with django_assert_num_queries(1):
        assert child.compute_ancestors_links_paths_mapping() == {
            root.path: [{"link_reach": "restricted", "link_role": root.link_role}],
            document.path: [
                {"link_reach": "restricted", "link_role": root.link_role},
                {"link_reach": document.link_reach, "link_role": document.link_role},
            ],
            child.path: [
                {"link_reach": "restricted", "link_role": root.link_role},
                {"link_reach": document.link_reach, "link_role": document.link_role},
                {"link_reach": child.link_reach, "link_role": child.link_role},
            ],
        }

    # Sibling
    with django_assert_num_queries(1):
        assert sibling.compute_ancestors_links_paths_mapping() == {
            root.path: [{"link_reach": "restricted", "link_role": root.link_role}],
            sibling.path: [
                {"link_reach": "restricted", "link_role": root.link_role},
                {"link_reach": sibling.link_reach, "link_role": sibling.link_role},
            ],
        }


def test_models_documents_get_self_and_ancestors_paths_root():
    """A root document should only return its own path."""
    document = factories.DocumentFactory()

    assert len(document.path) == models.Document.steplen
    assert document.get_self_and_ancestors_paths() == [document.path]


def test_models_documents_get_self_and_ancestors_paths_tree(
    django_assert_num_queries,
):
    """
    The method should return the paths of the document and all its ancestors,
    ordered from the root down to the document itself, without hitting the database.
    """
    root = factories.DocumentFactory()
    factories.DocumentFactory(parent=root)  # sibling branch, should be ignored
    parent = factories.DocumentFactory(parent=root)
    document = factories.DocumentFactory(parent=parent)
    child = factories.DocumentFactory(parent=document)

    with django_assert_num_queries(0):
        paths = child.get_self_and_ancestors_paths()

    assert paths == [root.path, parent.path, document.path, child.path]

    # Should match what treebeard computes with a database query
    ancestors_paths = list(
        child.get_ancestors().order_by("path").values_list("path", flat=True)
    )
    assert paths == ancestors_paths + [child.path]

    # Filtering on these paths should return exactly the ancestors and the document
    assert set(
        models.Document.objects.filter(path__in=paths).values_list("id", flat=True)
    ) == {root.id, parent.id, document.id, child.id}


def test_models_documents_get_self_and_ancestors_paths_from_path_only():
    """
    The method should only rely on the materialized path and the step length,
    so it can be used on an unsaved instance.
    """
    steplen = models.Document.steplen
    document = models.Document(path="0000001" + "000000A" + "00000Zz")

    assert document.get_self_and_ancestors_paths() == [
        "0000001",
        "0000001000000A",
        "0000001000000A00000Zz",
    ]
    assert all(
        len(path) % steplen == 0 for path in document.get_self_and_ancestors_paths()
    )


# Ancestors entered on a move


def entered(day):
    """A date as `ancestors_entered_at` stores it."""
    return f"{day}T00:00:00+00:00"


def test_models_documents_move_records_the_ancestors_entered_on_the_subtree():
    """
    A move records the ancestors entered on the document and on every descendant, as
    those come along; ancestors inside the moved subtree are not entered.
    """
    folder = factories.DocumentFactory()
    sub = factories.DocumentFactory(parent=folder)
    document = factories.DocumentFactory()
    child = factories.DocumentFactory(parent=document)

    with at("2026-03-01"):
        document.move(sub, pos="last-child")

    expected = {
        str(folder.id): entered("2026-03-01"),
        str(sub.id): entered("2026-03-01"),
    }
    for node in (document, child):
        node.refresh_from_db()
        assert node.ancestors_entered_at == expected

    for node in (folder, sub):
        node.refresh_from_db()
        assert node.ancestors_entered_at is None


def test_models_documents_move_keeps_the_ancestors_kept_and_drops_those_left():
    """
    An ancestor the document stays under keeps the date it was entered; one it leaves
    loses its key, so that coming back later counts as entering it again.
    """
    root = factories.DocumentFactory()
    first = factories.DocumentFactory(parent=root)
    second = factories.DocumentFactory(parent=root)
    elsewhere = factories.DocumentFactory()
    document = factories.DocumentFactory()
    child = factories.DocumentFactory(parent=document)

    with at("2026-02-01"):
        document.move(first, pos="first-child")
    document.refresh_from_db()
    with at("2026-03-01"):
        document.move(second, pos="last-child")

    expected = {
        str(root.id): entered("2026-02-01"),
        str(second.id): entered("2026-03-01"),
    }
    for node in (document, child):
        node.refresh_from_db()
        assert node.ancestors_entered_at == expected

    with at("2026-04-01"):
        document.move(elsewhere, pos="last-child")

    for node in (document, child):
        node.refresh_from_db()
        assert node.ancestors_entered_at == {str(elsewhere.id): entered("2026-04-01")}


def test_models_documents_move_to_root_leaves_every_ancestor():
    """A document promoted to a root is under no ancestor any more."""
    folder = factories.DocumentFactory()
    document = factories.DocumentFactory(parent=folder)

    document.move(folder, pos="last-sibling")

    document.refresh_from_db()
    assert document.is_root()
    assert document.ancestors_entered_at == {}


def test_models_documents_move_among_siblings_records_nothing():
    """Reordering a document under the same parent enters and leaves nothing."""
    folder = factories.DocumentFactory()
    sibling = factories.DocumentFactory(parent=folder)
    document = factories.DocumentFactory(parent=folder)

    document.move(sibling, pos="left")

    document.refresh_from_db()
    assert document.ancestors_entered_at is None


def test_models_documents_move_refuses_a_stale_document():
    """
    A document loaded before another move of it has a stale path. `move` refuses
    the move before treebeard moves any row: the dates stay correct.
    """
    with at("2026-01-01"):
        root = factories.DocumentFactory()
        folder = factories.DocumentFactory(parent=root)
        sub = factories.DocumentFactory(parent=folder)
        other = factories.DocumentFactory(parent=root)
        document = factories.DocumentFactory()
    with at("2026-02-01"):
        document.move(folder, pos="last-child")

    stale = models.Document.objects.get(pk=document.pk)
    with at("2026-03-01"):
        models.Document.objects.get(pk=document.pk).move(sub, pos="last-child")
    with at("2026-04-01"), pytest.raises(models.ConcurrentMoveError):
        stale.move(other, pos="last-child")

    document.refresh_from_db()
    other.refresh_from_db()
    assert document.get_parent() == sub
    assert document.ancestors_entered_at == {
        str(root.id): entered("2026-02-01"),
        str(folder.id): entered("2026-02-01"),
        str(sub.id): entered("2026-03-01"),
    }
    assert other.numchild == 0


def test_models_documents_move_refuses_a_stale_path_of_another_document():
    """
    A concurrent move can give the stale path of the document to another document.
    `move` refuses the move, and treebeard does not move this other document.
    """
    with at("2026-01-01"):
        root = factories.DocumentFactory()
        folder = factories.DocumentFactory(parent=root)
        target = factories.DocumentFactory(parent=root)
        other_folder = factories.DocumentFactory(parent=root)
        document = factories.DocumentFactory(parent=folder)
        other = factories.DocumentFactory(parent=other_folder)

    stale = models.Document.objects.get(pk=document.pk)
    with at("2026-02-01"):
        models.Document.objects.get(pk=document.pk).move(target, pos="last-child")
        models.Document.objects.get(pk=other.pk).move(
            models.Document.objects.get(pk=folder.pk), pos="last-child"
        )
    other.refresh_from_db()
    assert other.path == stale.path

    with at("2026-03-01"), pytest.raises(models.ConcurrentMoveError):
        stale.move(models.Document.objects.get(pk=target.pk), pos="last-child")

    document.refresh_from_db()
    other.refresh_from_db()
    assert other.get_parent() == folder
    assert other.ancestors_entered_at == {str(folder.id): entered("2026-02-01")}
    assert document.get_parent() == target
    assert document.ancestors_entered_at == {str(target.id): entered("2026-02-01")}


def test_models_documents_move_refuses_a_stale_target():
    """
    A target loaded before another document took its path sends the document under
    that other document. `move` refuses the move and rolls it back.
    """
    root = factories.DocumentFactory()
    target = factories.DocumentFactory(parent=root)
    other = factories.DocumentFactory()
    document = factories.DocumentFactory()

    stale_target = models.Document.objects.get(pk=target.pk)
    models.Document.objects.get(pk=other.pk).move(target, pos="left")
    with pytest.raises(models.ConcurrentMoveError):
        document.move(stale_target, pos="last-child")

    document.refresh_from_db()
    other.refresh_from_db()
    assert document.is_root()
    assert document.ancestors_entered_at is None
    assert other.numchild == 0


def test_models_documents_get_first_access_none():
    """A user without an access on the document or its ancestors gets None."""
    user = factories.UserFactory()
    parent = factories.DocumentFactory(users=[factories.UserFactory()])
    document = factories.DocumentFactory(parent=parent)

    assert document.get_first_access(user) is None


def test_models_documents_get_first_access_earliest_history(mock_user_teams):
    """
    The first access opens the history the earliest, and is not always the oldest
    access. An access on an ancestor counts only from the move under that ancestor.
    """
    user = factories.UserFactory()
    mock_user_teams.return_value = ["lasuite"]
    with at("2026-01-01"):
        folder = factories.DocumentFactory(teams=[("lasuite", "reader")])
        document = factories.DocumentFactory()
    with at("2026-02-01"):
        direct = factories.UserDocumentAccessFactory(user=user, document=document)
    with at("2026-03-01"):
        document.move(folder, pos="last-child")
    document.refresh_from_db()

    access = document.get_first_access(user)

    assert access == direct
    assert access.history_from.isoformat() == entered("2026-02-01")

    direct.delete()
    access = document.get_first_access(user)

    assert access.document_id == folder.id
    assert access.created_at.isoformat() == entered("2026-01-01")
    assert access.history_from.isoformat() == entered("2026-03-01")


def test_models_documents_get_first_access_stale_document_entered_again():
    """
    A document loaded before it left a folder and entered it again has stale entry
    dates. The access on the folder counts from the last entry.
    """
    user = factories.UserFactory()
    with at("2026-01-01"):
        root = factories.DocumentFactory()
        folder = factories.DocumentFactory(parent=root)
        factories.UserDocumentAccessFactory(document=folder, user=user)
        document = factories.DocumentFactory(parent=folder)

    stale = models.Document.objects.get(pk=document.pk)
    with at("2026-02-01"):
        models.Document.objects.get(pk=document.pk).move(root, pos="last-child")
    with at("2026-03-01"):
        models.Document.objects.get(pk=document.pk).move(
            models.Document.objects.get(pk=folder.pk), pos="last-child"
        )

    access = stale.get_first_access(user)

    assert access.document_id == folder.id
    assert access.history_from.isoformat() == entered("2026-03-01")


def test_models_documents_get_first_access_stale_path_taken_by_the_folder():
    """
    A document loaded before it entered a folder, and before this folder took its
    old path, has a stale path. The access on the folder counts from the move.
    """
    user = factories.UserFactory()
    with at("2026-01-01"):
        root = factories.DocumentFactory()
        parent = factories.DocumentFactory(parent=root)
        document = factories.DocumentFactory(parent=parent)
        folder = factories.DocumentFactory(parent=root)
        factories.UserDocumentAccessFactory(document=folder, user=user)

    stale = models.Document.objects.get(pk=document.pk)
    with at("2026-02-01"):
        models.Document.objects.get(pk=document.pk).move(folder, pos="last-child")
        models.Document.objects.get(pk=folder.pk).move(
            models.Document.objects.get(pk=parent.pk), pos="last-child"
        )
    folder.refresh_from_db()
    assert folder.path == stale.path

    access = stale.get_first_access(user)

    assert access.document_id == folder.id
    assert access.history_from.isoformat() == entered("2026-02-01")
