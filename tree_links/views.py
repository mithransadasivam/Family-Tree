from django.db import transaction
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from edit_history.utils import display_name, log_edit
from family_members.models import FamilyMember
from family_members.serializers import FamilyMemberSerializer
from family_trees.models import FamilyTree, TreeMember
from relationships.models import Relationship, RelationshipType
from relationships.serializers import RelationshipSerializer
from users.models import User
from utils.notify import email_owner, site_link

from .models import TreeLink


def current_user(request):
    return User.objects.get(id=request.auth.payload.get('user_id'))


def err(message, code=status.HTTP_400_BAD_REQUEST):
    return Response({'error': message}, status=code)


def full_name(m):
    return f'{m.first_name} {m.last_name}'.strip()


def link_json(link, user):
    """One link as the API shows it. `can_decide` is true for the owner who has to approve it."""
    return {
        'id': link.id,
        'status': link.status,
        'tree_a': {'id': link.tree_a_id, 'name': link.tree_a.tree_name},
        'tree_b': {'id': link.tree_b_id, 'name': link.tree_b.tree_name},
        'member_a': {'id': link.member_a_id, 'name': full_name(link.member_a)},
        'member_b': {'id': link.member_b_id, 'name': full_name(link.member_b)},
        'relationship_type': link.relationship_type_id,
        'relationship_type_name': link.relationship_type.type_name,
        'requested_by': display_name(link.requested_by),
        'can_decide': link.status == 'pending' and link.tree_b.owner_id == user.id,
        'can_remove': user.id in (link.tree_a.owner_id, link.tree_b.owner_id),
        'created_at': link.created_at,
    }


def with_related(qs):
    return qs.select_related('tree_a', 'tree_b', 'member_a', 'member_b', 'relationship_type', 'requested_by')


def active_tree(tree_id):
    try:
        return FamilyTree.objects.get(id=int(tree_id), is_active=True)
    except (FamilyTree.DoesNotExist, TypeError, ValueError):
        return None


def is_member(tree, user):
    return TreeMember.objects.filter(tree=tree, user=user).exists()


class TreeLinkListCreateView(APIView):
    def get(self, request):
        """Links of one family: approved ones for any member, plus pending ones for its owner."""
        user = current_user(request)
        tree = active_tree(request.query_params.get('tree_id'))
        if not tree or not is_member(tree, user):
            return err('Family not found', status.HTTP_404_NOT_FOUND)
        qs = with_related(TreeLink.objects.filter(tree_a=tree) | TreeLink.objects.filter(tree_b=tree))
        qs = qs.filter(tree_a__is_active=True, tree_b__is_active=True)
        shown = ['approved', 'pending'] if tree.owner_id == user.id else ['approved']
        return Response([link_json(link, user) for link in qs.filter(status__in=shown)])

    def post(self, request):
        user = current_user(request)
        data = request.data
        tree_a = active_tree(data.get('tree'))
        if not tree_a or tree_a.owner_id != user.id:
            return err('You can only link a family you own', status.HTTP_403_FORBIDDEN)
        tree_b = active_tree(data.get('other_tree'))
        if not tree_b or not is_member(tree_b, user):
            return err('Choose another family you belong to', status.HTTP_400_BAD_REQUEST)
        if tree_b.id == tree_a.id:
            return err('Choose a different family to link to')
        member_a = FamilyMember.objects.filter(id=data.get('member') or 0, tree=tree_a).first()
        member_b = FamilyMember.objects.filter(id=data.get('other_member') or 0, tree=tree_b).first()
        if not member_a or not member_b:
            return err('Choose one person from each family')
        rtype = RelationshipType.objects.filter(id=data.get('relationship_type') or 0).first()
        if not rtype:
            return err('Choose how they are related')

        same_pair = TreeLink.objects.filter(status__in=['pending', 'approved']).filter(
            member_a=member_a, member_b=member_b) | TreeLink.objects.filter(
            status__in=['pending', 'approved'], member_a=member_b, member_b=member_a)
        if same_pair.exists():
            return err('Those two people are already linked')

        auto = tree_b.owner_id == user.id  # you own both: nobody else to ask
        with transaction.atomic():
            link = TreeLink.objects.create(
                tree_a=tree_a, tree_b=tree_b, member_a=member_a, member_b=member_b,
                relationship_type=rtype, requested_by=user, status='approved' if auto else 'pending')
            what = (f'{full_name(member_a)} ({tree_a.tree_name}) is {rtype.type_name} of '
                    f'{full_name(member_b)} ({tree_b.tree_name})')
            verb = 'Linked families' if auto else 'Asked to link families'
            log_edit(tree_a, 'tree_link', link.id, user, f'{verb}: {what}')
            log_edit(tree_b, 'tree_link', link.id, user, f'{verb}: {what}')
        link = with_related(TreeLink.objects.filter(id=link.id)).get()
        if not auto:
            email_owner(
                tree_b.owner,
                f'{display_name(user)} wants to link "{tree_a.tree_name}" with "{tree_b.tree_name}"',
                f'{display_name(user)} ({user.email}) asked to link their family "{tree_a.tree_name}" with your '
                f'family "{tree_b.tree_name}" on Kinship:\n\n{what}\n\n'
                'If you approve, members of both families can view the two trees together (view only). '
                'Nobody is added to your family.\n\n'
                f'Review and approve or decline here (you will need to sign in):\n'
                f'{site_link(f"/approve/link/{link.id}", request)}\n',
            )
        return Response(link_json(link, user), status=status.HTTP_201_CREATED)


