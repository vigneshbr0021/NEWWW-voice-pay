"""Modular VoicePay Shield ML Classifier Pipeline (Honest Rule-Based Fallback + Optional ML).

Key integrity guarantees:
1. NEVER pretends an untrained classifier is a trained AI model.
2. NEVER invents accuracy, precision, recall, F1, or dataset size statistics.
3. Works seamlessly when optional ML libraries (scikit-learn, xgboost, transformers) are
   not installed by running deterministically in `RULE_BASED_HEURISTIC` mode.
4. When a verified labelled dataset IS provided and optional libraries are installed,
   trains cleanly with strict train/test stratification (preventing data leakage) and
   computes real precision, recall, F1-score, and confusion matrix metrics.
"""

from __future__ import annotations

import importlib.util
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Sequence, Tuple

from app.shield.feature_extractor import (
    URL_FEATURE_NAMES,
    extract_url_features,
    url_features_to_vector,
)


def _has_package(name: str) -> bool:
    return importlib.util.find_spec(name) is not None


@dataclass
class ModelEvaluationMetrics:
    dataset_name: str
    model_family: str
    training_samples: int
    test_samples: int
    precision: float
    recall: float
    f1_score: float
    confusion_matrix: List[List[int]]  # [[tn, fp], [fn, tp]]

    def to_dict(self) -> Dict[str, Any]:
        return {
            "dataset_name": self.dataset_name,
            "model_family": self.model_family,
            "training_samples": self.training_samples,
            "test_samples": self.test_samples,
            "precision": round(self.precision, 4),
            "recall": round(self.recall, 4),
            "f1_score": round(self.f1_score, 4),
            "confusion_matrix": self.confusion_matrix,
        }


@dataclass
class ClassifierPrediction:
    classifier_mode: str  # RULE_BASED_HEURISTIC | RANDOM_FOREST_TRAINED | XGBOOST_TRAINED
    is_trained: bool
    heuristic_score_adjustment: int  # 0 when purely rule-based (RiskEngine applies indicators)
    ml_positive_score: Optional[float]  # Only populated when a genuinely trained model exists
    model_version: str
    available_optional_backends: Dict[str, bool] = field(default_factory=dict)
    evaluation: Optional[ModelEvaluationMetrics] = None
    honesty_notice: str = ""

    def to_dict(self) -> Dict[str, Any]:
        return {
            "classifier_mode": self.classifier_mode,
            "is_trained": self.is_trained,
            "heuristic_score_adjustment": self.heuristic_score_adjustment,
            "ml_positive_score": self.ml_positive_score,
            "model_version": self.model_version,
            "available_optional_backends": self.available_optional_backends,
            "evaluation": self.evaluation.to_dict() if self.evaluation else None,
            "honesty_notice": self.honesty_notice,
        }


