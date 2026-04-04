from rest_framework import serializers
from .models import Workout


class WorkoutSerializer(serializers.ModelSerializer):
    class Meta:
        model = Workout
        fields = [
            "id",
            "exercise_type",
            "rep_count",
            "form_score",
            "duration_s",
            "timestamp",
        ]
        read_only_fields = ["id", "timestamp"]

    # ── Field-level validation ────────────────────────────────────────────

    def validate_rep_count(self, value: int) -> int:
        if value < 0:
            raise serializers.ValidationError("rep_count must be a non-negative integer.")
        return value

    def validate_form_score(self, value: float) -> float:
        if not (0.0 <= value <= 100.0):
            raise serializers.ValidationError(
                "form_score must be a float between 0 and 100 (inclusive)."
            )
        return round(value, 2)

    def validate_duration_s(self, value):
        if value is not None and value < 0:
            raise serializers.ValidationError("duration_s must be non-negative.")
        return value

   