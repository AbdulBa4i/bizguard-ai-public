from typing import Literal
import pandas as pd
from pydantic import BaseModel, ConfigDict, Field, model_validator
from ml.real_data import validate_inputs


class ResearchInput(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False, str_strip_whitespace=True)
    mode: Literal['research']
    record_name: str = Field(default='Research record', min_length=1, max_length=128)
    features: dict[str, float] = Field(min_length=95, max_length=95)

    @model_validator(mode='before')
    @classmethod
    def reject_non_numeric(cls, values):
        if isinstance(values, dict) and isinstance(values.get('features'), dict):
            if any(isinstance(v, bool) or not isinstance(v, (int, float)) for v in values['features'].values()):
                raise ValueError('Research features must be JSON numbers, not strings or booleans.')
        return values

    @model_validator(mode='after')
    def validate_source_contract(self):
        validate_inputs(pd.DataFrame([self.features]))
        return self
