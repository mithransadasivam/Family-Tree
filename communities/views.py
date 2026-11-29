from django.db import transaction
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from family_members.models import FamilyMember
from family_members.serializers import FamilyMemberSerializer
from family_trees.models import FamilyTree, TreeMember
from relationships.models import Relationship
from relationships.serializers import RelationshipSerializer
from users.models import User
from django.utils import timezone
from datetime import timedelta
from utils.notify import email_owner, site_link
from utils.text import clean
from utils.throttles import CommunityFindThrottle, CommunitySearchThrottle
from .models import Community, CommunityJoinRequest, CommunityMember, CommunityTree
from .search import search_people

MAX_OWNED = 10


def current_user(request):
    return User.objects.get(id=request.auth.payload.get('user_id'))


def full_name(user):
    return f'{user.first_name} {user.last_name}'.strip() or user.email


def err(message, code=status.HTTP_400_BAD_REQUEST):
    return Response({'error': message}, status=code)


def is_family_member(tree, user):
    return TreeMember.objects.filter(tree=tree, user=user).exists()


def membership(community, user):
    return CommunityMember.objects.filter(community=community, user=user).first()


def get_member_community(community_id, user):
    """(community, membership, error). Non-members get the same 404 as a missing community."""
    community = Community.objects.filter(id=community_id).first()
    mem = membership(community, user) if community else None
    if not mem:
        return None, None, err('Community not found', status.HTTP_404_NOT_FOUND)
    return community, mem, None


def remove_member(community, user):
    """Take someone out and stop sharing their trees, since they can no longer vouch for them."""
    CommunityTree.objects.filter(community=community, tree__owner=user).delete()
    CommunityMember.objects.filter(community=community, user=user).delete()


def summary(community, mem):
    return {
        'id': community.id,
        'name': community.name,
        'description': community.description,
        'role': mem.role,
        'member_count': community.memberships.count(),
        'tree_count': community.shared_trees.filter(tree__is_active=True).count(),
    }


class CommunityListView(APIView):
    def get(self, request):
        user = current_user(request)
        mems = CommunityMember.objects.filter(user=user).select_related('community').order_by('community__name')
        return Response([summary(m.community, m) for m in mems])

    def post(self, request):
        user = current_user(request)
        name = clean(request.data.get('name'))
        description = clean(request.data.get('description'))
        if not 2 <= len(name) <= 120:
            return err('Give the community a name (2 to 120 characters)')
        if len(description) > 500:
            return err('The description can be at most 500 characters')
        if Community.objects.filter(owner=user).count() >= MAX_OWNED:
            return err(f'You can own up to {MAX_OWNED} communities')
        with transaction.atomic():
            community = Community.objects.create(name=name, description=description, owner=user)
            mem = CommunityMember.objects.create(community=community, user=user, role='owner')
        return Response(summary(community, mem), status=status.HTTP_201_CREATED)


class CommunityFindView(APIView):
    """Look a community up by name so you can ask to join it. It never lists everything."""
    throttle_classes = [CommunityFindThrottle]

    def get(self, request):
        user = current_user(request)
        q = (request.query_params.get('q') or '').strip()
        if len(q) < 2:
            return Response([])
        found = list(Community.objects.filter(name__icontains=q).order_by('name')[:20])
        mine = set(CommunityMember.objects.filter(user=user, community__in=found).values_list('community_id', flat=True))
        pending = set(CommunityJoinRequest.objects.filter(
            requester=user, community__in=found, status='pending').values_list('community_id', flat=True))
        return Response([{
            'id': c.id,
            'name': c.name,
            'description': c.description,
            'member_count': c.memberships.count(),
            'status': 'member' if c.id in mine else 'pending' if c.id in pending else None,
        } for c in found])


