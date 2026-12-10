"""Tiny statistics helpers used by the LocalPilot demo."""


def mean(values):
    """Arithmetic mean. Raises ValueError for an empty list."""
    if not values:
        raise ValueError("mean() of empty list")
    return sum(values) / len(values)


def median(values):
    """Middle value of the sorted list (average of the two middle values for even length)."""
    if not values:
        raise ValueError("median() of empty list")
    ordered = sorted(values)
    mid = len(ordered) // 2
    if len(ordered) % 2 == 1:
        return ordered[mid]
    return (ordered[mid] + ordered[mid + 1]) / 2


def value_range(values):
    """Difference between the largest and smallest value."""
    if not values:
        raise ValueError("value_range() of empty list")
    return max(values) - min(values)
