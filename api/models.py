from django.db import models
from django.core.validators import MinValueValidator, MaxValueValidator
from django.utils import timezone


class Workout(models.Model):
    """
    Stores the result of a single completed exercise set captured by the
    Form & Repetition tracker.

    form_score  — 0–100 float representing the percentage of reps (or frames)
                  that passed body-alignment validation.  Computed client-side
                  and stored as-received; the serializer enforces the range.
    duration_s  — Optional wall-clock seconds for the set.  Stored so a future
                  dashboard can display pace / reps-per-minute.
    """

    EXERCISE_CHOICES = [
        ("Push-up", "Push-up"),
        ("Curl-up", "Curl-up"),
    ]

    exercise_type = models.CharField(
        max_length=50,
        choices=EXERCISE_CHOICES,
        default="Push-up",
        db_index=True,
    )
    rep_count = models.PositiveIntegerField(
        default=0,
        validators=[MinValueValidator(0)],
    )
    form_score = models.FloatField(
        default=100.0,
        validators=[MinValueValidator(0.0), MaxValueValidator(100.0)],
        help_text="Percentage 0–100: share of reps/frames with good form.",
    )
    # Optional: how long the set took, in whole seconds.
    duration_s = models.PositiveIntegerField(
        null=True,
        blank=True,
        help_text="Set duration in seconds (optional).",
    )
    timestamp = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ["-timestamp"]
        verbose_name = "Workout"
        verbose_name_plural = "Workouts"

    def __str__(self) -> str:
        return (
            f"{self.exercise_type} | {self.rep_count} reps | "
            f"form {self.form_score:.1f}% | {self.timestamp:%Y-%m-%d %H:%M}"
        )
