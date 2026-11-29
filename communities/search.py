"""People search inside a community: only trees their owners shared, only a basic card per person.

There is no age search on purpose: an age (or an age range) changes on a birthday, so it would give
away the month and day of a birth. Only the birth year is ever searchable or shown."""
from datetime import date

from django.db.models import Q

from family_members.models import FamilyMember
from relationships.models import Relationship

# Same lists as the website (web/src/graph.ts): a link "X is the Father of Y" says X is male.
MALE_TYPES = {
    'Father', 'Stepfather', 'Step Father', 'Grandfather', 'Son', 'Stepson', 'Step Son', 'Adopted Son',
    'Grandson', 'Brother', 'Step Brother', 'Adopted Brother', 'Husband', 'Fiance', 'Uncle',
    'Father-in-Law', 'Son-in-Law', 'Brother-in-Law',
}
FEMALE_TYPES = {
    'Mother', 'Stepmother', 'Step Mother', 'Grandmother', 'Daughter', 'Stepdaughter', 'Step Daughter',
    'Adopted Daughter', 'Granddaughter', 'Sister', 'Step Sister', 'Adopted Sister', 'Wife', 'Fiancee',
    'Aunt', 'Mother-in-Law', 'Daughter-in-Law', 'Sister-in-Law',
}
GENDERS = ('male', 'female', 'other')
MAX_PAGE = 50


def inferred_genders(tree_ids):
    out = {}
    rels = Relationship.objects.filter(
        tree_id__in=tree_ids,
        relationship_type__type_name__in=MALE_TYPES | FEMALE_TYPES,
    ).values_list('member_1_id', 'relationship_type__type_name')
    for member_id, type_name in rels:
        out[member_id] = 'male' if type_name in MALE_TYPES else 'female'
    return out


def parse_int(value, low, high, label):
    if value in (None, ''):
        return None
    try:
        n = int(value)
    except (TypeError, ValueError):
        raise ValueError(f'{label} must be whole numbers')
    if not low <= n <= high:
        raise ValueError(f'{label} must be between {low} and {high}')
    return n


def search_people(community, params, today=None):
    """Returns (total, results). Raises ValueError for bad filter values."""
    today = today or date.today()
    tree_ids = list(community.shared_trees.filter(tree__is_active=True).values_list('tree_id', flat=True))
    qs = FamilyMember.objects.filter(tree_id__in=tree_ids)

    for token in (params.get('q') or '').split()[:5]:
        qs = qs.filter(Q(first_name__icontains=token) | Q(last_name__icontains=token))

    # Born in a given year. A birth date its owner hid is never matched, so a hidden year cannot be
    # found by guessing it.
    year = parse_int(params.get('birth_year'), low=1000, high=today.year, label='The birth year')
    if year is not None:
        qs = qs.filter(birth_date__year=year, birth_date_public=True)

    living = params.get('living')
    if living == 'yes':
        qs = qs.filter(death_date__isnull=True)
    elif living == 'no':
        qs = qs.filter(death_date__isnull=False)

    wanted = [g for g in (params.get('gender') or '').split(',') if g in GENDERS]
    members = list(qs.order_by('first_name', 'last_name', 'id'))
    guesses = inferred_genders(tree_ids) if members else {}

    rows = []
    for m in members:
        gender = m.gender or guesses.get(m.id, '')
        if wanted and gender not in wanted:
            continue
        rows.append({
            'id': m.id,
            'first_name': m.first_name,
            'last_name': m.last_name,
            'gender': gender,
            'birth_year': m.birth_date.year if m.birth_date and m.birth_date_public else None,
            # Which shared family the person is in, so the page can open that tree on them.
            'tree_id': m.tree_id,
            'deceased': bool(m.death_date),
            # A private number is never shown to the community.
            'phone': m.phone if m.phone_public else '',
        })

    try:
        offset = max(0, int(params.get('offset') or 0))
        limit = min(MAX_PAGE, max(1, int(params.get('limit') or MAX_PAGE)))
    except ValueError:
        raise ValueError('limit and offset must be numbers')
    return len(rows), rows[offset:offset + limit]
