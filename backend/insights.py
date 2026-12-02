import uuid

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError

from auth import current_user
from database.insights_db import default_session_factory, InsightBusiness, MonthlyObservation
from schemas.insights import BusinessCreate, ObservationCreate, ObservationUpdate, CURRENCY_PRECISION
from services.insights_service import (owned_business, business_view, observation_view,
                                      save_observation, readiness_view, record_readiness)

router = APIRouter(prefix="/api/insights", tags=["Monthly financial data"])


def insights_session(user=Depends(current_user)):
    try:
        factory = default_session_factory()
    except (ValueError, OSError, SQLAlchemyError):
        raise HTTPException(503, "Financial data store unavailable; no automatic migration was performed.") from None
    with factory() as session:
        try:
            yield session
        except SQLAlchemyError:
            session.rollback()
            raise HTTPException(503, "Financial data unavailable. The operation was not saved.") from None


@router.get("/businesses")
def list_businesses(user=Depends(current_user), session=Depends(insights_session)):
    rows = session.scalars(select(InsightBusiness).filter_by(owner_id=user["id"]).order_by(InsightBusiness.created_at)).all()
    return [business_view(row) for row in rows]


@router.post("/businesses", status_code=201)
def create_business(data: BusinessCreate, user=Depends(current_user), session=Depends(insights_session)):
    row = InsightBusiness(id=str(uuid.uuid4()), owner_id=user["id"], **data.model_dump(),
                          currency_precision=CURRENCY_PRECISION[data.currency_code])
    session.add(row)
    session.commit()
    return business_view(row)


@router.get("/businesses/{business_id}")
def get_business(business_id: str, user=Depends(current_user), session=Depends(insights_session)):
    return business_view(owned_business(session, business_id, user["id"]))


@router.get("/businesses/{business_id}/observations")
def list_observations(business_id: str, user=Depends(current_user), session=Depends(insights_session)):
    business = owned_business(session, business_id, user["id"])
    rows = session.scalars(select(MonthlyObservation).filter_by(business_id=business.id).order_by(MonthlyObservation.reporting_month)).all()
    return [observation_view(row, business) for row in rows]


@router.post("/businesses/{business_id}/observations", status_code=201)
def add_observation(business_id: str, data: ObservationCreate, user=Depends(current_user), session=Depends(insights_session)):
    business = owned_business(session, business_id, user["id"])
    return observation_view(save_observation(session, business, data), business)


@router.post("/businesses/{business_id}/observations/{observation_id}/update")
def edit_observation(business_id: str, observation_id: str, data: ObservationUpdate,
                     user=Depends(current_user), session=Depends(insights_session)):
    business = owned_business(session, business_id, user["id"])
    return observation_view(save_observation(session, business, data, observation_id), business)


@router.get("/businesses/{business_id}/readiness")
def get_readiness(business_id: str, user=Depends(current_user), session=Depends(insights_session)):
    return readiness_view(session, owned_business(session, business_id, user["id"]))


@router.post("/businesses/{business_id}/readiness")
def check_readiness(business_id: str, user=Depends(current_user), session=Depends(insights_session)):
    return record_readiness(session, owned_business(session, business_id, user["id"]))