class CommunityDetailView(APIView):
    def get(self, request, community_id):
        user = current_user(request)
        community, mem, error = get_member_community(community_id, user)
        if error:
            return error
        shared = set(community.shared_trees.values_list('tree_id', flat=True))
        data = summary(community, mem)
        data['my_trees'] = [
            {'id': t.id, 'tree_name': t.tree_name, 'shared': t.id in shared}
            for t in FamilyTree.objects.filter(owner=user, is_active=True).order_by('tree_name')
        ]
        data['shared_trees'] = [
            {'id': t.id, 'tree_name': t.tree_name, 'member_count': t.family_members.count()}
            for t in FamilyTree.objects.filter(shared_in__community=community, is_active=True).order_by('tree_name')
        ]
        if mem.role == 'owner':
            data['pending_requests'] = community.join_requests.filter(status='pending').count()
        return Response(data)

    def patch(self, request, community_id):
        user = current_user(request)
        community, mem, error = get_member_community(community_id, user)
        if error:
            return error
        if mem.role != 'owner':
            return err('Only the owner can edit the community', status.HTTP_403_FORBIDDEN)
        if 'name' in request.data:
            name = clean(request.data.get('name'))
            if not 2 <= len(name) <= 120:
                return err('Give the community a name (2 to 120 characters)')
            community.name = name
        if 'description' in request.data:
            description = clean(request.data.get('description'))
            if len(description) > 500:
                return err('The description can be at most 500 characters')
            community.description = description
        community.save()
        return Response(summary(community, mem))

    def delete(self, request, community_id):
        user = current_user(request)
        community, mem, error = get_member_community(community_id, user)
        if error:
            return error
        if mem.role != 'owner':
            return err('Only the owner can delete the community', status.HTTP_403_FORBIDDEN)
        community.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class CommunityJoinView(APIView):
    throttle_classes = [CommunityFindThrottle]

    def post(self, request, community_id):
        user = current_user(request)
        community = Community.objects.filter(id=community_id).first()
        if not community:
            return err('Community not found', status.HTTP_404_NOT_FOUND)
        if membership(community, user):
            return err('You are already in this community')
        if CommunityJoinRequest.objects.filter(community=community, requester=user, status='pending').exists():
            return err('You already asked to join. The owner will review it.')
        if CommunityJoinRequest.objects.filter(
                community=community, requester=user, status='rejected',
                created_at__gte=timezone.now() - timedelta(days=1)).exists():
            return err('Your last request was declined. You can ask again tomorrow.')
        message = clean(request.data.get('message'))[:300]
        tree = None
        if request.data.get('tree_id') not in (None, ''):
            tree = FamilyTree.objects.filter(id=request.data.get('tree_id'), owner=user, is_active=True).first()
            if not tree:
                return err('You can only offer a family tree you own', status.HTTP_403_FORBIDDEN)
        join = CommunityJoinRequest.objects.create(community=community, requester=user, message=message, tree=tree)
        email_owner(
            community.owner,
            f'{full_name(user)} wants to join {community.name}',
            f'{full_name(user)} ({user.email}) asked to join your community "{community.name}" on Kinship.\n'
            + (f'\nTheir message: {message}\n' if message else '')
            + (f'\nThey offered to share their family "{tree.tree_name}" with the community.\n' if tree else '')
            + f'\nReview and approve or decline here (you will need to sign in):\n'
            f'{site_link(f"/approve/community/{join.id}", request)}\n',
        )
        return Response({'message': 'Request sent. The owner will review it.'}, status=status.HTTP_201_CREATED)


class CommunityLeaveView(APIView):
    def post(self, request, community_id):
        user = current_user(request)
        community, mem, error = get_member_community(community_id, user)
        if error:
            return error
        if mem.role == 'owner':
            return err('The owner cannot leave. Delete the community instead.')
        remove_member(community, user)
        return Response(status=status.HTTP_204_NO_CONTENT)


class CommunityRequestsView(APIView):
    def get(self, request, community_id):
        user = current_user(request)
        community, mem, error = get_member_community(community_id, user)
        if error:
            return error
        if mem.role != 'owner':
            return err('Only the owner can see join requests', status.HTTP_403_FORBIDDEN)
        pending = community.join_requests.filter(status='pending').select_related('requester', 'tree')
        return Response([{
            'id': r.id,
            'name': full_name(r.requester),
            'email': r.requester.email,
            'message': r.message,
            'tree_name': r.tree.tree_name if r.tree else '',
            'created_at': r.created_at,
        } for r in pending])


def request_for_owner(request_id, user):
    join = CommunityJoinRequest.objects.select_related('community', 'requester', 'tree').filter(id=request_id).first()
    if not join or join.community.owner_id != user.id:
        return None
    return join


class CommunityRequestDetailView(APIView):
    def get(self, request, request_id):
        join = request_for_owner(request_id, current_user(request))
        if not join:
            return err('Request not found', status.HTTP_404_NOT_FOUND)
        return Response({
            'id': join.id,
            'kind': 'community',
            'target_id': join.community_id,
            'target_name': join.community.name,
            'requester_name': full_name(join.requester),
            'requester_email': join.requester.email,
            'message': join.message,
            'tree_name': join.tree.tree_name if join.tree else '',
            'status': join.status,
            'created_at': join.created_at,
        })

    def patch(self, request, request_id):
        user = current_user(request)
        join = CommunityJoinRequest.objects.select_related('community', 'requester', 'tree').filter(id=request_id).first()
        if not join or join.community.owner_id != user.id:
            return err('Request not found', status.HTTP_404_NOT_FOUND)
        if join.status != 'pending':
            return err('This request has already been handled')
        new_status = request.data.get('status')
        if new_status not in ('approved', 'rejected'):
            return err("status must be 'approved' or 'rejected'")
        with transaction.atomic():
            join.status = new_status
            join.save()
            if new_status == 'approved':
                CommunityMember.objects.get_or_create(
                    community=join.community, user=join.requester, defaults={'role': 'member'})
                tree = join.tree
                if tree and tree.owner_id == join.requester_id and tree.is_active:
                    CommunityTree.objects.get_or_create(
                        community=join.community, tree=tree, defaults={'added_by': join.requester})
        return Response({'id': join.id, 'status': join.status})