class TreeLinkDetailView(APIView):
    def get(self, request, link_id):
        """For the approval page: only the owner who has to decide may open it."""
        user = current_user(request)
        link = with_related(TreeLink.objects.filter(id=link_id)).first()
        if not link or link.tree_b.owner_id != user.id or not link.tree_b.is_active:
            return err('Request not found', status.HTTP_404_NOT_FOUND)
        data = link_json(link, user)
        return Response({
            'id': link.id,
            'kind': 'link',
            'target_id': link.tree_b_id,
            'target_name': link.tree_b.tree_name,
            'requester_name': data['requested_by'],
            'requester_email': link.requested_by.email,
            'message': f'{data["member_a"]["name"]} ({link.tree_a.tree_name}) is {data["relationship_type_name"]} of '
                       f'{data["member_b"]["name"]} ({link.tree_b.tree_name})',
            'tree_name': link.tree_a.tree_name,
            'status': link.status,
            'created_at': link.created_at,
        })

    def patch(self, request, link_id):
        user = current_user(request)
        new_status = request.data.get('status')
        with transaction.atomic():
            link = TreeLink.objects.select_for_update().select_related('tree_a', 'tree_b').filter(id=link_id).first()
            if not link or not link.tree_b.is_active:
                return err('Request not found', status.HTTP_404_NOT_FOUND)
            if link.tree_b.owner_id != user.id:
                return err('Only the owner of the family being linked to can decide', status.HTTP_403_FORBIDDEN)
            if link.status != 'pending':
                return err('This request has already been handled')
            if new_status not in ('approved', 'rejected'):
                return err("status must be 'approved' or 'rejected'")
            link.status = new_status
            link.save()
            msg = f'{new_status.capitalize()} link between {link.tree_a.tree_name} and {link.tree_b.tree_name}'
            log_edit(link.tree_a, 'tree_link', link.id, user, msg)
            log_edit(link.tree_b, 'tree_link', link.id, user, msg)
        return Response(link_json(with_related(TreeLink.objects.filter(id=link.id)).get(), user))

    def delete(self, request, link_id):
        """Either owner can unlink at any time. Nothing but the link is removed."""
        user = current_user(request)
        link = TreeLink.objects.select_related('tree_a', 'tree_b').filter(id=link_id).first()
        if not link or user.id not in (link.tree_a.owner_id, link.tree_b.owner_id):
            return err('Link not found', status.HTTP_404_NOT_FOUND)
        msg = f'Removed link between {link.tree_a.tree_name} and {link.tree_b.tree_name}'
        with transaction.atomic():
            log_edit(link.tree_a, 'tree_link', link.id, user, msg)
            log_edit(link.tree_b, 'tree_link', link.id, user, msg)
            link.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class TreeLinkCombinedView(APIView):
    def get(self, request):
        """
        Read-only: a family together with the families directly linked to it (approved links only).
        Anyone in the family may open it. Private phone, email, address, birth date and photo of
        people from the other families stay hidden, exactly as when a community views a shared tree.
        Links are not followed further than one step, so no family is shown to people its owner did
        not agree to link with.
        """
        user = current_user(request)
        tree = active_tree(request.query_params.get('tree_id'))
        if not tree or not is_member(tree, user):
            return err('Family not found', status.HTTP_404_NOT_FOUND)
        links = list(with_related(
            TreeLink.objects.filter(status='approved', tree_a__is_active=True, tree_b__is_active=True)
            .filter(tree_a=tree) | TreeLink.objects.filter(
                status='approved', tree_a__is_active=True, tree_b__is_active=True, tree_b=tree)))
        trees = {tree.id: tree}
        for link in links:
            trees[link.tree_a_id] = link.tree_a
            trees[link.tree_b_id] = link.tree_b
        members = FamilyMember.objects.filter(tree_id__in=trees).select_related('tree')
        # Families the viewer is not a member of are only looked in on: birth years, not month or day.
        mine = set(TreeMember.objects.filter(user=user, tree_id__in=trees).values_list('tree_id', flat=True))
        outside = set(trees) - mine
        rels = list(Relationship.objects.filter(tree_id__in=trees).select_related('relationship_type'))
        relationships = RelationshipSerializer(rels, many=True).data
        # A link behaves like one more relationship line. Its id is negative so it can never be
        # mistaken for (or clash with) a real relationship's id.
        for link in links:
            relationships.append({
                'id': -link.id, 'tree': link.tree_a_id, 'member_1': link.member_a_id, 'member_2': link.member_b_id,
                'relationship_type': link.relationship_type_id,
                'relationship_type_name': link.relationship_type.type_name,
                'created_at': link.created_at, 'updated_at': link.updated_at,
            })
        return Response({
            'tree': {'id': tree.id, 'tree_name': tree.tree_name},
            'trees': [{'id': t.id, 'tree_name': t.tree_name} for t in trees.values()],
            'members': FamilyMemberSerializer(
                members, many=True, context={'viewer': user, 'year_only_trees': outside}).data,
            'relationships': relationships,
        })
