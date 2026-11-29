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


class HiddenBirthDateAndPhotoTests(TestCase):
    """Birth date and photo can be hidden; the owner still sees them, and age is not leaked."""

    def setUp(self):
        from datetime import date
        self.owner = make_user('owner')
        self.viewer = make_user('viewer')
        self.member = make_user('member')
        self.community = Community.objects.create(name='Village', owner=self.viewer)
        CommunityMember.objects.create(community=self.community, user=self.viewer, role='owner')
        self.tree = make_tree(self.owner, 'T')
        from family_trees.models import TreeMember
        TreeMember.objects.create(tree=self.tree, user=self.member, role='member')
        for u in (self.owner, self.member):
            CommunityMember.objects.create(community=self.community, user=u, role='member')
        CommunityTree.objects.create(community=self.community, tree=self.tree, added_by=self.owner)
        born = date(date.today().year - 30, 1, 1)
        self.shown = FamilyMember.objects.create(
            tree=self.tree, first_name='Shown', birth_date=born, photo_url='https://x.test/a.png')
        self.hidden = FamilyMember.objects.create(
            tree=self.tree, first_name='Hidden', birth_date=born, photo_url='https://x.test/b.png',
            birth_date_public=False, photo_public=False)
        self.url = f'/api/communities/{self.community.id}/trees/{self.tree.id}/'

    def _people(self, user):
        return {m['first_name']: m for m in client_for(user).get(self.url).json()['members']}

    def test_defaults_stay_visible(self):
        self.assertTrue(self.shown.birth_date_public and self.shown.photo_public)
        shown = self._people(self.viewer)['Shown']
        self.assertTrue(shown['birth_date'] and shown['photo_url'])

    def test_hidden_values_are_blank_for_viewers_and_family(self):
        for user in (self.viewer, self.member):
            hidden = self._people(user)['Hidden']
            self.assertIsNone(hidden['birth_date'])
            self.assertEqual(hidden['photo_url'], '')
            self.assertFalse(hidden['birth_date_public'])

    def test_owner_still_sees_hidden_values(self):
        hidden = self._people(self.owner)['Hidden']
        self.assertTrue(hidden['birth_date'])
        self.assertEqual(hidden['photo_url'], 'https://x.test/b.png')

    def test_hidden_birth_date_does_not_leak_through_age_search(self):
        c = client_for(self.viewer)
        rows = {r['first_name']: r for r in c.get(f'/api/communities/{self.community.id}/people/').json()['results']}
        self.assertEqual(rows['Shown']['age'], 30)
        self.assertIsNone(rows['Hidden']['age'])
        found = c.get(f'/api/communities/{self.community.id}/people/?age=30').json()['results']
        self.assertEqual([r['first_name'] for r in found], ['Shown'])

    def test_family_member_cannot_overwrite_a_hidden_value_or_unhide_it(self):
        res = client_for(self.member).patch(
            f'/api/family-members/{self.hidden.id}/',
            {'first_name': 'Renamed', 'birth_date': None, 'photo_url': '', 'photo_public': True}, format='json')
        self.assertEqual(res.status_code, 200)
        self.hidden.refresh_from_db()
        self.assertEqual(self.hidden.first_name, 'Renamed')
        self.assertIsNotNone(self.hidden.birth_date)
        self.assertEqual(self.hidden.photo_url, 'https://x.test/b.png')
        self.assertFalse(self.hidden.photo_public)

    def test_family_member_can_still_edit_a_shown_birth_date(self):
        res = client_for(self.member).patch(
            f'/api/family-members/{self.shown.id}/', {'birth_date': '1990-05-05', 'birth_date_public': False}, format='json')
        self.assertEqual(res.status_code, 200)
        self.shown.refresh_from_db()
        self.assertEqual(str(self.shown.birth_date), '1990-05-05')
        self.assertTrue(self.shown.birth_date_public)  # only the owner can change the flag

    def test_owner_can_hide_and_unhide(self):
        c = client_for(self.owner)
        res = c.patch(f'/api/family-members/{self.shown.id}/', {'birth_date_public': False, 'photo_public': False}, format='json')
        self.assertEqual(res.status_code, 200)
        self.shown.refresh_from_db()
        self.assertFalse(self.shown.birth_date_public or self.shown.photo_public)