class CommunityMembersView(APIView):
    def get(self, request, community_id):
        user = current_user(request)
        community, mem, error = get_member_community(community_id, user)
        if error:
            return error
        if mem.role != 'owner':
            return err('Only the owner can see the member list', status.HTTP_403_FORBIDDEN)
        mems = community.memberships.select_related('user').order_by('joined_at')
        return Response([
            {'user_id': m.user_id, 'name': full_name(m.user), 'email': m.user.email, 'role': m.role}
            for m in mems
        ])


class CommunityMemberDetailView(APIView):
    def delete(self, request, community_id, user_id):
        user = current_user(request)
        community, mem, error = get_member_community(community_id, user)
        if error:
            return error
        if mem.role != 'owner':
            return err('Only the owner can remove members', status.HTTP_403_FORBIDDEN)
        if user_id == user.id:
            return err('You are the owner. Delete the community instead.')
        target = User.objects.filter(id=user_id).first()
        if not target or not membership(community, target):
            return err('Member not found', status.HTTP_404_NOT_FOUND)
        remove_member(community, target)
        return Response(status=status.HTTP_204_NO_CONTENT)


class CommunityTreesView(APIView):
    """Share one of your own family trees with the community."""

    def post(self, request, community_id):
        user = current_user(request)
        community, mem, error = get_member_community(community_id, user)
        if error:
            return error
        tree = FamilyTree.objects.filter(id=request.data.get('tree_id'), owner=user, is_active=True).first()
        if not tree:
            return err('You can only share a family tree you own', status.HTTP_403_FORBIDDEN)
        CommunityTree.objects.get_or_create(community=community, tree=tree, defaults={'added_by': user})
        return Response({'tree_id': tree.id, 'shared': True}, status=status.HTTP_201_CREATED)


class CommunityTreeDetailView(APIView):
    def get(self, request, community_id, tree_id):
        """Read-only: a tree shared with this community, as a community member may see it.

        The same people and links the family itself sees, but private phone numbers, emails and
        addresses stay hidden (the serializer blanks them for anyone who is not the tree owner or the
        person themself). Nothing here can change the tree.
        """
        user = current_user(request)
        community, mem, error = get_member_community(community_id, user)
        if error:
            return error
        shared = CommunityTree.objects.filter(
            community=community, tree_id=tree_id, tree__is_active=True).select_related('tree').first()
        if not shared:
            return err('That family is not shared here', status.HTTP_404_NOT_FOUND)
        tree = shared.tree
        members = FamilyMember.objects.filter(tree=tree).select_related('tree')
        rels = Relationship.objects.filter(tree=tree).select_related('relationship_type')
        return Response({
            'tree': {'id': tree.id, 'tree_name': tree.tree_name},
            # Someone looking at a family they are not part of gets birth years, never month or day.
            'members': FamilyMemberSerializer(members, many=True, context={
                'viewer': user,
                'year_only_trees': set() if is_family_member(tree, user) else {tree.id},
            }).data,
            'relationships': RelationshipSerializer(rels, many=True).data,
        })

    def delete(self, request, community_id, tree_id):
        user = current_user(request)
        community, mem, error = get_member_community(community_id, user)
        if error:
            return error
        shared = CommunityTree.objects.filter(community=community, tree_id=tree_id).select_related('tree').first()
        if not shared:
            return err('That family is not shared here', status.HTTP_404_NOT_FOUND)
        if shared.tree.owner_id != user.id and mem.role != 'owner':
            return err('Only the family owner or the community owner can stop sharing it', status.HTTP_403_FORBIDDEN)
        shared.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class CommunityPeopleView(APIView):
    throttle_classes = [CommunitySearchThrottle]

    def get(self, request, community_id):
        user = current_user(request)
        community, mem, error = get_member_community(community_id, user)
        if error:
            return error
        try:
            total, results = search_people(community, request.query_params)
        except ValueError as e:
            return err(str(e))
        return Response({'count': total, 'results': results})
