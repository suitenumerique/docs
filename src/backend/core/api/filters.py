"""API filters for Impress' core application."""

import unicodedata

from django.conf import settings
from django.utils.translation import gettext_lazy as _

import django_filters

from core import models


def remove_accents(value):
    """Remove accents from a string (vélo -> velo)."""
    return "".join(
        c
        for c in unicodedata.normalize("NFD", value)
        if unicodedata.category(c) != "Mn"
    )


class AccentInsensitiveCharFilter(django_filters.CharFilter):
    """
    A custom CharFilter that filters on the accent-insensitive value searched.
    """

    def filter(self, qs, value):
        """
        Apply the filter to the queryset using the unaccented version of the field.

        Args:
            qs: The queryset to filter.
            value: The value to search for in the unaccented field.
        Returns:
            A filtered queryset.
        """
        if value:
            value = remove_accents(value)
        return super().filter(qs, value)


class DocumentFilter(django_filters.FilterSet):
    """
    Custom filter for filtering documents on title (accent and case insensitive).
    """

    title = AccentInsensitiveCharFilter(
        field_name="title", lookup_expr="unaccent__icontains", label=_("Title")
    )
    q = AccentInsensitiveCharFilter(
        field_name="title", lookup_expr="unaccent__icontains", label=_("Search")
    )

    class Meta:
        model = models.Document
        fields = ["title", "q"]


class ListDocumentFilter(DocumentFilter):
    """
    Custom filter for filtering documents.
    """

    is_creator_me = django_filters.BooleanFilter(
        method="filter_is_creator_me", label=_("Creator is me")
    )
    is_favorite = django_filters.BooleanFilter(
        method="filter_is_favorite", label=_("Favorite")
    )

    accessed_by_link = django_filters.BooleanFilter(
        method="filter_accessed_by_link", label=_("Accessed through a link")
    )

    class Meta:
        model = models.Document
        fields = ["is_creator_me", "is_favorite", "accessed_by_link", "title", "q"]

    def filter_accessed_by_link(self, queryset, _name, value):
        """Filter documents the user visited through a currently accessible link."""
        user = self.request.user
        if value is None or not user.is_authenticated:
            return queryset

        link_only_documents = (
            queryset.annotate_user_roles(user)
            .annotate_user_has_link_trace(user)
            .filter(
                user_roles=[],
                user_has_link_trace=True,
                link_reach__in=[
                    models.LinkReachChoices.PUBLIC,
                    models.LinkReachChoices.AUTHENTICATED,
                ],
            )
            .values("pk")
        )
        if value:
            return queryset.filter(pk__in=link_only_documents)
        return queryset.exclude(pk__in=link_only_documents)

    # pylint: disable=unused-argument
    def filter_is_creator_me(self, queryset, name, value):
        """
        Filter documents based on the `creator` being the current user.

        Example:
            - /api/v1.0/documents/?is_creator_me=true
                → Filters documents created by the logged-in user
            - /api/v1.0/documents/?is_creator_me=false
                → Filters documents created by other users
        """
        user = self.request.user

        if not user.is_authenticated:
            return queryset

        if value:
            return queryset.filter(creator=user)

        return queryset.exclude(creator=user)

    # pylint: disable=unused-argument
    def filter_is_favorite(self, queryset, name, value):
        """
        Filter documents based on whether they are marked as favorite by the current user.

        Example:
            - /api/v1.0/documents/?is_favorite=true
                → Filters documents marked as favorite by the logged-in user
            - /api/v1.0/documents/?is_favorite=false
                → Filters documents not marked as favorite by the logged-in user
        """
        user = self.request.user

        if not user.is_authenticated:
            return queryset

        return queryset.filter(is_favorite=bool(value))


class UserSearchFilter(django_filters.FilterSet):
    """
    Custom filter for searching users.
    """

    q = django_filters.CharFilter(
        min_length=settings.API_USERS_SEARCH_QUERY_MIN_LENGTH, max_length=254
    )
