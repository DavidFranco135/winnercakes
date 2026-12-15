import re
from datetime import date, datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator

from src.domain.auth.roles import Role


class RegisterRequest(BaseModel):
    organization_name: str = Field(min_length=2, max_length=200)
    full_name: str | None = Field(default=None, max_length=200)
    email: EmailStr
    password: str = Field(min_length=8, max_length=200)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str
    # Opt-in "Manter conectado": only then is the refresh token also returned
    # in the response body (for the browser to keep on the device), because
    # the cross-site cookie alone is often blocked on mobile.
    remember_me: bool = False


class RefreshRequest(BaseModel):
    refresh_token: str | None = None


class UserResponse(BaseModel):
    id: UUID
    email: EmailStr
    full_name: str | None

    model_config = {"from_attributes": True}


class OrganizationResponse(BaseModel):
    id: UUID
    name: str
    slug: str
    plan: str

    model_config = {"from_attributes": True}


class MembershipResponse(BaseModel):
    organization: OrganizationResponse
    role: Role


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    refresh_token: str | None = None
    user: UserResponse


class MeResponse(BaseModel):
    user: UserResponse
    organizations: list[MembershipResponse]


class CreateOrganizationRequest(BaseModel):
    name: str = Field(min_length=2, max_length=200)


class OrgMemberResponse(BaseModel):
    user_id: UUID
    email: EmailStr
    full_name: str | None
    role: Role
    created_at: datetime


class AddMemberRequest(BaseModel):
    email: EmailStr
    role: Role


