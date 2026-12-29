from collections import Counter
from typing import Any, Iterable


def summarize_mood_records(records: Iterable[Any]) -> dict[str, Any]:
    """Return descriptive statistics strictly derived from persisted mood records."""
    items = list(records)
    if not items:
        return {
            "count": 0,
            "average_score": 0,
            "top_emotions": [],
            "most_common_emotion": "Not enough data",
            "emotional_trends": [],
            "monthly_summary": "No saved mood check-ins yet. Add a check-in to build a factual summary.",
        }

    emotions = [
        str(getattr(item, "emotion", None) or "Not recorded")
        for item in items
    ]
    counts = Counter(emotions)
    top_emotions = [emotion for emotion, _ in counts.most_common(3)]
    scores = [int(getattr(item, "score", 0) or 0) for item in items]
    average_score = round(sum(scores) / len(scores))
    most_recent = emotions[0]

    return {
        "count": len(items),
        "average_score": average_score,
        "top_emotions": top_emotions,
        "most_common_emotion": top_emotions[0],
        "emotional_trends": [
            f"Most recent recorded emotion: {most_recent}",
            f"Most frequently recorded emotion: {top_emotions[0]} ({counts[top_emotions[0]]} of {len(items)} check-ins)",
        ],
        "monthly_summary": (
            f"Based on {len(items)} saved mood check-ins, the most frequently recorded emotion "
            f"was {top_emotions[0]}. Average recorded mood score: {average_score}/100. "
            "This is a descriptive summary of check-ins, not a clinical assessment."
        ),
    }
