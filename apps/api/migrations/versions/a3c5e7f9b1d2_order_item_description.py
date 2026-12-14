"""order item description (itens sem produto: tabela de bolos, taxa, descontos)

Revision ID: a3c5e7f9b1d2
Revises: f2b6d8a1c3e5
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "a3c5e7f9b1d2"
down_revision: str | None = "f2b6d8a1c3e5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("order_items", sa.Column("description", sa.String(length=200), nullable=True))


def downgrade() -> None:
    op.drop_column("order_items", "description")