class CreateProjectRequest(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    customer_id: UUID | None = None


class UpdateProjectRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    status: str | None = Field(default=None, pattern="^(draft|in_progress|completed|archived)$")


class ProjectResponse(BaseModel):
    id: UUID
    customer_id: UUID | None
    name: str
    description: str | None
    status: str
    active_version_id: UUID | None
    created_at: datetime

    model_config = {"from_attributes": True}


class ProjectVersionResponse(BaseModel):
    id: UUID
    version_number: int
    label: str | None
    source_type: str
    status: str
    created_at: datetime

    model_config = {"from_attributes": True}


class CreateVersionRequest(BaseModel):
    file_id: UUID
    label: str | None = Field(default=None, max_length=200)


class RequestUploadRequest(BaseModel):
    filename: str = Field(min_length=1, max_length=255)
    mime_type: str = Field(min_length=1, max_length=100)
    kind: str


class RequestUploadResponse(BaseModel):
    file_id: UUID
    upload_url: str
    storage_key: str


class FileAssetResponse(BaseModel):
    id: UUID
    kind: str
    mime_type: str
    size_bytes: int | None
    status: str

    model_config = {"from_attributes": True}


class DownloadUrlResponse(BaseModel):
    download_url: str


class CreateCustomerRequest(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    email: EmailStr | None = None
    phone: str | None = Field(default=None, max_length=30)
    document: str | None = Field(default=None, max_length=30)
    address: dict | None = None
    notes: str | None = Field(default=None, max_length=2000)
    birth_date: str | None = Field(default=None, pattern=r"^(\d{4}-\d{2}-\d{2})?$")

    @field_validator("birth_date")
    @classmethod
    def _birth(cls, v: str | None) -> str | None:
        return _check_birth(v)


def _check_birth(v: str | None) -> str | None:
    if not v:
        return v
    from datetime import date as _date

    try:
        d = _date.fromisoformat(v)
    except ValueError as exc:
        raise ValueError("Data de nascimento inválida.") from exc
    if d > _date.today() or d.year < 1900:
        raise ValueError("Data de nascimento inválida.")
    return v


class PublicSignupRequest(BaseModel):
    """Cadastro feito pelo próprio cliente no site."""

    name: str = Field(min_length=2, max_length=120)
    phone: str = Field(min_length=8, max_length=30)
    # Obrigatório no link de cadastro (promoções de aniversário); no pedido
    # pelo site é opcional — o gestor avisa quando falta.
    birth_date: str | None = Field(default=None, pattern=r"^(\d{4}-\d{2}-\d{2})?$")
    neighborhood: str | None = Field(default=None, max_length=80)
    email: EmailStr | None = None
    source: str = Field(default="cadastro", pattern=r"^(cadastro|pedido)$")
    # Campo escondido no formulário: pessoa não preenche, robô sim.
    website: str | None = Field(default=None, max_length=200)

    @field_validator("name", "neighborhood")
    @classmethod
    def _trim(cls, v: str | None) -> str | None:
        return v.strip() if isinstance(v, str) else v

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str) -> str:
        digits = "".join(ch for ch in v if ch.isdigit())
        if not 10 <= len(digits) <= 13:
            raise ValueError("WhatsApp inválido: use DDD + número.")
        return v.strip()

    @field_validator("birth_date")
    @classmethod
    def _birth(cls, v: str | None) -> str | None:
        return _check_birth(v)

    @model_validator(mode="after")
    def _birth_required_on_signup(self) -> "PublicSignupRequest":
        if self.source == "cadastro" and not self.birth_date:
            raise ValueError("Informe a data de nascimento.")
        return self


class UpdateCustomerRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    email: EmailStr | None = None
    phone: str | None = Field(default=None, max_length=30)
    document: str | None = Field(default=None, max_length=30)
    address: dict | None = None
    notes: str | None = Field(default=None, max_length=2000)
    # "" apaga a data.
    birth_date: str | None = Field(default=None, pattern=r"^(\d{4}-\d{2}-\d{2})?$")

    @field_validator("birth_date")
    @classmethod
    def _birth(cls, v: str | None) -> str | None:
        return _check_birth(v)


class CustomerResponse(BaseModel):
    id: UUID
    name: str
    email: str | None
    phone: str | None
    document: str | None
    address: dict | None
    notes: str | None
    birth_date: str | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


class CreateCostProfileRequest(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    energy_cost_per_kwh: float = Field(ge=0)
    labor_cost_per_hour: float = Field(ge=0)
    packaging_cost_flat: float = Field(ge=0)
    waste_percentage: float = Field(ge=0)
    fees_percentage: float = Field(ge=0)
    profit_margin_percentage: float = Field(ge=0)
    tax_percentage: float | None = Field(default=None, ge=0)
    is_default: bool = False


class UpdateCostProfileRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    energy_cost_per_kwh: float | None = Field(default=None, ge=0)
    labor_cost_per_hour: float | None = Field(default=None, ge=0)
    packaging_cost_flat: float | None = Field(default=None, ge=0)
    waste_percentage: float | None = Field(default=None, ge=0)
    fees_percentage: float | None = Field(default=None, ge=0)
    profit_margin_percentage: float | None = Field(default=None, ge=0)
    tax_percentage: float | None = Field(default=None, ge=0)
    is_default: bool | None = None


class CostProfileResponse(BaseModel):
    id: UUID
    name: str
    energy_cost_per_kwh: float
    labor_cost_per_hour: float
    packaging_cost_flat: float
    waste_percentage: float
    fees_percentage: float
    profit_margin_percentage: float
    tax_percentage: float | None
    is_default: bool
    created_at: datetime

    model_config = {"from_attributes": True}


class QuoteExtraItem(BaseModel):
    """Linha da receita: ingrediente do cadastro (com quantidade e unidade da
    receita inteira) ou item avulso. `cost` é o custo POR UNIDADE vendida
    (já dividido pelo rendimento), que entra no cálculo do preço."""

    name: str = Field(max_length=200)
    cost: float = Field(ge=0)
    material_id: str | None = Field(default=None, max_length=64)
    quantity: float | None = Field(default=None, ge=0)
    unit: str | None = Field(default=None, max_length=10)


class QuoteFiring(BaseModel):
    """Dados do forno de uma peça (tempo de forno dividido pelo lote).

    O forno queima várias peças de uma vez, então o tempo de forno e a
    energia de cada peça são a parte dela na fornada:
    horas por queima x número de queimas / peças por fornada.
    `power_usage_percentage` é quanto da potência nominal o forno usa em
    média durante a queima (ele liga e desliga para seguir a curva).
    """

    hours_per_firing: float = Field(ge=0)
    firings: int = Field(default=2, ge=1, le=10)
    batch_size: int = Field(default=1, ge=1)
    power_usage_percentage: float = Field(default=100, ge=0, le=100)


class CreateQuoteRequest(BaseModel):
    cost_profile_id: UUID
    project_id: UUID | None = None
    project_version_id: UUID | None = None
    customer_id: UUID | None = None
    material_cost: float = Field(ge=0)
    print_time_hours: float = Field(ge=0)
    machine_cost_per_hour: float | None = Field(default=None, ge=0)
    machine_id: UUID | None = None
    energy_kwh: float = Field(ge=0)
    labor_hours: float = Field(ge=0)
    piece_name: str | None = Field(default=None, max_length=200)
    printer_name: str | None = Field(default=None, max_length=200)
    weight_g: float | None = Field(default=None, ge=0)
    quantity: int = Field(default=1, ge=1)
    profit_margin_percentage: float | None = Field(default=None, ge=0)
    material_id: UUID | None = None
    cost_per_kg: float | None = Field(default=None, ge=0)
    extra_items: list[QuoteExtraItem] | None = None
    depreciation_mode: str | None = Field(default=None, pattern="^(hora|peca)$")
    depreciation_value: float | None = Field(default=None, ge=0)
    firing: QuoteFiring | None = None

    @model_validator(mode="after")
    def _project_fields_go_together(self) -> "CreateQuoteRequest":
        if (self.project_id is None) != (self.project_version_id is None):
            raise ValueError("Informe project_id e project_version_id juntos, ou nenhum dos dois.")
        return self


class UpdateQuoteRequest(BaseModel):
    piece_name: str | None = Field(default=None, max_length=200)
    printer_name: str | None = Field(default=None, max_length=200)
    machine_id: UUID | None = None
    material_id: UUID | None = None
    weight_g: float | None = Field(default=None, ge=0)
    cost_per_kg: float | None = Field(default=None, ge=0)
    extra_items: list[QuoteExtraItem] | None = None
    print_time_hours: float | None = Field(default=None, ge=0)
    depreciation_mode: str | None = Field(default=None, pattern="^(hora|peca)$")
    depreciation_value: float | None = Field(default=None, ge=0)
    firing: QuoteFiring | None = None
    labor_hours: float | None = Field(default=None, ge=0)
    profit_margin_percentage: float | None = Field(default=None, ge=0)
    quantity: int | None = Field(default=None, ge=1)
    final_price: float | None = Field(default=None, ge=0)


class QuoteResponse(BaseModel):
    id: UUID
    cost_profile_id: UUID
    project_version_id: UUID | None
    customer_id: UUID | None
    piece_name: str | None
    printer_name: str | None
    machine_id: UUID | None
    material_id: UUID | None
    weight_g: float | None
    cost_per_kg: float | None
    extra_items: list[QuoteExtraItem] | None
    print_time_hours: float | None
    depreciation_mode: str | None
    depreciation_value: float | None
    firing: QuoteFiring | None = None
    labor_hours: float | None
    profit_margin_percentage: float | None
    quantity: int
    cost_breakdown_snapshot: dict
    production_cost: float
    suggested_price: float
    final_price: float | None
    status: str
    created_at: datetime

    model_config = {"from_attributes": True}


_ORDER_STATUS_PATTERN = (
    "^(quote|order|paid|production|firing|finishing|packaging|delivered|completed|cancelled)$"
)


class CreateOrderRequest(BaseModel):
    customer_id: UUID
    quote_id: UUID | None = None
    notes: str | None = Field(default=None, max_length=2000)
    due_date: date | None = None
    status: str | None = Field(default=None, pattern=_ORDER_STATUS_PATTERN)


class OrderItemBrief(BaseModel):
    product_id: UUID | None
    quantity: int
    unit_price: float | None
    description: str | None = None


class OrderResponse(BaseModel):
    id: UUID
    customer_id: UUID
    quote_id: UUID | None
    status: str
    production_status: str = "todo"
    due_date: datetime | None = None
    total_amount: float
    notes: str | None
    created_at: datetime
    items: list[OrderItemBrief] = Field(default_factory=list)

    model_config = {"from_attributes": True}


class UpdateOrderRequest(BaseModel):
    customer_id: UUID | None = None
    notes: str | None = Field(default=None, max_length=2000)
    due_date: date | None = None
    clear_due_date: bool = False
    production_status: str | None = Field(default=None, pattern="^(todo|doing|done)$")
    status: str | None = Field(default=None, pattern=_ORDER_STATUS_PATTERN)


class TransitionOrderStatusRequest(BaseModel):
    status: str = Field(pattern=_ORDER_STATUS_PATTERN)


class CreateOrderItemRequest(BaseModel):
    project_id: UUID | None = None
    project_version_id: UUID | None = None
    product_id: UUID | None = None
    machine_id: UUID | None = None
    material_id: UUID | None = None
    quantity: int = Field(default=1, ge=1)
    unit_cost: float | None = Field(default=None, ge=0)
    unit_price: float | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def _project_fields_go_together(self) -> "CreateOrderItemRequest":
        if (self.project_id is None) != (self.project_version_id is None):
            raise ValueError("Informe project_id e project_version_id juntos, ou nenhum dos dois.")
        return self


class UpdateOrderItemRequest(BaseModel):
    product_id: UUID | None = None
    quantity: int | None = Field(default=None, ge=1)
    unit_cost: float | None = Field(default=None, ge=0)
    unit_price: float | None = Field(default=None, ge=0)


class OrderItemResponse(BaseModel):
    id: UUID
    order_id: UUID
    project_version_id: UUID | None
    product_id: UUID | None
    machine_id: UUID | None
    material_id: UUID | None
    quantity: int
    unit_cost: float | None
    unit_price: float | None
    status: str
    created_at: datetime
    description: str | None = None

    model_config = {"from_attributes": True}


class CustomerHistoryResponse(BaseModel):
    quotes: list[QuoteResponse]
    projects: list[ProjectResponse]
    orders: list[OrderResponse]


class CreateMaterialRequest(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    type: str = Field(min_length=2, max_length=30)
    color: str | None = Field(default=None, max_length=50)
    density_g_cm3: float | None = Field(default=None, gt=0)
    cost_per_kg: float | None = Field(default=None, ge=0)
    supplier: str | None = Field(default=None, max_length=200)


class UpdateMaterialRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    type: str | None = Field(default=None, min_length=2, max_length=30)
    color: str | None = Field(default=None, max_length=50)
    density_g_cm3: float | None = Field(default=None, gt=0)
    cost_per_kg: float | None = Field(default=None, ge=0)
    supplier: str | None = Field(default=None, max_length=200)


class MaterialResponse(BaseModel):
    id: UUID
    name: str
    type: str
    color: str | None
    density_g_cm3: float | None
    cost_per_kg: float | None
    supplier: str | None
    created_at: datetime

    model_config = {"from_attributes": True}


class ProductMaterialInput(BaseModel):
    material_id: UUID
    quantity_g: float = Field(gt=0)


class PhotoFocus(BaseModel):
    url: str = Field(max_length=2000)
    x: float = Field(ge=0, le=100)
    y: float = Field(ge=0, le=100)


class CreateProductRequest(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    print_time_hours: float | None = Field(default=None, ge=0)
    machine_id: UUID | None = None
    manual_price: float | None = Field(default=None, ge=0)
    size: str | None = Field(default=None, max_length=100)
    photo_urls: list[str] = Field(default_factory=list)
    stock_quantity: int | None = Field(default=None, ge=0)
    materials: list[ProductMaterialInput] = Field(default_factory=list)
    # False = o produto nasce oculto na loja pública e só aparece quando o
    # lojista o publica manualmente (Minha Loja → Produtos na loja → Mostrar).
    publish_in_store: bool = True


class UpdateProductRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    print_time_hours: float | None = Field(default=None, ge=0)
    machine_id: UUID | None = None
    manual_price: float | None = Field(default=None, ge=0)
    size: str | None = Field(default=None, max_length=100)
    photo_urls: list[str] | None = None
    photo_focus: list[PhotoFocus] | None = None
    stock_quantity: int | None = Field(default=None, ge=0)
    materials: list[ProductMaterialInput] | None = None


class ProductMaterialResponse(BaseModel):
    material_id: UUID
    quantity_g: float


class ProductResponse(BaseModel):
    id: UUID
    name: str
    description: str | None
    print_time_hours: float | None
    machine_id: UUID | None
    manual_price: float | None
    size: str | None
    photo_urls: list[str] = Field(default_factory=list)
    photo_focus: list[PhotoFocus] = Field(default_factory=list)
    stock_quantity: int | None
    is_active: bool
    created_at: datetime
    materials: list[ProductMaterialResponse] = Field(default_factory=list)

    model_config = {"from_attributes": True}


class ProductCostItem(BaseModel):
    product_id: UUID
    material_cost: float
    waste_cost: float
    energy_cost: float
    machine_cost: float
    labor_cost: float
    packaging_cost: float
    fees: float
    production_cost: float
    tax_amount: float
    suggested_price: float
    source: str = "recipe"


class ProductCostResponse(BaseModel):
    material_cost: float
    waste_cost: float
    energy_cost: float
    machine_cost: float
    labor_cost: float
    packaging_cost: float
    fees: float
    production_cost: float
    tax_amount: float
    suggested_price: float
    source: str = "recipe"


class CreateInventoryItemRequest(BaseModel):
    material_id: UUID | None = None
    name: str = Field(min_length=2, max_length=200)
    category: str = Field(pattern="^(ingrediente|embalagem|decoracao|ferramenta|outro)$")
    unit: str = Field(pattern="^(g|kg|un)$")
    minimum_stock: float = Field(default=0, ge=0)
    unit_cost: float | None = Field(default=None, ge=0)
    supplier: str | None = Field(default=None, max_length=200)
    initial_quantity: float = Field(default=0, ge=0)


class UpdateInventoryItemRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    minimum_stock: float | None = Field(default=None, ge=0)
    unit_cost: float | None = Field(default=None, ge=0)
    supplier: str | None = Field(default=None, max_length=200)


class InventoryItemResponse(BaseModel):
    id: UUID
    material_id: UUID | None
    name: str
    category: str
    quantity_on_hand: float
    unit: str
    minimum_stock: float
    unit_cost: float | None
    supplier: str | None
    created_at: datetime
    is_low_stock: bool = False

    model_config = {"from_attributes": True}


class CreateInventoryMovementRequest(BaseModel):
    type: str = Field(pattern="^(entrada|saida|ajuste|consumo|perda)$")
    quantity: float
    unit_cost: float | None = Field(default=None, ge=0)
    notes: str | None = Field(default=None, max_length=2000)
    reference_order_id: UUID | None = None


class InventoryMovementResponse(BaseModel):
    id: UUID
    inventory_item_id: UUID
    type: str
    quantity: float
    unit_cost: float | None
    notes: str | None
    reference_order_id: UUID | None
    created_at: datetime

    model_config = {"from_attributes": True}


class CreateFinancialTransactionRequest(BaseModel):
    type: str = Field(pattern="^(receita|custo|despesa)$")
    category: str = Field(min_length=2, max_length=50)
    cost_center: str | None = Field(default=None, max_length=100)
    amount: float = Field(gt=0)
    reference_order_id: UUID | None = None
    due_date: date | None = None
    mark_as_paid: bool = False


class UpdateFinancialTransactionRequest(BaseModel):
    category: str | None = Field(default=None, min_length=2, max_length=50)
    cost_center: str | None = Field(default=None, max_length=100)
    amount: float | None = Field(default=None, gt=0)
    due_date: date | None = None


class FinancialTransactionResponse(BaseModel):
    id: UUID
    type: str
    category: str
    cost_center: str | None
    amount: float
    reference_order_id: UUID | None
    due_date: date | None
    paid_at: datetime | None
    created_at: datetime

    model_config = {"from_attributes": True}


class FinancialSummaryResponse(BaseModel):
    total_revenue: float
    total_cost: float
    total_expense: float
    profit: float
    pending_receivables: float
    pending_payables: float


class DashboardResponse(BaseModel):
    orders_by_status: dict[str, int]
    low_stock_items_count: int
    customers_count: int
    projects_count: int
    financial: FinancialSummaryResponse


class CreateMachineRequest(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    brand: str | None = Field(default=None, max_length=100)
    model: str | None = Field(default=None, max_length=100)
    technology: str = Field(pattern="^(forno_eletrico|forno_gas|batedeira|torno|outro)$")
    build_volume_x_mm: float | None = Field(default=None, gt=0)
    build_volume_y_mm: float | None = Field(default=None, gt=0)
    build_volume_z_mm: float | None = Field(default=None, gt=0)
    power_watts: float | None = Field(default=None, ge=0)
    cost_per_hour: float | None = Field(default=None, ge=0)
    speed_profile: dict | None = None
    compatible_materials: list[str] | None = None


class UpdateMachineRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    brand: str | None = Field(default=None, max_length=100)
    model: str | None = Field(default=None, max_length=100)
    cost_per_hour: float | None = Field(default=None, ge=0)
    power_watts: float | None = Field(default=None, ge=0)
    status: str | None = Field(default=None, pattern="^(active|maintenance|inactive)$")


class MachineResponse(BaseModel):
    id: UUID
    name: str
    brand: str | None
    model: str | None
    technology: str
    build_volume_x_mm: float | None
    build_volume_y_mm: float | None
    build_volume_z_mm: float | None
    power_watts: float | None
    cost_per_hour: float | None
    speed_profile: dict | None
    compatible_materials: list[str] | None
    status: str
    created_at: datetime

    model_config = {"from_attributes": True}


class PlanResponse(BaseModel):
    id: UUID
    code: str
    name: str
    is_active: bool
    trial_period_days: int | None

    model_config = {"from_attributes": True}


class SubscriptionResponse(BaseModel):
    id: UUID
    plan: PlanResponse
    status: str
    current_period_start: datetime
    current_period_end: datetime
    trial_start: datetime | None
    trial_end: datetime | None
    cancel_at_period_end: bool
    canceled_at: datetime | None

    model_config = {"from_attributes": True}


class CancelSubscriptionRequest(BaseModel):
    at_period_end: bool = True


class ChangePlanRequest(BaseModel):
    plan_code: str = Field(min_length=2, max_length=50)


class UsageItemResponse(BaseModel):
    key: str
    limit_type: str
    current_usage: float | None
    limit: float | None
    enabled: bool | None


class ImageUploadResponse(BaseModel):
    url: str


class StoreSlide(BaseModel):
    url: str = Field(max_length=2000)
    title: str = Field(default="", max_length=120)
    subtitle: str = Field(default="", max_length=240)
    # Enquadramento da foto (0-100). Sem valores = foto inteira, sem corte (padrão).
    x: float | None = Field(default=None, ge=0, le=100)
    y: float | None = Field(default=None, ge=0, le=100)
    # Versão da arte para celular (em pé). Vazio = usa a mesma foto.
    mobile_url: str = Field(default="", max_length=2000)
    # Ao tocar na capa: "" = abre o cardápio; "whatsapp" = conversa de
    # encomenda; ou um link https.
    link: str = Field(default="", max_length=600)


class StoreFestival(BaseModel):
    """Um dia de Festival de Fatias (ou feira/evento) com local e horário."""

    date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    place: str = Field(min_length=1, max_length=120)
    time: str = Field(default="", max_length=40)
    note: str = Field(default="", max_length=160)
    maps_url: str = Field(default="", max_length=600)


class ProductOption(BaseModel):
    """Uma escolha numa etapa de montagem (ex.: "20 pessoas", "Ninho")."""

    id: str = Field(min_length=1, max_length=40)
    name: str = Field(min_length=1, max_length=80)
    price: float = Field(default=0, ge=0, le=100000)  # soma ao preço do produto
    available: bool = True


class ProductOptionGroup(BaseModel):
    """Etapa de montagem do produto pelo cliente (ex.: "Sabores dos docinhos")."""

    id: str = Field(min_length=1, max_length=40)
    title: str = Field(min_length=1, max_length=80)
    min: int = Field(default=1, ge=0, le=50)
    max: int = Field(default=1, ge=1, le=50)
    options: list[ProductOption] = Field(default_factory=list, max_length=60)


class StoreLocation(BaseModel):
    """Ponto fixo onde a loja costuma estar (festival, feira, retirada)."""

    name: str = Field(min_length=1, max_length=120)
    address: str = Field(default="", max_length=240)
    schedule: str = Field(default="", max_length=160)
    maps_url: str = Field(default="", max_length=600)
    # Retirada de pedidos do site neste local. None = automático (nome com
    # "retirada"). Dias: 0 = domingo … 6 = sábado (vazio = todos os dias).
    pickup_enabled: bool | None = None
    pickup_weekdays: list[int] = Field(default_factory=list, max_length=7)
    pickup_hours: str = Field(default="", max_length=80)

    @field_validator("pickup_weekdays")
    @classmethod
    def _weekdays(cls, v: list[int]) -> list[int]:
        return sorted({d for d in v if 0 <= d <= 6})


# Loja recém-criada já abre pronta: capa do Festival de Fatias, os dois locais
# e o calendário de novembro/dezembro postado no Instagram da Winner Cakes.
_DEFAULT_SLIDES = [
    {
        "url": "/brand/slide-festival.jpg",
        "title": "",
        "subtitle": "",
        "mobile_url": "/brand/slide-festival-celular.jpg",
    },
    {
        "url": "/brand/slide-encomendas.jpg",
        "title": "",
        "subtitle": "",
        "mobile_url": "/brand/slide-encomendas-celular.jpg",
        "link": "whatsapp",
    },
]
_DEFAULT_LOCATIONS = [
    {
        "name": "Festival Bay Market - NIT",
        "address": "Niterói",
        "maps_url": "https://maps.app.goo.gl/xB4gRjvGaTRma4xK6",
    },
    {
        "name": "Festival Nova Cidade - SG",
        "address": "São Gonçalo",
        "maps_url": "https://maps.app.goo.gl/zXGEMu8X6GUfnawV6",
    },
]
_DEFAULT_FESTIVALS = [
    {"date": d, "place": "Festival Bay Market - NIT", "time": "a partir das 13h"}
    for d in (
        "2026-11-13",
        "2026-11-16",
        "2026-11-18",
        "2026-11-25",
        "2026-11-27",
        "2026-12-02",
        "2026-12-04",
        "2026-12-09",
        "2026-12-11",
        "2026-12-16",
        "2026-12-18",
        "2026-12-21",
        "2026-12-23",
    )
] + [
    {
        "date": "2026-12-05",
        "place": "Festival Nova Cidade - SG",
        "time": "a partir das 13h",
        "note": "Exclusivo Nova Cidade",
    }
]


class StoreFlavor(BaseModel):
    """Um sabor (ex.: de fatia) mostrado no quadro "Sabores" da vitrine."""

    name: str = Field(min_length=1, max_length=80)
    photo_url: str = Field(default="", max_length=2000)


class StoreGalleryPhoto(BaseModel):
    url: str = Field(max_length=2000)
    caption: str = Field(default="", max_length=120)


class StoreFaq(BaseModel):
    question: str = Field(min_length=1, max_length=200)
    answer: str = Field(default="", max_length=600)


class StoreCakeSize(BaseModel):
    label: str = Field(min_length=1, max_length=80)
    detail: str = Field(default="", max_length=80)
    price: float = Field(default=0, ge=0, le=100_000)


class StoreCakeTable(BaseModel):
    """Tabela de preços (ex.: bolos redondos P/M/G)."""

    title: str = Field(min_length=1, max_length=80)
    photo_url: str = Field(default="", max_length=2000)
    sizes: list[StoreCakeSize] = Field(default_factory=list, max_length=12)


_DEFAULT_FAQ = [
    (
        "Como é feita a entrega?",
        "Nossas entregas são feitas por Uber Flash. "
        "O cliente é o responsável por solicitar o carro.",
    ),
    ("Como os bolos são entregues?", "Os bolos do anúncio são entregues no acetato."),
    ("Posso trocar os sabores?", "Os sabores anunciados não podem ser alterados."),
    (
        "Como confirmo a minha encomenda?",
        "Para confirmar a encomenda é necessário um sinal de 50%. "
        "O restante pode ser pago no dia da entrega.",
    ),
    (
        "E os bolos personalizados?",
        "Para bolos personalizados, os valores são diferentes. Fale com a gente!",
    ),
]
_DEFAULT_CAKE_TABLES = [
    {
        "title": "Redondos",
        "photo_url": "/brand/bolos/redondo.jpg",
        "sizes": [
            {"label": "Tamanho P – 15 cm", "detail": "até 12 fatias", "price": 99},
            {"label": "Tamanho M – 20 cm", "detail": "até 24 fatias", "price": 165},
            {"label": "Tamanho G – 25 cm", "detail": "até 38 fatias", "price": 231},
        ],
    },
    {
        "title": "Quadrados",
        "photo_url": "/brand/bolos/quadrado.jpg",
        "sizes": [
            {"label": "Tamanho P – 15 cm", "detail": "até 18 fatias", "price": 121},
            {"label": "Tamanho M – 20 cm", "detail": "até 32 fatias", "price": 187},
            {"label": "Tamanho G – 25 cm", "detail": "até 50 fatias", "price": 264},
        ],
    },
]

_DEFAULT_FLAVORS = [
    ("Prestígio com brownie", "/brand/sabores/prestigio-com-brownie.jpg"),
    ("Ninho com Nutella", "/brand/sabores/ninho-com-nutella.jpg"),
    ("Cajuzinho", "/brand/sabores/cajuzinho.jpg"),
    ("Ferrero Rocher", "/brand/sabores/ferrero-rocher.jpg"),
    ("Bolo sensação", "/brand/sabores/bolo-sensacao.jpg"),
    ("Maracutella", "/brand/sabores/maracutella.jpg"),
    ("Pudim de ninho com frutas vermelhas", "/brand/sabores/pudim-de-ninho-frutas-vermelhas.jpg"),
    ("Torta salgada", "/brand/sabores/torta-salgada.jpg"),
    ("Torta brownie", "/brand/sabores/torta-brownie.jpg"),
    ("Suprema de brownie", "/brand/sabores/suprema-de-brownie.jpg"),
    ("Palha italiana", "/brand/sabores/palha-italiana.jpg"),
    ("Red velvet", "/brand/sabores/red-velvet.jpg"),
    ("Nozes com doce de leite", "/brand/sabores/nozes-com-doce-de-leite.jpg"),
    ("Nozes", "/brand/sabores/nozes.jpg"),
    ("Bolo pudim", "/brand/sabores/bolo-pudim.jpg"),
    ("Kinder Bueno", "/brand/sabores/kinder-bueno.jpg"),
    ("Rafaello", "/brand/sabores/rafaello.jpg"),
    ("Floresta negra", "/brand/sabores/floresta-negra.jpg"),
    ("Matilda cake", "/brand/sabores/matilda-cake.jpg"),
    ("Chocolatuda", "/brand/sabores/chocolatuda.jpg"),
    ("Maramorango", "/brand/sabores/maramorango.jpg"),
    ("Maracujá com chocolate", "/brand/sabores/maracuja-com-chocolate.jpg"),
    ("Olho de sogra", "/brand/sabores/olho-de-sogra.jpg"),
    ("2 amores com Nutella", "/brand/sabores/2-amores-com-nutella.jpg"),
    ("Abacaxi com coco", "/brand/sabores/abacaxi-com-coco.jpg"),
    ("Morango com ninho", "/brand/sabores/morango-com-ninho.jpg"),
]
_DEFAULT_GALLERY = [
    ("/brand/galeria/bolo-red-velvet.jpg", "Red velvet com morangos"),
    ("/brand/galeria/bolo-lacos.jpg", "Bolo com laços e docinhos"),
    ("/brand/galeria/bolo-capivara.jpg", "Bolo temático de aniversário"),
    ("/brand/galeria/bolo-chantilly.jpg", "Bolo de chantilly com gotas de chocolate"),
    ("/brand/galeria/docinhos.jpg", "Docinhos para festa"),
    ("/brand/galeria/winner-docinhos.jpg", "Encomenda de docinhos pronta"),
    ("/brand/galeria/bolo-kitkat.jpg", "Bolo de KitKat personalizado"),
    ("/brand/galeria/bolo-borboletas.jpg", "Bolo de borboletas"),
    ("/brand/galeria/bolo-minecraft.jpg", "Bolo temático infantil"),
]


class CartTier(BaseModel):
    """Desconto progressivo: `percent`% no pedido a partir de `min_total` reais."""

    min_total: float = Field(gt=0, le=1_000_000)
    percent: float = Field(gt=0, le=90)


class DeliveryZone(BaseModel):
    """Bairro atendido e a taxa de entrega."""

    name: str = Field(min_length=2, max_length=60)
    fee: float = Field(default=0, ge=0, le=1000)
    active: bool = True


class DeliverySlot(BaseModel):
    """Faixa de horário de entrega e quantas entregas cabem nela (0 = sem limite)."""

    label: str = Field(min_length=2, max_length=40)
    capacity: int = Field(default=0, ge=0, le=500)


class Courier(BaseModel):
    """Entregador próprio. `key` é o segredo do link dele (sem login)."""

    id: str = Field(min_length=4, max_length=40)
    key: str = Field(min_length=16, max_length=64)
    name: str = Field(min_length=2, max_length=60)
    phone: str = Field(default="", max_length=20)
    vehicle: Literal["moto", "carro", "bike"] = "moto"
    pix: str = Field(default="", max_length=120)
    pay_per_delivery: float = Field(default=0, ge=0, le=1000)  # 0 = recebe a taxa do bairro
    active: bool = True


class StoreCoupon(BaseModel):
    """Cupom de desconto digitado pela cliente no "Pagar e retirar"."""

    code: str = Field(min_length=3, max_length=20)
    kind: Literal["percent", "fixed"] = "percent"
    value: float = Field(gt=0, le=10_000)
    min_total: float = Field(default=0, ge=0, le=1_000_000)
    start: str = Field(default="", pattern=r"^(\d{4}-\d{2}-\d{2})?$")
    end: str = Field(default="", pattern=r"^(\d{4}-\d{2}-\d{2})?$")
    max_uses: int = Field(default=0, ge=0, le=100_000)  # 0 = sem limite
    once_per_customer: bool = True
    active: bool = True
    note: str = Field(default="", max_length=80)

    @field_validator("code")
    @classmethod
    def _clean_code(cls, v: str) -> str:
        code = re.sub(r"\s+", "", v).upper()
        if not re.fullmatch(r"[A-Z0-9_-]{3,20}", code):
            raise ValueError("O código do cupom usa só letras, números, - ou _ (3 a 20).")
        return code

    @model_validator(mode="after")
    def _percent_limit(self):
        if self.kind == "percent" and self.value > 90:
            raise ValueError("Cupom de porcentagem: no máximo 90%.")
        return self


class StoreHighlight(BaseModel):
    title: str = Field(default="", max_length=80)
    text: str = Field(default="", max_length=240)


class StoreCategory(BaseModel):
    """Categoria da vitrine: criada e renomeada pelo lojista, guarda os ids

    dos produtos que pertencem a ela (um produto pode estar em várias).
    """

    id: str = Field(min_length=1, max_length=40)
    name: str = Field(default="", max_length=60)
    product_ids: list[str] = Field(default_factory=list)
    # Foto principal da categoria na vitrine (URL escolhida pelo lojista).
    # Vazio = automática (primeira foto dos produtos da categoria).
    cover_url: str = Field(default="", max_length=2000)
    # Enquadramento da foto principal (ponto de foco, 0-100; 50/50 = centro).
    cover_x: float = Field(default=50, ge=0, le=100)
    cover_y: float = Field(default=50, ge=0, le=100)
    # Subcategoria: id da categoria principal a que pertence ("" = principal).
    parent_id: str = Field(default="", max_length=40)


class StoreSettings(BaseModel):
    """Everything the shop owner manages for the public storefront; stored

    under `Organization.settings["store"]`.
    """

    display_name: str = Field(default="", max_length=120)
    logo_url: str = Field(default="/brand/winner-logo.png", max_length=2000)
    tagline: str = Field(
        default="Confeitaria artesanal | Toda semana tem Festival de Fatias", max_length=200
    )
    about: str = Field(default="", max_length=2000)
    whatsapp: str = Field(default="5521980117688", max_length=20)
    instagram: str = Field(default="winnercakes", max_length=120)
    hours: str = Field(default="", max_length=300)
    address: str = Field(default="", max_length=300)
    accent: str = Field(default="vermelho", max_length=20)
    theme: str = Field(default="winner", pattern="^(light|dark|winner)$")
    slides: list[StoreSlide] = Field(
        default_factory=lambda: [StoreSlide(**s) for s in _DEFAULT_SLIDES], max_length=10
    )
    highlights: list[StoreHighlight] = Field(default_factory=list, max_length=3)
    # Links de Reels/posts do Instagram mostrados na vitrine (vídeos incorporados).
    reels: list[str] = Field(default_factory=list, max_length=12)

    @field_validator("reels")
    @classmethod
    def _only_instagram_links(cls, value: list[str]) -> list[str]:
        import re

        pattern = re.compile(
            r"^https://(www\.)?instagram\.com/([A-Za-z0-9_.]+/)?(reel|reels|p|tv)/[A-Za-z0-9_-]+"
        )
        cleaned = [link.strip() for link in value if link.strip()]
        for link in cleaned:
            if len(link) > 300 or not pattern.match(link):
                raise ValueError(f"Link do Instagram inválido: {link[:80]}")
        return cleaned

    @model_validator(mode="after")
    def _only_two_category_levels(self) -> "StoreSettings":
        """Menu em dois níveis: a categoria-mãe precisa existir e ser principal.

        Vínculos inválidos (mãe apagada, a própria categoria, ou uma mãe que
        também é subcategoria) são desfeitos em vez de recusar o salvamento.
        """
        by_id = {c.id: c for c in self.categories}
        for c in self.categories:
            parent = by_id.get(c.parent_id) if c.parent_id else None
            if parent is None or parent.id == c.id:
                c.parent_id = ""
        for c in self.categories:
            if c.parent_id and by_id[c.parent_id].parent_id:
                c.parent_id = ""
        return self

    hidden_product_ids: list[str] = Field(default_factory=list)
    # A ordem desta lista é a ordem dos destaques na vitrine.
    featured_product_ids: list[str] = Field(default_factory=list)
    # Ordem personalizada dos produtos na vitrine (ids). Produtos que não estão
    # na lista (novos) aparecem depois, na ordem de cadastro.
    product_order: list[str] = Field(default_factory=list)
    # Produtos exibidos como "Preço a consultar" na loja pública.
    price_on_request_product_ids: list[str] = Field(default_factory=list)
    categories: list[StoreCategory] = Field(default_factory=list, max_length=30)
    # Segue o modo escuro do celular/computador do cliente na vitrine.
    auto_dark: bool = False
    # Selos de confiança mostrados na vitrine e no pedido.
    trust_badges: list[str] = Field(
        default_factory=lambda: [
            "Pagamento combinado no WhatsApp",
        ],
        max_length=6,
    )
    # Prazo de produção mostrado na vitrine (ex.: "7 a 10 dias úteis"). Vazio = não mostra.
    production_days: str = Field(default="até 60 dias úteis", max_length=80)
    # Modelo 3D (.glb) de cada produto: {id do produto: link https}.
    model_urls: dict[str, str] = Field(default_factory=dict)
    # Descontos (% OFF) por produto: {id do produto: porcentagem}.
    product_discounts: dict[str, float] = Field(default_factory=dict)
    # Montagem pelo cliente (kits, bolos sob encomenda): etapas por produto.
    product_builders: dict[str, list[ProductOptionGroup]] = Field(default_factory=dict)
    # Antecedência mínima (dias) e limite de unidades por dia de retirada.
    product_lead_days: dict[str, int] = Field(default_factory=dict)
    product_daily_limit: dict[str, int] = Field(default_factory=dict)
    # Promoção geral (ex.: Black Friday 10% em tudo), com datas opcionais
    # (AAAA-MM-DD, horário de Brasília; vazio = sem limite).
    promo_percent: float = Field(default=0, ge=0, le=90)
    promo_label: str = Field(default="", max_length=60)
    promo_start: str = Field(default="", pattern=r"^(\d{4}-\d{2}-\d{2})?$")
    promo_end: str = Field(default="", pattern=r"^(\d{4}-\d{2}-\d{2})?$")
    # Descontos progressivos no pedido (ex.: 20% a partir de R$ 500).
    cart_tiers: list[CartTier] = Field(default_factory=list, max_length=5)
    # False: vale só o maior desconto (do produto/promoção OU da faixa do pedido).
    discounts_stack: bool = False
    # Produtos fora das promoções (geral e por valor do pedido). O desconto
    # próprio do produto, se houver, continua valendo.
    promo_excluded_ids: list[str] = Field(default_factory=list)
    # Fundo da loja: "none" (liso), "tijolos" (parede rústica) ou "foto" (uma
    # foto enviada). Intensidade em % (quanto aparece) e se vai no cabeçalho.
    background_style: str = Field(default="none", pattern="^(none|tijolos|foto)$")
    background_url: str = Field(default="", max_length=2000)
    background_opacity: int = Field(default=18, ge=3, le=60)
    background_header: bool = False
    # Parcelamento sem juros mostrado embaixo do preço: até N vezes (0 = não
    # mostra), com parcela mínima de R$ X.
    installments_max: int = Field(default=0, ge=0, le=24)
    installments_min: float = Field(default=0, ge=0, le=100_000)
    # Calendário dos Festivais de Fatias e os locais onde a loja está.
    festivals: list[StoreFestival] = Field(
        default_factory=lambda: [StoreFestival(**f) for f in _DEFAULT_FESTIVALS], max_length=120
    )
    locations: list[StoreLocation] = Field(
        default_factory=lambda: [StoreLocation(**loc) for loc in _DEFAULT_LOCATIONS], max_length=20
    )
    # Aviso embaixo do calendário (horário, "até acabarem as fatias"...).
    festival_note: str = Field(
        default=(
            "Abrimos sempre às 13h e ficamos até encerrarem as fatias! "
            "Na última semana de dezembro não teremos festival."
        ),
        max_length=300,
    )
    # Quadro de sabores e galeria de fotos (encomendas, festas, festivais).
    flavors: list[StoreFlavor] = Field(
        default_factory=lambda: [StoreFlavor(name=n, photo_url=u) for n, u in _DEFAULT_FLAVORS],
        max_length=60,
    )
    flavors_title: str = Field(default="Sabores das fatias", max_length=80)
    # Tabela de bolos (tamanhos e preços) e perguntas frequentes.
    cake_tables: list[StoreCakeTable] = Field(
        default_factory=lambda: [StoreCakeTable(**t) for t in _DEFAULT_CAKE_TABLES], max_length=6
    )
    cake_table_note: str = Field(
        default=(
            "Rendimento aproximado: pode variar conforme a altura do bolo e o tamanho das fatias."
        ),
        max_length=300,
    )
    faq: list[StoreFaq] = Field(
        default_factory=lambda: [StoreFaq(question=q, answer=a) for q, a in _DEFAULT_FAQ],
        max_length=30,
    )
    # Compra pelo site com retirada (qualquer dia, sem festival): o cliente paga
    # por Pix, cartão (Mercado Pago) ou na retirada, e escolhe onde/quando retirar.
    checkout_enabled: bool = False
    checkout_methods: list[Literal["pix", "cartao", "local"]] = Field(
        default_factory=lambda: ["pix", "cartao", "local"], max_length=3
    )
    checkout_min_days: int = Field(default=1, ge=0, le=60)  # antecedência mínima
    # Cupons de desconto (valem no "Pagar e retirar").
    coupons: list[StoreCoupon] = Field(default_factory=list, max_length=60)
    # Entrega por bairro (desligada até a dona ligar).
    delivery_enabled: bool = False
    delivery_zones: list[DeliveryZone] = Field(default_factory=list, max_length=200)
    delivery_free_above: float = Field(default=0, ge=0, le=100_000)  # 0 = nunca grátis
    delivery_weekdays: list[int] = Field(default_factory=lambda: [2, 3, 4, 5, 6], max_length=7)
    delivery_slots: list[DeliverySlot] = Field(
        default_factory=lambda: [
            DeliverySlot(label="10h às 13h"),
            DeliverySlot(label="14h às 18h"),
        ],
        max_length=12,
    )
    delivery_car_extra: float = Field(
        default=0, ge=0, le=1000
    )  # a mais quando o pedido só vai de carro
    # Por produto: "car" = só entrega de carro; "pickup" = só retirada.
    product_delivery: dict[str, Literal["car", "pickup"]] = Field(default_factory=dict)
    couriers: list[Courier] = Field(default_factory=list, max_length=40)
    # Cartão fidelidade: 1 selo por pedido pago (acima do mínimo); ao juntar
    # `loyalty_goal` selos, a cliente ganha `loyalty_reward`.
    loyalty_enabled: bool = False
    loyalty_goal: int = Field(default=10, ge=2, le=50)
    loyalty_reward: str = Field(default="1 fatia de bolo grátis", max_length=80)
    loyalty_min_total: float = Field(default=0, ge=0, le=100_000)
    loyalty_start: str = Field(
        default="", pattern=r"^(\d{4}-\d{2}-\d{2})?$"
    )  # conta pedidos a partir de
    gallery: list[StoreGalleryPhoto] = Field(
        default_factory=lambda: [StoreGalleryPhoto(url=u, caption=c) for u, c in _DEFAULT_GALLERY],
        max_length=30,
    )

    @field_validator("product_builders")
    @classmethod
    def _valid_builders(
        cls, value: dict[str, list[ProductOptionGroup]]
    ) -> dict[str, list[ProductOptionGroup]]:
        if len(value) > 200:
            raise ValueError("Montagem em produtos demais.")
        out = {}
        for pid, groups in value.items():
            groups = [g for g in groups[:12] if g.options]
            for g in groups:
                if g.min > g.max:
                    g.min = g.max
            if groups:
                out[str(pid)[:64]] = groups
        return out

    @field_validator("delivery_weekdays")
    @classmethod
    def _valid_weekdays(cls, value: list[int]) -> list[int]:
        return sorted({int(d) for d in value if 0 <= int(d) <= 6})

    @field_validator("delivery_zones")
    @classmethod
    def _unique_zones(cls, value: list[DeliveryZone]) -> list[DeliveryZone]:
        seen: set[str] = set()
        out = []
        for z in value:
            key = z.name.strip().lower()
            if key in seen:
                raise ValueError(f"O bairro {z.name} está repetido.")
            seen.add(key)
            out.append(z.model_copy(update={"name": " ".join(z.name.split())}))
        return out

    @field_validator("coupons")
    @classmethod
    def _unique_coupons(cls, value: list[StoreCoupon]) -> list[StoreCoupon]:
        seen: set[str] = set()
        for c in value:
            if c.code in seen:
                raise ValueError(f"O cupom {c.code} está repetido.")
            seen.add(c.code)
        return value

    @field_validator("product_lead_days", "product_daily_limit")
    @classmethod
    def _valid_product_ints(cls, value: dict[str, int]) -> dict[str, int]:
        return {
            str(k)[:64]: max(0, min(365, int(v)))
            for k, v in list(value.items())[:300]
            if int(v) > 0
        }

    @field_validator("product_discounts")
    @classmethod
    def _valid_product_discounts(cls, value: dict[str, float]) -> dict[str, float]:
        cleaned = {k: round(float(v), 2) for k, v in value.items() if v and float(v) > 0}
        for pct in cleaned.values():
            if pct > 90:
                raise ValueError("O desconto de um produto pode ser de no máximo 90%.")
        return cleaned

    @field_validator("trust_badges")
    @classmethod
    def _clean_badges(cls, value: list[str]) -> list[str]:
        cleaned = [b.strip() for b in value if b.strip()]
        for badge in cleaned:
            if len(badge) > 60:
                raise ValueError("Cada selo pode ter no máximo 60 letras.")
        return cleaned

    @field_validator("model_urls")
    @classmethod
    def _only_https_models(cls, value: dict[str, str]) -> dict[str, str]:
        cleaned = {k: v.strip() for k, v in value.items() if v and v.strip()}
        if len(cleaned) > 500:
            raise ValueError("Modelos 3D demais.")
        for link in cleaned.values():
            bad = not link.startswith("https://") or any(c.isspace() for c in link)
            if len(link) > 2000 or bad:
                raise ValueError(f"Link do modelo 3D inválido: {link[:80]}")
        return cleaned


class StoreAdminResponse(BaseModel):
    slug: str
    name: str
    settings: StoreSettings


class PublicProduct(BaseModel):
    id: UUID
    name: str
    description: str | None
    size: str | None
    photo_urls: list[str]
    photo_focus: list[PhotoFocus]
    price: float
    stock_quantity: int | None
    available: bool
    featured: bool
    category_ids: list[str] = Field(default_factory=list)
    # Quando True, `price` vem 0 — o valor real não é exposto publicamente.
    price_on_request: bool = False
    # Link do modelo 3D (.glb) do produto, quando houver.
    model_url: str = ""
    # Desconto em vigor no produto (% OFF): o maior entre o do produto e o da
    # promoção geral ativa. `price` continua sendo o preço cheio.
    discount_percent: float = 0
    # Fora das promoções gerais e do desconto por valor do pedido.
    promo_excluded: bool = False
    # Montagem pelo cliente (só opções disponíveis), antecedência e limite/dia.
    option_groups: list[ProductOptionGroup] = Field(default_factory=list)
    lead_days: int = 0
    daily_limit: int | None = None
    # Item da tabela de bolos ("tabela:posição da tabela:posição do tamanho").
    table_ref: str = ""


class StorePing(BaseModel):
    """Sinal de vida de um visitante da vitrine (anônimo)."""

    visitor_id: str = Field(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    # True na primeira abertura da loja numa sessão: conta como uma visita.
    new_visit: bool = False


class StoreEvent(BaseModel):
    """Ação de um visitante na vitrine (anônima)."""

    kind: Literal["product_view", "whatsapp_click"]
    product_id: str | None = Field(default=None, max_length=64, pattern=r"^[A-Za-z0-9-]+$")


class StoreVisitTotals(BaseModel):
    views: int
    # Pessoas diferentes por dia, somadas (quem volta em outro dia conta de novo).
    unique: int
    whatsapp: int = 0


class StoreVisitDay(BaseModel):
    date: str
    views: int
    unique: int
    whatsapp: int = 0


class StoreTopProduct(BaseModel):
    product_id: str
    name: str
    views: int  # últimos 30 dias
    views7: int  # últimos 7 dias


class StoreOnlineResponse(BaseModel):
    online: int


class StoreAnalyticsResponse(BaseModel):
    online: int
    today: StoreVisitTotals
    last7: StoreVisitTotals
    last30: StoreVisitTotals
    days: list[StoreVisitDay]
    top_products: list[StoreTopProduct] = Field(default_factory=list)


class PublicCategory(BaseModel):
    id: str
    name: str
    cover_url: str = ""
    cover_x: float = 50
    cover_y: float = 50
    parent_id: str = ""


class PublicStoreSettings(BaseModel):
    display_name: str
    logo_url: str
    tagline: str
    about: str
    whatsapp: str
    instagram: str
    hours: str
    address: str
    accent: str
    theme: str
    slides: list[StoreSlide]
    highlights: list[StoreHighlight]
    reels: list[str] = Field(default_factory=list)
    categories: list[PublicCategory] = Field(default_factory=list)
    # Ids dos destaques visíveis, já na ordem escolhida pelo lojista.
    featured_product_ids: list[str] = Field(default_factory=list)
    auto_dark: bool = False
    trust_badges: list[str] = Field(default_factory=list)
    production_days: str = ""
    # Promoção geral só aparece quando está valendo hoje.
    promo_percent: float = 0
    promo_label: str = ""
    promo_end: str = ""
    cart_tiers: list[CartTier] = Field(default_factory=list)
    discounts_stack: bool = False
    background_style: str = "none"
    background_url: str = ""
    background_opacity: int = 18
    background_header: bool = False
    installments_max: int = 0
    installments_min: float = 0
    # Só os festivais de hoje em diante, em ordem de data.
    festivals: list[StoreFestival] = Field(default_factory=list)
    locations: list[StoreLocation] = Field(default_factory=list)
    festival_note: str = ""
    flavors: list[StoreFlavor] = Field(default_factory=list)
    flavors_title: str = ""
    gallery: list[StoreGalleryPhoto] = Field(default_factory=list)
    cake_tables: list[StoreCakeTable] = Field(default_factory=list)
    cake_table_note: str = ""
    faq: list[StoreFaq] = Field(default_factory=list)
    checkout_methods: list[str] = Field(default_factory=list)  # vazio = só WhatsApp
    checkout_min_days: int = 1
    pickup_options: list["PickupOption"] = Field(default_factory=list)
    coupons_enabled: bool = False  # mostra o campo "Tem cupom?" (os códigos não vão para o site)
    loyalty_enabled: bool = False
    loyalty_goal: int = 10
    loyalty_reward: str = ""
    loyalty_min_total: float = 0
    delivery_enabled: bool = False
    delivery_zones: list[DeliveryZone] = Field(default_factory=list)
    delivery_free_above: float = 0
    delivery_weekdays: list[int] = Field(default_factory=list)
    delivery_slots: list[str] = Field(default_factory=list)
    delivery_car_extra: float = 0
    product_delivery: dict[str, str] = Field(default_factory=dict)


class PickupOption(BaseModel):
    """Onde retirar: ponto fixo (qualquer data) ou um festival (data fixa)."""

    label: str
    date: str = ""  # preenchido quando é um festival: a retirada é nesse dia
    hours: str = ""  # horário de retirada no ponto (ex.: "14h às 17h")
    weekdays: list[int] = Field(default_factory=list)  # 0 = domingo; vazio = todos
    blocked_dates: list[str] = Field(default_factory=list)  # dias de festival


class StoreCheckoutLineIn(BaseModel):
    product_id: str = Field(min_length=1, max_length=64)
    qty: int = Field(ge=1, le=100)
    choices: dict[str, list[str]] = Field(default_factory=dict)  # etapa → opções


class StoreCheckoutCreate(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    phone: str = Field(min_length=10, max_length=20)
    birth_date: str | None = Field(default=None, pattern=r"^(\d{4}-\d{2}-\d{2})?$")
    lines: list[StoreCheckoutLineIn] = Field(min_length=1, max_length=40)
    payment: Literal["pix", "cartao", "local"]
    pickup: str = Field(default="", max_length=200)
    pickup_date: str = Field(default="", pattern=r"^(\d{4}-\d{2}-\d{2})?$")
    notes: str = Field(default="", max_length=500)
    return_url: str = Field(default="", max_length=300)
    coupon: str = Field(default="", max_length=20)
    fulfillment: Literal["pickup", "delivery"] = "pickup"
    zone: str = Field(default="", max_length=60)
    street: str = Field(default="", max_length=120)
    number: str = Field(default="", max_length=20)
    complement: str = Field(default="", max_length=80)
    reference: str = Field(default="", max_length=120)
    slot: str = Field(default="", max_length=40)


class CourierAssign(BaseModel):
    courier_id: str = Field(default="", max_length=40)  # "" = tirar; "app" = app de entrega
    tracking_url: str = Field(default="", max_length=400)
    app_name: str = Field(default="", max_length=40)


class CourierStop(BaseModel):
    """Entrega na página do entregador."""

    order_id: str
    code: str
    name: str
    phone: str
    address: str
    zone: str
    date: str
    slot: str
    lines: list[str]
    to_collect: float  # cobrar na entrega (0 = já pago)
    status: str  # assigned | saiu | entregue
    notes: str = ""


class CourierRoute(BaseModel):
    name: str
    shop: str
    pickup_address: str = ""
    stops: list[CourierStop]


class CourierReportRow(BaseModel):
    courier_id: str
    name: str
    pix: str = ""
    deliveries: int
    to_pay: float  # o que a loja paga ao entregador
    collected: float  # dinheiro cobrado das clientes na entrega (está com ele)
    orders: list[str]


class LoyaltyLookup(BaseModel):
    phone: str = Field(min_length=10, max_length=20)


class LoyaltyCard(BaseModel):
    """Situação do cartão fidelidade de uma cliente."""

    found: bool = True
    stamps: int = 0  # selos no cartão atual (0..goal)
    goal: int = 10
    available: int = 0  # prêmios disponíveis para resgatar
    redeemed: int = 0
    total: int = 0  # pedidos que contaram
    reward: str = ""


class CouponCheck(BaseModel):
    code: str = Field(min_length=1, max_length=20)
    phone: str = Field(default="", max_length=20)
    subtotal: float = Field(ge=0, le=1_000_000)


class CouponResult(BaseModel):
    ok: bool
    code: str = ""
    discount: float = 0
    label: str = ""
    message: str = ""


class StoreCheckoutLine(BaseModel):
    product_id: str
    name: str
    qty: int
    price: float
    choices_text: str = ""  # "Tamanho: 20 pessoas · Docinhos: Brigadeiro, Ninho"


class StoreWebOrder(BaseModel):
    """Pedido feito pelo site com pagamento/retirada (guardado por dia)."""

    id: str
    token: str
    code: str
    name: str
    phone: str
    birth_date: str | None = None
    lines: list[StoreCheckoutLine]
    total: float
    payment: Literal["pix", "cartao", "local"]
    pickup: str
    pickup_date: str
    pickup_hours: str = ""
    notes: str = ""
    status: Literal["aguardando", "pago", "a_pagar", "cancelado", "expirado"] = "aguardando"
    created_at: str
    hold_until: str
    paid_at: str | None = None
    order_id: str | None = None  # pedido criado em Pedidos (gestor)
    mp_order_id: str | None = None
    mp_payment_id: str | None = None
    pix_code: str = ""
    pix_url: str = ""
    checkout_url: str = ""
    test_mode: bool = False
    stock_taken: dict[str, int] = Field(default_factory=dict)  # devolve se não pagar
    limit_taken: dict[str, int] = Field(default_factory=dict)  # vagas do dia de retirada
    # Devolvido ao estoque porque o pedido foi cancelado em Pedidos (reabrir desconta de novo).
    stock_returned: dict[str, int] = Field(default_factory=dict)
    tier_discount: float = 0  # desconto por valor do pedido (faixas de Minha Loja)
    tier_label: str = ""
    fulfillment: Literal["pickup", "delivery"] = "pickup"
    zone: str = ""
    address: str = ""  # rua, número, complemento, referência
    delivery_fee: float = 0
    courier_id: str = ""  # entregador próprio ou "app"
    courier_status: str = ""  # assigned | saiu | entregue
    tracking_url: str = ""
    app_name: str = ""
    collected: float = 0  # cobrado na entrega pelo entregador
    delivered_at: str | None = None
    coupon: str = ""
    discount: float = 0  # desconto do cupom (o total já vem com ele)
    coupon_held: bool = False  # uso do cupom contado (volta se não pagar/cancelar)


class PublicStoreWebOrder(BaseModel):
    token: str
    code: str
    name: str
    lines: list[StoreCheckoutLine]
    total: float
    payment: str
    pickup: str
    pickup_date: str
    pickup_hours: str = ""
    status: str
    hold_until: str
    paid_at: str | None = None
    pix_code: str = ""
    pix_url: str = ""
    checkout_url: str = ""
    test_mode: bool = False
    whatsapp: str = ""  # da loja, para o cliente avisar
    coupon: str = ""
    discount: float = 0
    tier_discount: float = 0
    tier_label: str = ""
    fulfillment: str = "pickup"
    address: str = ""
    delivery_fee: float = 0
    tracking_url: str = ""
    courier_name: str = ""
    # Andamento depois de entrar em Pedidos: recebido → producao → pronto → retirado (ou cancelado).
    progress: str | None = None


class LiveSiteOrder(BaseModel):
    """Pedido do site no painel ao vivo do gestor."""

    order_id: str
    status: str  # status em Pedidos
    stage: str  # recebido | producao | pronto | retirado | cancelado
    code: str
    token: str
    name: str
    phone: str
    lines: list[StoreCheckoutLine]
    total: float
    payment: str
    paid: bool
    pickup: str
    pickup_date: str
    pickup_hours: str = ""
    notes: str = ""
    created_at: str
    coupon: str = ""
    discount: float = 0
    fulfillment: str = "pickup"
    zone: str = ""
    address: str = ""
    delivery_fee: float = 0
    courier_id: str = ""
    courier_status: str = ""
    tracking_url: str = ""
    app_name: str = ""


PublicStoreSettings.model_rebuild()


class PublicStoreResponse(BaseModel):
    slug: str
    name: str
    settings: PublicStoreSettings
    products: list[PublicProduct]
    # Tamanhos da tabela de bolos, prontos para ir ao carrinho (com o sabor).
    cake_items: list[PublicProduct] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Festival ao vivo: cardápio do dia com estoque de fatias e PDV no tablet.
# Um registro por data (AAAA-MM-DD) do festival.
# ---------------------------------------------------------------------------

_FESTIVAL_ID = r"^[A-Za-z0-9_-]+$"


class FestivalLiveItem(BaseModel):
    """Um sabor do cardápio do festival, com quantas fatias foram preparadas."""

    id: str = Field(min_length=1, max_length=40, pattern=_FESTIVAL_ID)
    # "fatia" (sabor de bolo, conta fatias) ou "produto" (refrigerante, suco...,
    # conta unidades). Para produto, slices_total é a quantidade em estoque.
    kind: Literal["fatia", "produto"] = "fatia"
    flavor: str = Field(min_length=1, max_length=80)
    photo_url: str = Field(default="", max_length=2000)
    price: float = Field(default=0, ge=0, le=10000)
    slices_total: int = Field(default=0, ge=0, le=100000)


class FestivalLiveItemState(FestivalLiveItem):
    sold: int = 0  # total vendido (balcão + celular pago)
    sold_online: int = 0  # parte do total que foi paga pelo celular


class FestivalLiveConfig(BaseModel):
    """O que a dona configura antes/durante o festival (sem as vendas)."""

    public_enabled: bool = False
    online_enabled: bool = False
    # "quantidade": paga N fatias no celular e escolhe o sabor na vitrine.
    # "sabor": escolhe o sabor já no celular.
    online_mode: Literal["quantidade", "sabor"] = "quantidade"
    slice_price: float = Field(default=0, ge=0, le=10000)  # 0 = preço da 1ª fatia
    online_close_below: int = Field(default=10, ge=0, le=10000)
    status: Literal["preparando", "aberto", "encerrado"] = "preparando"
    # Venda pelo celular: parte das fatias fica só para o balcão.
    counter_reserve_pct: int = Field(default=30, ge=0, le=100)
    max_per_order: int = Field(default=6, ge=1, le=100)
    # Formas de pagamento do pedido pelo site: Pix na hora, cartão (página do
    # Mercado Pago) ou pagar no balcão na hora de retirar.
    pay_methods: list[Literal["pix", "cartao", "local"]] = Field(
        default_factory=lambda: ["pix"], max_length=3
    )
    items: list[FestivalLiveItem] = Field(default_factory=list, max_length=60)


class FestivalSaleLineIn(BaseModel):
    item_id: str = Field(min_length=1, max_length=40)
    qty: int = Field(ge=1, le=500)


class FestivalSaleCreate(BaseModel):
    # Gerado no tablet: reenviar a mesma venda (internet instável) não duplica.
    id: str = Field(min_length=8, max_length=64, pattern=_FESTIVAL_ID)
    lines: list[FestivalSaleLineIn] = Field(min_length=1, max_length=60)
    method: Literal["dinheiro", "cartao", "pix"]
    received: float | None = Field(default=None, ge=0, le=100000)


class FestivalSaleLine(BaseModel):
    item_id: str
    flavor: str
    qty: int
    price: float


class FestivalSale(BaseModel):
    id: str
    at: str
    channel: Literal["balcao", "online"] = "balcao"
    lines: list[FestivalSaleLine]
    total: float
    method: str
    received: float | None = None
    canceled: bool = False
    canceled_at: str | None = None


OnlineOrderStatus = Literal[
    "aguardando",
    "pago",
    "retirado",
    "expirado",
    "cancelado",
    "pago_sem_estoque",
    "devolvido",
    "a_pagar",  # paga no balcão ao retirar (não segura fatias)
]
PayMethod = Literal["pix", "cartao", "local"]


class FestivalOnlineOrder(BaseModel):
    """Pedido feito pelo celular na fila: segura as fatias até o Pix cair."""

    id: str
    token: str  # segredo do ticket (vai no QR); nunca aparece em listas públicas
    code: str  # código curto para conferência ("W-27")
    name: str
    phone: str = ""
    lines: list[FestivalSaleLine]
    total: float
    status: OnlineOrderStatus = "aguardando"
    created_at: str
    hold_until: str
    paid_at: str | None = None
    redeemed_at: str | None = None
    mp_order_id: str | None = None
    pix_code: str = ""
    pix_url: str = ""
    test_mode: bool = False
    picks: list[FestivalSaleLine] = Field(default_factory=list)  # sabores escolhidos na vitrine
    refunded_at: str | None = None
    payment: PayMethod = "pix"
    pickup: str = ""  # onde o cliente vai retirar (festival do dia ou ponto de retirada)
    checkout_url: str = ""  # página de pagamento com cartão do Mercado Pago
    mp_payment_id: str | None = None  # pagamento aprovado (cartão), para devolver


class FestivalLiveState(BaseModel):
    date: str
    public_enabled: bool = False
    online_enabled: bool = False
    online_mode: Literal["quantidade", "sabor"] = "quantidade"
    slice_price: float = 0
    online_close_below: int = 10
    status: Literal["preparando", "aberto", "encerrado"] = "preparando"
    counter_reserve_pct: int = 30
    max_per_order: int = 6
    pay_methods: list[PayMethod] = Field(default_factory=lambda: ["pix"])
    items: list[FestivalLiveItemState] = Field(default_factory=list)
    sales: list[FestivalSale] = Field(default_factory=list)
    orders: list[FestivalOnlineOrder] = Field(default_factory=list)
    order_seq: int = 0
    updated_at: str | None = None


class PublicFestivalLiveItem(BaseModel):
    id: str = ""
    kind: str = "fatia"
    flavor: str
    photo_url: str = ""
    price: float = 0
    remaining: int = 0
    sold_out: bool = False
    online_available: int = 0


class PublicFestivalLive(BaseModel):
    date: str
    status: str
    items: list[PublicFestivalLiveItem]
    online_enabled: bool = False
    online_mode: str = "quantidade"
    slice_price: float = 0
    credits_available: int = 0
    max_per_order: int = 6
    pay_methods: list[str] = Field(default_factory=list)
    pickup_options: list[str] = Field(default_factory=list)
    updated_at: str | None = None


class FestivalOrderCreate(BaseModel):
    name: str = Field(min_length=2, max_length=60)
    phone: str = Field(min_length=10, max_length=20)
    lines: list[FestivalSaleLineIn] = Field(min_length=1, max_length=30)
    payment: PayMethod = "pix"
    pickup: str = Field(default="", max_length=120)
    # Endereço do site para o Mercado Pago devolver o cliente após o cartão.
    return_url: str = Field(default="", max_length=300)


class PublicFestivalOrder(BaseModel):
    """O que o cliente vê do próprio pedido (pela página do ticket)."""

    token: str
    code: str
    name: str
    lines: list[FestivalSaleLine]
    total: float
    status: OnlineOrderStatus
    created_at: str
    hold_until: str
    paid_at: str | None = None
    redeemed_at: str | None = None
    pix_code: str = ""
    pix_url: str = ""
    test_mode: bool = False
    picks: list[FestivalSaleLine] = Field(default_factory=list)
    date: str = ""
    payment: str = "pix"
    pickup: str = ""
    checkout_url: str = ""


class FestivalRedeemRequest(BaseModel):
    code: str = Field(min_length=1, max_length=120)
    # Modo "quantidade": sabores que o cliente escolheu na vitrine.
    picks: list[FestivalSaleLineIn] | None = None


class FestivalRedeemResult(BaseModel):
    result: Literal[
        "entregar",
        "escolher",
        "ja_retirado",
        "nao_pago",
        "nao_encontrado",
        "sem_estoque",
        "devolvido",
        "cobrar",
    ]
    message: str
    order: FestivalOnlineOrder | None = None
    state: FestivalLiveState | None = None


class MercadoPagoSettingsIn(BaseModel):
    access_token: str | None = Field(default=None, max_length=300)
    test_mode: bool = True


class MercadoPagoSettingsOut(BaseModel):
    configured: bool = False
    test_mode: bool = True
    token_hint: str = ""


class PublicFestivalLiveResponse(BaseModel):
    live: PublicFestivalLive | None = None


class CustomerBirthday(BaseModel):
    id: UUID
    name: str
    phone: str | None = None
    birth_date: str
    next_date: str  # próxima data do aniversário (AAAA-MM-DD)
    days_until: int  # 0 = hoje
    turning: int | None = None  # idade que vai fazer (se o ano foi informado)


class StaffCreate(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class StaffPassword(BaseModel):
    password: str = Field(min_length=8, max_length=128)


class StaffResponse(BaseModel):
    user_id: UUID
    email: str
    full_name: str | None = None
    active: bool = True
    created_at: datetime | None = None
