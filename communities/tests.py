from django.test import TestCase

from communities.models import Community, CommunityMember, CommunityTree
from config.testing import client_for, make_tree, make_user
from family_members.models import FamilyMember
from relationships.models import Relationship, RelationshipType


class SharedTreeViewTests(TestCase):
    """A community member can read a shared tree, read-only, with private details hidden."""

    def setUp(self):
        self.owner = make_user('owner')
        self.viewer = make_user('viewer')
        self.outsider = make_user('outsider')
        self.community = Community.objects.create(name='Village', owner=self.viewer)
        CommunityMember.objects.create(community=self.community, user=self.viewer, role='owner')
        CommunityMember.objects.create(community=self.community, user=self.owner, role='member')
        self.tree = make_tree(self.owner, 'Ramanathan')
        self.other_tree = make_tree(self.owner, 'Not shared')
        CommunityTree.objects.create(community=self.community, tree=self.tree, added_by=self.owner)
        self.dad = FamilyMember.objects.create(
            tree=self.tree, first_name='Dad', phone='111', phone_public=True,
            email='dad@x.com', email_public=False, address='1 Road', address_public=False)
        self.son = FamilyMember.objects.create(tree=self.tree, first_name='Son')
        father = RelationshipType.objects.create(type_name='Father', category='biological')
        Relationship.objects.create(tree=self.tree, member_1=self.dad, member_2=self.son, relationship_type=father)
        self.url = f'/api/communities/{self.community.id}/trees/{self.tree.id}/'

    def test_member_sees_people_and_links(self):
        res = client_for(self.viewer).get(self.url)
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data['tree']['tree_name'], 'Ramanathan')
        self.assertEqual({m['first_name'] for m in data['members']}, {'Dad', 'Son'})
        self.assertEqual(data['relationships'][0]['relationship_type_name'], 'Father')

    def test_private_details_are_hidden_but_public_ones_show(self):
        dad = next(m for m in client_for(self.viewer).get(self.url).json()['members'] if m['first_name'] == 'Dad')
        self.assertEqual(dad['phone'], '111')
        self.assertEqual(dad['email'], '')
        self.assertEqual(dad['address'], '')

    def test_owner_still_sees_their_own_private_details(self):
        dad = next(m for m in client_for(self.owner).get(self.url).json()['members'] if m['first_name'] == 'Dad')
        self.assertEqual(dad['email'], 'dad@x.com')

    def test_non_member_of_community_gets_404(self):
        self.assertEqual(client_for(self.outsider).get(self.url).status_code, 404)

    def test_tree_not_shared_here_gets_404(self):
        url = f'/api/communities/{self.community.id}/trees/{self.other_tree.id}/'
        self.assertEqual(client_for(self.viewer).get(url).status_code, 404)

    def test_deleted_tree_is_not_shown(self):
        self.tree.is_active = False
        self.tree.save()
        self.assertEqual(client_for(self.viewer).get(self.url).status_code, 404)

    def test_viewing_does_not_allow_writing(self):
        res = client_for(self.viewer).post(
            '/api/family-members/', {'tree': self.tree.id, 'first_name': 'X'}, format='json')
        self.assertEqual(res.status_code, 403)

    def test_community_detail_lists_shared_trees(self):
        data = client_for(self.viewer).get(f'/api/communities/{self.community.id}/').json()
        self.assertEqual(data['shared_trees'], [{'id': self.tree.id, 'tree_name': 'Ramanathan', 'member_count': 2}])