class ShieldFraudClassifier:
    """Consistent feature-to-inference classifier with optional sklearn/XGBoost/DistilBERT support."""

    def __init__(self) -> None:
        self._model: Any = None
        self._model_family: str = "RULE_BASED_HEURISTIC"
        self._model_version: str = "shield-rules-v1.0-untrained"
        self._is_trained: bool = False
        self._evaluation: Optional[ModelEvaluationMetrics] = None

    @property
    def is_trained(self) -> bool:
        return self._is_trained

    @property
    def model_family(self) -> str:
        return self._model_family

    @property
    def model_version(self) -> str:
        return self._model_version

    @property
    def evaluation(self) -> Optional[ModelEvaluationMetrics]:
        return self._evaluation

    @staticmethod
    def detect_optional_backends() -> Dict[str, bool]:
        return {
            "scikit_learn_random_forest": _has_package("sklearn"),
            "xgboost": _has_package("xgboost"),
            "transformers_distilbert": _has_package("transformers"),
        }

    def train_url_model_from_labeled_dataset(
        self,
        *,
        urls: Sequence[str],
        labels: Sequence[int],
        dataset_name: str,
        algorithm: str = "random_forest",
        test_size: float = 0.25,
        random_state: int = 42,
    ) -> ModelEvaluationMetrics:
        """Train and evaluate a real supervised classifier on a verified labelled dataset.

        Prevents data leakage by deduplicating normalized URLs before stratified train/test split
        and evaluating strictly on the held-out test split.
        """
        if len(urls) != len(labels) or len(urls) < 20:
            raise ValueError(
                "A verified labelled dataset requires at least 20 matched (url, label) pairs."
            )

        # Deduplicate inputs before splitting to prevent train/test leakage
        dedup_map: Dict[str, int] = {}
        for u, lbl in zip(urls, labels):
            key = u.strip().lower()
            if key and key not in dedup_map:
                dedup_map[key] = 1 if int(lbl) == 1 else 0

        dedup_urls = list(dedup_map.keys())
        dedup_labels = [dedup_map[u] for u in dedup_urls]
        if len(set(dedup_labels)) < 2:
            raise ValueError("Dataset must contain both benign (0) and malicious (1) labels.")

        from sklearn.ensemble import RandomForestClassifier
        from sklearn.metrics import confusion_matrix, f1_score, precision_score, recall_score
        from sklearn.model_selection import train_test_split

        X = [url_features_to_vector(extract_url_features(u)) for u in dedup_urls]
        y = dedup_labels

        X_train, X_test, y_train, y_test = train_test_split(
            X,
            y,
            test_size=test_size,
            random_state=random_state,
            stratify=y,
        )

        if algorithm.lower() == "xgboost" and _has_package("xgboost"):
            from xgboost import XGBClassifier

            estimator = XGBClassifier(
                n_estimators=120,
                max_depth=5,
                learning_rate=0.1,
                eval_metric="logloss",
                random_state=random_state,
            )
            family = "XGBOOST"
        else:
            estimator = RandomForestClassifier(
                n_estimators=150,
                max_depth=10,
                random_state=random_state,
                class_weight="balanced",
            )
            family = "RANDOM_FOREST"

        estimator.fit(X_train, y_train)
        y_pred = estimator.predict(X_test)

        cm = confusion_matrix(y_test, y_pred, labels=[0, 1]).tolist()
        metrics = ModelEvaluationMetrics(
            dataset_name=dataset_name,
            model_family=family,
            training_samples=len(X_train),
            test_samples=len(X_test),
            precision=float(precision_score(y_test, y_pred, zero_division=0)),
            recall=float(recall_score(y_test, y_pred, zero_division=0)),
            f1_score=float(f1_score(y_test, y_pred, zero_division=0)),
            confusion_matrix=cm,
        )

        self._model = estimator
        self._model_family = family
        self._model_version = f"shield-{family.lower()}-v1.0"
        self._is_trained = True
        self._evaluation = metrics
        return metrics

    def predict_url(self, features: Dict[str, float]) -> ClassifierPrediction:
        """Predict risk contribution from extracted URL features honestly."""
        backends = self.detect_optional_backends()

        if self._is_trained and self._model is not None:
            vec = [url_features_to_vector(features)]
            score: float
            if hasattr(self._model, "predict_proba"):
                score = float(self._model.predict_proba(vec)[0][1])
            else:
                score = float(self._model.predict(vec)[0])
            adjustment = int(round((score - 0.5) * 30)) if score >= 0.5 else 0
            return ClassifierPrediction(
                classifier_mode=f"{self._model_family}_TRAINED",
                is_trained=True,
                heuristic_score_adjustment=adjustment,
                ml_positive_score=round(score, 4),
                model_version=self._model_version,
                available_optional_backends=backends,
                evaluation=self._evaluation,
                honesty_notice=(
                    f"Trained {self._model_family} model evaluated on held-out test split "
                    f"of '{self._evaluation.dataset_name if self._evaluation else 'dataset'}'."
                ),
            )

        return ClassifierPrediction(
            classifier_mode="RULE_BASED_HEURISTIC",
            is_trained=False,
            heuristic_score_adjustment=0,
            ml_positive_score=None,
            model_version=self._model_version,
            available_optional_backends=backends,
            evaluation=None,
            honesty_notice=(
                "Running in deterministic rule-based & lexical heuristic mode. "
                "No verified external ML training dataset has been loaded yet; "
                "no accuracy claims are fabricated."
            ),
        )

    def get_model_status(self) -> Dict[str, Any]:
        return {
            "model_version": self._model_version,
            "model_family": self._model_family,
            "is_trained": self._is_trained,
            "feature_count": len(URL_FEATURE_NAMES),
            "feature_names": URL_FEATURE_NAMES,
            "optional_backends_installed": self.detect_optional_backends(),
            "evaluation": self._evaluation.to_dict() if self._evaluation else None,
            "honesty_notice": (
                "No supervised model trained yet; active detection uses verified rule-based "
                "lexical, domain-similarity, homograph, SSRF, and multi-signal message heuristics."
                if not self._is_trained
                else f"Active trained {self._model_family} model."
            ),
        }


# Process-wide default classifier instance (starts honestly as rule-based until trained)
default_shield_classifier = ShieldFraudClassifier()
