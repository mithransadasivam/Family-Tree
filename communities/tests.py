from datetime import date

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
        self.assertTrue(shown['birth_year'] and shown['photo_url'])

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

    def test_hidden_birth_year_is_neither_shown_nor_searchable(self):
        c = client_for(self.viewer)
        rows = {r['first_name']: r for r in c.get(f'/api/communities/{self.community.id}/people/').json()['results']}
        self.assertEqual(rows['Shown']['birth_year'], date.today().year - 30)
        self.assertIsNone(rows['Hidden']['birth_year'])
        found = c.get(f'/api/communities/{self.community.id}/people/?birth_year={date.today().year - 30}').json()['results']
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


class BirthYearSearchTests(TestCase):
    """Search by birth year (and gender): who is found, who is never leaked, and where to open them."""

    def setUp(self):
        self.owner = make_user('owner')
        self.viewer = make_user('viewer')
        self.community = Community.objects.create(name='Village', owner=self.viewer)
        for u, role in ((self.viewer, 'owner'), (self.owner, 'member')):
            CommunityMember.objects.create(community=self.community, user=u, role=role)
        self.tree = make_tree(self.owner, 'Family')
        self.other_tree = make_tree(self.owner, 'Second')
        CommunityTree.objects.create(community=self.community, tree=self.tree, added_by=self.owner)
        CommunityTree.objects.create(community=self.community, tree=self.other_tree, added_by=self.owner)
        mk = lambda tree, name, g, y, **kw: FamilyMember.objects.create(
            tree=tree, first_name=name, gender=g, birth_date=date(y, 6, 1) if y else None, **kw)
        self.boy = mk(self.tree, 'Boy2010', 'male', 2010)
        self.girl = mk(self.tree, 'Girl2010', 'female', 2010)
        self.girl_b = mk(self.other_tree, 'GirlB2010', 'female', 2010)
        mk(self.tree, 'Boy2011', 'male', 2011)
        mk(self.tree, 'NoDate', 'male', None)
        self.hidden = mk(self.tree, 'Hidden2010', 'male', 2010, birth_date_public=False)
        self.gone = mk(self.tree, 'Gone2010', 'male', 2010, death_date=date(2020, 1, 1))

    def search(self, **params):
        from urllib.parse import urlencode
        res = client_for(self.viewer).get(f'/api/communities/{self.community.id}/people/?{urlencode(params)}')
        return res

    def names(self, **params):
        return sorted(r['first_name'] for r in self.search(**params).json()['results'])

    def test_born_in_a_year(self):
        self.assertEqual(self.names(birth_year=2010), ['Boy2010', 'Girl2010', 'GirlB2010', 'Gone2010'])

    def test_boys_and_girls_separately(self):
        self.assertEqual(self.names(birth_year=2010, gender='male'), ['Boy2010', 'Gone2010'])
        self.assertEqual(self.names(birth_year=2010, gender='female'), ['Girl2010', 'GirlB2010'])

    def test_living_only_still_works_with_a_year(self):
        self.assertEqual(self.names(birth_year=2010, gender='male', living='yes'), ['Boy2010'])

    def test_a_hidden_birth_date_is_never_matched_or_shown(self):
        self.assertNotIn('Hidden2010', self.names(birth_year=2010))
        rows = {r['first_name']: r for r in self.search().json()['results']}
        self.assertIsNone(rows['Hidden2010']['birth_year'])
        self.assertEqual(rows['Boy2010']['birth_year'], 2010)

    def test_results_say_which_family_to_open(self):
        rows = {r['first_name']: r for r in self.search(birth_year=2010).json()['results']}
        self.assertEqual(rows['Boy2010']['tree_id'], self.tree.id)
        self.assertEqual(rows['GirlB2010']['tree_id'], self.other_tree.id)

    def test_only_families_shared_with_the_community_are_searched(self):
        private = make_tree(self.owner, 'Not shared')
        FamilyMember.objects.create(tree=private, first_name='Secret2010', gender='male', birth_date=date(2010, 1, 1))
        self.assertNotIn('Secret2010', self.names(birth_year=2010))

    def test_bad_years_are_refused_clearly(self):
        for bad in ('abc', '12', '3000'):
            res = self.search(birth_year=bad)
            self.assertEqual(res.status_code, 400, bad)
            self.assertIn('birth year', res.json()['error'].lower())

    def test_no_year_leaves_the_search_as_it_was(self):
        self.assertEqual(len(self.names()), 7)  # everyone in the shared families

    def test_non_members_still_cannot_search(self):
        self.assertEqual(client_for(make_user('stranger')).get(
            f'/api/communities/{self.community.id}/people/?birth_year=2010').status_code, 404)


class OnlyTheYearIsPublicTests(TestCase):
    """Outsiders get a birth year, never the month or day; the family and the owner still do."""

    def setUp(self):
        from family_trees.models import TreeMember
        self.owner = make_user('owner')
        self.family = make_user('family')
        self.outsider = make_user('outsider')
        self.community = Community.objects.create(name='Village', owner=self.outsider)
        for u in (self.outsider, self.family, self.owner):
            CommunityMember.objects.create(community=self.community, user=u, role='member')
        self.tree = make_tree(self.owner, 'T')
        TreeMember.objects.create(tree=self.tree, user=self.family, role='member')
        CommunityTree.objects.create(community=self.community, tree=self.tree, added_by=self.owner)
        FamilyMember.objects.create(tree=self.tree, first_name='Pat', gender='male', birth_date=date(2004, 5, 17))
        self.url = f'/api/communities/{self.community.id}/trees/{self.tree.id}/'

    def pat(self, user):
        return next(m for m in client_for(user).get(self.url).json()['members'] if m['first_name'] == 'Pat')

    def test_a_community_member_outside_the_family_sees_only_the_year(self):
        pat = self.pat(self.outsider)
        self.assertEqual((pat['birth_year'], pat['birth_date']), (2004, None))

    def test_the_family_and_the_owner_still_see_the_full_date(self):
        for user in (self.family, self.owner):
            pat = self.pat(user)
            self.assertEqual((pat['birth_year'], pat['birth_date']), (2004, '2004-05-17'))

    def test_the_month_and_day_appear_nowhere_in_what_an_outsider_receives(self):
        raw = client_for(self.outsider).get(self.url).content.decode()
        self.assertNotIn('2004-05-17', raw)
        search = client_for(self.outsider).get(f'/api/communities/{self.community.id}/people/').content.decode()
        self.assertNotIn('2004-05-17', search)
        self.assertNotIn('"age"', search)

    def test_there_is_no_age_search(self):
        rows = client_for(self.outsider).get(f'/api/communities/{self.community.id}/people/?age=30&age_min=40').json()
        self.assertEqual(len(rows['results']), 1)  # age filters are gone, so they narrow nothing
        self.assertNotIn('age', rows['results'][0])
