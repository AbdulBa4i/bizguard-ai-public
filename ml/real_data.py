"""Experiment B's source contract. Never convert supplied ratios to invented money."""
import hashlib
import json
from pathlib import Path
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
DATASET = ROOT / 'ml/dataset/real/data.csv'
SAVED = ROOT / 'ml/saved_models/real'
OUTPUT = ROOT / 'reports/evaluation_real'
TARGET = 'Bankrupt?'
SOURCE_SHA = '67bf2e7c75490f7ad3f76bbce57d49cdc25967cdab607527b94f944863fa14d8'
SOURCE_URL = 'https://archive.ics.uci.edu/dataset/572/taiwanese+bankruptcy+prediction'
# CSV header is pinned by SOURCE_SHA; trim whitespace only, preserving original names/order.
FEATURES = json.loads((ROOT / 'ml/dataset/real/input_contract.json').read_text())
FLAGS = ['Liability-Assets Flag', 'Net Income Flag']


def validate_inputs(frame):
    if set(frame.columns) != set(FEATURES) or frame.columns.duplicated().any():
        raise ValueError('Research inputs require exactly the 95 UCI fields; no target or synthetic fields.')
    if frame.empty or any(pd.api.types.is_bool_dtype(frame[c]) for c in frame):
        raise ValueError('Research inputs must be nonempty finite numeric values, not booleans.')
    data = frame[FEATURES].apply(pd.to_numeric, errors='raise').copy()
    if not np.isfinite(data.to_numpy()).all():
        raise ValueError('Missing/infinite research inputs are not silently filled.')
    for key in FLAGS:
        if not data[key].isin([0, 1]).all():
            raise ValueError(f'{key} must be the source binary flag 0 or 1.')
    return data


def validate_dataset(frame):
    frame = frame.copy()
    frame.columns = frame.columns.str.strip()
    if TARGET not in frame or frame.columns.duplicated().any():
        raise ValueError('Dataset must retain the actual Bankrupt? target and unique fields.')
    y = frame[TARGET]
    if pd.api.types.is_bool_dtype(y) or not y.isin([0, 1]).all() or y.nunique() != 2:
        raise ValueError('Bankrupt? must contain both original binary classes; no missing/redefined targets.')
    x = validate_inputs(frame.drop(columns=TARGET))
    if frame.duplicated().any() or x.duplicated().any():
        raise ValueError('Duplicate inputs must be resolved before splitting; conflicting targets cannot be guessed.')
    return x, y.astype(int)


def load_dataset():
    if hashlib.sha256(DATASET.read_bytes()).hexdigest() != SOURCE_SHA:
        raise ValueError('Official UCI CSV hash changed. Verify provenance before training/evaluation.')
    return validate_dataset(pd.read_csv(DATASET))


def preprocess(frame, retained):
    # No invented financial features or clipping. Selection is train-only constant removal.
    return validate_inputs(frame)[retained]


def calibrated_probability(raw_margin, calibration):
    z = np.clip(calibration['slope'] * np.asarray(raw_margin, dtype=float) + calibration['intercept'], -700, 700)
    return 1 / (1 + np.exp(-z))


def health_score(probability):
    if not np.isfinite(probability) or not 0 <= probability <= 1:
        raise ValueError('Invalid model score.')
    return int(round(100 * (1 - probability)))


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2, allow_nan=False))
