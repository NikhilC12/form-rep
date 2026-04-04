from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .models import Workout
from .serializers import WorkoutSerializer


@api_view(["GET", "POST"])
def workouts(request):
    """
    GET  /api/workouts/        → last 50 workout records (newest first)
    POST /api/workouts/        → save a completed set; returns the new record

    POST body (JSON):
        {
            "exercise_type": "Push-up",   // required
            "rep_count":     12,          // required, >= 0
            "form_score":    87.5,        // required, 0–100
            "duration_s":    45           // optional
        }
    """
    if request.method == "GET":
        qs = Workout.objects.all()[:50]
        serializer = WorkoutSerializer(qs, many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)

    # POST ────────────────────────────────────────────────────────────────
    serializer = WorkoutSerializer(data=request.data)
    if serializer.is_valid():
        workout = serializer.save()
        return Response(
            WorkoutSerializer(workout).data,
            status=status.HTTP_201_CREATED,
        )
    return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


# Keep the legacy /workouts/save/ alias so any existing callers don't break.
@api_view(["POST"])
def save_workout(request):
    """Legacy alias → delegates to the combined view logic."""
    return workouts(request._request)  # unwrap DRF's Request back to Django Request


