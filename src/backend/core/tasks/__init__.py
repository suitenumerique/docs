"""
Celery tasks of the core application.

`autodiscover_tasks` imports this package only, not its modules: each one is
imported here so that the worker registers every task, whether or not the
code that queues it is ever loaded in the worker.
"""

from . import (
    access,
    documents,
    mail,
    purge,
    search,
    user_reconciliation,
)
