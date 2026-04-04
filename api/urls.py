from django.urls import path, include
from . import views

urlpatterns = [
    path("workouts/", views.workouts, name="workouts"),
    path("workouts/save/", views.save_workout, name="save-workeout"),
]