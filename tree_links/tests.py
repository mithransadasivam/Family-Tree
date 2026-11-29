from django.test import TestCase

from config.testing import client_for, join, make_tree, make_user
from family_members.models import FamilyMember
from relationships.models import Relationship, RelationshipType
from tree_links.models import TreeLink


class TreeLinkTests(TestCase):
    """Linking two families: who may ask, who must approve, and what the combined view shows."""

    def setUp(self):
        self.me = make_user('me')          # owns the father's family, belongs to the chithappa's
        self.chitha = make_user('chitha')  # owns the chithappa's family
        self.stranger = make_user('stranger')
        self.father_tree = make_tree(self.me, 'Chockalingam')
        self.chitha_tree = make_tree(self.chitha, 'Ramanathan')
        join(self.chitha_tree, self.me)
        mk = lambda tree, name, **kw: FamilyMember.objects.create(tree=tree, first_name=name, **kw)
        self.choc = mk(self.father_tree, 'Chockalingam')
        self.kid = mk(self.father_tree, 'Kid', birth_date='2000-01-01', birth_date_public=False)
        self.ram = mk(self.chitha_tree, 'Ramanathan', phone='555', phone_public=False)
        self.brother = RelationshipType.objects.create(type_name='Brother', category='biological')
        self.father = RelationshipType.objects.create(type_name='Father', category='biological')
        Relationship.objects.create(
            tree=self.father_tree, member_1=self.choc, member_2=self.kid, relationship_type=self.father)

    def body(self, **over):
        b = {'tree': self.father_tree.id, 'other_tree': self.chitha_tree.id, 'member': self.choc.id,
             'other_member': self.ram.id, 'relationship_type': self.brother.id}
        b.update(over)
        return b

    def ask(self, **over):
        return client_for(self.me).post('/api/tree-links/', self.body(**over), format='json')

    # -- asking -----------------------------------------------------------------------------
    def test_asking_the_owner_of_the_other_family_makes_a_pending_link(self):
        res = self.ask()
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.json()['status'], 'pending')
        self.assertEqual(res.json()['relationship_type_name'], 'Brother')

    def test_no_approval_needed_when_you_own_both(self):
        own = make_tree(self.me, 'Mine too')
        other = FamilyMember.objects.create(tree=own, first_name='Own')
        res = self.ask(other_tree=own.id, other_member=other.id)
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.json()['status'], 'approved')

    def test_only_the_owner_of_the_first_family_can_ask(self):
        res = client_for(self.chitha).post('/api/tree-links/', self.body(), format='json')
        self.assertEqual(res.status_code, 403)

    def test_cannot_link_to_a_family_you_do_not_belong_to(self):
        other = make_tree(self.stranger, 'Private')
        m = FamilyMember.objects.create(tree=other, first_name='X')
        self.assertEqual(self.ask(other_tree=other.id, other_member=m.id).status_code, 400)

    def test_cannot_link_a_family_to_itself(self):
        self.assertEqual(self.ask(other_tree=self.father_tree.id, other_member=self.kid.id).status_code, 400)

    def test_people_must_belong_to_the_right_families(self):
        self.assertEqual(self.ask(member=self.ram.id).status_code, 400)
        self.assertEqual(self.ask(other_member=self.choc.id).status_code, 400)

    def test_same_pair_cannot_be_linked_twice_even_the_other_way_round(self):
        self.assertEqual(self.ask().status_code, 201)
        self.assertEqual(self.ask().status_code, 400)
        self.assertEqual(self.ask(relationship_type=self.father.id).status_code, 400)

    def test_rejected_link_can_be_asked_again(self):
        link = self.ask().json()
        client_for(self.chitha).patch(f'/api/tree-links/{link["id"]}/', {'status': 'rejected'}, format='json')
        self.assertEqual(self.ask().status_code, 201)

    # -- deciding ---------------------------------------------------------------------------
    def test_only_the_other_owner_can_approve_or_decline(self):
        link = self.ask().json()
        url = f'/api/tree-links/{link["id"]}/'
        for who in (self.me, self.stranger):
            self.assertIn(client_for(who).patch(url, {'status': 'approved'}, format='json').status_code, (403, 404))
        self.assertEqual(TreeLink.objects.get(id=link['id']).status, 'pending')
        res = client_for(self.chitha).patch(url, {'status': 'approved'}, format='json')
        self.assertEqual((res.status_code, res.json()['status']), (200, 'approved'))

    def test_a_decision_cannot_be_changed_afterwards(self):
        link = self.ask().json()
        url = f'/api/tree-links/{link["id"]}/'
        client_for(self.chitha).patch(url, {'status': 'rejected'}, format='json')
        self.assertEqual(client_for(self.chitha).patch(url, {'status': 'approved'}, format='json').status_code, 400)

    def test_approval_page_data_is_for_the_deciding_owner_only(self):
        link = self.ask().json()
        url = f'/api/tree-links/{link["id"]}/'
        self.assertEqual(client_for(self.chitha).get(url).status_code, 200)
        self.assertEqual(client_for(self.me).get(url).status_code, 404)
        self.assertEqual(client_for(self.stranger).get(url).status_code, 404)

    # -- listing and removing ---------------------------------------------------------------
    def test_owners_see_pending_links_but_plain_members_only_approved(self):
        link = self.ask().json()
        member = make_user('plain')
        join(self.father_tree, member)
        url = f'/api/tree-links/?tree_id={self.father_tree.id}'
        self.assertEqual(len(client_for(self.me).get(url).json()), 1)
        self.assertEqual(client_for(member).get(url).json(), [])
        client_for(self.chitha).patch(f'/api/tree-links/{link["id"]}/', {'status': 'approved'}, format='json')
        self.assertEqual(len(client_for(member).get(url).json()), 1)
        self.assertEqual(client_for(self.stranger).get(url).status_code, 404)

    def test_either_owner_can_unlink_and_nothing_else_is_removed(self):
        link = self.ask().json()
        url = f'/api/tree-links/{link["id"]}/'
        self.assertEqual(client_for(self.stranger).delete(url).status_code, 404)
        self.assertEqual(client_for(self.chitha).delete(url).status_code, 204)
        self.assertFalse(TreeLink.objects.exists())
        self.assertTrue(FamilyMember.objects.filter(id=self.ram.id).exists())
        self.assertEqual(Relationship.objects.count(), 1)

    def test_deleting_a_linked_person_removes_only_the_link(self):
        self.ask()
        gone = FamilyMember.objects.create(tree=self.father_tree, first_name='Gone')
        TreeLink.objects.create(
            tree_a=self.father_tree, tree_b=self.chitha_tree, member_a=gone, member_b=self.ram,
            relationship_type=self.brother, requested_by=self.me)
        gone.delete()
        self.assertEqual(TreeLink.objects.count(), 1)

    # -- the combined view ------------------------------------------------------------------
    def approve(self):
        link = self.ask().json()
        client_for(self.chitha).patch(f'/api/tree-links/{link["id"]}/', {'status': 'approved'}, format='json')
        return link

    def combined(self, user, tree):
        return client_for(user).get(f'/api/tree-links/combined/?tree_id={tree.id}')

    def test_combined_view_has_both_families_and_the_link_as_a_relationship(self):
        link = self.approve()
        for tree in (self.father_tree, self.chitha_tree):
            data = self.combined(self.me, tree).json()
            self.assertEqual({t['tree_name'] for t in data['trees']}, {'Chockalingam', 'Ramanathan'})
            self.assertEqual({m['first_name'] for m in data['members']}, {'Chockalingam', 'Kid', 'Ramanathan'})
            joined = [r for r in data['relationships'] if r['id'] < 0]
            self.assertEqual(len(joined), 1)
            self.assertEqual((joined[0]['id'], joined[0]['member_1'], joined[0]['member_2'],
                              joined[0]['relationship_type_name']),
                             (-link['id'], self.choc.id, self.ram.id, 'Brother'))
            self.assertEqual(len(data['relationships']), 2)  # the family's own + the link

    def test_pending_and_rejected_links_are_not_combined(self):
        link = self.ask().json()
        self.assertEqual({m['first_name'] for m in self.combined(self.me, self.father_tree).json()['members']},
                         {'Chockalingam', 'Kid'})
        client_for(self.chitha).patch(f'/api/tree-links/{link["id"]}/', {'status': 'rejected'}, format='json')
        self.assertEqual(len(self.combined(self.me, self.father_tree).json()['trees']), 1)

    def test_private_details_of_the_other_family_stay_hidden(self):
        self.approve()
        members = {m['first_name']: m for m in self.combined(self.me, self.father_tree).json()['members']}
        self.assertEqual(members['Ramanathan']['phone'], '')
        # My own family's hidden birth date is still mine to see.
        self.assertEqual(members['Kid']['birth_date'], '2000-01-01')
        members = {m['first_name']: m for m in self.combined(self.chitha, self.chitha_tree).json()['members']}
        self.assertEqual(members['Ramanathan']['phone'], '555')
        self.assertIsNone(members['Kid']['birth_date'])

    def test_people_of_a_family_you_are_not_in_show_only_a_birth_year(self):
        self.ram.birth_date = '1968-03-09'
        self.ram.save()
        self.choc.birth_date = '1970-07-21'
        self.choc.save()
        # chitha owns the Ramanathan family and is not in the father's family; the viewer is in both.
        outsider_view = {m['first_name']: m for m in self.combined(self.chitha, self.chitha_tree).json()['members']}
        self.approve()
        view = {m['first_name']: m for m in self.combined(self.chitha, self.chitha_tree).json()['members']}
        self.assertEqual((view['Chockalingam']['birth_year'], view['Chockalingam']['birth_date']), (1970, None))
        self.assertEqual((view['Ramanathan']['birth_year'], view['Ramanathan']['birth_date']), (1968, '1968-03-09'))
        self.assertNotIn('Chockalingam', outsider_view)  # before linking, not visible at all

    def test_non_members_cannot_open_it(self):
        self.approve()
        self.assertEqual(self.combined(self.stranger, self.father_tree).status_code, 404)

    def test_links_are_not_followed_a_second_step(self):
        self.approve()
        third = make_tree(self.chitha, 'Third')
        join(third, self.me)
        t = FamilyMember.objects.create(tree=third, first_name='Third')
        TreeLink.objects.create(
            tree_a=self.chitha_tree, tree_b=third, member_a=self.ram, member_b=t,
            relationship_type=self.brother, requested_by=self.chitha, status='approved')
        names = {x['first_name'] for x in self.combined(self.me, self.father_tree).json()['members']}
        self.assertNotIn('Third', names)

    def test_a_deleted_family_drops_out(self):
        self.approve()
        self.chitha_tree.is_active = False
        self.chitha_tree.save()
        self.assertEqual(len(self.combined(self.me, self.father_tree).json()['trees']), 1)

    def test_a_family_with_no_links_still_works(self):
        data = self.combined(self.me, self.father_tree).json()
        self.assertEqual(len(data['trees']), 1)
        self.assertEqual(len(data['relationships']), 1)

    def test_linking_does_not_change_either_family(self):
        before = (FamilyMember.objects.count(), Relationship.objects.count())
        self.approve()
        self.assertEqual((FamilyMember.objects.count(), Relationship.objects.count()), before)
        for tree in (self.father_tree, self.chitha_tree):
            self.assertEqual(client_for(self.me).get(f'/api/family-members/?tree_id={tree.id}').status_code, 200)
