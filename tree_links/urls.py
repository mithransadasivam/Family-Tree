from django.urls import path

from . import views

urlpatterns = [
    path('tree-links/', views.TreeLinkListCreateView.as_view(), name='tree-link-list-create'),
    path('tree-links/combined/', views.TreeLinkCombinedView.as_view(), name='tree-link-combined'),
    path('tree-links/<int:link_id>/', views.TreeLinkDetailView.as_view(), name='tree-link-detail'),
]
