from django.db import models

from family_members.models import FamilyMember
from family_trees.models import FamilyTree
from relationships.models import RelationshipType
from users.models import User


class TreeLink(models.Model):
    """
    A relationship between a person in one family tree and a person in another, so the two trees can
    be drawn together. The trees themselves stay separate: nobody's people, owner or members move.

    `relationship_type` says what `member_a` IS to `member_b` (same convention as Relationship).
    The owner of `tree_a` asks; the owner of `tree_b` approves (no approval is needed when the same
    person owns both). Only an approved link is used to show the combined view.
    """
    STATUS_CHOICES = [('pending', 'Pending'), ('approved', 'Approved'), ('rejected', 'Rejected')]

    tree_a = models.ForeignKey(FamilyTree, on_delete=models.CASCADE, related_name='links_from')
    tree_b = models.ForeignKey(FamilyTree, on_delete=models.CASCADE, related_name='links_to')
    member_a = models.ForeignKey(FamilyMember, on_delete=models.CASCADE, related_name='+')
    member_b = models.ForeignKey(FamilyMember, on_delete=models.CASCADE, related_name='+')
    relationship_type = models.ForeignKey(RelationshipType, on_delete=models.PROTECT, related_name='+')
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default='pending')
    requested_by = models.ForeignKey(User, on_delete=models.CASCADE, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'tree_links'
        ordering = ['-created_at']

    def __str__(self):
        return f'{self.tree_a_id} -> {self.tree_b_id} ({self.status})'
